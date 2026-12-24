import assert from 'node:assert/strict'
import test from 'node:test'

import { loadChampionInfo } from '../desktop-build/champion-info.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const detail = '/lol-game-data/assets/v1/champions/103.json'
const sequence = [current, detail, current]
const { id, server, matches } = historyFor(history([game(10, 22)]), profile(self))
const selection = { id, server, match: matches[0] }
const champion = { id: 103, name: '样例英雄' }
const minimal = {
  state: 'ready', championId: 103, name: '样例英雄', title: null, description: null,
  roles: [], passive: null, spells: [], skins: [],
}

function client(response, before = self, after = self) {
  const calls = []
  const selected = { ...selection }
  async function read(path) {
    calls.push(path)
    const value = path === current ? (calls.length === 1 ? before : after) : response
    if (value instanceof Error) throw value
    return typeof value === 'function' ? value(selected) : value
  }
  return { calls, load: championId => loadChampionInfo(read, selected, championId) }
}

test('固定目录只取指定英雄，清理标签，忽略资产状态、图标与动态描述', async () => {
  const source = client({
    ...champion, title: '<b>称号</b>', shortBio: '第一行<br/>第二行&nbsp;&amp; 第三行',
    alias: 'private', squarePortraitPath: '/private', roles: ['mage', 'assassin', 'mage'],
    passive: { name: '<i>被动</i>', description: '恢复<healing>生命</healing>。' },
    spells: [
      { spellKey: 'q', name: '技能一', description: '<magicDamage>魔法</magicDamage>伤害' },
      { spellKey: 'R', name: '技能四', dynamicDescription: 'private', abilityIconPath: '/private' },
    ],
    skins: [
      { id: 103000, name: '原画', isBase: true, owned: false },
      { id: 103002, name: '另一款', ownership: { owned: true }, splashPath: '/private' },
    ],
  }, { ...self, platformId: 'hn10' })
  assert.deepEqual(await source.load(103), {
    ...minimal, title: '称号', description: '第一行 第二行 & 第三行', roles: ['mage', 'assassin'],
    passive: { name: '被动', description: '恢复生命。' },
    spells: [
      { slot: 'Q', name: '技能一', description: '魔法伤害' },
      { slot: 'R', name: '技能四', description: null },
    ],
    skins: [{ skinId: 103000, name: '原画' }, { skinId: 103002, name: '另一款' }],
  })
  assert.deepEqual(source.calls, sequence)
})

test('英雄编号来自参数，名称中合法的斜线不按路径丢弃', async () => {
  const source = client({ ...champion, id: 1, skins: [{ id: 1001, name: 'K/DA 样例' }] })
  assert.deepEqual(await source.load(1), {
    ...minimal, championId: 1, skins: [{ skinId: 1001, name: 'K/DA 样例' }],
  })
  assert.deepEqual(source.calls, [current, '/lol-game-data/assets/v1/champions/1.json', current])
})

test('只接受范围内的数字整数，非法输入不会读取账号或英雄', async () => {
  const source = client(champion)
  for (const input of [null, undefined, true, '103', '../103', '1?next=2', [], {}, 103n,
    { valueOf: () => 103 }, 0, -1, 1.5, NaN, Infinity, 100001, Number.MAX_SAFE_INTEGER])
    assert.deepEqual(await source.load(input), { state: 'invalid' })
  assert.deepEqual(source.calls, [])
})

test('缺失、结构畸形、英雄归属冲突及跨区均不返回资料', async () => {
  for (const [value, state] of [
    [null, 'missing'], [undefined, 'missing'], [[], 'format'], [{ data: champion }, 'format'],
    [{ ...champion, id: '103' }, 'format'], [{ ...champion, name: '<b> </b>' }, 'format'],
    [{ ...champion, id: 22 }, 'invalid'], [{ ...champion, championId: 22 }, 'invalid'],
    [{ ...champion, region: 'NA1' }, 'region'], [{ ...champion, skins: Array(1001) }, 'format'],
  ]) {
    const source = client(value)
    assert.deepEqual(await source.load(103), { state })
    assert.deepEqual(source.calls, sequence)
  }
})

test('可选字段缺失或畸形时不推测传记、技能槽位、名称或皮肤', async () => {
  assert.deepEqual(await client(champion).load(103), minimal)
  assert.deepEqual(await client({
    ...champion, description: '无关字段', title: {}, roles: [null, 6, 'mid'], passive: [],
    spells: [null, { name: '无槽位' }, { spellKey: 'W' }, { spellKey: 'P', name: '其他' },
      { spellKey: 'E', name: '错英雄', championId: 1 }],
    skins: [null, { id: 103000 }, { id: '103001', name: '字符串' }, { id: 22001, name: '错英雄' },
      { id: 103002, championId: 22, name: '冲突' }, { id: 103000.1, name: '小数' }],
  }).load(103), minimal)
})

test('文本字段拒绝链接、账号、凭据及原始内容，删除脚本和标签属性', async () => {
  const source = client({
    ...champion, puuid: 'private-id', title: 'https://example.invalid/path', token: 'private-value',
    shortBio: '<script>private</script><a href="https://example.invalid">正文</a>',
    roles: ['private-id', 'https://example.invalid'], passive: { name: self.puuid },
    spells: [
      { spellKey: 'Q', name: '安全', description: 'private-value' },
      { spellKey: 'W', name: 'private-id' }, { spellKey: 'E', name: '账号 ' + self.accountId },
      { spellKey: 'R', name: '本人' + self.summonerId },
    ],
    skins: [{ id: 103001, name: 'Bearer private' }, { id: 103002, name: '//example.invalid' }],
  })
  assert.deepEqual(await source.load(103), {
    ...minimal, description: '正文', spells: [{ slot: 'Q', name: '安全', description: null }],
  })
  for (const name of [self.puuid, id, 'https://example.invalid', '名称#001', '<broken',
    '/private/path', '地址 127.0.0.1:8888', 'Basic private', 'mailto:private'])
    assert.deepEqual(await client({ ...champion, name }).load(103), { state: 'format' })
})

test('登录人已变、身份无效或不同区时停止，资料请求不会发出', async () => {
  for (const [before, state] of [
    [null, 'changed'], [{ ...self, puuid: 'other' }, 'changed'], [{ ...self, accountId: 0 }, 'changed'],
    [{ ...self, region: 'NA1' }, 'region'], [new LobbyError('missing'), 'changed'],
    [new LobbyError('timeout'), 'timeout'],
  ]) {
    const source = client(champion, before)
    assert.deepEqual(await source.load(103), { state })
    assert.deepEqual(source.calls, [current])
  }
})

test('无论成功或失败均复核，切号优先，无法复核时丢弃资料', async () => {
  for (const response of [champion, null, { id: 9 }, new LobbyError('denied')]) {
    for (const [after, state] of [
      [{ ...self, puuid: 'other', region: 'NA1' }, 'changed'], [{ ...self, accountId: 9 }, 'changed'],
      [{ ...self, summonerId: 9 }, 'changed'], [new LobbyError('missing'), 'changed'],
      [{ ...self, currentPlatformId: 'NA1' }, 'region'], [new LobbyError('limited'), 'limited'],
    ]) {
      const source = client(response, self, after)
      assert.deepEqual(await source.load(103), { state })
      assert.deepEqual(source.calls, sequence)
    }
  }
  for (const key of ['id', 'server']) {
    const source = client(selected => {
      selected[key] = 'other'
      throw new LobbyError('timeout')
    })
    assert.deepEqual(await source.load(103), { state: 'changed' })
    assert.deepEqual(source.calls, sequence)
  }
})

test('沿用资料错误状态，异常内容不写入日志或结果', async context => {
  const warn = context.mock.method(console, 'warn', () => {})
  const error = new Error('private https://example.invalid')
  for (const [issue, state] of [
    ['missing', 'missing'], ['badRequest', 'unsupported'], ['limited', 'limited'],
    ['denied', 'denied'], ['timeout', 'timeout'], ['unreachable', 'unavailable'], [null, 'unavailable'],
  ]) {
    const source = client(issue ? new LobbyError(issue, error) : error)
    assert.deepEqual(await source.load(103), { state })
    assert.deepEqual(source.calls, sequence)
  }
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['英雄资料读取失败'], ['英雄资料读取失败']])
})
