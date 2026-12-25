import assert from 'node:assert/strict'

import { mockPlayers } from './players.mjs'

export async function verifyTimerWindow(page, app) {
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    const opening = app.waitForEvent('window', { timeout: 7000 })
    await click('打开计时小窗')
    const view = await opening
    view.setDefaultTimeout(7500)
    await view.getByRole('region', { name: '召唤师技能' }).waitFor()
    return view
  }
  await page.setViewportSize({ width: 920, height: 660 })
  await click('对局')
  const demo = await open()
  assert.deepEqual(
    await demo.evaluate(() => [
      Object.keys(window.respawnTimer).sort(),
      typeof window.riftlens,
      typeof window.rosterView,
      typeof window.require,
    ]),
    [['onSnapshot', 'read'], 'undefined', 'undefined', 'undefined'],
  )
  assert.equal(await demo.getByRole('article').count(), 5)
  const first = demo.getByRole('article').first().getByRole('button').first()
  await first.click()
  await first.press('ArrowUp')
  assert.match(await first.innerText(), /5:0[345]/)
  await demo.getByRole('button', { name: '正计时', exact: true }).click()
  assert.equal(await first.getAttribute('aria-pressed'), 'false')
  await first.click()
  await first.press('ArrowUp')
  assert.match(await first.innerText(), /0:0[56]/)
  await demo.getByRole('button', { name: '全部清空' }).click()
  assert.equal(await first.innerText(), '0:00')
  await click('显示计时小窗')
  assert.equal(app.windows().length, 2)
  await click('置顶计时')
  await click('取消计时置顶')
  if (process.env.RIFTLENS_TIMER)
    await demo.screenshot({ path: process.env.RIFTLENS_TIMER })
  await demo.setViewportSize({ width: 304, height: 340 })
  assert.ok(
    await demo.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  const closed = demo.waitForEvent('close', { timeout: 7000 })
  await app.evaluate(({ BrowserWindow }) => {
    const timer = BrowserWindow.getAllWindows().find((view) =>
      view.webContents.getURL().endsWith('/respawn.html'),
    )
    timer.focus()
    timer.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  })
  await closed
  await mockPlayers(app)
  await app.evaluate(({ app }) => {
    const local = process
      .getBuiltinModule('module')
      .createRequire(app.getAppPath() + '/package.json')
    const { HasagiClient } = local('@hasagi/core')
    const original = HasagiClient.prototype.request
    const self = { riotId: '本人#HN10' }
    app.sampleClock = { timeLeft: 13, game: 425, reads: 0, stage: 'InProgress' }
    const feed = app.sampleClock
    local('./desktop-build/live.cjs').gameReader = () => async (resource) => {
      if (resource !== 'allgamedata') throw new Error('意外的本机接口')
      return {
        gameData: { gameId: feed.game, gameTime: 75, gameMode: 'ARAM' },
        activePlayer: self,
        allPlayers: [
          {
            ...self,
            level: 4,
            scores: { kills: 0, deaths: 1, assists: 2 },
            isDead: feed.timeLeft > 0,
            respawnTimer: feed.timeLeft,
          },
        ],
        events: {
          Events: [
            {
              EventName: 'FirstBlood',
              EventTime: 61,
              EventID: 0,
              KillerName: 'private',
            },
          ],
        },
      }
    }
    HasagiClient.prototype.request = async function (input) {
      if (input.url.endsWith('summoner-spells.json')) {
        feed.reads++
        return [
          { id: 4, cooldown: 300 },
          { id: 32, cooldown: 80 },
        ]
      }
      const data = await original.call(this, input)
      if (input.url.endsWith('/current-summoner'))
        return { ...data, gameName: '本人', tagLine: 'HN10' }
      if (input.url === '/lol-gameflow/v1/session') {
        data.phase = feed.stage
        data.gameData.gameId = feed.game
        data.gameData.queue.gameMode = 'ARAM'
        data.gameData.playerChampionSelections = [
          { puuid: 'test-ally-6', championId: 64, spell1Id: 4, spell2Id: 32 },
        ]
      }
      return data
    }
  })
  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('对局')
  await page.getByText('复活倒计时 13 秒').waitFor()
  await page.getByText('最近事件 1').click()
  await page
    .locator('details[open]')
    .getByRole('listitem')
    .getByText('1:01')
    .waitFor()
  assert.deepEqual(
    await page.locator('details[open]').getByRole('listitem').allTextContents(),
    ['1:01一血'],
  )
  const live = await open()
  await click('刷新阵容')
  const flash = live.getByRole('button', {
    name: /闪现 (?:开始|清除)倒计时/,
  })
  await flash.waitFor()
  assert.equal(await flash.innerText(), '2:57')
  await flash.click()
  await live.setViewportSize({ width: 304, height: 308 })
  await flash.hover()
  const scrollBeforeWheel = await live.evaluate(() => window.scrollY)
  await live.mouse.wheel(0, 100)
  await live.waitForFunction(
    (before) => window.scrollY === before,
    scrollBeforeWheel,
  )
  assert.equal(await live.evaluate(() => window.scrollY), scrollBeforeWheel)
  assert.equal(await flash.innerText(), '2:52')
  const other = app.waitForEvent('window', { timeout: 7000 })
  await click('打开对局小窗')
  const roster = await other
  await roster.locator('.who').first().waitFor()
  assert.equal(app.windows().length, 3)
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  await click('战绩中心')
  await live.getByText('复活倒计时 13 秒').waitFor()
  await app.evaluate(({ app }) => {
    app.sampleClock.timeLeft = 6
  })
  await live.getByText('复活倒计时 6 秒').waitFor()
  assert.equal(await live.getByRole('progressbar').getAttribute('max'), '13')
  assert.doesNotMatch(
    JSON.stringify(await live.evaluate(() => window.respawnTimer.read())),
    /puuid|playerKey|gameId|sample|HN10|private/i,
  )
  assert.equal(await app.evaluate(({ app }) => app.sampleClock.reads), 1)
  await roster.close()
  await live.getByRole('button', { name: /闪现 清除倒计时/ }).waitFor()
  await click('对局')
  await app.evaluate(({ app }) => {
    app.sampleClock.stage = 'Lobby'
  })
  await click('刷新阵容')
  await live.getByText('等待对局').waitFor()
  assert.equal(
    await live.locator('article button[aria-pressed=true]').count(),
    0,
  )
  await page.getByText('复活倒计时 6 秒').waitFor({ state: 'detached' })
  await click('连接与同步')
  const exit = live.waitForEvent('close')
  await click('断开连接')
  await exit
  assert.equal(app.windows().length, 1)
  console.log(
    'Live summary, timer isolation, adjustments, dual windows and disconnect OK',
  )
}
