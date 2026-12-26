import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export async function verifyAutoConnect(page, app) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const toggle = page.getByRole('switch', { name: '启动时自动连接大厅' })
  const simulate = (state) =>
    app.evaluate(({ app }, next) => {
      app.lobbyProbe.state = next
    }, state)
  const attempts = () => app.evaluate(({ app }) => app.lobbyProbe.attempts)
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { LobbyError } = local('./desktop-build/lobby-provider.cjs')
      const adapter = local('./desktop-build/hasagi.cjs')
      const probe = { state: 'offline', attempts: 0, reads: 0, unexpected: [] }
      app.lobbyProbe = probe
      function unexpected() {
        probe.unexpected.push('unexpected operation')
        throw new Error('Unexpected operation')
      }
      // No test path, including a regression to manual discovery, may reach LCU.
      local('@hasagi/core').HasagiClient.prototype.connect = unexpected
      adapter.createAutoHasagiProvider = (...args) => {
        if (args.length) unexpected()
        probe.attempts++
        const state = probe.state
        return {
          viaFolder: false,
          async observePhases(signal, change) {
            probe.signal = signal
            probe.change = change
          },
          createSession() {
            return {
              async connect() {
                if (state === 'late')
                  await new Promise((resolve) => {
                    probe.resolve = resolve
                  })
                else if (!['login', 'ready', 'unreachable'].includes(state))
                  throw new LobbyError(state)
              },
              async read(path) {
                if (state === 'unreachable') throw new LobbyError(state)
                if (path.endsWith('/current-summoner')) {
                  if (state === 'login') throw new LobbyError('missing')
                  return sample.profile
                }
                if (path.includes('/matches?')) {
                  probe.reads++
                  if (probe.hold)
                    await new Promise((resolve) => {
                      probe.release = resolve
                    })
                  if (probe.reads >= 4) return sample.third
                  if (probe.reads >= 2) return sample.second
                  return sample.history
                }
                if (path.includes('/games/'))
                  return sample.third.games.games.find((game) =>
                    path.endsWith('/' + game.gameId),
                  )
                return unexpected()
              },
              disconnect() {},
              submit: unexpected,
              write: unexpected,
            }
          },
        }
      }
    },
    {
      profile,
      history: history([game()]),
      second: history([game(11), game()]),
      third: history([game(12), game(11), game()]),
    },
  )
  await page.clock.install()
  await button('连接与同步').click()
  assert.equal(await toggle.isChecked(), false)
  await page.clock.fastForward(20000)
  assert.equal(await attempts(), 0)
  await toggle.check()
  await page.getByText('等待客户端启动', { exact: true }).waitFor()
  assert.equal(await attempts(), 1)
  await simulate('clientAccess')
  await page.clock.fastForward(10000)
  await page.getByText('等待大厅初始化', { exact: true }).waitFor()
  await simulate('login')
  await button('战绩中心').click()
  await page.clock.fastForward(10000)
  await button('连接与同步').click()
  await page.getByText('等待账号登录', { exact: true }).waitFor()
  assert.equal(await attempts(), 3)
  await simulate('ready')
  await page.clock.fastForward(10000)
  await page.getByText(/HN10 · 已同步 1 局/).waitFor()
  assert.equal(await button('取消等待').count(), 0)
  assert.equal(
    (await page.evaluate(() => window.riftlens.autoConnectLobby())).state,
    'unavailable',
  )
  await app.evaluate(({ app }) => {
    const probe = app.lobbyProbe
    probe.change('InProgress')
    probe.change('EndOfGame')
    probe.change('EndOfGame')
  })
  await page.getByText(/HN10 · 已同步 2 局/).waitFor()
  await app.evaluate(({ app }) => {
    app.lobbyProbe.hold = true
  })
  await button('立即刷新').click()
  await page.getByText('正在同步战绩…', { exact: true }).waitFor()
  await app.evaluate(({ app, BrowserWindow }) => {
    if (!app.lobbyProbe.release) throw new Error('预期战绩刷新在途')
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.send('lobby:tick')
    contents.send('lobby:tick')
  })
  await app.evaluate(({ app }) => {
    app.lobbyProbe.hold = false
    app.lobbyProbe.release()
  })
  await page.getByText(/HN10 · 已同步 3 局/).waitFor()
  assert.equal(await app.evaluate(({ app }) => app.lobbyProbe.reads), 4)
  await button('断开连接').click()
  await page.clock.fastForward(30000)
  assert.equal(
    await app.evaluate(({ app }) => app.lobbyProbe.signal.aborted),
    true,
  )
  assert.equal(await attempts(), 4)
  await simulate('offline')
  await page.reload()
  await button('取消等待').waitFor()
  await button('连接与同步').click()
  await page.getByText('等待客户端启动', { exact: true }).waitFor()
  assert.equal(await toggle.isChecked(), true)
  await button('取消等待').click()
  await page.clock.fastForward(30000)
  assert.equal(await attempts(), 5)
  await button('重新等待').click()
  for (let i = 2; i <= 30; i++) {
    await page.getByText('下次为第 ' + i + ' / 30 次检查。').waitFor()
    await page.clock.fastForward(10000)
  }
  await page.getByRole('alert').filter({ hasText: '已检查 30 次' }).waitFor()
  await page.clock.fastForward(30000)
  assert.equal(await attempts(), 35)
  await simulate('unreachable')
  await button('重新等待').click()
  for (let i = 2; i <= 3; i++) {
    await page.getByText('下次为第 ' + i + ' / 30 次检查。').waitFor()
    await page.clock.fastForward(10000)
  }
  await page
    .getByRole('alert')
    .filter({ hasText: '本机大厅接口未响应' })
    .waitFor()
  await page.clock.fastForward(30000)
  assert.equal(await attempts(), 38)
  for (const [state, message] of [
    ['multiple', /发现多个/],
    ['discovery', /无法核实大厅进程/],
    ['denied', /拒绝访问/],
    ['certificate', /证书校验失败/],
    ['limited', /请求较频繁/],
  ]) {
    const before = await attempts()
    await simulate(state)
    await button('重新等待').click()
    await page.getByRole('alert').filter({ hasText: message }).waitFor()
    await page.clock.fastForward(30000)
    assert.equal(await attempts(), before + 1)
    assert.equal(await button('取消等待').count(), 0)
  }
  await simulate('late')
  await button('重新等待').click()
  await page.getByText('正在检查本机大厅…').waitFor()
  await page
    .getByRole('button', { name: '连接国服大厅', disabled: true })
    .waitFor()
  await button('取消等待').click()
  await app.evaluate(({ app }) => app.lobbyProbe.resolve())
  await button('重新等待').waitFor()
  assert.equal(await button('查看复盘').count(), 0)
  assert.equal(await app.evaluate(({ app }) => app.lobbyProbe.reads), 4)
  await toggle.uncheck()
  const beforeReload = await attempts()
  await page.reload()
  await button('连接与同步').click()
  await page.clock.fastForward(30000)
  assert.equal(await attempts(), beforeReload)
  assert.equal(await toggle.isChecked(), false)
  assert.equal(await button('查看复盘').count(), 0)
  assert.deepEqual(
    await app.evaluate(({ app }) => app.lobbyProbe.unexpected),
    [],
  )
  console.log(
    '自动连接启动偏好、等待上限、登录、赛后刷新、忙时合并、拒绝、断开和迟到响应通过',
  )
}
