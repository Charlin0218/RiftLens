import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export async function checkFolder(page, app) {
  await app.evaluate(
    ({ app, dialog }, { profile, raw }) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const { LobbyConnection, clientLocation } = local(
        './desktop-build/connection.cjs',
      )
      const fs = process.getBuiltinModule('fs')
      const { join } = process.getBuiltinModule('path')
      const base = app.getPath('userData')
      const root = join(base, 'WeGame 测试', '英雄联盟')
      const client = join(root, 'LeagueClient')
      fs.mkdirSync(client, { recursive: true })
      fs.writeFileSync(join(client, 'LeagueClientUx.exe'), 'fixture')
      let times = 0
      let automatic = 0
      const connect = LobbyConnection.prototype.connect
      LobbyConnection.prototype.connect = function (...args) {
        this.locate = async (_signal, trace) => {
          const found = clientLocation(
            '#uxOne\n#levelSame\n#image\nD:\\英雄联盟\\LeagueClient\\LeagueClientUx.exe',
            trace,
          )
          return found ? { ...found, directory: client } : undefined
        }
        return connect.apply(this, args)
      }
      dialog.showOpenDialog = async () => {
        times++
        if (times === 1) return { canceled: true, filePaths: [] }
        if (times === 2) return { canceled: false, filePaths: [base] }
        if (times === 4) {
          fs.writeFileSync(join(client, 'lockfile'), 'fixture')
          fs.writeFileSync(join(root, 'LeagueClient.exe'), 'fixture')
          fs.writeFileSync(join(root, 'lockfile'), 'incompatible fixture')
        }
        return { canceled: false, filePaths: [root] }
      }
      HasagiClient.prototype.connect = async (options) => {
        if (options.authenticationStrategy === 'process' && ++automatic >= 3)
          throw new Error('Process with PID 99999 not found.')
        if (options.lockfile === join(root, 'lockfile'))
          throw new Error('Lockfile does not have the expected schema.')
        if (options.authenticationStrategy === 'process')
          throw new Error(
            'Could not connect to the League of Legends client.',
            {
              cause: Object.assign(new Error('hidden/private'), {
                code: 'EACCES',
              }),
            },
          )
        if (
          options.authenticationStrategy !== 'lockfile' ||
          options.lockfile !== join(client, 'lockfile')
        )
          throw new Error('wrong directory')
      }
      HasagiClient.prototype.request = async ({ method, url }) => {
        if (method !== 'get') throw new Error('unexpected write')
        if (url.endsWith('/current-summoner')) return profile
        if (url.endsWith('/' + profile.puuid + '/matches?begIndex=0&endIndex=19'))
          return raw
        if (url.includes('/games/')) return raw.games.games[0]
        if (url.endsWith('/gameflow-phase')) return 'Lobby'
        throw new Error('unexpected read')
      }
    },
    { profile, raw: history([game()]) },
  )
  const button = (name) => page.getByRole('button', { name, exact: true })
  const select = button('选择游戏目录')
  await button('连接与同步').click()
  await button('连接国服大厅').click()
  const permission = page.getByText(/Windows 拒绝访问/)
  await permission.waitFor()
  assert.doesNotMatch(
    await page.locator('body').innerText(),
    /hidden\/private|未找到大厅/,
  )
  await select.click()
  await permission.waitFor()
  await select.click()
  await page.getByText(/所选目录中未找到客户端/).waitFor()
  await select.click()
  await page.getByText(/已找到客户端，但目录中没有/).waitFor()
  await select.click()
  await page.getByText(/游戏目录连接/).waitFor()
  await button('立即刷新').click()
  await page.getByText(/游戏目录连接/).waitFor()
  const result = await page.evaluate(() => window.riftlens.refreshLobby())
  assert.equal(result.state, 'ready')
  assert.equal(result.viaFolder, true)
  assert.doesNotMatch(
    JSON.stringify(result),
    /WeGame 测试|LeagueClient|lockfile|sample-self/,
  )
  assert.equal(await select.count(), 0)
  await button('断开连接').click()
  await button('连接国服大厅').click()
  await permission.waitFor()
  assert.equal(await page.getByText(/已读取 1 局/).count(), 0)
  if (process.env.RIFTLENS_FOLDER_SCREEN)
    await page.screenshot({
      path: process.env.RIFTLENS_FOLDER_SCREEN,
      scale: 'css',
      fullPage: true,
    })
  await button('连接国服大厅').click()
  await page.getByText(/游戏目录连接/).waitFor()
  assert.equal(
    (await page.evaluate(() => window.riftlens.refreshLobby())).state,
    'ready',
  )
  await button('断开连接').click()
  // Reproduce the exported v0.2.7 log, then make only the process strategy
  // available during the next connection's second attempt.
  await app.evaluate(({ app }) => {
    const local = process
      .getBuiltinModule('module')
      .createRequire(app.getAppPath() + '/package.json')
    const { HasagiClient } = local('@hasagi/core')
    const fs = process.getBuiltinModule('fs')
    const { join } = process.getBuiltinModule('path')
    const root = join(app.getPath('userData'), 'WeGame 测试', '英雄联盟')
    for (const directory of [root, join(root, 'LeagueClient')])
      fs.writeFileSync(join(directory, 'lockfile'), '')
    let attempts = 0
    HasagiClient.prototype.connect = async ({ authenticationStrategy }) => {
      if (authenticationStrategy !== 'process')
        throw new Error('Unexpected empty file connection')
      if (++attempts <= 4) throw new Error('Process with PID 99999 not found.')
    }
  })
  await button('连接国服大厅').click()
  await page.getByText(/进程连接未成功.*0 字节.*提升状态相同/).waitFor({
    timeout: 12000,
  })
  assert.doesNotMatch(
    await page.locator('.connections').innerText(),
    /若自动连接失败|预先绑定文件夹|WeGame 测试|99999/,
  )
  if (process.env.RIFTLENS_EMPTY_SCREEN)
    await page.screenshot({ path: process.env.RIFTLENS_EMPTY_SCREEN, scale: 'css' })
  await button('连接国服大厅').click()
  await page.getByText(/进程连接 · 上次成功/).waitFor({ timeout: 12000 })
  assert.equal(await page.getByText(/0 字节|提升状态相同/).count(), 0)
  await button('断开连接').click()
  // Only the verified parent of the running UX now has a usable file.
  await app.evaluate(({ app }) => {
    const local = process
      .getBuiltinModule('module')
      .createRequire(app.getAppPath() + '/package.json')
    const { HasagiClient } = local('@hasagi/core')
    const { join } = process.getBuiltinModule('path')
    const root = join(app.getPath('userData'), 'WeGame 测试', '英雄联盟')
    const file = join(root, 'lockfile')
    process.getBuiltinModule('fs').writeFileSync(file, 'fixture')
    HasagiClient.prototype.connect = async (options) => {
      if (options.authenticationStrategy === 'process')
        throw new Error('Process with PID 99999 not found.')
      if (options.authenticationStrategy !== 'lockfile' || options.lockfile !== file)
        throw new Error('Expected the active installation root')
    }
  })
  await button('连接国服大厅').click()
  await page.getByText(/游戏目录连接/).waitFor()
  const refreshed = await page.evaluate(() => window.riftlens.refreshLobby())
  assert.equal(refreshed.state, 'ready')
  assert.equal(refreshed.viaFolder, true)
  assert.equal(refreshed.matches.length, 1)
  assert.equal(await page.locator('.connections [role=alert]').count(), 0)
  await button('断开连接').click()
  console.log('Folder fallback integration OK')
}
