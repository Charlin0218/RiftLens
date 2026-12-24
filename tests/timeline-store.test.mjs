import assert from 'node:assert/strict'
import test from 'node:test'

import { TimelineStore } from '../desktop-build/timeline-store.cjs'

const selection = {
  id: 'account',
  server: 'HN10',
  connection: {},
  match: { gameId: '21', creation: 500, durationSec: 60 },
}
const result = { state: 'ready', timeline: { gameId: '21' } }

test('合并时间线请求，按账号、连接、大区、局次和有效期隔离缓存', async () => {
  let now = 0
  let calls = 0
  const store = new TimelineStore(
    async () => {
      calls++
      return result
    },
    () => now,
  )
  const first = store.get(selection)
  assert.equal(first, store.get(selection))
  assert.equal(await first, result)
  assert.equal(await store.get(selection), result)
  assert.equal(calls, 1)
  now = 600001
  await store.get(selection)
  for (const update of [
    { id: 'other' },
    { server: 'HN8' },
    { connection: {} },
    { match: { ...selection.match, durationSec: 72 } },
  ]) {
    await store.get({ ...selection, ...update })
    await store.get(selection)
  }
  assert.equal(calls, 10)
  store.retain(
    new Map([
      ['21', { ...selection, match: { ...selection.match, creation: 600 } }],
    ]),
  )
  await store.get(selection)
  assert.equal(calls, 11)
})

test('时间线失效立即释放，迟到返回不替换新会话，错误可重试，局号冲突拒绝', async () => {
  const requests = []
  const store = new TimelineStore(
    (signal) => new Promise((resolve) => requests.push({ signal, resolve })),
  )
  const first = store.get(selection)
  store.clear()
  const second = store.get(selection)
  assert.equal(requests[0].signal.aborted, true)
  assert.equal((await first).state, 'cancelled')
  requests[0].resolve(result)
  requests[1].resolve({ state: 'denied' })
  assert.equal((await second).state, 'denied')
  const third = store.get(selection)
  requests[2].resolve({ state: 'ready', timeline: { gameId: '22' } })
  assert.equal((await third).state, 'invalid')
  const final = store.get(selection)
  requests[3].resolve(result)
  assert.equal(await final, result)
})

test('时间线在途请求有上限，退出立即中止所有请求', async () => {
  const store = new TimelineStore(() => new Promise(() => {}))
  const queries = [1, 2, 3, 4].map((id) =>
    store.get({
      ...selection,
      match: { ...selection.match, gameId: String(id) },
    }),
  )
  assert.equal((await queries.pop()).state, 'limited')
  store.clear()
  for (const query of queries) assert.equal((await query).state, 'cancelled')
})
