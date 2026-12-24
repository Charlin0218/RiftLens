import assert from 'node:assert/strict'
import test from 'node:test'
import { runeEffects } from './runeEffects.ts'
test('符文结算按具体槽位映射，保留零，未知槽和非法时间不作解释', () => {
  assert.deepEqual(runeEffects(8112, [0, 4, 2]), ['伤害 0'])
  assert.deepEqual(runeEffects(8106, [null, 26, 0]), ['终极技能急速 26'])
  assert.deepEqual(runeEffects(8304, [9, 4, 5]), ['获得鞋子 9:45'])
  assert.deepEqual(runeEffects(9105, [8, 1]), ['叠满时间 8:01'])
  assert.deepEqual(runeEffects(8008, [3821, 3821]), ['伤害 3,821'])
  assert.deepEqual(runeEffects(8232, [1, 80]), [])
  assert.deepEqual(runeEffects(123456, [1, 2, 3]), [])
})
