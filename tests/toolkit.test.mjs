import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { loadBackgrounds, loadInventory, loadReplay } from '../desktop-build/toolkit.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const detail = '/lol-match-history/v1/games/10'
const metadata = '/lol-replays/v1/metadata/10'
const configuration = '/lol-replays/v1/configuration'
const session = '/lol-gameflow/v1/session'
const loot = '/lol-loot/v1/player-loot-map'
const grants = '/lol-rewards/v1/grants?status=PENDING_SELECTION'
const missions = '/lol-missions/v1/missions'
const skinsPath = '/lol-champions/v1/inventories/55/skins-minimal'
const championsPath = '/lol-champions/v1/owned-champions-minimal'
const gameVersion = '16.24.123.456'
const config = {
  gameVersion, minServerVersion: '16.9', isLoggedIn: true, isReplaysEnabled: true,
  isReplaysForMatchHistoryEnabled: true, isPlayingGame: false, isPlayingReplay: false,
  isPatching: false, isInTournament: false,
}
const ready = {
  state: 'ready', gameVersion, clientVersion: gameVersion, downloadProgress: null,
  watchProgress: null, canDownload: false, canWatch: false,
}

function fixture(overrides = {}, after = self, before = self) {
  const match = game()
  const { id, server, matches } = historyFor(history([match]), profile(self))
  const selection = { id, server, match: matches[0] }
  const responses = {
    [detail]: { ...match, gameVersion }, [metadata]: { gameId: 10, state: 'watch' },
    [configuration]: config, [loot]: {}, [grants]: [], [missions]: [], ...overrides,
  }
  const calls = []
  async function read(path) {
    calls.push(path)
    const value = path === current ? (calls.length === 1 ? before : after) : responses[path]
    if (value instanceof Error) throw value
    return value
  }
  return { calls, selection, load: loader => loader(read, selection) }
}

test('只按本局读录像，六种状态只在下载中显示有效百分比', async () => {
  for (const status of ['checking', 'found', 'download', 'downloading', 'watch', 'incompatible']) {
    for (const progress of [0, 17.5, 100, -1, 4294967295, '50', NaN, undefined]) {
      const source = fixture({ [metadata]: {
        state: status, gameId: '10', downloadProgress: progress, watchProgress: 88, path: 'secret',
      } })
      assert.deepEqual(await source.load(loadReplay), {
        ...ready, status, canDownload: status === 'download', canWatch: status === 'watch',
        downloadProgress: status === 'downloading' && [0, 17.5, 100].includes(progress) ? progress : null,
      })
      assert.deepEqual(source.calls, [current, detail, metadata, configuration, current])
    }
  }
})

test('版本不兼容、缺失、关闭或不确定的配置均禁用操作，全局播放不代表本局', async () => {
  for (const settings of [null, new LobbyError('missing'), new LobbyError('badRequest')]) {
    assert.deepEqual(await fixture({ [configuration]: settings }).load(loadReplay),
      { ...ready, clientVersion: null, status: 'watch' })
  }
  for (const [key, value] of Object.entries(config)) {
    for (const disabled of [undefined, typeof value === 'boolean' ? !value : '17.1']) {
      const source = fixture({ [configuration]: { ...config, [key]: disabled } })
      const result = await source.load(loadReplay)
      if (key === 'isLoggedIn' && disabled === false) assert.deepEqual(result, { state: 'changed' })
      else assert.deepEqual(result, {
        ...ready, status: key === 'gameVersion' && disabled ? 'incompatible' : 'watch',
        clientVersion: key === 'gameVersion' ? disabled ?? null : gameVersion,
      })
    }
  }
  assert.deepEqual(await fixture({ [detail]: { ...game(), gameVersion: 'https://private' } }).load(loadReplay),
    { ...ready, gameVersion: null, status: 'watch' })
})

test('只读刷新只显示同局仍在播放的录像，不透传会话或原始观看进度', async () => {
  const playing = { ...config, isPlayingReplay: true }
  const flow = {
    phase: 'WatchInProgress', gameData: { gameId: '10', spectatorKey: 'private' },
    gameClient: { running: true },
  }
  for (const [value, expected] of [
    [flow, { ...ready, status: 'playing' }],
    [{ ...flow, gameData: { gameId: 11 } }, { state: 'invalid' }],
    [{ ...flow, gameData: {} }, { state: 'invalid' }],
    [{ ...flow, platformId: 'NA1' }, { state: 'region' }],
    [{ ...flow, gameData: { gameId: 10, puuid: 'other' } }, { state: 'invalid' }],
    [{ ...flow, gameClient: { running: false } }, { ...ready, status: 'watch' }],
    [{ ...flow, phase: 'WatchStarted' }, { ...ready, status: 'watch' }],
    [{ ...flow, phase: 'InProgress' }, { ...ready, status: 'watch' }],
    [new LobbyError('missing'), { ...ready, status: 'watch' }],
    [new LobbyError('timeout'), { state: 'timeout' }],
    [new LobbyError('denied'), { state: 'denied' }],
  ]) {
    const source = fixture({ [configuration]: playing, [session]: value })
    assert.deepEqual(await source.load(loadReplay), expected)
    assert.deepEqual(source.calls, [current, detail, metadata, configuration, session, current])
  }
  const changed = fixture({ [configuration]: playing, [session]: flow }, { ...self, puuid: 'other' })
  assert.deepEqual(await changed.load(loadReplay), { state: 'changed' })
})

test('播放证据不足时不额外查流程，不信任元数据自报播放中', async () => {
  const playing = { ...config, isPlayingReplay: true }
  for (const override of [
    { [configuration]: config },
    { [configuration]: { ...playing, gameVersion: '16.24.123.457' } },
    { [configuration]: { ...playing, isLoggedIn: undefined } },
    { [configuration]: { ...playing, isPlayingGame: true } },
    { [configuration]: { ...playing, isReplaysEnabled: false } },
    { [metadata]: { gameId: 10, state: 'downloading' } },
    { [metadata]: { gameId: 10, state: 'playing' } },
  ]) {
    const source = fixture({ [configuration]: playing, ...override })
    const result = await source.load(loadReplay)
    assert.notEqual(result.status, 'playing')
    assert.ok(!source.calls.includes(session))
  }
})

test('国服战绩双零账号在本人标识和召唤师号均匹配时不阻断录像', async () => {
  for (const [fields, expected] of [
    [{ accountId: 0, currentAccountId: 0 }, 'ready'],
    [{ accountId: 0, currentAccountId: 0, summonerId: 777 }, 'invalid'],
    [{ accountId: 0, currentAccountId: 0, puuid: 'other' }, 'invalid'],
    [{ accountId: 0, currentAccountId: 0, currentPlatformId: 'NA1' }, 'region'],
    [{ accountId: 30, currentAccountId: 30 }, 'invalid'],
  ]) {
    const sourceGame = game()
    Object.assign(sourceGame.participantIdentities[0].player, fields)
    const source = fixture({ [detail]: { ...sourceGame, gameVersion } })
    const result = await source.load(loadReplay)
    assert.equal(result.state, expected)
    assert.equal(source.calls.filter(path => path === metadata).length, expected === 'ready' ? 1 : 0)
  }
})

test('错局、身份冲突、缺失元数据和非法路径都不触发后续查询', async () => {
  const other = game()
  other.participantIdentities[0].player.accountId++
  const duplicate = game()
  duplicate.participantIdentities.push({ participantId: 6, player: { ...self, puuid: 'other' } })
  const conflict = game()
  conflict.participants[0].puuid = 'other'
  for (const [path, value, state] of [
    [detail, duplicate, 'invalid'], [detail, conflict, 'invalid'],
    [detail, game(11), 'invalid'], [detail, other, 'invalid'], [detail, game(10, 103, 'NA1'), 'region'],
    [metadata, null, 'missing'], [metadata, { state: 'watch' }, 'invalid'],
    [metadata, { gameId: 11, state: 'watch' }, 'invalid'], [metadata, { gameId: 10, state: 'secret' }, 'invalid'],
  ]) {
    const source = fixture({ [path]: value })
    assert.deepEqual(await source.load(loadReplay), { state })
    assert.deepEqual(source.calls, path === detail ? [current, detail, current] : [current, detail, metadata, current])
  }
  const source = fixture()
  source.selection.match.gameId = '../11'
  assert.deepEqual(await source.load(loadReplay), { state: 'invalid' })
  assert.deepEqual(source.calls, [])
})

test('库存只输出正整数和安全标签，待选择奖励按各自层级筛选，不逐件查询', async () => {
  const source = fixture({
    [loot]: {
      first: { localizedName: '宝箱', lootName: 'secret', type: 'CHEST', count: 3,
        redeemableStatus: 'REDEEMABLE', asset: 'https://secret', refId: 'private' },
      second: { lootName: '蓝色精萃', displayCategories: '材料', count: 1, redeemableStatus: 'NOT_REDEEMABLE' },
      third: { localizedName: self.puuid, lootName: '/secret.png', type: 'https://private', count: 2,
        displayCategories: 'Bearer private' },
      fourth: { count: 0 }, fifth: { count: -1 }, sixth: { count: 1.2 }, seventh: { count: '3' },
    },
    [grants]: [{ info: { status: 'PENDING_SELECTION', id: 'secret' } },
      { status: 'PENDING_SELECTION', info: { status: 'FULFILLED' } }],
    [missions]: [{ status: 'SELECT_REWARDS', title: 'private' }, { status: 'SELECT_REWARDS' },
      { status: 'COMPLETED' }],
  })
  assert.deepEqual(await source.load(loadInventory), {
    state: 'ready', items: [
      { name: '宝箱', category: 'CHEST', count: 3, actionable: true },
      { name: '蓝色精萃', category: '材料', count: 1, actionable: false },
      { name: '未命名战利品', category: '未分类', count: 2, actionable: null },
    ], rewards: { grants: 1, missions: 2 },
  })
  assert.deepEqual(source.calls, [current, loot, grants, missions, current])
})

test('空库存、实测零、未支持和身份冲突可区分', async () => {
  for (const [response, expected] of [[[], 0], [null, null], [[{}], null],
    [new LobbyError('missing'), null], [new LobbyError('badRequest'), null]]) {
    assert.deepEqual(await fixture({ [missions]: response }).load(loadInventory),
      { state: 'ready', items: [], rewards: { grants: 0, missions: expected } })
  }
  assert.deepEqual(await fixture({ [loot]: { entry: { count: 1, puuid: 'other' } } }).load(loadInventory),
    { state: 'invalid' })
  assert.deepEqual(await fixture({ [grants]: [{ info: { platformId: 'NA1' } }] }).load(loadInventory),
    { state: 'region' })
  assert.deepEqual(await fixture({ [grants]: [{ info: { granteeId: 'other' } }] }).load(loadInventory),
    { state: 'invalid' })
})

test('录像版本仅比较明确的数字段，不补全未知版本，不使用非配置字段', async () => {
  for (const [client, minimum, canWatch] of [
    [gameVersion, '16.24.123.456', true], [gameVersion, '16.24.123.457', false],
    [gameVersion, '16.024', false], [gameVersion, '16.24-beta', false],
    [gameVersion, null, false], ['16.24.123.457', '16.24', false], ['16.24', '16.9', false],
  ]) {
    const source = fixture({ [configuration]: { ...config, gameVersion: client, minServerVersion: minimum } })
    assert.deepEqual(await source.load(loadReplay), { ...ready, status: 'watch', clientVersion: client, canWatch })
  }
  const source = fixture({ [configuration]: { ...config, gameVersion: 'private', clientVersion: gameVersion } })
  assert.deepEqual(await source.load(loadReplay), { ...ready, status: 'watch', clientVersion: null })
})

const rental = { rented: false, endDate: 0, purchaseDate: 0, winCountRemaining: 0 }
const ownership = { owned: true, loyaltyReward: false, xboxGPReward: false, rental }
const champion = {
  id: 103, name: '阿狸', ownership, freeToPlay: false, active: true, isVisibleInClient: true,
  baseSplashPath: '/private/base.png', purchased: 1700000000000,
}
const skin = {
  id: 103001, championId: 103, name: '高丽风情 阿狸', ownership, isBase: false,
  disabled: false, stillObtainable: false, splashPath: 'https://private', tilePath: '/private.png',
  relatedPrimeContentId: 'internal-id', sessionId: 'private-id', ...self,
}
const base = { ...skin, id: 103000, isBase: true, name: 'default' }
const ownedSkin = { skinId: skin.id, championId: 103, name: skin.name }

test('本人永久库存返回原画和皮肤，不回传身份、路径、授权或会话字段', async () => {
  const source = fixture({ [skinsPath]: [base, skin], [championsPath]: [champion] })
  source.selection.summonerId = 123
  assert.deepEqual(await source.load(loadBackgrounds), { state: 'ready', skins: [
    { skinId: base.id, championId: champion.id, name: champion.name }, ownedSkin,
  ] })
  assert.deepEqual(source.calls, [current, skinsPath, championsPath, current])
})

test('独立皮肤剔除非永久、禁用、炫彩、归属不明和敏感标签，不逐件查询', async () => {
  const excluded = [
    { ownership: { ...ownership, owned: false } }, { ownership: undefined },
    { ownership: { ...ownership, rental: { ...rental, rented: true } } },
    { ownership: { ...ownership, rental: { ...rental, endDate: 1893456000000 } } },
    { ownership: { owned: true } }, { ownership: { ...ownership, loyaltyReward: true } },
    { ownership: { ...ownership, xboxGPReward: true } }, { disabled: true }, { freeToPlay: true },
    { chromaPath: '/chroma.png' }, { isChroma: true }, { championId: 0 }, { isBase: undefined },
    { name: self.puuid }, { name: 'https://private' }, { name: 'private-id' }, { name: 'internal-id' },
    { name: '编号 55' }, { name: 'Bearer private' },
  ].map((fields, index) => ({ ...skin, id: skin.id + index + 1, ...fields }))
  const source = fixture({ [skinsPath]: [skin, ...excluded] })
  assert.deepEqual(await source.load(loadBackgrounds), { state: 'ready', skins: [ownedSkin] })
  assert.deepEqual(source.calls, [current, skinsPath, current])
})

test('原画额外核对英雄，限免、租赁、临时授权、不可用或未拥有均不列入', async () => {
  for (const fields of [
    { id: 7 }, { active: false }, { isVisibleInClient: false }, { freeToPlay: true },
    { ownership: { ...ownership, owned: false } }, { ownership: { ...ownership, xboxGPReward: true } },
    { ownership: { ...ownership, rental: { ...rental, rented: true } } },
  ]) {
    const source = fixture({ [skinsPath]: [base, skin], [championsPath]: [{ ...champion, ...fields }] })
    assert.deepEqual(await source.load(loadBackgrounds), { state: 'ready', skins: [ownedSkin] })
  }
})

test('合法空库存与无资格证据、接口不支持、拒绝、跨区和切号严格区分', async context => {
  const warning = context.mock.method(console, 'warn', () => {})
  const empty = fixture({ [skinsPath]: [] })
  assert.deepEqual(await empty.load(loadBackgrounds), { state: 'ready', skins: [] })
  assert.deepEqual(empty.calls, [current, skinsPath, current])
  for (const [path, value, state] of [
    [skinsPath, [{ id: 103001, championId: 103, name: '通用目录' }], 'invalid'],
    [skinsPath, [skin, skin], 'invalid'], [skinsPath, [{ ...skin, summonerId: 123 }], 'invalid'],
    [skinsPath, [{ ...skin, platformId: 'NA1' }], 'region'], [skinsPath, new LobbyError('missing'), 'unsupported'],
    [skinsPath, new LobbyError('denied'), 'denied'], [championsPath, new LobbyError('denied'), 'denied'],
    [championsPath, new LobbyError('badRequest'), 'unsupported'], [championsPath, [{}], 'invalid'],
    [championsPath, new Error('private ' + skinsPath), 'unavailable'],
    [championsPath, [{ ...champion, ownership: { ...ownership, puuid: 'other' } }], 'invalid'],
  ]) {
    const responses = { [skinsPath]: [base, skin], [path]: value }
    const source = fixture(responses)
    assert.deepEqual(await source.load(loadBackgrounds), { state })
    assert.deepEqual(source.calls, path === skinsPath ? [current, skinsPath, current]
      : [current, skinsPath, championsPath, current])
    const changed = fixture(responses, { ...self, summonerId: 123 })
    assert.deepEqual(await changed.load(loadBackgrounds), { state: 'changed' })
  }
  const changed = fixture({ [skinsPath]: [skin] }, { ...self, puuid: 'other' })
  assert.deepEqual(await changed.load(loadBackgrounds), { state: 'changed' })
  assert.doesNotMatch(JSON.stringify(warning.mock.calls.map(call => call.arguments)), /private|55|inventories/)
})

test('缺少合法本人编号时禁止构造库存请求，当前背景和通用目录均不证明资格', async () => {
  const player = { ...self, backgroundSkinId: 103001, skins: [{ id: 103001, ownership: { owned: true } }] }
  for (const [summonerId, state] of [[undefined, 'unsupported'], ['18446744073709551616', 'invalid'],
    ['../55', 'changed'], ['055', 'changed'], [0, 'changed'], [Number.MAX_SAFE_INTEGER + 1, 'changed']]) {
    const invalid = { ...player, summonerId }
    const source = fixture({}, invalid, invalid)
    assert.deepEqual(await source.load(loadBackgrounds), { state })
    assert.deepEqual(source.calls, state === 'changed' ? [current] : [current, current])
  }
})

test('所有入口拒绝旧登录人、区服冲突和未授权，异常也复核登录人且只返回状态', async context => {
  const warning = context.mock.method(console, 'warn', () => {})
  for (const loader of [loadReplay, loadInventory, loadBackgrounds]) {
    for (const [player, state] of [[{ ...self, puuid: 'other' }, 'changed'], [{ ...self, region: 'NA1' }, 'region'],
      [new LobbyError('denied', 'private'), 'denied'], [new LobbyError('missing'), 'changed']]) {
      const source = fixture({}, self, player)
      assert.deepEqual(await source.load(loader), { state })
      assert.deepEqual(source.calls, [current])
      assert.deepEqual(await fixture({}, player).load(loader), { state })
    }
  }
  for (const [issue, state] of [['denied', 'denied'], ['limited', 'limited'], ['timeout', 'timeout'],
    ['badRequest', 'unsupported'], ['missing', 'missing'], ['offline', 'unavailable']]) {
    const error = new LobbyError(issue, 'https://private')
    assert.deepEqual(await fixture({ [metadata]: error }).load(loadReplay), { state })
    const source = fixture({ [metadata]: error }, { ...self, summonerId: 999 })
    assert.deepEqual(await source.load(loadReplay), { state: 'changed' })
    assert.deepEqual(source.calls, [current, detail, metadata, current])
  }
  const denied = fixture({ [grants]: new LobbyError('denied') })
  assert.deepEqual(await denied.load(loadInventory), { state: 'denied' })
  assert.deepEqual(denied.calls, [current, loot, grants, current])
  const error = new Error('https://private/secret-token/' + JSON.stringify(self))
  const source = fixture({ [missions]: error })
  assert.deepEqual(await source.load(loadInventory), { state: 'unavailable' })
  assert.deepEqual(source.calls, [current, loot, grants, missions, current])
  assert.doesNotMatch(JSON.stringify(warning.mock.calls.map(call => call.arguments)), /private|secret|sample-self/)
})

test('查询中途改选对局时丢弃原局的元数据', async () => {
  const { selection } = fixture()
  const calls = []
  const result = await loadReplay(async path => {
    calls.push(path)
    if (path === current) return self
    if (path === detail) return { ...game(), gameVersion }
    if (path === metadata) {
      selection.match.gameId = '11'
      return { state: 'watch', gameId: 10 }
    }
    return config
  }, selection)
  assert.deepEqual(result, { state: 'changed' })
  assert.deepEqual(calls, [current, detail, metadata, configuration, current])
})
