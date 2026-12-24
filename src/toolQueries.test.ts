import assert from 'node:assert/strict'
import test from 'node:test'

import { friendKeys, readSelected } from './toolQueries.ts'

test('查询范围取勾选和当前可见公开行的交集，去掉重复键', () => {
  const rows = ['one', 'one', 'two', null].map((playerKey) => ({
    playerKey,
    name: null,
    availability: null,
    group: null,
  }))
  assert.deepEqual(friendKeys(rows, new Set(['one', 'three'])), ['one'])
})
test('好友近况队列并发最多两个，单个查询异常不影响其它好友', async () => {
  let active = 0
  let peak = 0
  const results: string[] = []
  const state = await readSelected(
    ['one', 'two', 'two', 'three', 'four'],
    async (key) => {
      active++
      peak = Math.max(active, peak)
      await new Promise((resolve) => setImmediate(resolve))
      active--
      if (key === 'two') throw new Error('模拟失败')
      return { state: 'missing' }
    },
    (key, result) => results.push(key + ':' + result.state),
    new AbortController().signal,
  )
  assert.equal(peak, 2)
  assert.equal(state, 'complete')
  assert.deepEqual(results, [
    'one:missing',
    'two:unavailable',
    'three:missing',
    'four:missing',
  ])
})
test('手动停止、账号切换和限流中断排队，迟到响应不污染界面', async () => {
  for (const stop of ['changed', 'limited', 'cancelled'] as const) {
    const controller = new AbortController()
    const calls: string[] = []
    const writes: string[] = []
    const result = await readSelected(
      ['one', 'two', 'three', 'four'],
      async (key) => {
        calls.push(key)
        if (key === 'one') {
          await Promise.resolve()
          if (stop === 'cancelled') controller.abort()
          if (stop === 'cancelled') return { state: 'cancelled' } as const
          return { state: stop }
        }
        await new Promise((resolve) => setImmediate(resolve))
        return { state: 'missing' }
      },
      (key) => writes.push(key),
      controller.signal,
    )
    assert.equal(result, stop)
    assert.deepEqual(calls, ['one', 'two'])
    assert.deepEqual(writes, stop === 'cancelled' ? [] : ['one'])
  }
})
