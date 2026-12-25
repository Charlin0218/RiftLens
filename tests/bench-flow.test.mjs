import assert from 'node:assert/strict'
import test from 'node:test'

import { HasagiClient } from '@hasagi/core'

import { BenchSchedule } from '../desktop-build/bench-schedule.cjs'
import { parsePlan } from '../desktop-build/decisions.cjs'
import { actionCycle } from '../desktop-build/execute.cjs'
import { createHasagiProvider } from '../desktop-build/hasagi.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { game, history, profile as owner } from './lobby.fixture.mjs'

const account = historyFor(history([game()]), profile(owner))
const selection = {
  id: account.id,
  server: account.server,
  match: account.matches[0],
}
const plan = {
  profile: 'aram',
  account: account.id,
  pick: [],
  ban: [],
  accept: false,
  playAgain: false,
  delay: 2,
  bench: { champions: [103, 61], upgrade: false, delaySeconds: 3 },
}
function setup(delaySeconds = 3) {
  const state = {
    now: 0,
    trades: 0,
    changes: 0,
    phase: 'ChampSelect',
    writes: [],
    available: [103, 61],
    owner,
    exchange: null,
  }
  const draft = {
    gameId: 33,
    queueId: 450,
    timer: { phase: 'FINALIZATION' },
    localPlayerCellId: 0,
    isCustomGame: false,
    isSpectating: false,
    benchEnabled: true,
    benchChampions: [{ championId: 61 }, { championId: 103 }],
    myTeam: [{ ...owner, cellId: 0, championId: 22, championPickIntent: 0 }],
    actions: [],
    trades: [],
  }
  const flow = {
    phase: state.phase,
    gameData: {
      gameId: 33,
      queue: { id: 450, gameMode: 'ARAM' },
      isCustomGame: false,
    },
  }
  const read = async (path) => {
    if (path.endsWith('/current-summoner')) return state.owner
    if (path.endsWith('/gameflow-phase')) return state.phase
    if (path.endsWith('/pickable-champion-ids')) return state.available
    if (path.endsWith('/ongoing-champion-swap')) {
      state.trades++
      state.onTrade?.()
      if (state.exchange) return state.exchange
      throw new LobbyError('missing')
    }
    if (path.endsWith('champ-select/v1/session')) return draft
    if (path.endsWith('gameflow/v1/session')) return flow
    assert.fail('非预期读取')
  }
  const now = () => state.now
  const schedule = new BenchSchedule(now)
  const cycle = actionCycle(
    selection,
    { ...plan, bench: { ...plan.bench, delaySeconds } },
    now,
    () => 0,
    schedule,
  )
  const run = () =>
    cycle(read, async (move) => {
      state.writes.push(move)
      if (state.timeout) throw new LobbyError('timeout')
    })
  return { state, draft, flow, schedule, run }
}
test('换席仅接受大乱斗独立且有效的优先级，不能借常规选禁启用', () => {
  const parse = (partial) => parsePlan({ ...plan, ...partial }, account.id)
  assert.deepEqual(parse({}), plan)
  for (const values of [
    { profile: 'normal' },
    { pick: [103] },
    { ban: [777] },
    { bench: undefined },
    ...[
      { champions: [] },
      { champions: [0] },
      { champions: [1, 1] },
      { delaySeconds: 11 },
      { upgrade: 0 },
      { unknown: true },
    ].map((patch) => ({ bench: { ...plan.bench, ...patch } })),
  ])
    assert.equal(parse(values), null)
})
test('候选离席或优先级变化后重新计时，同局只提交一次', async () => {
  const { state, run, draft, schedule } = setup()
  assert.match((await run()).notice.message, /3 秒/)
  state.now = 2000
  schedule.observe('session', { ...draft, benchChampions: [] })
  await run()
  state.now = 4900
  state.available = [61]
  assert.match((await run()).notice.message, /3 秒/)
  state.now = 7899
  await run()
  assert.equal(state.writes.length, 0)
  state.now = 7900
  await Promise.all(Array.from({ length: 5 }, run))
  state.now = 20000
  await run()
  assert.deepEqual(state.writes, [
    { kind: 'bench', gameId: '33', championId: 61, previousId: 22, cellId: 0 },
  ])
})
for (const reason of [
  '手动选择',
  '换后改回',
  '交换事件',
  '正在交换',
  '切换阶段',
  '候选消失',
  '身份改变',
  '同名不同局',
]) {
  test(reason + '时不自动换席', async () => {
    const { state, run, draft, schedule, flow } = setup()
    await run()
    state.now = 3000
    if (reason === '手动选择') draft.myTeam[0].championId = 13
    if (reason === '换后改回') {
      schedule.observe('session', {
        ...draft,
        myTeam: [{ ...draft.myTeam[0], championId: 13 }],
      })
      schedule.observe('session', draft)
    }
    if (reason === '正在交换') state.exchange = { state: 'RECEIVED' }
    if (reason === '身份改变') state.owner = { puuid: 'other' }
    if (reason === '同名不同局') flow.gameData.gameId++
    state.onTrade = () => {
      if (state.trades !== 3) return
      if (reason === '交换事件') schedule.observe('swap', {})
      if (reason === '切换阶段') state.phase = 'Lobby'
      if (reason === '候选消失')
        schedule.observe('session', { ...draft, benchChampions: [] })
    }
    await run()
    assert.equal(state.writes.length, 0)
    if (reason === '换后改回' || reason === '交换事件') {
      state.now = 20000
      await run()
      assert.equal(state.writes.length, 0)
    }
  })
}
test('换席回执超时后不再提交', async () => {
  const { run, state } = setup(0)
  state.timeout = true
  await assert.rejects(run(), LobbyError)
  await run()
  assert.equal(state.writes.length, 1)
})
test('换席路径和订阅固定、停止后事件失效，提交禁止重试', async (context) => {
  const api = HasagiClient.prototype
  const controller = new AbortController()
  const provider = createHasagiProvider()
  const calls = []
  const listeners = []
  const events = []
  context.mock.method(api, 'connect', async () => {})
  context.mock.method(api, 'disconnect', () => {})
  context.mock.method(api, 'request', async (options) => calls.push(options))
  context.mock.method(api, 'addLCUEventListener', (entry) =>
    listeners.push(entry),
  )
  await provider.observePhases(
    controller.signal,
    () => {},
    () => {},
    (kind) => events.push(kind),
  )
  const notify = () =>
    listeners
      .filter((item) => item.path)
      .forEach((item) => item.callback({ eventType: 'Update', data: {} }))
  notify()
  const client = provider.createSession(controller.signal)
  await client.submit({ kind: 'bench', championId: 103 })
  await assert.rejects(
    client.submit({ kind: 'bench', championId: '103/other' }),
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/lol-champ-select/v1/session/bench/swap/103')
  assert.equal(calls[0].method, 'post')
  assert.equal(calls[0].retryOptions.maxRetries, 0)
  controller.abort()
  notify()
  assert.deepEqual(events, ['session', 'swap'])
  client.disconnect()
})
