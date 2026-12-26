import assert from 'node:assert/strict'
import test from 'node:test'

import {
  collectionSummary,
  filterCollection,
  parseActivityPool,
  prepareCollection,
  recommendSkins,
  scoreSkin,
  splitActivityPool,
  type AdvisorSkin,
} from './skinAdvisor.ts'

const skin = (
  skinId: number,
  name: string,
  owned: boolean | null,
  extra: Partial<AdvisorSkin> = {},
): AdvisorSkin => ({
  skinId,
  championId: Math.floor(skinId / 1000),
  name,
  owned,
  rarity: 'epic',
  legacy: false,
  prestige: false,
  obtainable: true,
  championName: '',
  ...extra,
})

const catalog: AdvisorSkin[] = [
  skin(157001, '西部牛仔 亚索', true),
  skin(157002, '源计划：联合 亚索', false),
  skin(157003, '灵魂莲华 亚索', false, { rarity: 'legendary' }),
  skin(103001, 'K/DA 阿狸', false, { rarity: 'mythic', prestige: false }),
  skin(103002, '至臻 K/DA 阿狸', false, { rarity: 'mythic', prestige: true }),
  skin(103003, '灵魂莲华 阿狸', true, { rarity: 'legendary' }),
  skin(11011, '玉剑传说 无极', false),
  skin(42001, '源计划：联合 俄洛伊', false),
].map((entry) => ({
  ...entry,
  championName: ({ 157: '亚索', 103: '阿狸', 11: '易', 42: '俄洛伊' } as Record<number, string>)[entry.championId] ?? '',
}))

test('活动池拆分支持编号、项目符号、多种分隔符、全角字符和标记', () => {
  const items = splitActivityPool(
    '1. 灵魂莲华 亚索\r\n2、西部牛仔　亚索\n- 源计划：联合 亚索（限定）\n• 【至臻】至臻 K/DA 阿狸\nK/DA 阿狸, 玉剑传说 无极、灵魂莲华 阿狸；西部牛仔 亚索\t源计划：联合 俄洛伊\n灵魂莲华 亚索 / 玉剑传说 无极\n\n---\n',
  )
  assert.deepEqual(
    items.map((item) => item.label),
    [
      '灵魂莲华 亚索',
      '西部牛仔 亚索',
      '源计划:联合 亚索',
      '至臻 K/DA 阿狸',
      'K/DA 阿狸',
      '玉剑传说 无极',
      '灵魂莲华 阿狸',
      '西部牛仔 亚索',
      '源计划:联合 俄洛伊',
      '灵魂莲华 亚索',
      '玉剑传说 无极',
    ],
  )
  assert.deepEqual(items[2].tags, ['限定'])
  assert.deepEqual(items[3].tags, ['至臻'])
})

test('活动池比对区分已拥有、未拥有、英雄名前置、模糊、歧义和未识别，并去重', () => {
  const result = parseActivityPool(
    [
      '灵魂莲华 亚索',
      '西部牛仔　亚索',
      '亚索 源计划联合',
      '灵魂莲花 亚索',
      '灵魂莲华',
      '星之守护者 璐璐',
      '至臻K/DA阿狸',
      '灵魂莲华 亚索',
    ].join('\n'),
    catalog,
  )
  assert.ok(!('error' in result))
  const rows = result.rows
  assert.deepEqual(
    rows.map((row) => [row.label, row.status, row.match, row.skin?.skinId ?? null]),
    [
      ['灵魂莲华 亚索', 'unowned', 'exact', 157003],
      ['西部牛仔 亚索', 'owned', 'exact', 157001],
      ['亚索 源计划联合', 'unowned', 'champion', 157002],
      ['灵魂莲花 亚索', 'duplicate', 'fuzzy', 157003],
      ['灵魂莲华', 'ambiguous', 'champion', null],
      ['星之守护者 璐璐', 'unmatched', null, null],
      ['至臻K/DA阿狸', 'unowned', 'normalized', 103002],
      ['灵魂莲华 亚索', 'duplicate', 'exact', 157003],
    ],
  )
  assert.deepEqual(rows[4].candidates.map((item) => item.skinId).sort(), [103003, 157003])
  assert.equal(rows[3].duplicateOf, '灵魂莲华 亚索')
  assert.deepEqual(result.summary, {
    total: 8,
    owned: 1,
    unowned: 3,
    unknown: 0,
    fuzzy: 0,
    ambiguous: 1,
    unmatched: 1,
    duplicate: 2,
  })
})

test('错别字可模糊匹配到唯一皮肤', () => {
  const result = parseActivityPool('灵魂莲花 亚索', catalog)
  assert.equal(result.rows?.[0].status, 'unowned')
  assert.equal(result.rows?.[0].match, 'fuzzy')
  assert.equal(result.rows?.[0].skin?.skinId, 157003)
})

test('超长清单整份拒绝，空清单没有结果，归属不明不算未拥有', () => {
  assert.ok('error' in parseActivityPool('长'.repeat(20_001), catalog))
  assert.ok('error' in parseActivityPool(Array.from({ length: 301 }, (_, i) => '皮肤' + i).join('\n'), catalog))
  assert.deepEqual(parseActivityPool('  \n', catalog).rows, [])
  const unknown = parseActivityPool('灵魂莲华 亚索', [{ ...catalog[2], owned: null }])
  assert.equal(unknown.rows?.[0].status, 'unknown')
})

const champion = (extra: Partial<import('./skinAdvisor.ts').AdvisorChampion> = {}) => ({
  championId: 157,
  name: '亚索',
  displayName: '亚索',
  masteryLevel: 0,
  masteryPoints: 0,
  lastPlayTime: null,
  recentGames: 0,
  recentWins: 0,
  ...extra,
})

test('推荐分级综合熟练度、近期对局和稀有度', () => {
  const legendary = catalog[2]
  const epic = catalog[1]
  const prestige = catalog[4]
  const main = champion({ masteryLevel: 7, masteryPoints: 150_000, recentGames: 8, recentWins: 5 })
  const s = scoreSkin(legendary, main)
  assert.equal(s.tier, 'S')
  assert.ok(s.reasons.includes('常用英雄'))
  assert.ok(s.reasons.includes('高熟练度'))
  assert.ok(s.reasons.includes('近期高频'))
  assert.ok(s.reasons.includes('稀有度高'))

  const rareUnused = scoreSkin(prestige, champion({ masteryLevel: 2, masteryPoints: 2_000 }))
  assert.equal(rareUnused.tier, 'C')
  assert.ok(rareUnused.reasons.includes('至臻'))
  assert.ok(rareUnused.reasons.includes('低频英雄'))

  const plain = scoreSkin(epic, champion({ masteryLevel: 1, masteryPoints: 500 }))
  assert.equal(plain.tier, 'D')
  assert.deepEqual(plain.reasons, ['低频英雄'])

  const occasional = scoreSkin(epic, champion({ masteryLevel: 4, masteryPoints: 12_000, recentGames: 2, recentWins: 1 }))
  assert.equal(occasional.tier, 'C')

  const unknown = scoreSkin(epic, champion({ masteryLevel: null, masteryPoints: null, recentGames: null, recentWins: null }))
  assert.equal(unknown.tier, 'D')
  assert.ok(!unknown.reasons.includes('低频英雄'))

  const legacyLimited = scoreSkin({ ...epic, legacy: true }, champion({ masteryLevel: 5, masteryPoints: 40_000 }))
  assert.ok(legacyLimited.reasons.includes('典藏'))
  assert.equal(legacyLimited.tier, 'C')
})

test('推荐只包含未拥有皮肤并按 S/A/C/D 排序', () => {
  const champions = new Map([
    [157, champion({ masteryLevel: 7, masteryPoints: 200_000, recentGames: 6, recentWins: 4 })],
    [103, champion({ championId: 103, masteryLevel: 3, masteryPoints: 5_000, recentGames: 0, recentWins: 0 })],
  ])
  const list = recommendSkins(catalog, champions)
  assert.ok(list.every((item) => item.skin.owned === false))
  assert.equal(list.length, catalog.filter((item) => item.owned === false).length)
  const order = list.map((item) => item.tier)
  assert.deepEqual(order, [...order].sort((a, b) => 'SACD'.indexOf(a) - 'SACD'.indexOf(b)))
  assert.equal(list[0].skin.skinId, 157003)
})

test('藏品统计、搜索、筛选和排序', () => {
  const summary = collectionSummary(catalog)
  assert.equal(summary.total, 8)
  assert.equal(summary.owned, 2)
  assert.equal(summary.coverage, 0.25)
  assert.equal(summary.prestige, 1)
  const champions = new Map([
    [157, champion({ masteryPoints: 10 })],
    [103, champion({ championId: 103, masteryPoints: 900 })],
  ])
  const found = filterCollection(catalog, champions, { search: 'ｋ/ｄａ', filter: 'all', rarity: '', sort: 'name' })
  assert.deepEqual(found.map((item) => item.skinId).sort(), [103001, 103002])
  const unowned = filterCollection(catalog, champions, { search: '亚索', filter: 'unowned', rarity: '', sort: 'name' })
  assert.deepEqual(unowned.map((item) => item.skinId).sort(), [157002, 157003])
  const byMastery = filterCollection(catalog, champions, { search: '', filter: 'all', rarity: '', sort: 'mastery' })
  assert.equal(byMastery[0].championId, 103)
  const special = filterCollection(catalog, champions, { search: '', filter: 'special', rarity: '', sort: 'name' })
  assert.deepEqual(special.map((item) => item.skinId).sort(), [103001, 103002])
})

test('英雄名优先使用客户端目录，缺失时回退本地英雄表', () => {
  const prepared = prepareCollection({
    state: 'ready',
    skins: [{ ...catalog[0] }],
    champions: [],
    mastery: 'ready',
    catalog: 'ready',
    recent: { state: 'ready', games: 0 },
  })
  assert.equal(prepared.skins[0].championName, '亚索')
})
