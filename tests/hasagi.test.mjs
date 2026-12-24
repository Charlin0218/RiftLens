import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { HasagiClient, RIOT_GAMES_CERTIFICATE } from '@hasagi/core'

import { createHasagiProvider } from '../desktop-build/hasagi.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'

test('默认适配器保留只读请求约束及写入不重试策略', async (context) => {
  const signal = new AbortController().signal
  const session = createHasagiProvider().createSession(signal)
  const requests = []
  const connect = context.mock.method(
    HasagiClient.prototype,
    'connect',
    async () => {},
  )
  const disconnect = context.mock.method(
    HasagiClient.prototype,
    'disconnect',
    () => {},
  )
  context.mock.method(HasagiClient.prototype, 'request', async (options) => {
    requests.push(options)
    return { ok: true }
  })
  try {
    await session.connect()
    assert.deepEqual(await session.read('/fixture'), { ok: true })
    await session.submit({ kind: 'accept' })
  } finally {
    session.disconnect()
  }
  assert.deepEqual(connect.mock.calls[0].arguments[0], {
    authenticationStrategy: 'process',
    maxConnectionAttempts: 1,
    readinessCheck: false,
    useWebSocket: false,
  })
  assert.equal(disconnect.mock.callCount(), 1)
  assert.deepEqual(
    requests.map((r) => [r.method, r.timeout, r.maxContentLength]),
    [
      ['get', 6000, 8 * 1024 * 1024],
      ['post', 2200, 1024 * 1024],
    ],
  )
  for (const request of requests) {
    assert.equal(request.signal, signal)
    assert.equal(request.proxy, false)
    assert.equal(request.maxRedirects, 0)
  }
  assert.equal(requests[1].retryOptions.maxRetries, 0)
})

test('预选与亮出均不确认锁定，只有最终动作提交 completed=true', async (context) => {
  const session = createHasagiProvider().createSession(
    new AbortController().signal,
  )
  const calls = []
  context.mock.method(HasagiClient.prototype, 'connect', async () => {})
  context.mock.method(HasagiClient.prototype, 'disconnect', () => {})
  context.mock.method(HasagiClient.prototype, 'request', async (options) => {
    calls.push(options)
  })
  try {
    await session.connect()
    for (const stage of ['intent', 'hover', undefined])
      await session.submit({ kind: 'pick', id: 3, championId: 103, stage })
  } finally {
    session.disconnect()
  }
  for (const request of calls) {
    assert.equal(request.method, 'patch')
    assert.equal(request.url, '/lol-champ-select/v1/session/actions/3')
    assert.equal(request.retryOptions.maxRetries, 0)
  }
  assert.deepEqual(
    calls.map((request) => request.data),
    [
      { championId: 103 },
      { type: 'pick', championId: 103, completed: false },
      { type: 'pick', championId: 103, completed: true },
    ],
  )
})

test('适配器将请求异常转换为稳定状态，错误消息不复制 SDK 原文', async (context) => {
  const session = createHasagiProvider().createSession(
    new AbortController().signal,
  )
  let failure
  context.mock.method(HasagiClient.prototype, 'request', async () => {
    throw failure
  })
  try {
    for (const [fields, issue] of [
      [{ statusCode: 400, errorCode: 'ERR_BAD_REQUEST' }, 'badRequest'],
      [{ statusCode: 400, errorCode: 'RPC_TIMEOUT' }, 'badRequest'],
      [{ errorCode: 'ERR_BAD_REQUEST' }, 'unavailable'],
      [{ statusCode: 401 }, 'denied'],
      [{ statusCode: 403 }, 'denied'],
      [{ statusCode: 403 }, 'denied'],
      [{ statusCode: 404 }, 'missing'],
      [{ statusCode: 429 }, 'limited'],
      [{ errorCode: 'ETIMEDOUT' }, 'timeout'],
      [{ errorCode: 'CERT_HAS_EXPIRED' }, 'certificate'],
      [{ errorCode: 'ECONNREFUSED' }, 'unreachable'],
      [{}, 'unavailable'],
    ]) {
      failure = Object.assign(new Error('private-fixture'), fields)
      await assert.rejects(
        session.read('/fixture'),
        (error) =>
          error instanceof LobbyError &&
          error.issue === issue &&
          error.cause === failure &&
          !error.message.includes('private-fixture'),
      )
    }
  } finally {
    session.disconnect()
  }
})

test('大厅连接库的根证书与内置 Riot 证书一致', async () => {
  const certificate = new X509Certificate(
    await readFile('assets/riotgames.crt'),
  )
  assert.equal(
    new X509Certificate(RIOT_GAMES_CERTIFICATE).fingerprint256,
    certificate.fingerprint256,
  )
})

test('独立阶段流只订阅 gameflow-phase，主动取消不会误报掉线', async (context) => {
  const phases = []
  let disconnects = 0
  let listener
  let options
  context.mock.method(
    HasagiClient.prototype,
    'connect',
    async (configuration) => {
      options = configuration
    },
  )
  context.mock.method(
    HasagiClient.prototype,
    'addLCUEventListener',
    (entry) => {
      listener = entry
    },
  )
  const controller = new AbortController()
  await createHasagiProvider().observePhases(
    controller.signal,
    (phase) => phases.push(phase),
    () => disconnects++,
  )
  assert.equal(options.useWebSocket, true)
  assert.equal(listener.name, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase')
  listener.callback({ eventType: 'Update', data: 'ReadyCheck' })
  listener.callback({ eventType: 'Delete', data: 'ReadyCheck' })
  controller.abort()
  listener.callback({ eventType: 'Update', data: 'Matchmaking' })
  assert.deepEqual(phases, ['ReadyCheck', 'None'])
  assert.equal(disconnects, 0)
})

test('Riot ID 只允许定向查询昵称与标签，拒绝自动重试和重定向', async (context) => {
  const controller = new AbortController()
  const provider = createHasagiProvider()
  const session = provider.createSession(controller.signal)
  const calls = []
  context.mock.method(HasagiClient.prototype, 'request', async (options) => {
    calls.push(options)
    return []
  })
  await session.lookup('测试', '国服')
  assert.equal(calls[0].url, '/lol-summoner/v1/summoners/aliases')
  assert.equal(calls[0].method, 'post')
  assert.deepEqual(calls[0].data, [{ gameName: '测试', tagLine: '国服' }])
  assert.equal(calls[0].maxRedirects, 0)
  assert.equal(calls[0].retryOptions.maxRetries, 0)
  controller.abort()
  await assert.rejects(session.lookup('玩家', '123'))
  assert.equal(calls.length, 1)
  session.disconnect()
})

test('背景监听只处理生涯资料路径，主动释放不触发失效', async (context) => {
  let listener
  let changed = 0
  context.mock.method(HasagiClient.prototype, 'connect', async () => {})
  context.mock.method(
    HasagiClient.prototype,
    'addLCUEventListener',
    (entry) => {
      listener = entry
    },
  )
  const controller = new AbortController()
  await createHasagiProvider().observeBackground(
    controller.signal,
    () => changed++,
  )
  assert.equal(
    listener.path,
    '/lol-summoner/v1/current-summoner/summoner-profile',
  )
  listener.callback({ eventType: 'Update' })
  controller.abort()
  listener.callback({ eventType: 'Delete' })
  assert.equal(changed, 1)
})
