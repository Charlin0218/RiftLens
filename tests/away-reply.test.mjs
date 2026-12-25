import assert from 'node:assert/strict'
import test from 'node:test'

import { checkIncoming, parseIncoming, validReplyText } from '../desktop-build/away-reply.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const presence = '/lol-chat/v1/me'
const friends = '/lol-chat/v1/friends'
const { id, server, matches } = historyFor(history([game()]), profile(self))
const me = { id: 'my-chat', puuid: self.puuid, summonerId: self.summonerId, availability: 'away', platformId: server }
const friend = {
  id: 'chat-7', puuid: 'sample-friend', summonerId: 333, accountId: 444,
  platformId: 'hn10', privacy: 'PUBLIC', isP2PConversationMuted: false,
}
const incoming = { conversationId: friend.id, messageId: 'message-1', summonerId: friend.summonerId }
const since = Date.parse('2026-12-25T08:00:00Z')
const now = since + 30_000

function event(fields = {}) {
  return {
    uri: '/lol-chat/v1/conversations/chat-7/messages/message-1',
    eventType: 'Create',
    data: {
      type: 'chat', isHistorical: false, fromId: friend.id, id: incoming.messageId,
      fromSummonerId: friend.summonerId, timestamp: new Date(now).toISOString(), ...fields,
    },
  }
}

function client(first = {}, second = {}) {
  const selection = { id, server, match: matches[0] }
  const message = { ...incoming }
  const initial = { [current]: self, [presence]: me, [friends]: [friend], ...first }
  const final = { ...initial, ...second }
  const calls = []
  async function read(...args) {
    const [path] = args
    const values = calls.some(call => call[0] === path) ? final : initial
    calls.push(args)
    const value = values[path]
    if (value instanceof Error) throw value
    if (typeof value === 'function') return value(selection, message)
    return value
  }
  return { calls, check: () => checkIncoming(read, selection, message) }
}

test('授权后 30 秒窗口左开右闭，按毫秒比较带时区的聊天时间', () => {
  for (const timestamp of ['2026-12-25T08:00:00.001Z', '2026-12-25T16:00:30+08:00', '2026-12-25T08:00:30Z'])
    assert.deepEqual(parseIncoming(event({ timestamp }), since, now), incoming)
  for (const time of [since - 1, since, now + 1])
    assert.equal(parseIncoming(event({ timestamp: new Date(time).toISOString() }), since, now), null)
  for (const [start, end] of [[since, now + 1], [now, since], [now, now], [-1, 10],
    [since, Infinity], [NaN, now], [since, NaN], [since, -1]])
    assert.equal(parseIncoming(event(), start, end), null)
})

test('时间缺失、单位不明、本地时间、日历溢出均不接收', () => {
  for (const timestamp of [undefined, null, '', now, String(now), String(now / 1000), -1, Infinity,
    '2026-12-25T08:00:20', '2026-12-25 08:00:20Z', '2026-12-25T08:00:20Zjunk'])
    assert.equal(parseIncoming(event({ timestamp }), since, now), null)
  const invalid = '2026-02-30T08:00:30Z'
  assert.equal(parseIncoming(event({ timestamp: invalid }), Date.parse(invalid) - 10, Date.parse(invalid)), null)
})

test('只处理单条 Create 私聊，拒绝历史、批量、群聊、系统和污染字段', () => {
  for (const fields of [
    { eventType: 'Update' }, { eventType: 'Delete' }, { eventType: 'create' }, { isHistorical: true },
    { isBatch: true }, { batch: [event()] }, { data: [event().data] }, { data: Object.create(event().data) },
  ]) assert.equal(parseIncoming({ ...event(), ...fields }, since, now), null)
  for (const fields of [
    { isHistorical: true }, { isHistorical: undefined }, { isHistorical: 0 }, { isBatch: true },
    { fromId: 'different' }, { id: 'different' }, { id: ['message-1'] }, { fromId: undefined },
    ...['groupchat', 'system', 'information', 'celebration', 'dm'].map(type => ({ type })),
    ...['333', 0, -1, NaN, 1.5, 2 ** 53, null].map(fromSummonerId => ({ fromSummonerId })),
  ]) assert.equal(parseIncoming(event(fields), since, now), null)
})

test('两段路径必须与原始字段严格一致，不解码或补全可疑路径', () => {
  for (const segment of ['', '.', '..', 'x/y', 'x\\y', '%2F', '%252F', 'a?foo', 'a#foo', 'a\n', 'a'.repeat(129)]) {
    for (const fields of [{ fromId: segment }, { id: segment }]) {
      const raw = event(fields)
      raw.uri = '/lol-chat/v1/conversations/' + raw.data.fromId + '/messages/' + raw.data.id
      assert.equal(parseIncoming(raw, since, now), null)
    }
  }
  for (const uri of ['https://example.invalid' + event().uri, event().uri + '/', event().uri + '?history=true'])
    assert.equal(parseIncoming({ ...event(), uri }, since, now), null)
})

test('短中文与单行标点可用，字符数上限 120，拒绝命令、链接、控制符与敏感字段', () => {
  for (const value of ['我', '我暂时离开，稍后回复！', '稍等 5 分钟。', '好'.repeat(120), 'a'.repeat(120)])
    assert.equal(validReplyText(value), true)
  for (const value of [null, 1, [], {}, '', '　 ', '好'.repeat(121), 'a\nb', 'a\rb', 'a\tb', 'a\0b', 'a\u2028b',
    'a\u2029b', 'a\u200bb', 'a\u202eb', ' /help', '！命令', '！all', '!command', '／all', '/w x',
    'https://example.com', 'www.example.invalid', '看example.dev', '127.0.0.1', 'javascript:alert(1)',
    'mailto:user', 'steam:open', '自定义 token', 'Bearer sample', 'Basic sample', 'api-key', 'puuid',
    '账号', '密码', 'session', 'summonerId', 'eyJabcdefghijk.abcdefghijkl.abcdefghijkl',
    '12345678', '0123456789abcdef0123456789abcdef', 'aabbccdd-0000-4444-aaaa-112233445566'])
    assert.equal(validReplyText(value), false, String(value))
})

test('仅对固定路径各复核两次，不读取正文、昵称、备注或凭据，不回传原始数据', async () => {
  const raw = event()
  const entry = { ...friend }
  const chat = { ...me }
  for (const source of [raw.data, entry, chat]) {
    for (const key of ['body', 'gameName', 'note', 'statusMessage', 'token', 'password', 'lol', 'summary'])
      Object.defineProperty(source, key, { enumerable: true, get() { throw new Error('禁止读取私有字段') } })
  }
  assert.deepEqual(parseIncoming(raw, since, now), incoming)
  const source = client({ [presence]: chat, [friends]: [entry] })
  assert.equal(await source.check(), 'eligible')
  assert.deepEqual(source.calls, [current, presence, friends, friends, presence, current].map(path => [path]))
})

test('非好友、重复身份、本人、静音、非公开及非离开状态均跳过', async () => {
  for (const fields of [{ isP2PConversationMuted: true }, { privacy: 'PRIVATE' }, { isPublic: false },
    { nameVisibilityType: 'HIDDEN' }, { isBlocked: true }, { isHidden: true }, { isRestricted: true },
    { isAnonymousPlayer: true }, { isBot: true }, { puuid: self.puuid }, { accountId: self.accountId }])
    assert.equal(await client({ [friends]: [{ ...friend, ...fields }] }).check(), 'skip')
  for (const entries of [[], [friend, friend], [friend, { puuid: friend.puuid }], [friend, { accountId: friend.accountId }],
    [friend, { summonerId: String(friend.summonerId) }], [{ gameName: friend.id, id: 'other', summonerId: 11 }]])
    assert.equal(await client({ [friends]: entries }).check(), 'skip')
  for (const fields of [{ [presence]: { ...me, availability: 'chat' } }, { [friends]: [{ ...friend, isP2PConversationMuted: true }] }])
    assert.equal(await client({}, fields).check(), 'skip')
  assert.equal(await client({ [current]: { ...self, summonerId: friend.summonerId },
    [presence]: { ...me, summonerId: friend.summonerId } }).check(), 'skip')
})

test('本人、区服、聊天身份、会话或发送者变化优先停止', async () => {
  for (const fields of [
    { [current]: { ...self, puuid: 'next' } }, { [current]: { ...self, accountId: 123 } },
    { [current]: { ...self, region: 'NA1' } }, { [presence]: { ...me, summonerId: 999 } },
    { [presence]: { ...me, platformId: 'HN1' } }, { [presence]: { ...me, puuid: 'another' } },
    { [presence]: { ...me, id: 'other' } }, { [friends]: [] },
    ...[{ id: 'other' }, { summonerId: 999 }, { puuid: 'another' }, { accountId: 555 },
      { currentPlatformId: 'HN1' }, { region: 'NA1', isP2PConversationMuted: true }]
      .map(change => ({ [friends]: [{ ...friend, ...change }] })),
  ]) assert.equal(await client({}, fields).check(), 'changed')
  for (const key of ['server', 'id', 'messageId', 'summonerId', 'conversationId']) {
    const source = client({ [friends]: (selection, message) => {
      const target = key in selection ? selection : message
      target[key] = 'changed'
      return [friend]
    } })
    assert.equal(await source.check(), 'changed')
  }
})

test('限流、未知格式和证据缺失均不可用，最终换号优先', async () => {
  for (const value of [null, undefined, {}, new LobbyError('badRequest'), new LobbyError('limited'),
    new LobbyError('denied'), new LobbyError('missing'), new LobbyError('timeout'),
    ...['puuid', 'summonerId', 'id', 'platformId', 'isP2PConversationMuted'].map(key => [{ ...friend, [key]: undefined }])])
    assert.equal(await client({ [friends]: value }).check(), 'unavailable')
  assert.equal(await client({ [presence]: { availability: 'away' } }).check(), 'unavailable')
  const source = client({ [friends]: new LobbyError('limited') }, { [current]: { ...self, puuid: 'next' } })
  assert.equal(await source.check(), 'changed')
  assert.equal(source.calls.filter(([path]) => path === friends).length, 1)
})

test('异常读取只记录固定提示，错误原因与原始路径不会进入输出', async context => {
  const warning = context.mock.method(console, 'warn', () => {})
  const source = client({}, { [friends]: new Error('synthetic-private-body') })
  assert.equal(await source.check(), 'unavailable')
  assert.equal(warning.mock.callCount(), 1)
  assert.doesNotMatch(JSON.stringify(warning.mock.calls[0].arguments), /synthetic|sample|chat-7|lol-chat/)
})
