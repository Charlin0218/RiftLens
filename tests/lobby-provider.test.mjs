import assert from 'node:assert/strict'
import test from 'node:test'

import { actionCycle } from '../desktop-build/execute.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import {
  readFlow,
  readLobby,
  readTeams,
  withLobby,
} from '../desktop-build/lobby.cjs'
import { game, history, profile } from './lobby.fixture.mjs'

function memoryProvider(read, connect = async () => {}) {
  const sessions = []
  const moves = []
  return {
    sessions,
    moves,
    viaFolder: false,
    createSession(signal) {
      const record = { signal, closes: 0 }
      sessions.push(record)
      return {
        connect,
        read,
        submit: async (move) => {
          moves.push(move)
        },
        disconnect() {
          record.closes++
        },
      }
    },
  }
}

test('替换适配器后战绩、详情、提醒和操作复用同一个连接，各自释放会话', async () => {
  const detail = game()
  for (let id = 1; id <= 10; id++) {
    if (id !== 5)
      detail.participants.push({
        participantId: id,
        teamId: id > 5 ? 200 : 100,
        championId: 64,
        stats: { kills: 1 },
      })
  }
  const provider = memoryProvider(async (path) => {
    if (path.endsWith('/current-summoner')) return profile
    if (path.includes('/matches?')) return history([game()])
    if (path.endsWith('/games/10')) return detail
    if (path.endsWith('/gameflow-phase')) return 'ReadyCheck'
    if (path.endsWith('/ready-check'))
      return { state: 'InProgress', playerResponse: 'None' }
    throw new Error('模拟大厅收到未预期的请求')
  })
  const signal = new AbortController().signal
  const result = await readLobby(signal, provider)
  assert.equal(result.state, 'ready')
  assert.equal(result.viaFolder, false)
  assert.equal(result.matches.length, 1)
  const selection = {
    id: result.id,
    server: result.server,
    match: result.matches[0],
    connection: provider,
  }
  const board = await readTeams(signal, selection)
  assert.equal(board.board.members.length, 10)
  assert.equal((await readFlow(signal, selection, false)).phase, 'ReadyCheck')
  assert.deepEqual(provider.moves, [])
  const run = actionCycle(selection, {
    account: selection.id,
    accept: true,
    delay: 0,
    pick: [],
    ban: [],
    playAgain: false,
  })
  assert.equal((await withLobby(signal, run, provider)).state, 'ready')
  assert.deepEqual(provider.moves, [{ kind: 'accept' }])
  assert.equal(provider.sessions.length, 4)
  assert.ok(
    provider.sessions.every((row) => row.signal === signal && row.closes === 1),
  )
  assert.doesNotMatch(
    JSON.stringify(result),
    /sample-self|never-persist|connection/,
  )
})

test('并发会话独立取消，迟到的数据不能触发提交，断开恰好一次', async () => {
  const controller = new AbortController()
  const started = Promise.withResolvers()
  const response = Promise.withResolvers()
  const provider = memoryProvider(async () => {
    started.resolve()
    return response.promise
  })
  const first = withLobby(
    controller.signal,
    async (read, submit) => {
      await read('/fixture')
      await submit({ kind: 'accept' })
      return { state: 'ready' }
    },
    provider,
  )
  await started.promise
  const second = withLobby(
    new AbortController().signal,
    async () => ({ state: 'ready' }),
    provider,
  )
  controller.abort()
  assert.equal(provider.sessions[0].closes, 1)
  response.resolve('late response')
  assert.equal((await first).state, 'timeout')
  assert.equal((await second).state, 'ready')
  assert.deepEqual(provider.moves, [])
  assert.deepEqual(
    provider.sessions.map((r) => r.closes),
    [1, 1],
  )
  await assert.rejects(readLobby(controller.signal, provider), {
    name: 'AbortError',
  })
  assert.equal(provider.sessions.length, 2)
})

test('权限对比仅返回给连接文件缺失或为空的请求，不透传异常详情', async () => {
  const signal = new AbortController().signal
  for (const state of [
    'folderEmpty',
    'folderInactive',
    'folderFormat',
    'permission',
  ]) {
    for (const elevation of [
      'clientHigher',
      'appHigher',
      'levelSame',
      'levelUnknown',
    ]) {
      const provider = memoryProvider(
        async () => assert.fail('连接失败不应读取战绩'),
        async () => {
          throw new LobbyError(state, new Error('private'), elevation)
        },
      )
      const diagnosis = state === 'folderEmpty' || state === 'folderInactive'
      const expected = diagnosis ? { state, elevation } : { state }
      assert.deepEqual(await readLobby(signal, provider), {
        ...expected,
        disconnect: true,
      })
      assert.equal(provider.sessions[0].closes, 1)
    }
  }
})

test('连接失败不继续读取，未登录、被拒绝和限流保留不同处理', async () => {
  const signal = new AbortController().signal
  const unavailable = memoryProvider(
    async () => assert.fail('不应请求'),
    async () => {
      throw new LobbyError('folderEmpty')
    },
  )
  assert.deepEqual(await readLobby(signal, unavailable), {
    state: 'folderEmpty',
    disconnect: true,
  })
  assert.equal(unavailable.sessions[0].closes, 1)
  for (const [issue, expected] of [
    ['missing', { state: 'login' }],
    ['denied', { state: 'denied', disconnect: true }],
    ['limited', { state: 'limited', disconnect: false }],
    ['unreachable', { state: 'unreachable', disconnect: true }],
    ['certificate', { state: 'certificate', disconnect: true }],
  ]) {
    const provider = memoryProvider(async () => {
      throw new LobbyError(issue)
    })
    assert.deepEqual(await readLobby(signal, provider), expected)
    assert.equal(provider.sessions[0].closes, 1)
  }
})

test('已连接时先核对登录人和大区，空战绩或 404 不保留旧授权', async () => {
  const signal = new AbortController().signal
  const first = await readLobby(
    signal,
    memoryProvider(async (path) =>
      path.endsWith('/current-summoner') ? profile : history([game()]),
    ),
  )
  assert.equal(first.state, 'ready')
  const expected = {
    id: first.id,
    server: first.server,
    match: first.matches[0],
  }
  async function refresh(user, data = history([])) {
    const calls = []
    const provider = memoryProvider(async (path) => {
      calls.push(path)
      if (!path.endsWith('/current-summoner')) return data
      if (user instanceof Error) throw user
      return user
    })
    const result = await readLobby(
      signal,
      provider,
      undefined,
      undefined,
      expected,
    )
    return { result, calls }
  }
  for (const user of [
    { ...profile, puuid: 'different' },
    { ...profile, currentPlatformId: 'HN11' },
  ]) {
    const { result, calls } = await refresh(user)
    assert.equal(result.state, 'changed')
    assert.equal(calls.length, 1)
  }
  for (const user of [null, new LobbyError('missing')]) {
    const { result } = await refresh(user)
    assert.equal(result.state, 'login')
    assert.equal(result.disconnect, true)
    assert.equal(result.historyPending, undefined)
  }
  assert.equal(
    (await refresh(profile, history([], 'HN11'))).result.state,
    'changed',
  )
  const { result } = await refresh(profile)
  assert.equal(result.state, 'empty')
  assert.equal(result.historyPending, true)
})
