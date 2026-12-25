import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'

import { HasagiClient } from '@hasagi/core'

import { actionCycle, startActions } from '../desktop-build/execute.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { createHasagiProvider } from '../desktop-build/hasagi.cjs'
import { withLobby } from '../desktop-build/lobby.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

const account = historyFor(history([game()]), profile(user))
const selection = {
  id: account.id,
  server: account.server,
  match: account.matches[0],
}
const plan = {
  account: account.id,
  profile: 'ranked-default',
  pick: [103, 61],
  ban: [238, 7],
  accept: true,
  delay: 2,
  playAgain: true,
}
const current = '/lol-summoner/v1/current-summoner'
const phase = '/lol-gameflow/v1/gameflow-phase'
const ready = '/lol-matchmaking/v1/ready-check'
const session = '/lol-champ-select/v1/session'
const pending = { state: 'InProgress', playerResponse: 'None' }
function turn(type, id) {
  return {
    gameId: 52,
    queueId: 420,
    timer: { phase: 'BAN_PICK' },
    localPlayerCellId: 2,
    myTeam: [
      { cellId: 2, championId: 0, puuid: user.puuid },
      { cellId: 3, championId: 0, championPickIntent: 103 },
    ],
    theirTeam: [],
    actions: [
      [
        {
          actorCellId: 2,
          id,
          completed: false,
          isInProgress: true,
          championId: 0,
          type,
        },
      ],
    ],
    bans: { myTeamBans: [], theirTeamBans: [] },
  }
}
function lobby(context, read, write) {
  context.mock.method(HasagiClient.prototype, 'connect', async () => {})
  context.mock.method(HasagiClient.prototype, 'request', async (options) => {
    if (options.method === 'get') return read(options.url)
    return write(options)
  })
}
test('真实请求路径和参数，延时接受、禁用、选用、赛后回房均仅提交一次', async (context) => {
  let time = 0
  const actions = []
  const data = {
    [current]: user,
    [phase]: 'ReadyCheck',
    [ready]: pending,
    '/lol-champ-select/v1/bannable-champion-ids': [7],
    '/lol-champ-select/v1/pickable-champion-ids': [103, 61],
    '/lol-gameflow/v1/session': {
      phase: 'EndOfGame',
      gameData: { gameId: 52 },
    },
  }
  lobby(
    context,
    (url) => data[url],
    (options) => actions.push(options),
  )
  const cycle = actionCycle(selection, plan, () => time)
  const provider = createHasagiProvider()
  const tick = async () => {
    const result = await withLobby(
      new AbortController().signal,
      cycle,
      provider,
    )
    assert.equal(result.state, 'ready')
  }
  await tick()
  time = 1999
  await tick()
  assert.equal(actions.length, 0)
  time = 2000
  await tick()
  await tick()
  data[phase] = 'ChampSelect'
  data[session] = turn('ban', 0)
  await tick()
  await tick()
  data[session] = turn('pick', 9)
  await tick()
  await tick()
  data[phase] = 'PreEndOfGame'
  await tick()
  data[phase] = 'EndOfGame'
  await tick()
  assert.equal(actions.length, 3)
  time = 5000
  await tick()
  await tick()
  assert.deepEqual(
    actions.map(({ method, url, data }) => [method, url, data]),
    [
      ['post', '/lol-matchmaking/v1/ready-check/accept', undefined],
      [
        'patch',
        session + '/actions/0',
        { type: 'ban', championId: 7, completed: true },
      ],
      [
        'patch',
        session + '/actions/9',
        { type: 'pick', championId: 61, completed: true },
      ],
      ['post', '/lol-lobby/v2/play-again', undefined],
    ],
  )
  for (const request of actions) {
    assert.equal(request.retryOptions.maxRetries, 0)
    assert.equal(request.maxRedirects, 0)
    assert.equal(request.proxy, false)
  }
})
test('倒计时中途手动拒绝、阶段变化、账号切换不提交，新的确认重新倒计时', async () => {
  let now = 0
  const cycle = actionCycle(selection, plan, () => now)
  const data = { [current]: user, [phase]: 'ReadyCheck', [ready]: pending }
  const fail = async () => assert.fail('不应写入大厅')
  await cycle(async (url) => data[url], fail)
  now = 3000
  data[ready] = { ...pending, playerResponse: 'Declined' }
  await cycle(async (url) => data[url], fail)
  data[ready] = pending
  await cycle(async (url) => data[url], fail)
  now = 6000
  for (const [path, value] of [
    [current, { ...user, puuid: 'changed' }],
    [ready, { ...pending, playerResponse: 'Accepted' }],
    [phase, 'Lobby'],
  ]) {
    let count = 0
    await cycle(
      async (url) => (url === path && ++count > 1 ? value : data[url]),
      fail,
    )
  }
})
test('取消匹配后清除倒计时，下一轮重新计时，游戏中只低频检查', async () => {
  let now = 0
  const cycle = actionCycle(selection, plan, () => now)
  const data = { [current]: user, [phase]: 'ReadyCheck', [ready]: pending }
  const tick = () =>
    cycle(
      async (url) => data[url],
      async () => assert.fail('不应提交'),
    )
  assert.match((await tick()).notice.message, /2 秒/)
  now = 1500
  data[phase] = 'Matchmaking'
  assert.match((await tick()).notice.message, /已取消/)
  now = 5000
  data[phase] = 'ReadyCheck'
  assert.match((await tick()).notice.message, /2 秒/)
  data[phase] = 'InProgress'
  assert.equal((await tick()).delayMs, 8000)
})
test('再次读取发现队友新预选、动作或对局改变，放弃上次决定', async () => {
  for (const next of [
    turn('pick', 10),
    { ...turn('pick', 9), gameId: 53 },
    { ...turn('pick', 9), myTeam: [turn('pick', 9).myTeam[0]] },
  ]) {
    let reads = 0
    const read = async (url) => {
      if (url === current) return user
      if (url === phase) return 'ChampSelect'
      if (url === session) return ++reads === 1 ? turn('pick', 9) : next
      return [103, 61]
    }
    await actionCycle(selection, plan)(read, async () =>
      assert.fail('状态变更不得提交'),
    )
  }
})
test('停止会中断在途读取，写入结果不明时停止且不重试', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const data = { [current]: user, [phase]: 'ReadyCheck', [ready]: pending }
  let count = 0
  let stop
  let shouldCancel = true
  const messages = []
  lobby(
    context,
    (url) => {
      if (shouldCancel && url === ready) stop()
      return data[url]
    },
    () => {
      count++
      throw Object.assign(new Error('timeout'), { errorCode: 'ETIMEDOUT' })
    },
  )
  const launch = () =>
    startActions(
      { ...selection, connection: createHasagiProvider() },
      { ...plan, delay: 0 },
      (value) => messages.push(value),
    )
  stop = launch()
  await setImmediate()
  assert.equal(count, 0)
  assert.equal(messages.length, 0)
  shouldCancel = false
  stop = launch()
  await setImmediate()
  context.mock.timers.tick(60000)
  await setImmediate()
  assert.equal(count, 1)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].stopped, true)
  stop()
})

function draftRun(options) {
  let now = 0
  const moves = []
  const data = {
    [current]: user,
    [phase]: 'ChampSelect',
    [session]: turn('pick', 9),
    '/lol-champ-select/v1/pickable-champion-ids': [103, 61, 134],
    '/lol-champ-select/v1/bannable-champion-ids': [238, 7],
  }
  const cycle = actionCycle(selection, { ...plan, ...options }, () => now)
  const tick = (time) => {
    now = time
    return cycle(
      async (url) => data[url],
      async (move) => moves.push(move),
    )
  }
  return { moves, data, tick }
}

test('按分路预选、亮出、延迟锁定各一次，禁用回合保留原有预选', async () => {
  const { data, moves, tick } = draftRun({
    pick: [],
    ban: [],
    preselect: true,
    lockMode: 'delay',
    lockDelay: 3,
    lanes: { top: { pick: [134], ban: [7] } },
  })
  const pick = data[session]
  const action = pick.actions[0][0]
  pick.myTeam[0].assignedPosition = 'TOP'
  pick.timer.phase = 'PLANNING'
  action.isInProgress = false
  await tick(0)
  pick.myTeam[0].championPickIntent = 134
  assert.equal((await tick(500)).notice, undefined)
  assert.deepEqual(
    moves.map((move) => move.stage),
    ['intent'],
  )
  data[session] = turn('ban', 0)
  data[session].myTeam[0].assignedPosition = 'TOP'
  await tick(1500)
  data[session] = pick
  pick.timer.phase = 'BAN_PICK'
  action.isInProgress = true
  action.championId = 134
  await tick(2000)
  assert.match((await tick(4999)).notice.message, /1 秒后锁定/)
  assert.equal(moves.length, 3)
  await tick(5000)
  await tick(7000)
  assert.deepEqual(
    moves.map((move) => [move.kind, move.stage, move.championId]),
    [
      ['pick', 'intent', 134],
      ['ban', undefined, 7],
      ['pick', 'hover', 134],
      ['pick', undefined, 134],
    ],
  )
})

test('仅亮出不锁定，重新开局后才可再次亮出', async () => {
  const { data, moves, tick } = draftRun({
    lockMode: 'hover',
    ignoreAllyIntent: true,
  })
  await tick(0)
  data[session].actions[0][0].championId = 103
  await tick(20000)
  data[session].actions[0][0].championId = 0
  await tick(25000)
  data[session].gameId++
  await tick(30000)
  assert.deepEqual(
    moves.map((move) => [move.gameId, move.stage, move.championId]),
    [
      ['52', 'hover', 103],
      ['53', 'hover', 103],
    ],
  )
})

test('已亮出后手动改选、未回显、队友改选、回合或阶段变化均取消原锁定', async () => {
  for (const change of [
    (data) => {
      data[session].actions[0][0].championId = 134
    },
    (data) => {
      data[session].actions[0][0].championId = 0
    },
    (data) => {
      data[session].myTeam[1].championPickIntent = 61
    },
    (data) => {
      data[session].actions[0][0].isInProgress = false
    },
    (data) => {
      data[session] = turn('ban', 3)
    },
    (data) => {
      data[phase] = 'Lobby'
    },
  ]) {
    const { data, moves, tick } = draftRun({
      lockMode: 'delay',
      lockDelay: 2,
      banDelay: 3,
    })
    await tick(0)
    data[session].actions[0][0].championId = 61
    const original = structuredClone(data)
    change(data)
    await tick(1000)
    Object.assign(data, original)
    await tick(3000)
    assert.deepEqual(
      moves.map((move) => move.stage),
      ['hover'],
    )
  }
})

test('禁用目标或所在回合改变时重置延迟，倒计时内换号不再提交', async () => {
  const { data, moves, tick } = draftRun({ banDelay: 2 })
  data[session] = turn('ban', 3)
  assert.match((await tick(0)).notice.message, /2 秒后禁用/)
  data[session].myTeam[1].championPickIntent = 238
  assert.equal((await tick(1500)).notice.championId, 7)
  await tick(2000)
  data[session].actions[0][0].id++
  await tick(3000)
  await tick(4999)
  assert.equal(moves.length, 0)
  await tick(5000)
  assert.equal(moves[0].championId, 7)
  data[session].gameId++
  await tick(6000)
  data[current] = { ...user, puuid: 'other' }
  assert.equal((await tick(8500)).state, 'changed')
  assert.equal(moves.length, 1)
})

test('两次轮询均为 ReadyCheck 时，新一轮独立倒计时且提交后仍可重新匹配', async () => {
  let now = 0
  let round = 0
  const actions = []
  const cycle = actionCycle(
    selection,
    plan,
    () => now,
    () => round,
  )
  const read = async (url) =>
    ({ [current]: user, [phase]: 'ReadyCheck', [ready]: pending })[url]
  const tick = () =>
    cycle(read, async (action) => actions.push([action.kind, now]))
  await tick()
  now = 1900
  round++
  assert.match((await tick()).notice.message, /2 秒/)
  now = 2000
  await tick()
  assert.deepEqual(actions, [])
  now = 3900
  await tick()
  await tick()
  round++
  now = 4200
  await tick()
  now = 6200
  await tick()
  assert.deepEqual(actions, [
    ['accept', 3900],
    ['accept', 6200],
  ])
})

test('最终身份核对间出现下一轮确认时不提交，即使延迟为零', async () => {
  let round = 0
  let profiles = 0
  const cycle = actionCycle(
    selection,
    { ...plan, delay: 0 },
    Date.now,
    () => round,
  )
  const result = await cycle(
    async (url) => {
      if (url === current && ++profiles === 2) round++
      return { [current]: user, [phase]: 'ReadyCheck', [ready]: pending }[url]
    },
    async () => assert.fail('轮次已变化'),
  )
  assert.match(result.notice.message, /轮次已变/)
})

test('仅自动接受开启时订阅阶段，断开事件流后不再执行', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  let events
  let closed
  let writes = 0
  let signal
  const notices = []
  lobby(
    context,
    (url) =>
      ({ [current]: user, [phase]: 'ReadyCheck', [ready]: pending })[url],
    () => writes++,
  )
  const connection = {
    ...createHasagiProvider(),
    async observePhases(input, changed, lost) {
      signal = input
      events = changed
      closed = lost
    },
  }
  const stop = startActions(
    { ...selection, connection },
    { ...plan, delay: 0 },
    (notice) => notices.push(notice),
  )
  await setImmediate()
  assert.equal(writes, 1)
  for (const phaseName of ['Matchmaking', 'ReadyCheck', 'ReadyCheck'])
    events(phaseName)
  context.mock.timers.tick(1000)
  await setImmediate()
  assert.equal(writes, 2)
  closed()
  assert.equal(signal.aborted, true)
  assert.equal(notices.at(-1).stopped, true)
  context.mock.timers.tick(20000)
  await setImmediate()
  assert.equal(writes, 2)
  stop()
})

test('阶段事件先于轮询取消，提示结束；首次查本人时再次匹配，从新轮开始计时', async () => {
  let time = 0
  let round = 0
  const cycle = actionCycle(
    selection,
    plan,
    () => time,
    () => round,
  )
  const data = { [current]: user, [phase]: 'ReadyCheck', [ready]: pending }
  const accepted = []
  const tick = () =>
    cycle(
      async (path) => data[path],
      async () => accepted.push(time),
    )
  await tick()
  time = 1500
  round++
  data[phase] = 'Matchmaking'
  assert.match((await tick()).notice.message, /已取消/)
  time = 2000
  data[phase] = 'ReadyCheck'
  await tick()
  time = 3900
  let once = false
  const update = await cycle(
    async (path) => {
      if (path === current && !once) {
        once = true
        round++
      }
      return data[path]
    },
    async () => assert.fail('不能沿用上轮'),
  )
  assert.match(update.notice.message, /2 秒/)
  time = 5899
  await tick()
  assert.deepEqual(accepted, [])
  time = 5900
  await tick()
  await tick()
  assert.deepEqual(accepted, [5900])
})

test('自定义方案要求双方均明确同局自定义，不从零队列或普通选人推断', async () => {
  for (const patch of [
    {},
    { isCustomGame: false },
    { isSpectating: true },
    { gameId: 53 },
    { queue: { id: 420 } },
    { queue: { id: 0, isCustom: false } },
  ]) {
    const { data, moves, tick } = draftRun({ profile: 'custom' })
    const gameData = {
      gameId: 52,
      isCustomGame: true,
      queue: { id: 0 },
      ...patch,
    }
    data['/lol-gameflow/v1/session'] = { phase: 'ChampSelect', gameData }
    await tick(0)
    data[session].queueId = 0
    await tick(1)
    assert.equal(moves.length, 0)
    data[session].isCustomGame = true
    await tick(2)
    assert.equal(moves.length, Object.keys(patch).length ? 0 : 1)
  }
  const { data, moves, tick } = draftRun({ profile: 'normal' })
  data[session].isCustomGame = true
  data[session].queueId = 430
  await tick(0)
  assert.equal(moves.length, 0)
})
test('禁用独立设置仅亮出或延迟确认，改选与队友预选均停止后续锁定', async () => {
  for (const scenario of [
    'hover',
    'delay',
    'manual',
    'teammate',
    'missing',
    'new',
  ]) {
    const { data, moves, tick } = draftRun({
      banLockMode: scenario === 'hover' ? 'hover' : 'delay',
      banDelay: 2,
    })
    data[session] = turn('ban', 2)
    const active = data[session].actions[0][0]
    await tick(0)
    assert.equal(moves[0]?.stage, 'hover')
    if (scenario !== 'missing')
      active.championId = scenario === 'manual' ? 7 : 238
    if (scenario === 'teammate')
      data[session].myTeam[1].championPickIntent = 238
    if (scenario === 'new') active.id++
    await tick(1999)
    assert.equal(moves.length, 1)
    await tick(2000)
    await tick(9000)
    assert.deepEqual(
      moves.map((move) => move.stage),
      scenario === 'delay' ? ['hover', undefined] : ['hover'],
    )
  }
})
