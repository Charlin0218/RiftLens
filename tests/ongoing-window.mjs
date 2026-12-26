import assert from 'node:assert/strict'

import { mockPlayers } from './players.mjs'

export async function verifyPanelWindow(page, app) {
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const errors = []
  const open = async () => {
    const opened = app.waitForEvent('window', { timeout: 7000 })
    await click('打开对局小窗')
    const panel = await opened
    panel.setDefaultTimeout(7000)
    panel.on('pageerror', (error) => errors.push(error.message))
    await panel.locator('.who').first().waitFor()
    assert.ok(panel.url().endsWith('/ongoing.html'))
    return panel
  }
  const closed = async (panel, action) => {
    const pending = panel.waitForEvent('close', { timeout: 7000 })
    await action()
    await pending
    assert.equal(app.windows().length, 1)
  }
  await mockPlayers(app)
  await click('对局')
  const demo = await open()
  await demo.locator('.who').nth(9).waitFor()
  assert.equal(await page.evaluate(() => typeof window.rosterView), 'undefined')
  assert.deepEqual(
    await demo.evaluate(() => [
      Object.keys(window.rosterView).sort(),
      typeof window.riftlens,
      typeof window.require,
      typeof window.process,
    ]),
    [['onSnapshot', 'read'], 'undefined', 'undefined', 'undefined'],
  )
  await click('显示小窗')
  await demo.locator('.pin-state').getByText('未置顶').waitFor()
  await click('置顶小窗')
  await page.getByRole('button', { name: '取消置顶' }).waitFor()
  await demo.locator('.pin-state.is-pinned').getByText('已置顶').waitFor()
  assert.equal(app.windows().length, 2)
  const pinned = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((item) => item.webContents.getURL().endsWith('/ongoing.html'))
        .isAlwaysOnTop(),
    )
  assert.equal(await pinned(), true)
  await click('取消置顶')
  await page.getByRole('button', { name: '置顶小窗' }).waitFor()
  await demo.locator('.pin-state').getByText('未置顶').waitFor()
  assert.equal(await pinned(), false)
  if (process.env.RIFTLENS_MINI)
    await demo.screenshot({ path: process.env.RIFTLENS_MINI })
  await demo.setViewportSize({ width: 360, height: 400 })
  assert.ok(
    await demo.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  await demo.getByLabel('仅同模式').check()
  assert.equal(
    await demo.locator('article.mine .rate small').textContent(),
    '10 局',
  )
  await closed(demo, () => click('关闭小窗'))
  const second = await open()
  await closed(second, () => second.close())
  await page.getByRole('button', { name: '打开对局小窗' }).waitFor()

  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('对局')
  await page.locator('.side-other .live-last').waitFor()
  await page.evaluate(async () => {
    const bridge = window.riftlens
    const detail = await bridge.teams('11')
    const member = detail.board.members.find(
      (row) => row.name === '结算11玩家6',
    )
    await bridge.savePlayerTag(member.playerKey, {
      favorite: true,
      note: '本机笔记',
      tags: ['下路对手'],
    })
  })
  await page.locator('.side-other').getByText('★ 下路对手 · 1 局').waitFor()
  assert.doesNotMatch(await page.locator('.live-teams').innerText(), /本机笔记/)
  const live = await open()
  await live.locator('.other .streak').waitFor()
  const projected = await live.evaluate(() => window.rosterView.read())
  assert.equal(projected.view.players.length, 4)
  assert.doesNotMatch(
    JSON.stringify(projected),
    /puuid|playerKey|gameId|test-ally|不该显示|sample-self|accountId|本机笔记|下路对手/i,
  )
  assert.equal(
    await live.locator('.other .streak span').getAttribute('title'),
    '亚索 · 17 / 3 / 8',
  )
  const reads = () => app.evaluate(({ app }) => app.rosterReads)
  assert.equal(await reads(), 1)
  await click('战绩中心')
  await click('对局')
  await page.locator('.side-other .live-last').waitFor()
  assert.equal(await reads(), 1)
  await click('战绩中心')
  await app.evaluate(({ app }) => {
    app.nextHero = 222
  })
  await live
    .locator('.other .who')
    .getByText('金克丝', { exact: true })
    .waitFor()
  assert.equal(await reads(), 2)
  const refusal = await page.evaluate(async () => {
    const session = await window.riftlens.ongoing()
    const player = session.players.find((member) => member.name === '对手')
    return (await window.riftlens.playerPage(player.playerKey, 0)).state
  })
  assert.equal(refusal, 'denied')
  await live.locator('.other .streak').waitFor({ state: 'detached' })
  assert.equal(await live.locator('.own .streak').count(), 2)
  await click('对局')
  await page.locator('.side-other .live-mark').waitFor({ state: 'detached' })
  await click('连接与同步')
  await closed(live, () => live.close())
  await page.locator('.wide.ongoing').waitFor({ state: 'detached' })
  // Hold back the fresh response and check the initial frame independently.
  await app.evaluate(({ app }) => {
    const local = process
      .getBuiltinModule('module')
      .createRequire(app.getAppPath() + '/package.json')
    const { HasagiClient } = local('@hasagi/core')
    const previous = HasagiClient.prototype.request
    const wait = new Promise((resolve) =>
      app.once('test:resume-roster', resolve),
    )
    HasagiClient.prototype.request = async function (input) {
      if (input.url === '/lol-gameflow/v1/session') {
        await wait
        return { phase: 'GameStart' }
      }
      return previous.call(this, input)
    }
  })
  // A new host may open before the next roster poll has completed.
  const opening = app.waitForEvent('window', { timeout: 7000 })
  await page.evaluate(() => window.riftlens.managePanel('show'))
  const reopened = await opening
  await reopened.getByText('等待选人或游戏开始').waitFor({ timeout: 7000 })
  assert.equal(await reopened.locator('.who').count(), 0)
  await app.evaluate(({ app }) => app.emit('test:resume-roster'))
  await reopened.getByText('正在等待阵容公布').waitFor({ timeout: 7000 })
  await closed(reopened, () => click('断开连接'))
  assert.deepEqual(errors, [])
  console.log(
    'Read-only roster window, one feed, pin, native close, revocation and disconnect OK',
  )
}
