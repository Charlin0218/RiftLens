import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'

import { rosterLoader } from './rosterLoader.ts'

type Request = Parameters<typeof rosterLoader>[1]
type Reply = Awaited<ReturnType<Request>>

function fixture(ids: string[]) {
  const requests: string[] = []
  const updates: string[] = []
  const pending = new Map<string, (reply: Reply) => void>()
  const loader = rosterLoader(
    ids,
    (id) => {
      requests.push(id)
      return new Promise<Reply>((resolve) => pending.set(id, resolve))
    },
    (id, reply) => updates.push(id + ':' + reply.state),
  )
  async function finish(id: string, reply?: Reply) {
    const resolve = pending.get(id)
    assert.ok(resolve, '没有待处理的请求 ' + id)
    pending.delete(id)
    resolve(
      reply ?? {
        state: 'ready',
        board: {
          gameId: id,
          creation: 1,
          arena: false,
          members: [],
          hasVerifiedRoster: false,
        },
      },
    )
    await nextTurn()
  }
  loader.start()
  return { loader, requests, updates, finish }
}

test('同步后立即并发补两局，重复的局号和进行中的手动请求只读一次', async () => {
  const { loader, requests, updates, finish } = fixture(['1', '2', '1', '3'])
  loader.prioritize('2')
  loader.start()
  assert.deepEqual(requests, ['1', '2'])
  assert.deepEqual(updates, ['1:loading', '2:loading'])
  await finish('2')
  assert.deepEqual(requests, ['1', '2', '3'])
  await finish('3')
  await finish('1')
  assert.deepEqual(updates.slice(2), [
    '2:ready',
    '3:loading',
    '3:ready',
    '1:ready',
  ])
})

test('手动展开占第三个位置，空出后立刻交给等待中的手动请求', async () => {
  const { loader, requests, finish } = fixture(['1', '2', '3', '4', '5'])
  loader.prioritize('4')
  loader.prioritize('5')
  loader.prioritize('5')
  assert.deepEqual(requests, ['1', '2', '4'])
  await finish('4')
  assert.deepEqual(requests, ['1', '2', '4', '5'])
  await finish('5')
  assert.equal(requests.length, 4)
  await finish('1')
  assert.deepEqual(requests, ['1', '2', '4', '5', '3'])
  await finish('2')
  await finish('3')
  assert.equal(requests.length, 5)
})

test('切换账号和断开连接后，停止排队并忽略旧账号迟到的战绩', async () => {
  for (const reason of ['stop', 'changed', 'login'] as const) {
    const { loader, requests, updates, finish } = fixture(['1', '2', '3'])
    if (reason === 'stop') {
      loader.stop()
      await finish('1')
    } else {
      await finish('1', { state: reason })
      assert.equal(updates.at(-1), '1:' + reason)
    }
    const retained = [...updates]
    loader.prioritize('3')
    await finish('2')
    assert.deepEqual(requests, ['1', '2'])
    assert.deepEqual(updates, retained)
  }
})

test('大厅限流时标出未读取的局，手动重试只恢复选中的一局', async () => {
  const { loader, requests, updates, finish } = fixture(['1', '2', '3', '4'])
  await finish('1', { state: 'limited', disconnect: false })
  await finish('2')
  assert.deepEqual(requests, ['1', '2'])
  for (const id of ['1', '3', '4']) assert.ok(updates.includes(id + ':limited'))
  loader.prioritize('4')
  await finish('4')
  assert.deepEqual(requests, ['1', '2', '4'])
  assert.deepEqual(updates.slice(-2), ['4:loading', '4:ready'])
})
