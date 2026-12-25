import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as drain } from 'node:timers/promises'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { linkedProvider } from '../desktop-build/lobby.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { ReplySession } from '../desktop-build/reply-session.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const { id, server, matches } = historyFor(history([game()]), profile(self))
const input = { account: id, text: '我现在离开，稍后回复' }
const friends = Array.from({ length: 6 }, (_, index) => ({
  id: 'chat-' + index,
  puuid: 'sample-friend-' + index,
  summonerId: 333 + index,
  accountId: 444 + index,
  platformId: server,
  privacy: 'PUBLIC',
  isP2PConversationMuted: false,
}))

function setup(context, options = {}) {
  const state = {
    now: Date.parse('2026-12-25T08:00:00Z'),
    writes: [],
    notices: [],
    listeners: [],
    reads: [],
  }
  const selection = { id, server, match: matches[0] }
  const provider = {
    async observeMessages(signal, receive, lost) {
      state.listeners.push({ signal, receive, lost })
      await options.listen?.()
    },
    createSession() {
      return {
        async connect() {},
        async read(path) {
          state.reads.push(path)
          await options.beforeRead?.(state)
          if (path === '/lol-summoner/v1/current-summoner') return self
          if (path === '/lol-chat/v1/me')
            return {
              id: 'my-chat',
              puuid: self.puuid,
              summonerId: self.summonerId,
              availability: 'away',
              platformId: server,
            }
          if (path === '/lol-chat/v1/friends') return friends
          throw new Error('意外读取')
        },
        async write(command) {
          state.writes.push(command)
          return options.write?.()
        },
        submit() {
          throw new Error('意外操作')
        },
        disconnect() {},
      }
    },
  }
  const connection = linkedProvider(provider, selection, () =>
    state.session.stop(),
  )
  state.current = { ...selection, connection }
  state.session = new ReplySession(
    () => state.current,
    options.confirm ?? (async () => true),
    (notice) => state.notices.push(notice),
    () => state.now,
  )
  state.send = (
    index = 0,
    messageId = 'first',
    age = 0,
    listener = state.listeners.at(-1),
  ) => {
    const friend = friends[index]
    listener.receive({
      uri: '/lol-chat/v1/conversations/' + friend.id + '/messages/' + messageId,
      eventType: 'Create',
      data: {
        type: 'chat',
        isHistorical: false,
        fromId: friend.id,
        id: messageId,
        fromSummonerId: friend.summonerId,
        timestamp: new Date(state.now - age).toISOString(),
      },
    })
  }
  context.after(() => state.session.stop())
  return state
}

test('无授权、输入额外字段、账号不符和取消确认均不订阅', async (context) => {
  const state = setup(context, { confirm: async () => false })
  for (const invalid of [
    { ...input, extra: true },
    { ...input, account: 'other' },
    { ...input, text: '/all hello' },
  ])
    assert.equal((await state.session.change(invalid)).state, 'invalid')
  assert.equal((await state.session.change(input)).state, 'cancelled')
  assert.equal(state.listeners.length, 0)
  state.current = undefined
  assert.equal((await state.session.change(input)).state, 'offline')
})

test('旧确认迟到不得重启订阅，旧监听器不得影响新授权', async (context) => {
  const first = Promise.withResolvers()
  let confirmations = 0
  const state = setup(context, {
    confirm: () => (++confirmations === 1 ? first.promise : true),
  })
  const pending = state.session.change(input)
  await state.session.change(input)
  assert.equal(confirmations, 1)
  await state.session.change(null)
  const armed = await state.session.change(input)
  first.resolve(true)
  assert.deepEqual(await pending, armed)
  assert.equal(state.listeners.length, 1)
  state.session.stop()
  const previous = state.listeners[0]
  assert.equal(previous.signal.aborted, true)
  await state.session.change(input)
  state.now++
  state.send(0, 'old', 0, previous)
  previous.lost()
  assert.equal(state.notices.at(-1).state, 'armed')
  assert.equal(state.reads.length, 0)
})

test('订阅失败、监听断流、换连接均失效', async (context) => {
  const failed = setup(context, {
    listen: async () => {
      throw new Error('disconnected')
    },
  })
  assert.equal((await failed.session.change(input)).state, 'unavailable')
  assert.equal(failed.listeners[0].signal.aborted, true)
  const state = setup(context)
  await state.session.change(input)
  state.listeners[0].lost()
  assert.equal(state.notices.at(-1).active, false)
  await state.session.change(input)
  state.current = { ...state.current, connection: {} }
  state.send()
  assert.equal(state.notices.at(-1).state, 'changed')
  assert.equal(state.reads.length, 0)
})

test('授权的 30 分钟与消息的 30 秒独立计算，跳过重复及冷却期消息', async (context) => {
  const state = setup(context)
  assert.equal((await state.session.change(input)).state, 'armed')
  state.now += 31_000
  state.send(0, 'old', 30_000)
  assert.equal(state.reads.length, 0)
  state.send()
  state.send()
  await drain()
  assert.deepEqual(state.writes, [
    { kind: 'reply', conversationId: 'chat-0', body: input.text },
  ])
  assert.equal(state.notices.at(-1).count, 1)
  state.send(1, 'cooldown')
  state.now += 30_000
  state.send(0, 'again')
  state.send(1, 'cooldown')
  await drain()
  assert.equal(state.writes.length, 1)
  for (let index = 1; index < friends.length; index++) {
    state.send(index)
    await drain()
    state.now += 30_000
  }
  assert.equal(state.writes.length, 5)
  assert.equal(state.notices.at(-1).state, 'limit')
  assert.equal(state.listeners[0].signal.aborted, true)
})

test('无新消息时也按时撤销，未过期消息在核验期间变旧则跳过', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const state = setup(context, {
    beforeRead: (state) => {
      state.now += 300
    },
  })
  await state.session.change(input)
  state.now += 60_000
  state.send(0, 'near-expiry', 29_000)
  await drain()
  assert.equal(state.writes.length, 0)
  context.mock.timers.tick(30 * 60_000)
  assert.equal(state.notices.at(-1).state, 'expired')
  assert.equal(state.listeners[0].signal.aborted, true)
})

test('核验挂起时撤权，放行后不提交', async (context) => {
  const gate = Promise.withResolvers()
  const state = setup(context, { beforeRead: () => gate.promise })
  await state.session.change(input)
  state.now++
  state.send()
  await drain()
  assert.equal(state.reads.length, 1)
  state.session.stop()
  gate.resolve()
  await drain()
  assert.equal(state.writes.length, 0)
})

test('已提交时接管或超时保持未核实，明确拒绝和限流分别报告', async (context) => {
  for (const [issue, expected] of [
    ['timeout', 'unverified'],
    ['denied', 'denied'],
    ['limited', 'limited'],
  ]) {
    const state = setup(context, {
      write: async () => {
        throw new LobbyError(issue)
      },
    })
    await state.session.change(input)
    state.now++
    state.send()
    await drain()
    assert.equal(state.notices.at(-1).state, expected)
    assert.equal(state.notices.at(-1).active, false)
    state.send(1)
    assert.equal(state.writes.length, 1)
  }
  const gate = Promise.withResolvers()
  const state = setup(context, { write: () => gate.promise })
  await state.session.change(input)
  state.now++
  state.send()
  await drain()
  assert.equal(state.writes.length, 1)
  assert.equal(state.session.stop().state, 'unverified')
  assert.equal(state.session.stop().state, 'unverified')
  gate.resolve()
  await drain()
  assert.equal(state.notices.at(-1).state, 'unverified')
})
