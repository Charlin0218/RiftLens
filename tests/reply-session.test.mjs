import assert from 'node:assert/strict'
import test from 'node:test'

import { ReplySession } from '../desktop-build/reply-session.cjs'
import { checkIncoming } from '../desktop-build/away-reply.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const presence = '/lol-chat/v1/me'
const friends = '/lol-chat/v1/friends'
const { id, server, matches } = historyFor(history([game()]), profile(self))
const selection = { id, server, match: matches[0] }
const friend = { id: 'chat-7', puuid: 'sample-friend', summonerId: 333, accountId: 444, platformId: server, privacy: 'PUBLIC', isP2PConversationMuted: false }
const incoming = { conversationId: friend.id, messageId: 'message-1', summonerId: friend.summonerId }

function source() {
  const responses = {
    [current]: self,
    [presence]: { id: 'my-chat', puuid: self.puuid, summonerId: self.summonerId, availability: 'away', platformId: server },
    [friends]: [friend],
  }
  return async path => structuredClone(responses[path])
}

function event(at) {
  return { uri: '/lol-chat/v1/conversations/chat-7/messages/message-1', eventType: 'Create', data: {
    type: 'chat', isHistorical: false, fromId: friend.id, id: incoming.messageId,
    fromSummonerId: friend.summonerId, timestamp: new Date(at).toISOString(),
  } }
}

test('默认关闭，确认后只发送一次并拒绝重复事件', async () => {
  let now = Date.parse('2026-12-25T08:00:00Z')
  const session = new ReplySession(() => now)
  const writes = []
  assert.equal((await session.receive(event(now + 1), source(), async value => writes.push(value))).state, 'disabled')
  assert.equal((await session.change({ text: '我现在离开，稍后回复' }, selection, async () => true)).state, 'armed')
  now += 1000
  const first = await session.receive(event(now), source(), async value => writes.push(value))
  assert.equal(first.state, 'submitted')
  await session.receive(event(now + 1000), source(), async value => writes.push(value))
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0], { kind: 'reply', conversationId: 'chat-7', body: '我现在离开，稍后回复' })
})

test('撤销、限流和未核实回执停止后续发送', async () => {
  let now = Date.parse('2026-12-25T08:00:00Z')
  const session = new ReplySession(() => now)
  assert.equal((await session.change({ text: '稍后回复' }, selection, async () => true)).state, 'armed')
  const writes = []
  const failing = async () => { throw new Error('ambiguous') }
  now += 1000
  const first = await session.receive(event(now), source(), failing)
  assert.equal(first.state, 'unverified')
  session.stop()
  assert.equal((await session.receive(event(now + 2000), source(), async value => writes.push(value))).state, 'disabled')
  assert.equal(writes.length, 0)
})
