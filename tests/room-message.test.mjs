import assert from 'node:assert/strict'
import test from 'node:test'

import { clientRequest } from '../desktop-build/client-commands.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { ToolSession } from '../desktop-build/tool-session.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const { id, server, matches } = historyFor(history([game()]), profile(self))
const text = '我们先布置视野'
const channel = 'lol-champ-select-001@room.test'
const phase = '/lol-gameflow/v1/gameflow-phase'
const room = '/lol-chat/v1/conversations'
const draft = '/lol-champ-select/v1/session'
const lobby = '/lol-lobby/v2/lobby'
const current = '/lol-summoner/v1/current-summoner'
const flow = '/lol-gameflow/v1/session'
const participants = room + '/' + encodeURIComponent(channel) + '/participants'

function setup(stage = 'ChampSelect') {
  const paths = {
    [current]: { ...self, platformId: server },
    [phase]: stage,
    [flow]: { phase: stage, gameData: { gameId: 1234 } },
    [lobby]: {
      partyId: 'party-1',
      localMember: { ...self, isSpectator: false },
      gameConfig: { isCustom: true },
      multiUserChatId: channel,
    },
    [draft]: {
      gameId: 1234,
      localPlayerCellId: 0,
      myTeam: [{ cellId: 0, ...self }],
      chatDetails: { multiUserChatId: channel },
    },
    [room]: [
      {
        type: stage === 'Lobby' ? 'customGame' : 'championSelect',
        id: channel,
        isMuted: false,
      },
    ],
    [participants]: [self, { puuid: 'other', summonerId: 56 }],
  }
  const writes = []
  const prompts = []
  const state = { confirm: () => true, onWrite: () => undefined, reads: [] }
  const selection = {
    id,
    server,
    match: matches[0],
    connection: {
      createSession: () => ({
        async connect() {},
        disconnect() {},
        async read(path) {
          state.reads.push(path)
          if (!Object.hasOwn(paths, path)) throw new Error('意外读取')
          return structuredClone(paths[path])
        },
        async write(command) {
          writes.push(clientRequest(command))
          return state.onWrite()
        },
      }),
    },
  }
  const session = new ToolSession(
    new PlayerDirectory(),
    () => selection,
    async (action, label) => {
      prompts.push({ action, label })
      return state.confirm()
    },
    () => session.close(),
  )
  return {
    session,
    paths,
    writes,
    prompts,
    state,
    send: () => session.act(id, 'room', text),
  }
}

for (const stage of ['ChampSelect', 'Lobby']) {
  test(
    stage + ' 需要显式确认，提交后冷却，固定私有路径且无身份透传',
    async () => {
      const { state, writes, prompts, send } = setup(stage)
      state.confirm = () => false
      assert.deepEqual(await send(), { state: 'cancelled' })
      assert.deepEqual(writes, [])
      state.confirm = () => true
      assert.deepEqual(await send(), { state: 'submitted' })
      assert.deepEqual(await send(), { state: 'cooldown' })
      assert.equal(prompts.length, 2)
      assert.match(prompts[0].label, /含本人 2 人/)
      assert.ok(prompts[0].label.includes(text))
      assert.doesNotMatch(prompts[0].label, /sample-self|001|1234|party-1/)
      assert.deepEqual(writes, [
        {
          method: 'post',
          url: room + '/lol-champ-select-001%40room.test/messages',
          data: { type: 'chat', isHistorical: false, body: text },
        },
      ])
    },
  )
}
test('越权、命令或自带地址的输入不会读取或弹窗，通道拒绝路径注入', async () => {
  const { session, state, writes, prompts } = setup()
  for (const target of [
    '/all hi',
    '请打开 https://example.org',
    '密钥',
    'hi\nhi',
    { channel, text },
    '',
    '字'.repeat(121),
  ])
    assert.equal((await session.act(id, 'room', target)).state, 'invalid')
  assert.equal((await session.act('other', 'room', text)).state, 'offline')
  for (const invalid of [
    '../room',
    'a/b',
    'room%2fother',
    'room?argument',
    'room#fragment',
    'x\\z',
  ])
    assert.throws(() =>
      clientRequest({
        kind: 'roomMessage',
        body: text,
        conversationId: invalid,
      }),
    )
  assert.deepEqual([state.reads, prompts, writes], [[], [], []])
})
test('普通大厅、无本人、重复身份、非选人、串局、异区和静音均无法确认', async () => {
  for (const change of [
    (paths) => (paths[phase] = 'InProgress'),
    (paths) => {
      paths[phase] = 'Lobby'
      paths[lobby].gameConfig.isCustom = false
    },
    (paths) => (paths[draft].localPlayerCellId = 2),
    (paths) => (paths[draft].gameId = 222),
    (paths) => (paths[draft].chatDetails.multiUserChatId = 'other'),
    (paths) => (paths[current].platformId = 'HN11'),
    (paths) => (paths[room][0].isMuted = true),
    (paths) => (paths[room][0].type = 'chat'),
    (paths) => paths[room].push({ ...paths[room][0] }),
    (paths) => (paths[participants][0] = { ...self, summonerId: 22 }),
    (paths) => paths[participants].push(self),
    (paths) => (paths[participants][1].platformId = 'NA1'),
  ]) {
    const { paths, writes, prompts, send } = setup()
    change(paths)
    assert.equal((await send()).state, 'noRoom')
    assert.deepEqual([writes, prompts], [[], []])
  }
})
test('确认期间切局、成员变化和房间变化均拒绝，重复点击只开一次确认', async () => {
  for (const change of [
    (paths) => (paths[phase] = 'GameStart'),
    (paths) => (paths[participants][1].summonerId = 63),
    (paths) => {
      paths[draft].gameId = 222
      paths[flow].gameData.gameId = 222
    },
    (paths) => (paths[current].accountId = 77),
    (paths) => (paths[room][0].id = 'other'),
  ]) {
    const { paths, writes, prompts, state, send } = setup()
    state.confirm = () => {
      change(paths)
      return true
    }
    const [one, two] = await Promise.all([send(), send()])
    assert.equal(one.state, 'stale')
    assert.equal(two.state, 'busy')
    assert.equal(prompts.length, 1)
    assert.deepEqual(writes, [])
  }
  const { paths, writes, state, send } = setup('Lobby')
  state.confirm = () => {
    paths[lobby].partyId = 'other'
    return true
  }
  assert.equal((await send()).state, 'stale')
  assert.deepEqual(writes, [])
})
test('关闭会话拒绝待确认操作，回执丢失、矛盾和写后断连均不重试', async () => {
  const pending = setup()
  pending.state.confirm = () => {
    pending.session.close()
    return true
  }
  assert.equal((await pending.send()).state, 'cancelled')
  assert.equal(pending.writes.length, 0)
  for (const onWrite of [
    () => {
      throw new LobbyError('timeout')
    },
    () => ({ body: 'other' }),
    (session) => session.close(),
  ]) {
    const { session, state, send, writes } = setup()
    state.onWrite = () => onWrite(session)
    assert.equal((await send()).state, 'unverified')
    await send()
    assert.equal(writes.length, 1)
  }
})
