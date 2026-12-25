import assert from 'node:assert/strict'
import test from 'node:test'

import { demo } from './matches.ts'
import { performance } from './performance.ts'
import type { Match } from './review.ts'

test('仅同一来源内去重并排除冲突、中止和重开，先排序再截样本', () => {
  const [first, second, third, fourth, fifth, sixth] = demo()
  const rows = [
    sixth,
    third,
    second,
    { ...fourth, abort: true },
    first,
    { ...first, gameId: String(first.gameId) },
    { ...fifth, remake: true },
    { ...second, win: !second.win },
  ]
  const result = performance(rows, 'champion', 2)
  assert.deepEqual(result.rows, [
    { ...first, gameId: String(first.gameId) },
    third,
  ])
  assert.equal(result.excluded, 5)
  assert.equal(result.total.wins, 2)
  assert.equal(rows[0], sixth)
})

test('当前连续结果从最新局开始，最长连胜和连败分别计算', () => {
  const games = demo()
    .slice(0, 8)
    .map((row, index) => ({ ...row, win: [2, 3, 4].includes(index) }))
  assert.deepEqual(performance(games, 'queue', 0).streaks, {
    current: 2,
    wins: 3,
    losses: 3,
  })
  assert.deepEqual(performance(games, 'queue', 2).streaks, {
    current: 2,
    wins: 0,
    losses: 2,
  })
  assert.deepEqual(performance([], 'queue', 0).streaks, {
    current: 0,
    wins: 0,
    losses: 0,
  })
})

test('分路合并别名，未知保留，队列 0 与未提供不混合', () => {
  const positions: Match['position'][] = [
    'MID',
    'MIDDLE',
    'ADC',
    'BOTTOM',
    'UTILITY',
    'SUPPORT',
    null,
  ]
  const games = positions.map((position, index) => ({
    ...demo()[index],
    position,
    queueId: index ? 0 : null,
  }))
  assert.deepEqual(
    performance(games, 'lane', 0).items.map((row) => [row.label, row.count]),
    [
      ['中路', 2],
      ['下路', 2],
      ['辅助', 2],
      ['未提供', 1],
    ],
  )
  assert.deepEqual(
    performance(games, 'queue', 0).items.map((row) => [row.label, row.count]),
    [
      ['自定义', 6],
      ['未提供', 1],
    ],
  )
})

test('只有双槽均已知才判定未带闪现，冲突槽和未提供单列', () => {
  const games = [
    [4, 14],
    [7, 4],
    [4, null],
    [null, 7],
    [7, 14],
    [4, 4],
    [0, 7],
  ].map(([spell1Id, spell2Id], index) => ({
    ...demo()[index],
    loadout: {
      items: Array(7).fill(null),
      spell1Id,
      spell2Id,
      keystoneId: null,
      secondaryStyleId: null,
    },
  }))
  const { items } = performance(games, 'flash', 0)
  assert.deepEqual(
    items.map((row) => [row.label, row.count]),
    [
      ['未提供', 3],
      ['D 闪现', 2],
      ['F 闪现', 1],
      ['未带闪现', 1],
    ],
  )
})

test('仅用当前样本的明细聚合 KDA 和参团，缺项及零分母不补零', () => {
  const games = demo()
    .slice(0, 2)
    .map((row) => ({ ...row, deaths: 0, killParticipation: null, cs: 0 }))
  const { items, total } = performance(games, 'lane', 0)
  assert.equal(total.kda, null)
  assert.equal(items[0].stats.participation, null)
  assert.equal(total.farm, 0)
  assert.equal(total.winRate, 50)
})
