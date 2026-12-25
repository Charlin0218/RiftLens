import assert from 'node:assert/strict'
import test from 'node:test'

import { loadFriendLastGame, loadFriends } from '../desktop-build/friend-tools.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const list = '/lol-chat/v1/friends'
const last = '/lol-match-history/v1/products/lol/TargetPuuid/matches?begIndex=0&endIndex=0'
const { server, id, matches } = historyFor(history([game()]), profile(self))
const friend = {
  puuid: 'TargetPuuid', accountId: 12345, summonerId: 98765, platformId: 'hn10',
  gameName: '测试 玩家', groupName: '周末开黑', availability: 'chat', privacy: 'PUBLIC',
}
const empty = { playerKey: null, name: null, group: null, availability: null }
const visible = { playerKey: 'opaque-key', name: '测试 玩家', group: '周末开黑', availability: 'chat' }

function client(response, after = self, before = self) {
  const calls = []
  const selection = { server, id, match: matches[0] }
  async function read(...args) {
    assert.equal(args.length, 1)
    calls.push(args[0])
    const value = args[0] === current ? (calls.length === 1 ? before : after) : response
    if (value instanceof Error) throw value
    return value
  }
  function register(player) {
    calls.push(['register', player])
    return visible.playerKey
  }
  return {
    calls, selection, friends: (save = register) => loadFriends(read, selection, save),
    last: (target = profile(friend)) => loadFriendLastGame(read, selection, target),
  }
}

function match() {
  const record = game(8765432, 157)
  record.participantIdentities.unshift({ participantId: 3, player: { ...friend } })
  record.participants.push({ participantId: 3, championId: 99,
    stats: { participantId: 3, kills: 0, deaths: 1, assists: 2, win: false } })
  return record
}

function page(record = match()) {
  return { accountId: friend.accountId, platformId: server, games: { games: [record] } }
}

test('好友只读一次，复核后仅注册规范身份，不读备注、原始状态或额外详情', async () => {
  const entry = { ...friend }
  for (const key of ['note', 'lol', 'statusMessage', 'summary', 'lastSeenOnlineTimestamp'])
    Object.defineProperty(entry, key, { enumerable: true, get() { throw new Error('不得读取') } })
  const source = client([entry])
  assert.deepEqual(await source.friends(), { state: 'ready', friends: [visible] })
  assert.deepEqual(source.calls, [current, list, current, ['register', profile(friend)]])
  assert.deepEqual(await client([]).friends(), { state: 'ready', friends: [] })
  assert.deepEqual(await client({ friends: [entry] }).friends(), { state: 'format' })
})

test('匿名、占位标识、跨区和身份冲突不注册，也不按昵称回查', async () => {
  for (const fields of [
    { isHidden: true }, { isAnonymous: true }, { nameVisibilityType: 'HIDDEN' }, { isBot: true },
    { denied: true }, { privacy: 'PRIVATE' }, { privacy: 'UNKNOWN' }, { unnamed: true }, { isPublic: false },
    { region: 'NA1' }, { currentPlatformId: 'HN1' }, { platformId: undefined }, { platformId: '' },
    { accountId: self.accountId }, { summonerId: self.summonerId }, { currentAccountId: 1 },
    { summonerId: 0 }, { accountId: '' }, { puuid: self.puuid },
    ...[null, undefined, '', ' ', '000-000', '___', '-1', 'anonymous', 'UNKNOWN', 'current-summoner', '../x']
      .map(puuid => ({ puuid })),
  ]) {
    const source = client([{ ...friend, ...fields }])
    assert.deepEqual(await source.friends(), { state: 'ready', friends: [empty] })
    assert.deepEqual(source.calls, [current, list, current])
  }
  for (const second of [friend, { ...friend, privacy: 'PRIVATE' }, { puuid: 'other', accountId: 12345 },
    { puuid: 'other', summonerId: '98765' }, { ...friend, accountId: 43, summonerId: 12 }]) {
    const source = client([friend, second])
    assert.deepEqual(await source.friends(), { state: 'ready', friends: [empty, empty] })
    assert.deepEqual(source.calls, [current, list, current])
  }
})

test('昵称、分组和状态严格过滤，缺失时不推断在线状态', async () => {
  for (const value of [undefined, ' ', '前TargetPuuid后', '组12345', '98765', self.puuid, 'ChatHandle',
    'https://url', 'C:\\folder', '../user', 'token abc', '{"raw":1}', 'a'.repeat(65), { raw: 1 }]) {
    const source = client([{ ...friend, id: 'ChatHandle', gameName: value, groupName: value, availability: value }])
    assert.deepEqual(await source.friends(), { state: 'ready', friends: [{ ...empty, playerKey: visible.playerKey }] })
  }
  for (const availability of ['mobile', 'dnd', 'away', 'offline', 'online', 'spectating']) {
    const entry = { ...friend, gameName: '', name: '旧昵称', groupName: '', displayGroupName: '队友', availability }
    assert.deepEqual((await client([entry]).friends()).friends, [{ ...visible, name: '旧昵称', group: '队友', availability }])
  }
})

test('国服好友历史忽略双零账号占位，召唤师号或实际账号冲突仍拒绝', async () => {
  for (const [fields, expected] of [
    [{ accountId: 0, currentAccountId: 0 }, 'ready'],
    [{ accountId: 0, currentAccountId: 0, summonerId: 66 }, 'hidden'],
    [{ accountId: 0, currentAccountId: 0, puuid: 'other' }, 'hidden'],
    [{ accountId: 0, currentAccountId: 0, currentPlatformId: 'NA1' }, 'region'],
    [{ accountId: 66, currentAccountId: 66 }, 'hidden'],
  ]) {
    const record = match()
    Object.assign(record.participantIdentities[0].player, fields)
    const result = await client(page(record)).last()
    assert.equal(result.state, expected)
  }
})

test('仅手动查询目录中选中的目标，按唯一参与者编号对应乱序战绩，保留零和负场', async () => {
  const directory = new PlayerDirectory()
  const { friends } = await client([friend]).friends(directory.register)
  const key = friends[0].playerKey
  const target = directory.resolve(key, new Set([key]))
  assert.deepEqual(target, profile(friend))
  const record = match()
  const source = client(page(record))
  assert.deepEqual(await source.last(target), {
    state: 'ready', lastGame: { creation: record.gameCreation, duration: 1250, queueId: 420, championId: 99,
      kills: 0, deaths: 1, assists: 2, win: false },
  })
  assert.deepEqual(source.calls, [current, last, current])
  directory.close()
})

test('展示值缺失或非法留空，空页、畸形和缺失的首局不回退到其他对局', async () => {
  const record = { ...match(), gameCreation: -1, gameDuration: '60', queueId: 0,
    participants: [{ participantId: 3, stats: { kills: -1, deaths: 0.5, win: 'false' } }] }
  assert.deepEqual(await client(page(record)).last(), { state: 'ready',
    lastGame: { creation: null, duration: null, queueId: 0, championId: null,
      kills: null, deaths: null, assists: null, win: null } })
  for (const [response, state] of [[{}, 'format'], [history([]), 'missing'], [page(null), 'format'],
    [history([game(), match()]), 'hidden']]) {
    const source = client({ ...response, accountId: friend.accountId })
    assert.deepEqual(await source.last(), { state })
    assert.deepEqual(source.calls, [current, last, current])
  }
})

test('身份、区服、隐私和编号任一证据冲突都拒绝单局', async () => {
  for (const [fields, state] of [[{ privacy: 'PRIVATE' }, 'hidden'], [{ gameIndexBegin: 1 }, 'invalid'],
    [{ region: 'HN1' }, 'region'], [{ accountId: 777 }, 'hidden']]) {
    const source = client({ ...page(), games: { games: [match()], ...fields } })
    assert.deepEqual(await source.last(), { state })
    assert.deepEqual(source.calls, [current, last, current])
  }
  for (const [edit, state] of [
    [record => { record.platformId = 'NA1' }, 'region'],
    [record => { record.participantIdentities[0].player.region = 'HN1' }, 'region'],
    [record => { record.participantIdentities[0].player.privacy = 'PRIVATE' }, 'hidden'],
    [record => { record.participantIdentities[0].player.isAnonymous = true }, 'hidden'],
    [record => { delete record.participantIdentities[0].player.puuid }, 'hidden'],
    [record => { record.participantIdentities[0].player.summonerId = 61 }, 'hidden'],
    [record => { record.participantIdentities.push(record.participantIdentities[0]) }, 'hidden'],
    [record => { record.participantIdentities[1].participantId = 3 }, 'invalid'],
    [record => { record.participantIdentities[1].participantId = '3' }, 'invalid'],
    [record => { record.participantIdentities[1].player = { accountId: friend.accountId } }, 'invalid'],
    [record => { record.participants.pop() }, 'invalid'],
    [record => { record.participants.push(record.participants[1]) }, 'invalid'],
    [record => { record.participants[1].puuid = 'other' }, 'hidden'],
    [record => { record.participants[1].player = { puuid: 'other' } }, 'hidden'],
    [record => { record.participants[0].stats.participantId = 3 }, 'invalid'],
    [record => { record.participants[1].stats.participantId = 5 }, 'invalid'],
  ]) {
    const record = match()
    edit(record)
    assert.deepEqual(await client(page(record)).last(), { state })
  }
  for (const fields of [{ puuid: 'anonymous' }, { puuid: '../bad' }, { account: '0' }, { isHidden: true }]) {
    const source = client(page())
    assert.deepEqual(await source.last({ ...profile(friend), ...fields }), { state: 'hidden' })
    assert.deepEqual(source.calls, [])
  }
})

test('请求期间切换选择的账号或区服时，丢弃结果，复核失败也不注册', async () => {
  for (const [method, path, response] of [['friends', list, [friend]], ['last', last, page()]]) {
    for (const field of ['id', 'server']) {
      const source = client(response)
      const pending = source[method]()
      await Promise.resolve()
      assert.deepEqual(source.calls, [current, path])
      source.selection[field] = 'changed'
      assert.deepEqual(await pending, { state: 'changed' })
      assert.deepEqual(source.calls, [current, path, current])
    }
    const wrongRegion = client(response, self, { ...self, platformId: 'HN2' })
    assert.deepEqual(await wrongRegion[method](), { state: 'region' })
    assert.deepEqual(wrongRegion.calls, [current])
  }
})

test('两条路径在成功、拒绝、限流和异常后都复核账号，切号优先且无注册副作用', async context => {
  const warn = context.mock.method(console, 'warn', () => {})
  const error = new Error('https://private/TargetPuuid secret-token')
  for (const [method, path, success] of [['friends', list, [friend]], ['last', last, page()]]) {
    for (const [issue, state] of [['denied', 'denied'], ['limited', 'limited'], ['timeout', 'timeout'],
      ['badRequest', 'unsupported'], ['missing', 'missing'], [null, 'unavailable']]) {
      const response = issue ? new LobbyError(issue, error) : error
      const source = client(response)
      assert.deepEqual(await source[method](), { state })
      assert.deepEqual(source.calls, [current, path, current])
      for (const after of [{ ...self, puuid: 'changed' }, { ...self, accountId: 98 }, new LobbyError('missing')]) {
        const switched = client(response, after)
        assert.deepEqual(await switched[method](), { state: 'changed' })
        assert.deepEqual(switched.calls, [current, path, current])
      }
    }
    for (const [after, state] of [[{}, 'changed'], [{ ...self, summonerId: 91 }, 'changed'],
      [{ ...self, region: 'NA1' }, 'region'], [error, 'unavailable']]) {
      const source = client(success, after)
      assert.deepEqual(await source[method](), { state })
      assert.deepEqual(source.calls, [current, path, current])
    }
    const source = client(success, self, { ...self, puuid: 'other' })
    assert.deepEqual(await source[method](), { state: 'changed' })
    assert.deepEqual(source.calls, [current])
  }
  for (const key of [self.puuid, friend.puuid, '12345', 'https://url', null, error])
    assert.deepEqual(await client([friend]).friends(() => {
      if (key instanceof Error) throw key
      return key
    }), { state: 'unavailable' })
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /TargetPuuid|https|secret-token/)
})

test('好友最后一局的中止或重开优先于胜负，缺失的胜负不补成失败', async () => {
  const remade = match()
  remade.participants[1].stats.gameEndedInEarlySurrender = true
  assert.equal((await client(page(remade)).last()).lastGame.remake, true)
  const aborted = match()
  aborted.endOfGameResult = 'Abort_Unexpected'
  delete aborted.participants[1].stats.win
  const result = await client(page(aborted)).last()
  assert.equal(result.lastGame.abort, true)
  assert.equal(result.lastGame.win, null)
  assert.doesNotMatch(JSON.stringify(result), /Abort_Unexpected/)
})
