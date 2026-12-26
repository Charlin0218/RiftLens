import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { game, history, profile as owner } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const session = '/lol-gameflow/v1/session'
const phase = '/lol-gameflow/v1/gameflow-phase'
const lobby = '/lol-lobby/v2/lobby'
const received = '/lol-lobby/v2/received-invitations'
const search = '/lol-matchmaking/v1/search'

function setup(context, stage = 'Matchmaking') {
  const self = { ...owner, isLeader: false }
  const data = {
    [current]: owner,
    [session]: { phase: stage },
    [phase]: stage,
    [lobby]: {
      partyId: 'private-room',
      localMember: { ...self },
      members: [self, { puuid: 'private-leader', isLeader: true }],
      gameConfig: { queueId: 420 },
      invitations: [{ invitationId: 'private-out', state: 'Pending' }],
      multiUserChatPassword: 'synthetic-private',
    },
    [received]: [
      {
        invitationId: 'one',
        state: 'Pending',
        fromSummonerName: 'private-name',
      },
      { invitationId: 'two', state: 'Pending' },
      { invitationId: 'three', state: 'Declined' },
    ],
    [search]: {
      lobbyId: 'private-room',
      queueId: 420,
      isCurrentlyInQueue: true,
      searchState: 'Searching',
      timeInQueue: 0,
      estimatedQueueTime: 65.75,
    },
  }
  const calls = []
  const directory = new PlayerDirectory()
  context.after(() => directory.close())
  const { id, server, matches } = historyFor(history([game()]), profile(owner))
  const connection = {
    createSession: () => ({
      async connect() {},
      disconnect() {},
      async read(path) {
        calls.push(path)
        assert.ok(Object.hasOwn(data, path), path)
        const result = data[path]
        if (result instanceof Error) throw result
        return typeof result === 'function' ? result() : result
      },
    }),
  }
  return {
    data,
    calls,
    directory,
    poll: () => directory.roster({ id, server, match: matches[0], connection }),
  }
}

test('房间摘要只提供展示字段，区分收到和已发待回应邀请，保留零秒', async (context) => {
  const { calls, poll } = setup(context)
  assert.deepEqual(await poll(), {
    state: 'idle',
    room: {
      phase: 'Matchmaking',
      queueId: 420,
      memberCount: 2,
      isLeader: false,
      sentCount: 1,
      receivedCount: 2,
      timeInQueue: 0,
      estimatedQueueTime: 65,
    },
  })
  assert.deepEqual(calls, [
    current,
    session,
    received,
    search,
    lobby,
    phase,
    current,
  ])
})

test('房主和有效空列表正常显示，离开房间立即丢弃房间数据', async (context) => {
  const { data, calls, poll } = setup(context, 'Lobby')
  data[lobby].members = [{ ...owner, isLeader: true }]
  data[lobby].localMember.isLeader = true
  data[received] = []
  const { room } = await poll()
  assert.equal(room.isLeader, true)
  assert.equal(room.receivedCount, 0)
  assert.equal(room.timeInQueue, null)
  assert.ok(!calls.includes(search))
  data[session].phase = data[phase] = 'None'
  data[received] = new LobbyError('missing')
  const empty = await poll()
  assert.equal(empty.room.memberCount, null)
  assert.equal(empty.room.sentCount, null)
  assert.equal(empty.room.receivedCount, null)
  assert.equal(calls.filter((path) => path === lobby).length, 1)
})

test('房间被删除、重复身份、区服冲突或本人不符均不沿用上次房间', async (context) => {
  const { data, poll } = setup(context)
  const room = data[lobby]
  for (const next of [
    new LobbyError('missing'),
    { ...room, platformId: 'HN1' },
    { ...room, gameConfig: { ...room.gameConfig, platformId: 'HN1' } },
    { ...room, localMember: { ...room.localMember, currentPlatformId: 'HN1' } },
    {
      ...room,
      members: [
        ...room.members,
        { puuid: 'private-other', summonerId: owner.summonerId },
      ],
    },
    { ...room, members: [...room.members, { puuid: '0000-0000' }] },
    { ...room, members: [...room.members, room.members[0]] },
    { ...room, localMember: room.members[1] },
    { ...room, localMember: { ...room.localMember, summonerId: 99 } },
  ]) {
    data[lobby] = next
    const result = await poll()
    assert.equal(result.room.memberCount, null)
    assert.equal(result.room.estimatedQueueTime, null)
    assert.equal(result.room.receivedCount, 2)
  }
})

test('成员未提供可选编号或房主标记时保留已确认的人数和时长', async (context) => {
  const { data, poll } = setup(context)
  delete data[lobby].members[0].summonerId
  delete data[lobby].localMember.summonerId
  delete data[lobby].members[1].isLeader
  delete data[lobby].invitations
  delete data[search].estimatedQueueTime
  const { room } = await poll()
  assert.equal(room.memberCount, 2)
  assert.equal(room.isLeader, null)
  assert.equal(room.sentCount, null)
  assert.equal(room.estimatedQueueTime, null)
  assert.equal(room.timeInQueue, 0)
})

test('收到邀请访问受限或列表异常时不以已发邀请数代替', async (context) => {
  const { data, poll } = setup(context)
  const invitation = data[received][0]
  for (const failure of [
    new LobbyError('denied'),
    [invitation, invitation],
    [{}],
    null,
  ]) {
    data[received] = failure
    const { room } = await poll()
    assert.equal(room.receivedCount, null)
    assert.equal(room.sentCount, 1)
    assert.equal(room.timeInQueue, 0)
  }
})

test('房主矛盾、时间缺失或为负时分别显示未知', async (context) => {
  const { data, poll } = setup(context)
  data[lobby].localMember.isLeader = true
  data[search].timeInQueue = -1
  data[search].estimatedQueueTime = 0
  const { room } = await poll()
  assert.equal(room.isLeader, null)
  assert.equal(room.timeInQueue, null)
  assert.equal(room.estimatedQueueTime, 0)
  delete data[search].estimatedQueueTime
  assert.equal((await poll()).room.estimatedQueueTime, null)
})

test('换房、换队列或不再搜索时不展示上轮排队耗时', async (context) => {
  const { data, poll } = setup(context)
  const status = data[search]
  for (const change of [
    { lobbyId: 'old' },
    { queueId: 450 },
    { platformId: 'HN1' },
    { isCurrentlyInQueue: false },
    { searchState: 'Canceled' },
  ]) {
    data[search] = { ...status, ...change }
    const { room } = await poll()
    assert.equal(room.memberCount, 2)
    assert.equal(room.timeInQueue, null)
    assert.equal(room.estimatedQueueTime, null)
  }
})

test('限流保留退避信号，确认对局阶段不读搜索时间', async (context) => {
  const { data, calls, poll } = setup(context, 'ReadyCheck')
  assert.equal((await poll()).room.phase, 'ReadyCheck')
  assert.ok(!calls.includes(search))
  data[received] = new LobbyError('limited')
  assert.equal((await poll()).state, 'limited')
  assert.equal(calls.at(-1), received)
})

test('阶段变化不再送出旧摘要，切号或切区返回 changed', async (context) => {
  const { data, poll } = setup(context)
  data[phase] = 'ChampSelect'
  assert.deepEqual(await poll(), { state: 'idle' })
  data[phase] = 'Matchmaking'
  for (const changed of [
    { ...owner, puuid: 'next-owner' },
    { ...owner, currentPlatformId: 'HN1' },
  ]) {
    let first = true
    data[current] = () => {
      if (first) {
        first = false
        return owner
      }
      return changed
    }
    assert.deepEqual(await poll(), { state: 'changed' })
  }
})

test('迟到的排队结果不能覆盖新阶段或恢复已撤销的房间', async (context) => {
  const { data, poll } = setup(context)
  const started = Promise.withResolvers()
  const late = Promise.withResolvers()
  data[search] = () => {
    started.resolve()
    return late.promise
  }
  const waiting = poll()
  await started.promise
  data[session] = { phase: 'ReadyCheck' }
  data[phase] = 'ReadyCheck'
  assert.equal((await poll()).room.phase, 'ReadyCheck')
  late.resolve(null)
  assert.deepEqual(await waiting, { state: 'cancelled' })
})
