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
