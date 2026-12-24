import assert from 'node:assert/strict'
import test from 'node:test'

import { mode } from './matches.ts'

test('HN10 样例中的 15 个队列均有名称，不同玩法和未知队列不串名', () => {
  for (const queueId of [
    420, 430, 440, 450, 480, 900, 1700, 1750, 2300, 2400, 4210, 4220, 4240,
    4250, 4260,
  ])
    assert.doesNotMatch(mode({ queueId }), /^队列/)
  for (const [one, other] of [
    [400, 430],
    [480, 490],
    [450, 2400],
    [1700, 1750],
    [900, 1900],
    [870, 890],
  ]) {
    assert.notEqual(mode({ queueId: one }), mode({ queueId: other }))
  }
  assert.equal(mode({ queueId: 0 }), '自定义')
  assert.equal(mode({ queueId: 2400 }), '海克斯大乱斗')
  assert.equal(mode({ queueId: 99876 }), '队列 99876')
  assert.equal(mode({ queueId: null }), '队列 未知')
})
