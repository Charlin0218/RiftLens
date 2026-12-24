import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { findPlayer, loadProfile } from '../desktop-build/profile.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const detail = '/lol-summoner/v2/summoners/puuid/sample-target'
const ranked = '/lol-ranked/v1/ranked-stats/sample-target'
const mastery = '/lol-champion-mastery/v1/sample-target/champion-mastery'
const target = {
  puuid: 'sample-target', accountId: 67891, summonerId: 98765, privacy: 'PUBLIC',
  gameName: '测试 玩家', tagLine: '001', platformId: 'hn10', internalName: 'private-data',
}
const riotId = '测试 玩家#001'
const { id, server, matches } = historyFor(history([game()]), profile(self))
const selection = { id, server, match: matches[0] }

function client(responses = {}, after = self, before = self) {
  const calls = []
  const registered = []
  function reply(value) {
    if (value instanceof Error) throw value
    return value
  }
  async function read(path) {
    calls.push(path)
    if (path === current) return reply(calls.length === 1 ? before : after)
    return reply(responses[path])
  }
  function register(player) {
    calls.push('register')
    registered.push(player)
    return 'opaque-key'
  }
  return {
    calls, registered,
    load: (player = profile(target)) => loadProfile(read, selection, player),
    find: (aliases, input = riotId) => findPlayer(read, selection, input, register,
      aliases === undefined ? undefined : async (...args) => {
        calls.push(args)
        return reply(aliases)
      }),
  }
}

test('同区资料只公开所需字段，按队列名和成就点数取值，保留零', async () => {
  const source = client({
    [detail]: { ...target, summonerLevel: 0, profileIconId: 0 },
    [ranked]: { queues: [
      { queueType: 'RANKED_TFT', tier: 'IRON' },
      { queueType: 'RANKED_FLEX_SR', tier: 'GOLD', division: 'II', leaguePoints: 10, wins: 5, losses: 0 },
      { queueType: 'RANKED_SOLO_5x5', tier: 'MASTER', leaguePoints: 0, wins: 0, losses: 3 },
    ] },
    [mastery]: [1, 0, 30, 20, 7].map((championPoints, index) => ({
      puuid: target.puuid, championId: index + 1, championPoints, championLevel: 0,
    })),
  })
  assert.deepEqual(await source.load(), {
    state: 'ready', name: target.gameName, level: 0, iconId: 0,
    solo: { tier: 'MASTER', division: null, lp: 0, wins: 0, losses: 3 },
    flex: { tier: 'GOLD', division: 'II', lp: 10, wins: 5, losses: 0 },
    mastery: [ { championId: 3, level: 0, points: 30 },
      { championId: 4, level: 0, points: 20 }, { championId: 5, level: 0, points: 7 } ],
  })
  assert.deepEqual(source.calls, [current, detail, ranked, mastery, current])
})

test('未提供、空列表、部分能力缺失和无效值保持可区分', async () => {
  const base = { state: 'ready', name: null, level: null, iconId: null, solo: null, flex: null, mastery: null }
  for (const unavailable of [undefined, new LobbyError('missing'), new LobbyError('badRequest')]) {
    const source = client({ [detail]: { puuid: target.puuid }, [ranked]: unavailable, [mastery]: [] })
    assert.deepEqual(await source.load(), { ...base, mastery: [] })
  }
  const responses = {
    [detail]: { ...target, gameName: String(target.accountId), summonerLevel: -1, profileIconId: 0.1 },
    [ranked]: { queueMap: {
      RANKED_SOLO_5x5: { wins: 0, leaguePoints: '23', tier: target.puuid, division: 'private-data' },
      RANKED_FLEX_SR: { queueType: 'RANKED_TFT', wins: 11 },
    } },
    [mastery]: new LobbyError('badRequest'),
  }
  assert.deepEqual(await client(responses).load(), {
    ...base, solo: { tier: null, division: null, wins: 0, losses: null, lp: null },
  })
  for (const records of [null, {}, [{ championId: 4 }], [{ championId: 0, championPoints: 99 }]])
    assert.equal((await client({ [detail]: target, [mastery]: records }).load()).mastery, null)
  const zero = [{ puuid: target.puuid, championId: 4, championPoints: 0 }]
  assert.deepEqual((await client({ [detail]: target, [mastery]: zero }).load()).mastery,
    [{ championId: 4, level: null, points: 0 }])
})

test('资料被隐藏、拒绝、跨区或身份不符时立即停止，仍复核登录人', async () => {
  for (const [path, value, state] of [
    [detail, null, 'missing'], [detail, { ...target, puuid: undefined }, 'hidden'],
    [detail, { ...target, puuid: 'other' }, 'hidden'], [detail, { ...target, accountId: 1 }, 'hidden'],
    [detail, { ...target, summonerId: 1 }, 'hidden'], [detail, { ...target, isAnonymous: true }, 'hidden'],
    [detail, { ...target, privacy: 'PRIVATE' }, 'hidden'], [detail, { ...target, platformId: 'NA1' }, 'region'],
    [detail, new LobbyError('badRequest'), 'unsupported'], [detail, new LobbyError('denied'), 'denied'],
    [ranked, { puuid: 'other' }, 'hidden'], [ranked, new LobbyError('denied'), 'denied'],
    [ranked, { queues: [{ queueType: 'RANKED_FLEX_SR', puuid: 'other' }] }, 'hidden'],
    [mastery, [{ puuid: 'other', championId: 4, championPoints: 1 }], 'hidden'],
    [mastery, new LobbyError('denied'), 'denied'],
  ]) {
    const source = client({ [detail]: target, [path]: value })
    assert.deepEqual(await source.load(), { state })
    const paths = [current, detail, ranked, mastery]
    assert.deepEqual(source.calls, [...paths.slice(0, paths.indexOf(path) + 1), current])
  }
  for (const puuid of ['../other', '000-000', 'anonymous', '-1', 'current-summoner']) {
    const source = client()
    assert.deepEqual(await source.load({ ...profile(target), puuid }), { state: 'hidden' })
    assert.deepEqual(source.calls, [])
  }
})

test('资料未带账号字段时仍按已有身份过滤名称和后续记录', async () => {
  const source = { puuid: target.puuid, gameName: String(target.accountId) }
  assert.equal((await client({ [detail]: source }).load()).name, null)
  const wrong = client({ [detail]: source, [ranked]: { accountId: 5 } })
  assert.deepEqual(await wrong.load(), { state: 'hidden' })
  assert.deepEqual(wrong.calls, [current, detail, ranked, current])
  const restricted = client()
  assert.deepEqual(await restricted.load({ ...profile(target), isHidden: true }), { state: 'hidden' })
  assert.deepEqual(restricted.calls, [])
})

test('搜索只用注入的完整 ID 查询，精确匹配后先核实登录再注册一次', async () => {
  const source = client()
  const aliases = [{ ...target, tagLine: '002', puuid: 'other' }, target]
  assert.deepEqual(await source.find(aliases), { state: 'ready', playerKey: 'opaque-key', name: target.gameName })
  assert.deepEqual(source.calls, [current, [target.gameName, target.tagLine], current, 'register'])
  assert.deepEqual(source.registered, [profile(target)])
})

test('无 lookup 或输入不合法时完全不请求', async () => {
  const source = client()
  assert.deepEqual(await source.find(), { state: 'unsupported' })
  assert.deepEqual(await source.find(undefined, ''), { state: 'unsupported' })
  for (const input of [null, '名字', ' #001', '名字#', '名字##001', '名字#1 2', '名字#../', '名字\n#001', '名字#001\n'])
    assert.deepEqual(await source.find([target], input), { state: 'invalid' })
  assert.deepEqual(source.calls, [])
})

test('拒绝非原始数组、非唯一身份、标签不符、匿名、哨兵与跨区，无回退', async () => {
  for (const [aliases, state] of [
    [{ data: [target] }, 'format'], [[], 'missing'], [[{ ...target, gameName: '测试玩家' }], 'missing'],
    [[{ ...target, tagLine: '002' }], 'missing'], [[{ ...target, tagLine: undefined }], 'missing'],
    [[target, { ...target, puuid: 'other' }], 'invalid'], [[target, target], 'invalid'],
    [[{ ...target, currentPlatformId: 'HN1' }], 'region'], [new LobbyError('denied'), 'denied'],
    [new LobbyError('badRequest'), 'unsupported'], [new LobbyError('limited'), 'limited'],
    ...[{ puuid: '0000-0000' }, { puuid: 'unknown' }, { puuid: 'x?y' }, { puuid: self.puuid },
      { accountId: self.accountId }, { summonerId: 0 }, { isBot: true }, { isAnonymous: true },
      { unnamed: true }, { nameVisibilityType: 'HIDDEN' }, { privacy: 'PRIVATE' },
    ].map(fields => [[{ ...target, ...fields }], 'hidden']),
  ]) {
    const source = client()
    assert.deepEqual(await source.find(aliases), { state })
    assert.deepEqual(source.calls, [current, [target.gameName, target.tagLine], current])
    assert.deepEqual(source.registered, [])
  }
})

test('两条路径的成功和失败均以登录复核为准，切号后不返回资料或注册', async () => {
  for (const changed of [{}, { ...self, puuid: 'other' }, { ...self, summonerId: 23 }, { ...self, accountId: 88 }]) {
    for (const issue of [null, new LobbyError('denied')]) {
      const source = client({ [detail]: issue ?? target }, changed)
      assert.deepEqual(await source.load(), { state: 'changed' })
      const search = client({}, changed)
      assert.deepEqual(await search.find(issue ?? [target]), { state: 'changed' })
      assert.deepEqual(search.registered, [])
    }
  }
  const source = client({}, self, { ...self, puuid: 'different' })
  assert.deepEqual(await source.load(), { state: 'changed' })
  assert.deepEqual(source.calls, [current])
  const search = client({}, self, { ...self, puuid: 'different' })
  assert.deepEqual(await search.find([target]), { state: 'changed' })
  assert.deepEqual(search.calls, [current])
  const logout = client({}, new LobbyError('missing'))
  assert.deepEqual(await logout.find([target]), { state: 'changed' })
  assert.deepEqual(logout.registered, [])
  const wrong = client({}, self, { ...self, platformId: 'HN1' })
  assert.deepEqual(await wrong.find([target]), { state: 'region' })
  assert.deepEqual(wrong.calls, [current])
})

test('请求和注册异常不能暴露原始资料、凭据或内部标识', async context => {
  const warn = context.mock.method(console, 'warn', () => {})
  const error = new Error('secret-token ' + JSON.stringify(target))
  const denied = new LobbyError('denied', error)
  for (const key of [self.puuid, target.puuid, String(target.accountId)]) {
    const result = await findPlayer(async () => self, selection, riotId, () => key, async () => [target])
    assert.deepEqual(result, { state: 'unavailable' })
  }
  const results = [
    await client({ [detail]: error }).load(), await client().find(error),
    await client().find(denied), await client({}, error).find([target]),
    await findPlayer(async () => self, selection, riotId, () => { throw error }, async () => [target]),
  ]
  assert.deepEqual(results.map(result => result.state), ['unavailable', 'unavailable', 'denied', 'unavailable', 'unavailable'])
  assert.doesNotMatch(JSON.stringify([results, warn.mock.calls.map(call => call.arguments)]),
    /puuid|sample-|private-data|secret-token|测试|accountId|summonerId|67891|98765/)
})
