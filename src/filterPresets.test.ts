import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fields,
  initialRule,
  parsePresets,
  savePresets,
  type Preset,
} from './filterPresets.ts'
import { parseFilter, type HistoryRule } from './historyFilters.ts'

function preset(name = '排位中路'): Preset {
  return {
    name,
    filter: {
      combine: 'all',
      rules: [
        initialRule('position', 103, 420),
        initialRule('queue', 103, 420),
      ],
    },
  }
}
test('各项参数的默认条件都能通过同一预设校验', () => {
  for (const name of Object.keys(fields) as HistoryRule['field'][]) {
    const rule = initialRule(name, 103, 420)
    assert.ok(parseFilter({ combine: 'any', rules: [rule] }))
  }
})
test('本地预设重新读取后保留顺序，不接受同名、超限或额外身份字段', () => {
  const entries = [preset(), preset('高参团')]
  assert.deepEqual(parsePresets(JSON.stringify(entries)), entries)
  for (const invalid of [
    [preset(), preset()],
    [preset('')],
    [preset(' name')],
    [preset('a'.repeat(41))],
    Array.from({ length: 51 }, (_, index) => preset(String(index))),
    [{ ...preset(), playerKey: 'other' }],
    [{ name: '空', filter: { combine: 'all', rules: [] } }],
  ]) {
    assert.throws(() => parsePresets(JSON.stringify(invalid)))
  }
})
test('预设更新失败或冲突时不改变存储，主动删除才移除', () => {
  let saved: string | null = null
  const store = {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      saved = value
    },
  }
  const first = savePresets(store, [], [preset()])
  const previous = saved
  assert.throws(() => savePresets(store, [], [preset('其他')]))
  assert.throws(() => savePresets(store, first, [...first, preset()]))
  assert.equal(saved, previous)
  assert.deepEqual(savePresets(store, first, []), [])
  assert.equal(saved, '[]')
})
