import assert from 'node:assert/strict'
import test from 'node:test'

import { matchesFilter, parseFilter } from './historyFilters.ts'
import type { HistoryFilter, HistoryRule } from './historyFilters.ts'
import type { Match } from './review.ts'

const match: Match = {
  gameId: 1,
  creation: 1000,
  durationSec: 1230,
  position: 'MID',
  kills: 7,
  deaths: 4,
  assists: 8,
  cs: 165,
  goldEarned: 10321,
  damageDealt: 19876,
  damageTaken: 12456,
  damageToTowers: 123,
  visionScore: 32,
  killParticipation: 0.29,
  level: 15,
  championId: 103,
  queueId: 420,
  win: true,
}

function check(
  row: Match,
  field: HistoryRule['field'],
  op: HistoryRule['op'],
  value: HistoryRule['value'],
  expected: boolean,
) {
  const preset = { combine: 'all', rules: [{ field, op, value }] }
  const parsed = parseFilter(preset)
  assert.ok(parsed, JSON.stringify(preset))
  assert.deepEqual(parsed, preset)
  assert.equal(matchesFilter(row, parsed), expected, JSON.stringify(preset))
}

const metrics: [HistoryRule['field'], number][] = [
  ['duration', 20.5], ['kills', 7], ['deaths', 4], ['assists', 8],
  ['kda', 3.75], ['cs', 165], ['gold', 10321], ['damage', 19876],
  ['taken', 12456], ['vision', 32], ['participation', 29], ['level', 15],
]

for (const [field, value] of metrics) {
  test(field + ' 按原值比较，包含上下界', () => {
    check(match, field, 'eq', value, true)
    check(match, field, 'eq', value + 1, false)
    check(match, field, 'ne', value, false)
    check(match, field, 'ne', value - 1, true)
    check(match, field, 'gte', value, true)
    check(match, field, 'gte', value - 1, true)
    check(match, field, 'gte', value + 1, false)
    check(match, field, 'lte', value, true)
    check(match, field, 'lte', value - 1, false)
    check(match, field, 'lte', value + 1, true)
    check(match, field, 'gte', 0, true)
  })
}

const categories: [HistoryRule['field'], number | string, number | string][] = [
  ['position', 'MIDDLE', 'TOP'], ['champion', 103, 1],
  ['queue', 420, 0], ['win', 1, 0],
]

for (const [field, value, other] of categories) {
  test(field + ' 只允许相等和不等', () => {
    check(match, field, 'eq', value, true)
    check(match, field, 'eq', other, false)
    check(match, field, 'ne', value, false)
    check(match, field, 'ne', other, true)
    for (const op of ['gte', 'lte']) {
      assert.equal(parseFilter({ combine: 'all', rules: [{ field, op, value }] }), null)
    }
  })
}

test('分路只规范化战绩，预设只认五个标准值', () => {
  for (const position of ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const)
    check({ ...match, position }, 'position', 'eq', position, true)
  for (const [position, value] of [
    ['MID', 'MIDDLE'], ['ADC', 'BOTTOM'], ['SUPPORT', 'UTILITY'],
  ] as const) {
    check({ ...match, position }, 'position', 'eq', value, true)
    check({ ...match, position }, 'position', 'ne', value, false)
    assert.equal(parseFilter({
      combine: 'any', rules: [{ field: 'position', op: 'eq', value: position }],
    }), null)
  }
})

test('小数阈值不取整，参团率按比例比较', () => {
  check({ ...match, durationSec: 1201 }, 'duration', 'gte', 20.02, false)
  check({ ...match, deaths: 7 }, 'kda', 'lte', 2.14, false)
  check({ ...match, killParticipation: 0.375 }, 'participation', 'eq', 37.5, true)
  check({ ...match, killParticipation: 1 }, 'participation', 'eq', 100, true)
})

test('零值和败局可匹配，零死亡不产生 KDA', () => {
  const zero = {
    ...match, kills: 0, assists: 0, cs: 0, goldEarned: 0, damageDealt: 0,
    damageTaken: 0, visionScore: 0, level: 0, killParticipation: 0, queueId: 0, win: false,
  }
  for (const [field] of metrics) {
    if (field !== 'duration' && field !== 'deaths') check(zero, field, 'eq', 0, true)
  }
  check(zero, 'queue', 'eq', 0, true)
  check(zero, 'win', 'eq', 0, true)
  const undefeated = { ...match, deaths: 0 }
  check(undefeated, 'deaths', 'eq', 0, true)
  for (const op of ['eq', 'ne', 'gte', 'lte'] as const)
    check(undefeated, 'kda', op, 0, false)
})

test('缺失数据不满足任何比较，any 可由另一条规则命中', () => {
  const missing: Match = {
    gameId: 2, creation: 1001, durationSec: 60, championId: 1,
    kills: 2, deaths: 1, assists: 3, win: false,
  }
  const nullable: Match = {
    ...missing, queueId: null, position: null, cs: null, goldEarned: null,
    damageDealt: null, damageTaken: null, visionScore: null, level: null, killParticipation: null,
  }
  for (const row of [missing, nullable]) {
    for (const field of [
      'cs', 'gold', 'damage', 'taken', 'vision', 'participation', 'level',
    ] as const) {
      for (const op of ['eq', 'ne', 'gte', 'lte'] as const)
        check(row, field, op, 0, false)
    }
    check(row, 'queue', 'ne', 0, false)
    check(row, 'position', 'ne', 'TOP', false)
    const rules: HistoryRule[] = [
      { field: 'gold', op: 'ne', value: 0 }, { field: 'win', op: 'eq', value: 0 },
    ]
    assert.equal(matchesFilter(row, { combine: 'any', rules }), true)
    assert.equal(matchesFilter(row, { combine: 'all', rules }), false)
  }
})

test('重开和中止只排除胜负条件', () => {
  for (const row of [
    { ...match, remake: true },
    { ...match, abort: true, win: false },
  ]) {
    for (const value of [0, 1]) {
      check(row, 'win', 'eq', value, false)
      check(row, 'win', 'ne', value, false)
    }
    for (const [field, value] of [...metrics, ...categories])
      if (field !== 'win') check(row, field, 'eq', value, true)
  }
})

const rule: HistoryRule = { field: 'kills', op: 'gte', value: 7 }

test('空规则均放行，八条规则全部参与，九条拒绝', () => {
  for (const combine of ['all', 'any'] as const) {
    const empty = parseFilter({ combine, rules: [] })
    assert.ok(empty)
    assert.equal(matchesFilter(match, empty), true)
    const rules = Array<HistoryRule>(8).fill(rule)
    const full = parseFilter({ combine, rules })
    assert.ok(full)
    assert.equal(matchesFilter(match, full), true)
    rules[7] = { ...rule, value: 8 }
    assert.equal(matchesFilter(match, { combine, rules }), combine === 'any')
    rules.fill({ ...rule, value: 8 })
    assert.equal(matchesFilter(match, { combine, rules }), false)
    rules[7] = rule
    assert.equal(matchesFilter(match, { combine, rules }), combine === 'any')
    assert.equal(parseFilter({ combine, rules: [...rules, rule] }), null)
  }
})

test('解析结果与输入的对象、数组和规则互相独立', () => {
  const input: HistoryFilter = { combine: 'all', rules: [{ ...rule }] }
  const parsed = parseFilter(input)
  input.combine = 'any'
  input.rules[0].value = 99
  input.rules.push(rule)
  assert.deepEqual(parsed, { combine: 'all', rules: [rule] })
})

test('任一非法规则使整份预设无效，不强转也不部分应用', () => {
  const invalid: unknown[] = [
    null, [], {}, { combine: 'all', rules: [rule] }, { ...rule, extra: true },
    { field: 'kills', op: 'eq' }, { ...rule, field: 'toString' },
    { ...rule, field: '__proto__' }, { ...rule, op: 'gt' }, { ...rule, op: 1 },
    ...['7', true, null, undefined, {}, [7], NaN, Infinity, -Infinity, -1]
      .map((value) => ({ ...rule, value })),
  ]
  for (const [field, values] of [
    ['win', [true, false, '1', 2, -1]], ['position', [0, 'top', ' TOP', 'NONE']],
    ['champion', [0, -1, 1.5, '103']], ['queue', [-1, 0.5, '420']],
    ['participation', [100.01, -0.01, '29']], ['kda', [-0.1]], ['duration', [-1]],
  ] as const)
    for (const value of values) invalid.push({ field, op: 'eq', value })
  for (const field of ['kills', 'deaths', 'assists', 'cs', 'gold', 'damage',
    'taken', 'vision', 'level', 'champion', 'queue'])
    for (const value of [1.5, Number.MAX_SAFE_INTEGER + 1])
      invalid.push({ field, op: 'eq', value })
  for (const item of invalid)
    assert.equal(parseFilter({ combine: 'any', rules: [rule, item] }), null)
})

test('只接受自有数据键和稠密数组，拒绝多余键及访问器', () => {
  const valid = { combine: 'all', rules: [rule] }
  const getter = { get() { throw new Error('不应调用输入的 getter') } }
  for (const input of [
    null, true, 'all', [], {}, { combine: 'all' }, { rules: [] },
    { ...valid, combine: 'or' }, { ...valid, rules: {} }, { ...valid, player: 1 },
    { ...valid, [Symbol()]: 0 }, Object.create(valid),
    Object.assign(Object.create({ extra: 1 }), valid),
    Object.defineProperty({ ...valid }, 'hidden', { value: 1 }),
    Object.defineProperty({ ...valid }, 'rules', getter),
  ]) assert.equal(parseFilter(input), null)
  for (const rules of [
    Array(1), Array(2).concat(rule), [Object.create(rule)], [{ ...rule, [Symbol()]: 0 }],
    Object.assign([rule], { extra: 1 }), Object.defineProperty([rule], 0, getter),
    [Object.defineProperty({ ...rule }, 'field', getter)],
    [Object.defineProperty({ ...rule }, 'hidden', { value: 1 })],
  ]) assert.equal(parseFilter({ ...valid, rules }), null)
})
