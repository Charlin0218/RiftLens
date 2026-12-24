import assert from 'node:assert/strict'
import test from 'node:test'

import { HasagiClient } from '@hasagi/core'

import { Diagnostics } from '../desktop-build/diagnostics.cjs'
import { createHasagiProvider } from '../desktop-build/hasagi.cjs'
import { waitForLobby } from '../desktop-build/lobby-provider.cjs'
import { readLobby } from '../desktop-build/lobby.cjs'
import { game, history, profile } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const selfPage =
  '/lol-match-history/v1/products/lol/sample-self/matches?begIndex=0&endIndex=19'
const currentPage =
  '/lol-match-history/v1/products/lol/current-summoner/matches'

function responseError(statusCode) {
  return Object.assign(new Error('private response sample-self'), {
    statusCode,
    cause: Object.assign(new Error('private'), { code: 'ERR_BAD_REQUEST' }),
  })
}

async function synchronize(
  context,
  respond,
  controller = new AbortController(),
) {
  const calls = []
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
    calls.push(options.url)
    assert.equal(options.method, 'get')
    assert.equal(options.maxRedirects, 0)
    assert.equal(options.proxy, false)
    return respond(options.url)
  })
  const log = new Diagnostics()
  const trace = log.start('auto')
  const provider = createHasagiProvider()
  const result = await waitForLobby(
    controller.signal,
    () => readLobby(controller.signal, provider, trace),
    async () => assert.fail('不应盲目重连大厅'),
  )
  assert.equal(connect.mock.callCount(), 1)
  assert.equal(disconnect.mock.callCount(), 1)
  const report = log.report('0.2.11')
  assert.doesNotMatch(
    report + JSON.stringify(result),
    /sample-self|private|never-persist|\/matches|begIndex/,
  )
  return { calls, result, report }
}

test('实测错误形态 HTTP 400 ERR_BAD_REQUEST 在第二条战绩路径恢复，无目录扫描', async (context) => {
  const { calls, result, report } = await synchronize(context, (path) => {
    if (path === current) return profile
    if (path === selfPage) throw responseError(400)
    if (path === currentPage) return history([game()])
    assert.fail('未预期的请求')
  })
  assert.equal(result.state, 'ready')
  assert.equal(result.matches.length, 1)
  assert.deepEqual(calls, [current, selfPage, current, currentPage, current])
  assert.match(report, /本人编号分页.*badRequest.*HTTP_400.*ERR_BAD_REQUEST/)
  assert.match(report, /当前召唤师，无分页.*ok[\s\S]*本轮结果  ready/)
  assert.doesNotMatch(report, /定位安装目录|检查游戏目录/)
})

test('仅有本人摘要时首屏不读任何单局详情，仍复核本人', async (context) => {
  const { result, calls } = await synchronize(context, (path) => {
    if (path === current) return profile
    if (path === selfPage) throw responseError(400)
    if (path === currentPage) return history([game()])
    assert.fail('首屏不应继续补充双方详情')
  })
  assert.deepEqual(calls, [current, selfPage, current, currentPage, current])
  assert.equal(result.state, 'ready')
  assert.equal(result.matches[0].killParticipation, null)
})

test('两个战绩接口都返回 400 时保留识别状态，严格限制请求次数', async (context) => {
  const { result, calls, report } = await synchronize(context, (path) => {
    if (path === current) return profile
    throw responseError(400)
  })
  assert.deepEqual(calls, [current, selfPage, current, currentPage])
  assert.equal(result.state, 'badRequest')
  assert.equal(result.historyPending, true)
  assert.equal(result.viaFolder, false)
  assert.equal(report.match(/HTTP_400/g)?.length, 2)
})

test('本人资料返回 400 时不发送战绩请求，也不声称已识别本人', async (context) => {
  const { result, calls } = await synchronize(context, () => {
    throw responseError(400)
  })
  assert.deepEqual(calls, [current])
  assert.equal(result.state, 'badRequest')
  assert.equal(result.historyPending, undefined)
})

test('再次核对身份失败时，停止备用请求，不误报战绩仍可重试', async (context) => {
  let isFirstProfile = true
  const { result, calls, report } = await synchronize(context, (path) => {
    if (path === current && isFirstProfile) {
      isFirstProfile = false
      return profile
    }
    throw responseError(400)
  })
  assert.deepEqual(calls, [current, selfPage, current])
  assert.equal(result.state, 'badRequest')
  assert.equal(result.historyPending, undefined)
  assert.match(report, /再次核对身份  badRequest.*HTTP_400/)
  assert.doesNotMatch(report, /当前召唤师，无分页/)
})

test('战绩接口拒绝访问时不更换接口且停止同步', async (context) => {
  const { result, calls } = await synchronize(context, (path) => {
    if (path === current) return profile
    throw responseError(403)
  })
  assert.deepEqual(calls, [current, selfPage])
  assert.deepEqual(result, { state: 'denied', disconnect: true })
})

test('首次请求被取消后不再启动备用请求', async (context) => {
  const controller = new AbortController()
  const { result, calls } = await synchronize(
    context,
    (path) => {
      if (path === current) return profile
      controller.abort()
      throw responseError(400)
    },
    controller,
  )
  assert.deepEqual(calls, [current, selfPage])
  assert.deepEqual(result, { state: 'timeout' })
})

test('首次同步拒绝与本人任一回读大区冲突的记录，缺大区仍允许', async () => {
  const { loadHistory } = await import('../desktop-build/lobby.cjs')
  for (const [first, second, expected] of [
    [{ platformId: 'HN11' }, {}, 'changed'],
    [{}, { currentPlatformId: 'HN11' }, 'changed'],
    [{}, {}, 'ready'],
    [{ platformId: 'hn10' }, { currentPlatformId: 'HN10' }, 'ready'],
  ]) {
    const samples = [first, second]
    const result = await loadHistory(async (url) =>
      url === current ? { ...profile, ...samples.shift() } : history([game()]),
    )
    assert.equal(result.state, expected)
  }
})
