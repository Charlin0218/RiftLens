import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { QueueFlow, queueRequest, startingRoom } from '../desktop-build/queue-flow.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const phase = '/lol-gameflow/v1/gameflow-phase'
const session = '/lol-gameflow/v1/session'
const lobby = '/lol-lobby/v2/lobby'
const search = '/lol-matchmaking/v1/search'
const start = 'startMatchmaking'
const cancel = 'cancelMatchmaking'
const reconnect = 'reconnect'
const { id, server, matches } = historyFor(history([game()]), profile(self))
const base = { account: id, version: 1, expiresAt: 120000 }
const solo = { ...base, start: true, leaderConfirmed: true, queueId: 420, mode: 'solo' }
const timed = { ...solo, requeue: 'fixed-duration', timeoutSeconds: 20 }
const teammate = { puuid: 'sample-ally', summonerId: 88, isLeader: false }
test('只有主进程能设定版本和期限，用户确认的房间变更后不得发起匹配',async()=>{
 const input={account:id,start:true,queueId:420,mode:'solo',leaderConfirmed:true}
 for(const patch of [{version:1},{expiresAt:90},{account:'other'},{leaderConfirmed:false},{queueId:undefined},{extra:1}])assert.equal(queueRequest({...input,...patch},id,1,120000),null)
 const plan=queueRequest(input,id,1,120000)
 const selection={id,server,match:matches[0]}
 const mock=fixture(solo)
 const started=await startingRoom(mock.read,selection,plan)
 assert.equal(started.state,'ready')
 const other=new QueueFlow(()=>1000)
 assert.equal(other.configure(plan,'different-party'),true)
 const result=await other.tick(mock.read,mock.write,selection,new AbortController().signal)
 assert.equal(result.state,'manual')
 assert.equal(mock.writes.length,0)
})

const confirmed = { cancelledByThisRequest: true }

function fixture(plan) {
  let now = 1000
  const flow = new QueueFlow(() => now)
  const controller = new AbortController()
  const selection = { id, server, match: matches[0] }
  const owner = { ...self, isLeader: true, allowedStartActivity: true }
  const room = {
    partyId: 'sample-party', version: 7, canStartActivity: true,
    localMember: { ...owner }, members: [owner], invitations: [],
    gameConfig: { queueId: 420, gameMode: 'CLASSIC', isCustom: false },
  }
  const match = {
    gameId: '9988', queue: { id: 420 }, isCustomGame: false,
    teamOne: [teammate], teamTwo: [self],
  }
  const status = {
    isCurrentlyInQueue: false, searchState: 'Invalid', errors: [],
    lowPriorityData: { penaltyTime: 0, penaltyTimeRemaining: 0 },
    readyCheck: { state: 'Invalid' }, lobbyId: '', queueId: 0,
  }
  const data = {
    [current]: { ...self }, [phase]: 'Lobby', [session]: { phase: 'Reconnect', gameData: match },
    [lobby]: room, [search]: status,
  }
  const reads = []
  const writes = []
  const hooks = {}
  async function read(path) {
    reads.push(path)
    await hooks.read?.(path, reads.filter((value) => value === path).length)
    return structuredClone(data[path])
  }
  async function write(command) {
    writes.push(structuredClone(command))
    if (hooks.write) return hooks.write(command)
    return command.kind === start ? { startedSearchId: 'sample-search' } : undefined
  }
  const advance = (ms) => { now += ms }
  function tick(signal = controller.signal) {
    return flow.tick(read, write, selection, signal)
  }
  function checkWrites(...kinds) {
    assert.deepEqual(writes, kinds.map((kind) => ({ kind })))
    assert.ok(reads.every((path) => Object.hasOwn(data, path)), '只读取白名单路径')
  }
  async function beginSearch() {
    assert.equal((await tick()).state, 'countdown')
    advance(5000)
    assert.deepEqual(await tick(), { state: 'submitted', action: start, deadline: null })
    checkWrites(start)
    data[phase] = 'Matchmaking'
    room.canStartActivity = false
    Object.assign(status, {
      queueId: 420, lobbyId: room.partyId, searchState: 'Searching', searchId: 'sample-search',
      isCurrentlyInQueue: true, estimatedQueueTime: 12, timeInQueue: 0,
    })
  }
  function backToLobby() {
    data[phase] = 'Lobby'
    room.canStartActivity = true
    status.isCurrentlyInQueue = false
    status.searchState = 'Canceled'
  }
  if (plan) assert.equal(flow.configure(plan), true)
  return { flow, tick, controller, selection, data, room, status, match, read, write, reads, writes,
    hooks, advance, checkWrites, beginSearch, backToLobby }
}

test('默认关闭，缺确认、版本、队列、模式或截止时间均不得读写', async () => {
  const client = fixture()
  assert.equal((await client.tick()).state, 'disabled')
  assert.equal(client.flow.configure(base), true)
  assert.equal((await client.tick()).state, 'disabled')
  for (const invalid of [
    { leaderConfirmed: false }, { mode: undefined }, { queueId: 0 }, { minimumMembers: 2 },
    { account: 'raw-id' }, { version: 0 }, { expiresAt: undefined }, { delaySeconds: -1 },
    { requeue: 'fixed-duration' }, { requeue: 'unknown' }, { url: '/not-allowed' },
  ]) {
    assert.equal(client.flow.configure({ ...solo, version: 2, ...invalid }), false)
    assert.equal((await client.tick()).state, 'invalid')
  }
  assert.equal(client.flow.configure({ ...solo, version: 2, expiresAt: 1000 }), false)
  assert.equal((await client.tick()).state, 'expired')
  assert.deepEqual(client.reads, [])
  client.checkWrites()
})

test('只在本人当前的 Reconnect 局连续满十秒后重连一次，离开阶段重置计时', async () => {
  const client = fixture({ ...base, reconnect: true })
  assert.equal((await client.tick()).state, 'idle')
  client.data[phase] = 'Reconnect'
  assert.deepEqual(await client.tick(), { state: 'countdown', action: null, deadline: 11000 })
  client.advance(9999)
  assert.equal((await client.tick()).state, 'countdown')
  client.data[phase] = 'InProgress'
  assert.equal((await client.tick()).state, 'idle')
  client.data[phase] = 'Reconnect'
  assert.equal((await client.tick()).deadline, 20999)
  client.checkWrites()
  client.advance(10000)
  assert.deepEqual(await client.tick(), { state: 'submitted', action: reconnect, deadline: null })
  await client.tick()
  client.flow.configure({ ...base, version: 2, reconnect: true })
  await client.tick()
  client.advance(15000)
  await client.tick()
  client.checkWrites(reconnect)
  assert.ok(!client.reads.includes(lobby) && !client.reads.includes(search))
})

test('重连拒绝未知本人、观战、重复身份、自定义、局号漂移和二次阶段变化', async () => {
  for (const change of [
    (client) => { client.match.teamTwo = [] },
    (client) => { client.match.teamOne = [self] },
    (client) => { client.match.teamTwo = [{ ...self, isSpectator: true }] },
    (client) => { client.data[session].isSpectating = true },
    (client) => { client.match.teamOne = [{ puuid: 'hidden', summonerId: self.summonerId }] },
    (client) => { client.match.teamTwo = [{ ...self, summonerId: 222 }] },
    (client) => { client.match.isCustomGame = true },
    (client) => { client.match.gameId = '9989' },
    (client) => { client.data[session].phase = 'InProgress' },
    (client) => { client.data[phase] = 'GameStart' },
  ]) {
    const client = fixture({ ...base, reconnect: true })
    client.data[phase] = 'Reconnect'
    await client.tick()
    client.advance(10000)
    client.hooks.read = (path, count) => { if (path === session && count === 3) change(client) }
    assert.notEqual((await client.tick()).state, 'submitted')
    assert.equal(client.reads.filter((path) => path === session).length, 3)
    client.checkWrites()
  }
})

test('房主确认延迟开始，一轮一条语义命令，默认不管理超时和回房重排', async () => {
  const client = fixture(solo)
  assert.deepEqual(await client.tick(), { state: 'countdown', action: null, deadline: 6000 })
  client.advance(4999)
  assert.equal((await client.tick()).deadline, 6000)
  client.checkWrites()
  client.advance(1)
  client.reads.length = 0
  assert.equal((await client.tick()).action, start)
  assert.deepEqual(client.reads, [current, phase, lobby, search, lobby, search, phase, current, current])
  client.data[phase] = 'Matchmaking'
  client.advance(60000)
  await client.tick()
  client.backToLobby()
  await client.tick()
  client.checkWrites(start)
})

test('迟到的 v1 和重复的 v2 不撤销当前授权，也不重置 v2 的原倒计时', async () => {
  const client = fixture({ ...solo, version: 2 })
  const countdown = { state: 'countdown', action: null, deadline: 6000 }
  assert.deepEqual(await client.tick(), countdown)
  client.advance(2000)
  assert.equal(client.flow.configure(solo, 'old-party'), false)
  assert.equal(client.flow.configure({ ...solo, queueId: 0 }), false)
  assert.deepEqual(await client.tick(), countdown)
  assert.equal(client.flow.configure({ ...solo, version: 2, delaySeconds: 0 }), false)
  client.advance(2999)
  assert.deepEqual(await client.tick(), countdown)
  client.checkWrites()
  const late = []
  client.hooks.read = (path) => {
    if (path === lobby) late.push(client.flow.configure(solo))
  }
  client.advance(1)
  assert.deepEqual(await client.tick(), { state: 'submitted', action: start, deadline: null })
  assert.deepEqual(late, [false, false])
  await client.tick()
  client.checkWrites(start)
})

test('组队等待人数、邀请及处罚解除后重新倒计时，可显式关闭等待邀请', async () => {
  const client = fixture({ ...solo, mode: 'party', minimumMembers: 3 })
  assert.equal((await client.tick()).state, 'waiting')
  client.room.members.push(teammate)
  assert.equal((await client.tick()).state, 'waiting')
  client.room.members.push({ ...teammate, puuid: 'sample-third', summonerId: 99 })
  client.room.invitations.push({ state: 'Pending' })
  assert.equal((await client.tick()).state, 'waiting')
  client.room.invitations = []
  client.status.errors = [{ penaltyTimeRemaining: 20 }]
  assert.equal((await client.tick()).state, 'waiting')
  client.advance(20000)
  client.status.errors = []
  assert.equal((await client.tick()).deadline, 26000)
  client.advance(5000)
  await client.tick()
  client.checkWrites(start)
  const immediate = fixture({ ...solo, waitForInvitees: false, delaySeconds: 0 })
  immediate.room.invitations.push({ state: 'Pending' })
  await immediate.tick()
  immediate.checkWrites(start)
})

test('本人、成员、队伍模式、队列、限制、邀请和大厅可开始条件不完整时零写', async () => {
  for (const change of [
    (room) => { room.localMember.puuid = 'another' },
    (room) => { room.localMember.isLeader = false },
    (room) => { room.localMember.allowedStartActivity = false },
    (room) => { room.members[0].isLeader = false },
    (room) => { room.members[0].isSpectator = true },
    (room) => { room.members.push(teammate) },
    (room) => { room.gameConfig.isCustom = true },
    (room) => { room.gameConfig.queueId = 450 },
    (room) => { room.gameConfig.gameMode = '' },
    (room) => { room.gameConfig.allowablePremadeSizes = [2] },
    (room) => { room.invitations = undefined },
    (room) => { room.restrictions = [{}] },
    (room) => { room.canStartActivity = false },
  ]) {
    const client = fixture({ ...solo, delaySeconds: 0 })
    change(client.room)
    await client.tick()
    client.checkWrites()
  }
})

test('写前复核大厅版本、成员、本人、阶段及授权，任何一项变化都停止旧轮次', async () => {
  for (const change of [
    (client) => { client.room.version++ },
    (client) => { client.room.partyId = 'replacement' },
    (client) => { client.room.members[1] = { ...teammate, puuid: 'replacement' } },
    (client) => { client.room.members[0].isLeader = false },
    (client) => { client.room.invitations = [{ state: 'Pending' }] },
    (client) => { client.data[phase] = 'ReadyCheck' },
    (client) => { client.status.isCurrentlyInQueue = true },
    (client) => { client.data[current].accountId++ },
    (client) => { client.flow.configure({ ...base, version: 2 }) },
    (client) => { client.advance(120000) },
    (client) => { client.flow.stop() },
    (client) => { client.flow.takeOver() },
    (client) => { client.controller.abort() },
  ]) {
    const client = fixture({ ...solo, mode: 'party', delaySeconds: 0 })
    client.room.members.push(teammate)
    client.hooks.read = (path, count) => { if (path === lobby && count === 2) change(client) }
    await client.tick()
    client.checkWrites()
  }
})

test('固定超时扣除低优先级惩罚，明确确认取消后再次延时，最多重排一次', async () => {
  const client = fixture(timed)
  await client.beginSearch()
  client.status.lowPriorityData.penaltyTime = 5
  client.advance(24000)
  client.status.timeInQueue = 24
  assert.deepEqual(await client.tick(), { state: 'searching', action: null, deadline: 31000 })
  client.advance(1000)
  client.status.timeInQueue = 25
  client.hooks.write = ({ kind }) => kind === cancel ? confirmed : undefined
  assert.deepEqual(await client.tick(), { state: 'submitted', action: cancel, deadline: null })
  client.checkWrites(start, cancel)
  client.backToLobby()
  assert.equal((await client.tick()).deadline, 36000)
  client.advance(4999)
  await client.tick()
  client.checkWrites(start, cancel)
  client.advance(1)
  assert.equal((await client.tick()).action, start)
  client.data[phase] = 'Matchmaking'
  client.advance(50000)
  assert.equal((await client.tick()).state, 'done')
  client.backToLobby()
  await client.tick()
  client.checkWrites(start, cancel, start)
})

test('预计时长需为正，计时未到、受罚、预计值上调或已进入接受阶段都不能取消', async () => {
  const client = fixture({ ...solo, requeue: 'estimated-duration' })
  await client.beginSearch()
  client.status.estimatedQueueTime = 0
  assert.equal((await client.tick()).deadline, null)
  client.status.estimatedQueueTime = 17
  assert.equal((await client.tick()).deadline, 23000)
  client.advance(17000)
  client.status.timeInQueue = 17
  client.status.lowPriorityData.penaltyTimeRemaining = 1
  assert.equal((await client.tick()).state, 'searching')
  client.status.lowPriorityData.penaltyTimeRemaining = 0
  client.reads.length = 0
  client.hooks.read = (path, count) => {
    if (path === search && count === 2) client.status.estimatedQueueTime = 30
  }
  await client.tick()
  client.checkWrites(start)
  const due = fixture({ ...solo, requeue: 'estimated-duration' })
  await due.beginSearch()
  due.advance(12000)
  due.status.timeInQueue = 12
  assert.equal((await due.tick()).action, cancel)
  due.checkWrites(start, cancel)
})

test('无归因证明时普通成功、空值或模糊回执均停止，返回大厅也不重排', async () => {
  for (const receipt of [undefined, null, true, { ok: true }, { status: 204 },
    { cancelledByThisRequest: false }, { ...confirmed, manual: true }]) {
    const client = fixture(timed)
    await client.beginSearch()
    client.advance(20000)
    client.status.timeInQueue = 20
    client.hooks.write = () => receipt
    assert.deepEqual(await client.tick(), { state: 'unverified', action: cancel, deadline: null })
    client.backToLobby()
    client.advance(60000)
    await client.tick()
    client.checkWrites(start, cancel)
  }
})

test('绝不接管外部排队，手动回房、队伍或搜索身份改变、计时倒退均永久停止旧授权', async () => {
  const manual = fixture(timed)
  manual.data[phase] = 'Matchmaking'
  assert.equal((await manual.tick()).state, 'manual')
  manual.backToLobby()
  await manual.tick()
  manual.advance(5000)
  await manual.tick()
  manual.checkWrites()
  for (const change of [
    (client) => client.backToLobby(),
    (client) => { client.status.searchState = 'Canceled' },
    (client) => { client.status.searchState = 'Found' },
    (client) => { client.status.readyCheck.state = 'InProgress' },
    (client) => { client.status.isCurrentlyInQueue = false },
    (client) => { client.status.queueId = 450 },
    (client) => { client.status.lobbyId = 'other' },
    (client) => { client.status.timeInQueue = 1 },
    (client) => { client.status.timeInQueue = 220 },
    (client) => { client.room.localMember.isLeader = false },
    (client) => { client.room.members.push(teammate) },
    (client) => { client.room.partyId = 'another' },
  ]) {
    const client = fixture(timed)
    await client.beginSearch()
    client.advance(10000)
    client.status.timeInQueue = 10
    await client.tick()
    client.advance(10000)
    client.status.timeInQueue = 20
    change(client)
    await client.tick()
    client.backToLobby()
    client.advance(30000)
    await client.tick()
    client.checkWrites(start)
  }
})

test('同房同队手动重排后计时仍递增，第 25 秒连续读到 20 秒也不能取消新搜索', async () => {
  const client = fixture({ ...timed, mode: 'party' })
  client.room.members.push(teammate)
  await client.beginSearch()
  client.advance(2000)
  client.status.timeInQueue = 2
  assert.equal((await client.tick()).state, 'searching')
  // 第 5 秒手动重排，房间、队友与队列均未变化，期间没有观察到回房。
  client.advance(23000)
  client.status.timeInQueue = 20
  client.hooks.write = () => confirmed
  const stopped = { state: 'manual', action: null, deadline: null }
  assert.deepEqual(await client.tick(), stopped)
  assert.deepEqual(await client.tick(), stopped)
  client.advance(5000)
  client.status.timeInQueue = 25
  assert.deepEqual(await client.tick(), stopped)
  client.checkWrites(start)
})

test('同房同队连续搜索仍按时取消一次，普通回执不能触发重排', async () => {
  const client = fixture({ ...timed, mode: 'party' })
  client.room.members.push(teammate)
  await client.beginSearch()
  client.advance(2000)
  client.status.timeInQueue = 2
  assert.equal((await client.tick()).deadline, 26000)
  client.advance(23000)
  client.status.timeInQueue = 25
  assert.deepEqual(await client.tick(), { state: 'unverified', action: cancel, deadline: null })
  client.backToLobby()
  client.advance(10000)
  await client.tick()
  client.checkWrites(start, cancel)
})

test('秒级取整的连续搜索可正常超时，提交与实际计时都达标才可取消', async () => {
  const client = fixture({ ...solo, requeue: 'estimated-duration' })
  await client.beginSearch()
  client.advance(2250)
  client.status.timeInQueue = 2
  assert.equal((await client.tick()).state, 'searching')
  client.advance(9800)
  client.status.timeInQueue = 11.9
  assert.equal((await client.tick()).state, 'searching')
  client.checkWrites(start)
  client.advance(150)
  client.status.timeInQueue = 12
  assert.equal((await client.tick()).state, 'unverified')
  client.checkWrites(start, cancel)
})

test('搜索版本变化、计时不连续或最后一次读取耗时过长时停止管理', async () => {
  for (const scenario of ['version', 'progress', 'search', 'account']) {
    const client = fixture(timed)
    await client.beginSearch()
    client.status.version = 4
    client.advance(2000)
    client.status.timeInQueue = scenario === 'progress' ? 2.6 : 2
    assert.equal((await client.tick()).state, 'searching')
    client.advance(18500)
    client.status.timeInQueue = scenario === 'progress' ? 20 : 20.5
    if (scenario === 'version') client.status.version = 5
    client.reads.length = 0
    client.hooks.read = (path, count) => {
      if (count !== 2) return
      if (scenario === 'search' && path === search) client.advance(5000)
      if (scenario === 'account' && path === current) client.advance(1000)
    }
    assert.equal((await client.tick()).state, 'manual', scenario)
    assert.equal((await client.tick()).state, 'manual', scenario)
    client.checkWrites(start)
  }
})

test('取消前二次核查搜索和阶段，取消已确认也不能跨房间、跨账号或忽略手动接管', async () => {
  for (const change of [
    (client) => { client.data[phase] = 'ReadyCheck' },
    (client) => { client.status.searchState = 'Found' },
    (client) => { client.status.timeInQueue = 0 },
    (client) => { client.status.version = 8 },
    (client) => { client.status.lowPriorityData.penaltyTimeRemaining = 1 },
  ]) {
    const client = fixture(timed)
    await client.beginSearch()
    client.advance(20000)
    client.status.timeInQueue = 20
    client.reads.length = 0
    client.hooks.read = (path, count) => { if (path === search && count === 2) change(client) }
    await client.tick()
    client.checkWrites(start)
  }
  for (const change of [
    (client) => { client.room.partyId = 'other' },
    (client) => { client.room.localMember.isLeader = false },
    (client) => { client.data[current].puuid = 'another' },
    (client) => { client.room.invitations.push({ state: 'Pending' }) },
    (client) => client.flow.takeOver(),
    (client) => client.flow.stop(),
  ]) {
    const client = fixture(timed)
    await client.beginSearch()
    client.advance(20000)
    client.status.timeInQueue = 20
    client.hooks.write = () => confirmed
    await client.tick()
    client.backToLobby()
    await client.tick()
    change(client)
    client.advance(5000)
    await client.tick()
    client.checkWrites(start, cancel)
  }
})

test('并发轮询不排队，写前断连和迟到读结果不产生后续读写', async () => {
  const client = fixture({ ...solo, delaySeconds: 0 })
  const readGate = Promise.withResolvers()
  const pending = Promise.withResolvers()
  client.hooks.read = async (path, count) => {
    if (path === current && count === 2) {
      pending.resolve()
      await readGate.promise
    }
  }
  const first = client.tick()
  await pending.promise
  const previous = client.reads.length
  const duplicates = await Promise.all(Array.from({ length: 10 }, () => client.tick()))
  assert.ok(duplicates.every((entry) => entry.state === 'busy'))
  client.controller.abort()
  readGate.resolve()
  assert.equal((await first).state, 'stopped')
  assert.equal((await client.tick(new AbortController().signal)).state, 'stopped')
  assert.equal(client.reads.length, previous)
  client.checkWrites()
})

test('写入途中断连、停止、手动接管、换版本或到期，迟到回执不能触发回读和重排', async () => {
  for (const change of [
    (client) => client.controller.abort(),
    (client) => client.flow.stop(),
    (client) => client.flow.takeOver(),
    (client) => client.flow.configure({ ...base, version: 2 }),
    (client) => client.advance(120000),
  ]) {
    const client = fixture(timed)
    await client.beginSearch()
    client.advance(20000)
    client.status.timeInQueue = 20
    const writeGate = Promise.withResolvers()
    const sent = Promise.withResolvers()
    client.hooks.write = () => {
      sent.resolve()
      return writeGate.promise
    }
    const pending = client.tick()
    await sent.promise
    assert.equal((await client.tick()).state, 'busy')
    const previous = client.reads.length
    change(client)
    writeGate.resolve(confirmed)
    assert.notEqual((await pending).state, 'submitted')
    client.backToLobby()
    await client.tick()
    assert.equal(client.reads.length, previous)
    client.checkWrites(start, cancel)
  }
})

test('三种写操作异常均只调用一次，写后读取异常返回未核实，输出不含原始错误', async () => {
  for (const kind of [start, cancel, reconnect]) {
    const client = fixture(kind === reconnect ? { ...base, reconnect: true } : timed)
    if (kind === cancel) {
      await client.beginSearch()
      client.advance(20000)
      client.status.timeInQueue = 20
    } else {
      if (kind === reconnect) client.data[phase] = 'Reconnect'
      await client.tick()
      client.advance(10000)
    }
    client.hooks.write = () => { throw new Error('private-payload') }
    assert.deepEqual(await client.tick(), { state: 'unverified', action: kind, deadline: null })
    await client.tick()
    client.checkWrites(...(kind === cancel ? [start, cancel] : [kind]))
  }
  const client = fixture({ ...solo, delaySeconds: 0 })
  client.hooks.read = (path, count) => {
    if (path === current && count === 3) throw new LobbyError('timeout')
  }
  assert.deepEqual(await client.tick(), { state: 'unverified', action: start, deadline: null })
  await client.tick()
  client.checkWrites(start)
})

test('账号、版本与截止时间绑定授权，切号和到期立即停止', async () => {
  const client = fixture(solo)
  await client.tick()
  client.data[current].summonerId++
  assert.equal((await client.tick()).state, 'changed')
  client.data[current] = self
  assert.equal(client.flow.configure(solo), false)
  assert.equal(client.flow.configure({ ...solo, version: 2, expiresAt: 2000 }), true)
  assert.equal((await client.tick()).deadline, 2000)
  client.advance(1000)
  assert.equal((await client.tick()).state, 'expired')
  client.checkWrites()
  const after = fixture({ ...solo, delaySeconds: 0 })
  after.hooks.write = () => { after.data[current].accountId++ }
  assert.deepEqual(await after.tick(), { state: 'changed', action: start, deadline: null })
  await after.tick()
  after.checkWrites(start)
})

test('未创建搜索资源只允许首次启动时连续两次明确缺失，禁止把搜索失联解释成取消成功', async () => {
  const missing = (path) => {
    if (path === search) throw new LobbyError('missing')
  }
  const initial = fixture({ ...solo, delaySeconds: 0 })
  initial.hooks.read = missing
  assert.equal((await initial.tick()).action, start)
  assert.equal(initial.reads.filter((path) => path === search).length, 2)
  initial.checkWrites(start)
  const unstable = fixture({ ...solo, delaySeconds: 0 })
  unstable.hooks.read = (path, count) => { if (count === 2) missing(path) }
  await unstable.tick()
  unstable.checkWrites()
  const inQueue = fixture(timed)
  await inQueue.beginSearch()
  inQueue.hooks.read = missing
  inQueue.advance(30000)
  assert.equal((await inQueue.tick()).state, 'unavailable')
  inQueue.backToLobby()
  await inQueue.tick()
  inQueue.checkWrites(start)
  for (const issue of ['timeout', 'denied', 'limited', 'unreachable']) {
    const client = fixture({ ...solo, delaySeconds: 0 })
    client.hooks.read = (path) => { if (path === search) throw new LobbyError(issue) }
    assert.equal((await client.tick()).state, issue === 'unreachable' ? 'unavailable' : issue)
    assert.equal(client.reads.at(-1), search)
    client.checkWrites()
  }
})

test('第一次等待期间只允许原房间补人，不能换房继承房主确认或重复计入同一队友', async () => {
  const client = fixture({ ...solo, mode: 'party', delaySeconds: 0 })
  assert.equal((await client.tick()).state, 'waiting')
  client.room.partyId = 'other'
  client.room.members.push(teammate)
  assert.equal((await client.tick()).state, 'manual')
  client.checkWrites()
  for (const duplicate of [{ ...teammate, puuid: 'duplicate' }, { ...teammate, summonerId: 99 }]) {
    const party = fixture({ ...solo, mode: 'party', minimumMembers: 3, delaySeconds: 0 })
    party.room.members.push(teammate, duplicate)
    await party.tick()
    party.checkWrites()
  }
})

test('同一授权并发轮询只发出一条命令，切换账户摘要或跨区不能读写旧计划', async () => {
  const client = fixture({ ...solo, delaySeconds: 0 })
  const results = await Promise.all(Array.from({ length: 10 }, () => client.tick()))
  assert.equal(results.filter((entry) => entry.state === 'submitted').length, 1)
  assert.equal(results.filter((entry) => entry.state === 'busy').length, 9)
  client.checkWrites(start)
  const swapped = fixture(solo)
  swapped.selection.id = 'a'.repeat(64)
  assert.equal((await swapped.tick()).state, 'changed')
  assert.deepEqual(swapped.reads, [])
  const region = fixture(solo)
  region.selection.server = 'HN1'
  assert.equal((await region.tick()).state, 'changed')
  assert.deepEqual(region.reads, [current])
  region.checkWrites()
})

test('只确认本人即可重连，局内其他玩家可匿名，响应显式区服冲突则停止', async () => {
  for (const platformId of ['hn10', 'HN1']) {
    const client = fixture({ ...base, reconnect: true })
    client.data[current].platformId = 'HN10'
    client.data[phase] = 'Reconnect'
    client.match.teamOne = [{ puuid: '', summonerId: 0 }, {}]
    assert.equal((await client.tick()).state, 'countdown')
    client.advance(10000)
    client.data[current].currentPlatformId = platformId
    const same = platformId === 'hn10'
    assert.equal((await client.tick()).state, same ? 'submitted' : 'changed')
    client.checkWrites(...(same ? [reconnect] : []))
  }
})

test('轮询间手动停止会清除倒计时，旧版本与过期授权均不能恢复，重新确认后独立计时', async () => {
  const client = fixture(solo)
  await client.tick()
  client.flow.takeOver()
  client.advance(10000)
  assert.equal((await client.tick()).state, 'manual')
  assert.equal(client.flow.configure(solo), false)
  assert.equal(client.flow.configure({ ...solo, version: 2 }), true)
  assert.equal((await client.tick()).deadline, 16000)
  client.advance(5000)
  assert.equal((await client.tick()).action, start)
  client.checkWrites(start)
})

test('房间和秒级计时完全一致也不能据此取消，必须有本次启动的独立搜索标识', async () => {
  for (const proof of ['none', 'manual', 'absent']) {
    const client = fixture(timed)
    client.hooks.write = () => proof === 'none' ? undefined : { startedSearchId: 'owned' }
    await client.beginSearch()
    if (proof === 'manual') client.status.searchId = 'new-search'
    else delete client.status.searchId
    client.advance(100)
    await client.tick()
    client.advance(20400)
    client.status.timeInQueue = 20
    const reached = await client.tick()
    assert.ok(['manual', 'queue-timeout'].includes(reached.state))
    assert.equal(reached.action, null)
    await client.tick()
    client.checkWrites(start)
  }
})

test('发出命令后回执超时不能报确定失败，明确拒绝和限流不重试', async () => {
  for (const [issue, state] of [
    ['timeout','unverified'],['unreachable','unverified'],['unavailable','unverified'],
    ['denied','denied'],['limited','limited'],['badRequest','write-failed'],
  ]) {
    const client = fixture({ ...solo, delaySeconds: 0 })
    client.hooks.write = () => { throw new LobbyError(issue) }
    assert.equal((await client.tick()).state, state)
    await client.tick()
    client.checkWrites(start)
  }
})

test('重连按账号、大区、局号隔离，同一账号切回仍只重连一次', async () => {
  const client = fixture()
  const peer = { ...self, puuid: 'sample-alternate' }
  client.data[phase] = 'Reconnect'
  let version = 0
  for (const [owner, region, expected] of [
    [self, 'HN10', 1], [peer, 'HN10', 2], [self, 'HN1', 3], [self, 'HN10', 3],
  ]) {
    const sample = game(10,103,region)
    Object.assign(sample.participantIdentities[0].player, owner)
    const scoped = historyFor(history([sample],region),profile(owner))
    assert.equal(scoped.state,'ready')
    Object.assign(client.selection, { id:scoped.id, server:region,match:scoped.matches[0] })
    client.data[current] = owner
    client.match.teamTwo = [owner]
    assert.equal(client.flow.configure({...base,version:++version,account:scoped.id,reconnect:true}),true)
    await client.tick()
    client.advance(10000)
    await client.tick()
    client.checkWrites(...Array(expected).fill(reconnect))
    client.flow.stop()
  }
})
