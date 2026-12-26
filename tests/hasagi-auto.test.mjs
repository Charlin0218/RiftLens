import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import test from 'node:test'

import { HasagiClient } from '@hasagi/core'

import { Diagnostics } from '../desktop-build/diagnostics.cjs'
import {
  createAutoHasagiProvider,
  createHasagiProvider,
} from '../desktop-build/hasagi.cjs'
import { readLobby } from '../desktop-build/lobby.cjs'
import { game, history, profile } from './lobby.fixture.mjs'

// Exercise Hasagi's real PID parser and manual connection. All process output
// is synthetic and the transport is intercepted before it can touch the LCU.
function fixture(context) {
  const state = {
    candidates: ['60251'],
    port: 59217,
    lookups: [],
    reads: [],
    connections: [],
    controller: new AbortController(),
  }
  context.mock.method(childProcess, 'exec', (command, _options, done) => {
    if (command.includes('LeagueClientUx')) {
      const output = state.candidates.shift()
      if (output instanceof Error) return done(output, '', '')
      return done(null, output ?? '60251', '')
    }
    state.lookups.push(command.match(/\b\d+\b/)?.[0])
    state.onLookup?.()
    done(
      null,
      '--app-port=' + state.port + ' --remoting-auth-token=fixture_only',
      '',
    )
  })
  const connect = HasagiClient.prototype.connect
  context.mock.method(HasagiClient.prototype, 'connect', async function (options) {
    state.connections.push(options.authenticationStrategy)
    if (options.readinessCheck !== false) throw new Error('Unexpected probe')
    if (
      options.authenticationStrategy !== 'manual' ||
      options.useWebSocket !== false
    )
      throw new Error('Unexpected automatic transport')
    await connect.call(this, options)
    state.onConnected?.(this)
  })
  context.mock.method(HasagiClient.prototype, 'request', async function ({ url }) {
    state.reads.push([this.getProcessId(), this.getPort(), url])
    return url.endsWith('/current-summoner') ? profile : history([game()])
  })
  return state
}

test('自动连接只读两次确认的同一个大厅，日志及返回值不带连接信息', async (context) => {
  const state = fixture(context)
  const log = new Diagnostics()
  const result = await readLobby(
    state.controller.signal,
    createAutoHasagiProvider(),
    log.start('auto'),
  )
  assert.equal(result.state, 'ready')
  assert.equal(result.viaFolder, false)
  assert.deepEqual(state.lookups, ['60251'])
  assert.deepEqual(state.connections, ['manual'])
  const self = '/lol-summoner/v1/current-summoner'
  assert.deepEqual(state.reads, [
    [60251, 59217, self],
    [
      60251,
      59217,
      '/lol-match-history/v1/products/lol/sample-self/matches?begIndex=0&endIndex=19',
    ],
    [60251, 59217, self],
  ])
  assert.doesNotMatch(
    JSON.stringify(result) + log.report('0.4.0'),
    /fixture_only|sample-self|60251|59217/,
  )
})

for (const [label, candidates, expected] of [
  ['未启动', [''], 'offline'],
  ['多实例', ['60251\n60252'], 'multiple'],
  ['无效进程号', ['-1'], 'discovery'],
  ['无法枚举', [new Error('fixture_only')], 'discovery'],
  ['查询中出现第二个实例', ['60251', '60251\n60252'], 'multiple'],
  ['查询中替换实例', ['60251', '60252'], 'discovery'],
  ['查询中退出', ['60251', ''], 'offline'],
  ['复核枚举失败', ['60251', new Error('fixture_only')], 'discovery'],
]) {
  test('自动连接拒绝' + label + '，不读取大厅或回退目录', async (context) => {
    const state = fixture(context)
    state.candidates = [...candidates]
    const log = new Diagnostics()
    const result = await readLobby(
      state.controller.signal,
      createAutoHasagiProvider(),
      log.start('auto'),
    )
    assert.deepEqual(result, { state: expected, disconnect: true })
    assert.equal(state.lookups.length, candidates.length - 1)
    assert.deepEqual(state.connections, [])
    assert.deepEqual(state.reads, [])
    assert.doesNotMatch(
      log.report('0.4.0'),
      /fixture_only|60251|60252|59217|自动定位安装目录/,
    )
  })
}

test('大厅启动中尚未取得有效端口，不读本人或改用目录', async (context) => {
  const state = fixture(context)
  for (const [port, expected] of [[0, 'clientAccess'], [65536, 'discovery']]) {
    state.port = port
    const result = await readLobby(
      state.controller.signal,
      createAutoHasagiProvider(),
    )
    assert.deepEqual(result, { state: expected, disconnect: true })
  }
  assert.deepEqual(state.connections, [])
  assert.deepEqual(state.reads, [])
})

test('自动连接在定向查询后取消或绑定不符时不读取本人', async (context) => {
  const state = fixture(context)
  state.onLookup = () => state.controller.abort()
  const provider = createAutoHasagiProvider()
  assert.deepEqual(await readLobby(state.controller.signal, provider), {
    state: 'timeout',
  })
  assert.deepEqual(state.connections, [])
  state.onLookup = undefined
  for (const [getter, wrongValue] of [
    ['getProcessId', 60252],
    ['getPort', 59218],
  ]) {
    state.onConnected = (client) =>
      context.mock.method(client, getter, () => wrongValue)
    const result = await readLobby(new AbortController().signal, provider)
    assert.deepEqual(result, { state: 'discovery', disconnect: true })
  }
  assert.deepEqual(state.reads, [])
})

test('自动连接的后续会话和订阅不跟随替代进程或端口', async (context) => {
  const state = fixture(context)
  const provider = createAutoHasagiProvider()
  const signal = state.controller.signal
  assert.equal((await readLobby(signal, provider)).state, 'ready')
  state.candidates = ['60252']
  assert.deepEqual(await readLobby(signal, provider), {
    state: 'discovery',
    disconnect: true,
  })
  state.port++
  await assert.rejects(provider.observeBackground(signal, () => {}), {
    issue: 'discovery',
  })
  assert.deepEqual(state.connections, ['manual'])
  assert.equal(state.reads.length, 3)
})

test('手动连接保留原 SDK 进程策略', async (context) => {
  const connect = context.mock.method(
    HasagiClient.prototype,
    'connect',
    async () => {},
  )
  const run = context.mock.method(
    childProcess,
    'exec',
    (_command, _options, done) => done(null, '', ''),
  )
  const session = createHasagiProvider().createSession(
    new AbortController().signal,
  )
  try {
    await session.connect()
    assert.equal(
      connect.mock.calls[0].arguments[0].authenticationStrategy,
      'process',
    )
    assert.equal(run.mock.callCount(), 0)
  } finally {
    session.disconnect()
  }
})
