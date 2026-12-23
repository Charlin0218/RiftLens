import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function checkDiagnostics(page, app) {
  const destination = await app.evaluate(({ app, dialog }) => {
    const local = process
      .getBuiltinModule('module')
      .createRequire(app.getAppPath() + '/package.json')
    const { HasagiClient } = local('@hasagi/core')
    const { LobbyConnection } = local('./desktop-build/connection.cjs')
    const fs = process.getBuiltinModule('fs')
    const { join } = process.getBuiltinModule('path')
    const root = join(app.getPath('userData'), 'Private-Diag-测试')
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(join(root, 'LeagueClient.exe'), 'fixture')
    fs.writeFileSync(join(root, 'lockfile'), 'TEST_PRIVATE_MARKER')
    const target = join(app.getPath('userData'), 'diagnosis.txt')
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
    let saves = 0
    dialog.showSaveDialog = async (_window, options) => {
      if (!options.defaultPath.endsWith('.txt'))
        throw new Error('Unexpected file type')
      if (++saves === 1) return { canceled: true }
      return { canceled: false, filePath: target }
    }
    // Keep Windows runs isolated from any installed client.
    const connect = LobbyConnection.prototype.connect
    LobbyConnection.prototype.connect = function (...args) {
      this.locate = async () => undefined
      return connect.apply(this, args)
    }
    HasagiClient.prototype.connect = async (options) => {
      const message =
        options.authenticationStrategy === 'process'
          ? 'Found process with PID 12345678, but could not retrieve port and password.'
          : 'Lockfile does not have the expected schema.'
      throw new Error('TEST_PRIVATE_MARKER', {
        cause: new Error(message + ' ' + root),
      })
    }
    return target
  })
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const save = () => click('导出错误日志')
  await click('连接与同步')
  await save()
  await page.getByText(/暂无日志/).waitFor()
  await click('连接国服大厅')
  await page.getByText(/已检测到大厅进程/).waitFor({ timeout: 15000 })
  await click('选择游戏目录')
  await page.getByText(/大厅连接文件非空/).waitFor()
  await save()
  await page.getByText(/已取消导出/).waitFor()
  await assert.rejects(readFile(destination), { code: 'ENOENT' })
  await save()
  await page.getByText(/错误日志已保存/).waitFor()
  const report = await readFile(destination, 'utf8')
  assert.match(report, /^\uFEFFRiftLens v/)
  assert.match(
    report,
    /#1 自动连接 \/ 第3次.*clientAccess.*PROCESS_INFO_UNRECOGNIZED/,
  )
  assert.match(report, /#2 目录连接.*folderFormat.*FILE_SCHEMA_UNSUPPORTED/)
  assert.doesNotMatch(
    report,
    /TEST_PRIVATE_MARKER|12345678|Private-Diag|lockfile|password/i,
  )
  if (process.env.RIFTLENS_DIAGNOSTICS_SCREEN)
    await page.screenshot({
      path: process.env.RIFTLENS_DIAGNOSTICS_SCREEN,
      scale: 'css',
      fullPage: true,
    })
  await save()
  await page.getByText(/文件已存在/).waitFor()
  assert.equal(await readFile(destination, 'utf8'), report)
  console.log('Diagnostic export integration OK')
}
