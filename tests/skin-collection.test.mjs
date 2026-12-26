import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { SkinCollectionSession } from '../desktop-build/skin-collection.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const skinsPath = '/lol-champions/v1/inventories/55/skins-minimal'
const catalogPath = '/lol-game-data/assets/v1/skins.json'
const championsPath = '/lol-game-data/assets/v1/champion-summary.json'
const masteryPath = '/lol-champion-mastery/v1/local-player/champion-mastery'

const owned = { owned: true, rental: { rented: false } }
const inventory = [
  { id: 103000, championId: 103, name: '九尾妖狐', isBase: true, disabled: false, ownership: owned },
  { id: 103001, championId: 103, name: 'K/DA 阿狸', isBase: false, disabled: false, stillObtainable: true,
    ownership: owned, puuid: self.puuid, splashPath: '/private.jpg', lootId: 'loot-secret' },
  { id: 103002, championId: 103, name: '至臻 K/DA 阿狸', isBase: false, disabled: false, stillObtainable: false,
    ownership: { owned: false, rental: { rented: false } } },
  { id: 157003, championId: 157, name: '灵魂莲华 亚索', isBase: false, disabled: false, stillObtainable: true,
    ownership: { owned: true, rental: { rented: true } } },
  { id: 157004, championId: 157, name: self.puuid, isBase: false, disabled: false, ownership: owned },
  { id: 60001301, championId: 60001, name: '经典 安妮', isBase: false, disabled: false, ownership: owned },
]
const catalog = {
  103001: { id: 103001, name: 'K/DA 阿狸', rarity: 'kEpic', isLegacy: true, isBase: false, contentId: 'cid-1' },
  103002: { id: 103002, name: '至臻 K/DA 阿狸', rarity: 'kMythic', isLegacy: false, isBase: false },
  157003: { id: 157003, name: '灵魂莲华 亚索', rarity: 'kLegendary', isLegacy: false, isBase: false },
}
const champions = [
  { id: -1, name: '无', description: '' },
  { id: 103, name: '九尾妖狐', description: '阿狸' },
  { id: 157, name: '疾风剑豪', description: '亚索' },
]
const mastery = [
  { championId: 103, championLevel: 7, championPoints: 123456, lastPlayTime: 1700000000000, puuid: self.puuid },
  { championId: 157, championLevel: 3, championPoints: 4000, lastPlayTime: 0, puuid: self.puuid },
]

function setup(overrides = {}, recent) {
  const { id, server, matches } = historyFor(history([game()]), profile(self))
  const selection = { id, server, match: matches[0], connection: {} }
  const responses = {
    [skinsPath]: inventory,
    [catalogPath]: catalog,
    [championsPath]: champions,
    [masteryPath]: mastery,
    ...overrides,
  }
  const calls = []
  const state = { owner: self }
  async function read(path) {
    calls.push(path)
    if (path === current) return state.owner
    const value = typeof responses[path] === 'function' ? responses[path]() : responses[path]
    if (value instanceof Error) throw value
    return value
  }
  const session = new SkinCollectionSession(recent)
  return { calls, selection, state, session, read, responses }
}

test('皮肤藏品只返回白名单字段，不含身份、路径、lootId 或原始载荷', async () => {
  const source = setup({}, () => [
    { championId: 103, win: true },
    { championId: 103, win: false },
    { championId: 103, win: true, remake: true },
    { championId: 157, win: false },
  ])
  const result = await source.session.load(source.read, source.selection)
  assert.equal(result.state, 'ready')
  assert.deepEqual(result.skins, [
    { skinId: 103001, championId: 103, name: 'K/DA 阿狸', owned: true, rarity: 'epic', legacy: true, prestige: false, obtainable: true },
    { skinId: 103002, championId: 103, name: '至臻 K/DA 阿狸', owned: false, rarity: 'mythic', legacy: false, prestige: true, obtainable: false },
    { skinId: 157003, championId: 157, name: '灵魂莲华 亚索', owned: false, rarity: 'legendary', legacy: false, prestige: false, obtainable: true },
  ])
  assert.deepEqual(result.champions, [
    { championId: 103, name: '阿狸', masteryLevel: 7, masteryPoints: 123456, lastPlayTime: 1700000000000, recentGames: 2, recentWins: 1 },
    { championId: 157, name: '亚索', masteryLevel: 3, masteryPoints: 4000, lastPlayTime: null, recentGames: 1, recentWins: 0 },
  ])
  assert.deepEqual(result.recent, { state: 'ready', games: 3 })
  assert.equal(result.mastery, 'ready')
  assert.equal(result.catalog, 'ready')
  const text = JSON.stringify(result)
  for (const secret of [self.puuid, 'loot-secret', 'private', 'cid-1', 'summonerId', '55', 'splashPath', 'ownership'])
    assert.ok(!text.includes(secret), secret)
  assert.ok(source.calls.every((path) => !path.includes(self.puuid)))
})

test('缓存按账号、区服和连接隔离，刷新可绕过缓存', async () => {
  const source = setup()
  await source.session.load(source.read, source.selection)
  const first = source.calls.length
  await source.session.load(source.read, source.selection)
  assert.deepEqual(source.calls.slice(first), [current])
  await source.session.load(source.read, source.selection, true)
  assert.ok(source.calls.slice(first + 1).includes(skinsPath))

  const otherServer = { ...source.selection, server: 'HN1' }
  const before = source.calls.length
  const region = await source.session.load(source.read, otherServer)
  // The account digest binds the server, so a different server never reuses the cache.
  assert.notEqual(region.state, 'ready')
  assert.ok(['changed', 'region'].includes(region.state))
  void before

  const otherConnection = { ...source.selection, connection: {} }
  const mark = source.calls.length
  await source.session.load(source.read, otherConnection)
  assert.ok(source.calls.slice(mark).includes(skinsPath))

  const otherAccount = { ...source.selection, id: 'b'.repeat(64) }
  assert.equal((await source.session.load(source.read, otherAccount)).state, 'changed')
})

test('缓存命中后账号已切换时不返回旧账号藏品', async () => {
  const source = setup()
  await source.session.load(source.read, source.selection)
  source.state.owner = { ...self, puuid: 'second-owner' }
  assert.deepEqual(await source.session.load(source.read, source.selection), { state: 'changed' })
})

test('失败结果不进入缓存，下次读取会重试', async (context) => {
  context.mock.method(console, 'warn', () => {})
  let fail = true
  const source = setup({
    [skinsPath]: () => {
      if (fail) throw new LobbyError('timeout', 'private')
      return inventory
    },
  })
  assert.deepEqual(await source.session.load(source.read, source.selection), { state: 'timeout' })
  fail = false
  const retry = await source.session.load(source.read, source.selection)
  assert.equal(retry.state, 'ready')
})

test('熟练度、稀有度目录或本地战绩不可用时仍返回藏品并标记未知', async () => {
  const source = setup({
    [masteryPath]: new LobbyError('denied'),
    [catalogPath]: null,
  }, () => {
    throw new Error('db')
  })
  const result = await source.session.load(source.read, source.selection)
  assert.equal(result.state, 'ready')
  assert.equal(result.mastery, 'unavailable')
  assert.equal(result.catalog, 'unavailable')
  assert.deepEqual(result.recent, { state: 'unavailable' })
  assert.equal(result.skins.length, 3)
  assert.ok(result.skins.every((skin) => skin.rarity === 'unknown' && skin.legacy === null))
  assert.ok(result.champions.every((champion) => champion.masteryLevel === null && champion.recentGames === null))
})

test('关闭会话后清空缓存', async () => {
  const source = setup()
  await source.session.load(source.read, source.selection)
  source.session.clear()
  const mark = source.calls.length
  await source.session.load(source.read, source.selection)
  assert.ok(source.calls.slice(mark).includes(skinsPath))
})
