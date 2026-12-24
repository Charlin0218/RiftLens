import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { mockPlayers } from './players.mjs'

export async function verifySettings(page, app) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const toggle = page.getByRole('switch', { name: '关闭主窗时最小化到托盘' })
  await page.setViewportSize({ width: 920, height: 660 })
  await click('设置')
  await page.locator('.tray-toggle:enabled').waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal(await button('清除标记').isDisabled(), true)
  assert.equal(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    true,
  )
  if (process.env.RIFTLENS_SETTINGS)
    await page.screenshot({
      path: process.env.RIFTLENS_SETTINGS,
      fullPage: true,
      scale: 'css',
    })
  await toggle.click()
  await page.locator('.tray-toggle[aria-checked=true]').waitFor()
  const visible = await app.evaluate(({ BrowserWindow }) => {
    const owner = BrowserWindow.getAllWindows()[0]
    owner.close()
    return owner.isVisible()
  })
  assert.equal(visible, false)
  const restored = await app.evaluate(({ app, BrowserWindow }) => {
    app.emit('second-instance')
    return BrowserWindow.getAllWindows()[0].isVisible()
  })
  assert.equal(restored, true)
  await toggle.click()
  await page.locator('.tray-toggle[aria-checked=false]').waitFor()
  const downloadPath = await app.evaluate(({ app, session }) => {
    const dest = app.getPath('userData') + '/setting-export.json'
    session.defaultSession.once('will-download', (_event, item) => {
      item.setSavePath(dest)
      item.once('done', (_event, state) => {
        app.exportResult = state
      })
    })
    return dest
  })
  await click('导出配置')
  for (let i = 0; i < 50; i++) {
    if (await app.evaluate(({ app }) => app.exportResult)) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(await app.evaluate(({ app }) => app.exportResult), 'completed')
  const backup = JSON.parse(await readFile(downloadPath, 'utf8'))
  assert.deepEqual(Object.keys(backup).sort(), [
    'format',
    'preferences',
    'version',
  ])
  const previous = backup.preferences.delay
  const next = previous === 9 ? 4 : 9
  const upload = (file) =>
    page.getByLabel('选择配置文件').setInputFiles({
      name: 'preferences.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    })
  await upload({ ...backup, version: 2 })
  await page.getByText('配置格式或版本不兼容。').waitFor()
  assert.equal(await button('确认替换').count(), 0)
  const candidate = {
    ...backup,
    preferences: { ...backup.preferences, delay: next },
  }
  await upload(candidate)
  await click('取消')
  assert.equal(await button('确认替换').count(), 0)
  await upload(candidate)
  await click('确认替换')
  await page.getByText('配置已更新，未授权任何大厅操作。').waitFor()
  const delay = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('riftlens.automation.v1')).delay,
    )
  assert.equal(await delay(), next)
  await click('还原上次配置')
  await click('确认替换')
  assert.equal(await delay(), previous)
  await mockPlayers(app)
  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  const key = await page.evaluate(async () => {
    const bridge = window.riftlens
    const result = await bridge.teams('11')
    const target = result.board.members.find(
      (row) => row.name === '结算11玩家6',
    ).playerKey
    await bridge.savePlayerTag(target, {
      note: '离线验收',
      tags: ['下路'],
      favorite: false,
    })
    return target
  })
  await app.evaluate(({ app, dialog }) => {
    app.decisions = []
    dialog.showMessageBox = async (_parent, options) => {
      app.decisions.push([options.cancelId, options.defaultId])
      return { response: app.decisions.length === 1 ? 0 : 1 }
    }
  })
  await click('设置')
  await click('清除标记')
  await page.getByText('未清除标记。').waitFor()
  const saved = () =>
    page.evaluate((target) => window.riftlens.playerTag(target), key)
  assert.equal((await saved()).note, '离线验收')
  await click('清除标记')
  await page.getByText(/已清除 \d+ 位玩家/).waitFor()
  assert.equal(await saved(), null)
  assert.deepEqual(await app.evaluate(({ app }) => app.decisions), [
    [0, 0],
    [0, 0],
  ])
  console.log(
    'Settings export, safe restore, tray, return to app and scoped clear OK',
  )
}
