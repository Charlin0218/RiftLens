import assert from 'node:assert/strict'
import test from 'node:test'

import type { Match } from './review.ts'
import { rosterSummary, topChampions } from './rosterSummary.ts'

function game(index: number, changes: Partial<Match> = {}): Match {
  return {
    gameId: index,
    creation: 1700000000000 + index * 3600000,
    durationSec: 1800,
    queueId: 420,
    championId: 103,
    kills: 2,
    deaths: 1,
    assists: 3,
    win: true,
    ...changes,
  }
}

function player(
  playerKey: string | null,
  matches: Match[] | null,
  isSelf = false,
) {
  return { playerKey, isSelf, matches }
}

test('仅计有有效战绩的玩家，按玩家局合计胜率和 KDA，不平均各玩家的比率', () => {
  const loss = { win: false, kills: 0, assists: 1, deaths: 3 }
  const rows = [
    player(null, [game(1)], true),
    player('second', [game(1, loss), game(2, loss), game(3, loss)]),
    player('pending', null),
    player('empty', []),
    player('invalid', [game(4, { abort: true }), game(5, { remake: true })]),
  ]
  assert.deepEqual(rosterSummary(rows), {
    available: 2,
    total: 5,
    wins: 1,
    samples: 4,
    winRate: 25,
    kda: 8 / 10,
    overlaps: [],
  })
})

test('空样本与零死亡均不给出虚构比率，零胜仍显示 0%', () => {
  assert.deepEqual(rosterSummary([]), {
    available: 0,
    total: 0,
    wins: 0,
    samples: 0,
    winRate: null,
    kda: null,
    overlaps: [],
  })
  const result = rosterSummary([
    player('first', [game(1, { win: false, deaths: 0 })]),
  ])
  assert.equal(result.winRate, 0)
  assert.equal(result.kda, null)
  assert.deepEqual(topChampions(null), [])
})

test('逐玩家去重，保留大整数文本局号，不用胜负或英雄推断阵营和组队', () => {
  const first = game(1)
  const second = game(2, { gameId: '9007199254740993', queueId: 0 })
  const third = game(3, { gameId: '9007199254740992' })
  const rows = [
    player('charlie', [second, first]),
    player('bravo', [first, { ...first, gameId: '1' }, second, third]),
    player(
      'alpha',
      [first, second, third].map((match) => ({ ...match, win: false })),
    ),
    player('bravo', [third]),
    player('delta', [third, third]),
  ]
  const result = rosterSummary(rows)
  assert.equal(result.samples, 9)
  assert.equal(result.available, 4)
  assert.deepEqual(result.overlaps, [
    { keys: ['alpha', 'bravo'], count: 3 },
    { keys: ['alpha', 'charlie'], count: 2 },
    { keys: ['bravo', 'charlie'], count: 2 },
  ])
  assert.deepEqual(rosterSummary([...rows].reverse()), result)
})

test('有公开键的本人参与求交，两对同局不能推断第三对', () => {
  const rows = [
    player('alpha', [game(1), game(2)], true),
    player('bravo', [game(1), game(2), game(3), game(4)]),
    player('charlie', [game(3), game(4)]),
  ]
  assert.deepEqual(rosterSummary(rows).overlaps, [
    { keys: ['alpha', 'bravo'], count: 2 },
    { keys: ['bravo', 'charlie'], count: 2 },
  ])
})

test('匿名、空白键和没有公开键的本人都不能形成同局组合', () => {
  const history = [game(1), game(2)]
  const rows = [
    player(null, history, true),
    player(null, history),
    player(' ', history),
    player('', history),
    player('public', history),
  ]
  assert.deepEqual(rosterSummary(rows).overlaps, [])
  assert.deepEqual(rosterSummary([rows[4], rows[4]]).overlaps, [])
})

test('时间或队列冲突、未知队列和仅时间相同都不能把一次同局变成两次', () => {
  const left = [game(1), game(2), game(3), game(4, { queueId: null }), game(5)]
  const right = [
    game(1),
    game(2, { creation: game(2).creation + 1 }),
    game(3, { queueId: 450 }),
    game(4, { queueId: null }),
    game(5, { gameId: 6 }),
  ]
  const result = rosterSummary([player('first', left), player('second', right)])
  assert.equal(result.samples, 10)
  assert.deepEqual(result.overlaps, [])
})

test('第三人记录冲突或同一玩家同一时刻有不同局号时，排除冲突证据', () => {
  const history = [game(1), game(2)]
  const rows = [player('first', history), player('second', history)]
  for (const extra of [
    player('third', [game(2, { queueId: null, creation: 1 })]),
    player('third', [game(2, { queueId: 450 })]),
    player('third', [game(2), game(2, { creation: 1 })]),
    player('first', [game(3, { creation: game(2).creation })]),
  ]) {
    assert.deepEqual(rosterSummary([...rows, extra]).overlaps, [])
    assert.deepEqual(rosterSummary([extra, ...rows]).overlaps, [])
  }
})

test('同一玩家的矛盾记录与顺序无关，不挑选有利于交集的副本', () => {
  const history = [game(1), game(2)]
  for (const change of [{ creation: 1 }, { queueId: 450 }, { win: false }]) {
    const mixed = [...history, game(2, change), game(2)]
    const summary = rosterSummary([
      player('first', mixed),
      player('second', history),
    ])
    assert.equal(summary.samples, 3)
    assert.deepEqual(summary.overlaps, [])
    assert.deepEqual(topChampions(mixed.reverse()), [
      { championId: 103, count: 1, wins: 1, winRate: 100 },
    ])
  }
})

test('排除缺失或异常的必需数据、重开和中断，安全保留缺少可选指标的战绩', () => {
  const invalid = [
    game(1, { gameId: '' }),
    game(2, { gameId: Number.MAX_SAFE_INTEGER + 1 }),
    game(3, { gameId: 0 }),
    game(4, { creation: 0 }),
    game(5, { creation: NaN }),
    game(6, { championId: 0 }),
    game(7, { durationSec: 0 }),
    game(8, { kills: -1 }),
    game(9, { assists: Infinity }),
    game(10, { deaths: 0.5 }),
    game(11, { queueId: -1 }),
    game(12, { result: 'loss' }),
    game(13, { remake: true }),
    game(14, { abort: true }),
    game(15, { win: undefined }),
    game(16, { deaths: undefined }),
  ]
  const clean = game(17, { cs: null, queueId: undefined })
  assert.equal(rosterSummary([player('first', invalid)]).available, 0)
  assert.deepEqual(topChampions([...invalid, clean]), topChampions([clean]))
})

test('常用英雄按出场数、最近出场时间和英雄编号稳定取前三，输入不变', () => {
  const history = [
    game(1, { championId: 64 }),
    game(2, { championId: 64, win: false }),
    game(3, { championId: 22 }),
    game(4, { championId: 81 }),
    game(5, { championId: 99, win: false }),
    game(5, { championId: 99, win: false }),
    game(6, { championId: 22, remake: true }),
    game(7, { championId: 222, creation: game(4).creation }),
  ]
  const before = structuredClone(history)
  assert.deepEqual(topChampions(history), [
    { championId: 64, count: 2, wins: 1, winRate: 50 },
    { championId: 99, count: 1, wins: 0, winRate: 0 },
    { championId: 81, count: 1, wins: 1, winRate: 100 },
  ])
  rosterSummary([player('first', history)])
  assert.deepEqual(history, before)
})
