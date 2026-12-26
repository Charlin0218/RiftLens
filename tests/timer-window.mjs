import assert from 'node:assert/strict'

import { mockPlayers } from './players.mjs'

// Freeze elapsed time only in this view. The main window must keep polling.
async function freezeElapsed(view) {
  await view.evaluate(() => {
    performance.now = () => 10000
  })
}

async function wheel(view, target, deltaY, expected) {
  await target.hover()
  const offset = await view.evaluate(() => scrollY)
  await view.mouse.wheel(0, deltaY)
  await target.getByText(expected, { exact: true }).waitFor()
  assert.equal(await view.evaluate(() => scrollY), offset)
}

export async function verifyTimerWindow(page, app) {
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    const opening = app.waitForEvent('window', { timeout: 7000 })
    await click('打开计时小窗')
    const view = await opening
    view.setDefaultTimeout(7500)
    await view.getByRole('region', { name: '召唤师技能' }).waitFor()
    await view.getByText('敌方技能 · 智能估算').waitFor()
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
  const first = demo.getByRole('article').first().getByRole('button', { name: /闪现/ })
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
  await demo.getByRole('button', { name: '倒计时', exact: true }).click()
  // Verify Cosmic Insight (+18) defaults ON for Inspiration champions & toggles cleanly
  const janna = demo.getByRole('article').nth(4)
  const jannaFlash = janna.getByRole('button', { name: /闪现/ })
  const insightToggle = janna.getByRole('button', { name: /星界洞悉/ })
  assert.equal(await insightToggle.getAttribute('aria-pressed'), 'true')
  assert.equal(await jannaFlash.innerText(), '3:55')
  await insightToggle.click()
  assert.equal(await insightToggle.getAttribute('aria-pressed'), 'false')
  assert.equal(await jannaFlash.innerText(), '4:33')
  await insightToggle.click()
  assert.equal(await jannaFlash.innerText(), '3:55')
  // Verify R manual countdown button and Q/W/E expandable quick-reference panel
  const ahri = demo.getByRole('article').nth(2)
  const ahriUlt = ahri.getByRole('button', { name: /大招/ })
  assert.match(await ahriUlt.innerText(), /1:26/)
  await ahriUlt.click()
  assert.equal(await ahriUlt.getAttribute('aria-pressed'), 'true')
  await ahriUlt.click()
  assert.equal(await ahriUlt.getAttribute('aria-pressed'), 'false')
  const qweBtn = ahri.getByRole('button', { name: /Q\/W\/E/ })
  assert.equal(await qweBtn.getAttribute('aria-expanded'), 'false')
  await qweBtn.click()
  assert.equal(await qweBtn.getAttribute('aria-expanded'), 'true')
  await ahri.getByText('装备急速 +35').waitFor()
  await ahri.getByText('欺诈宝珠').waitFor()
  await qweBtn.click()
  assert.equal(await qweBtn.getAttribute('aria-expanded'), 'false')
  await click('显示计时小窗')
  assert.equal(app.windows().length, 2)
  await demo.locator('.pin-state').getByText('未置顶').waitFor()
  assert.equal(await demo.locator('.self-death').count(), 0)
  const idleFlash = demo.getByRole('article').first().getByRole('button', { name: /闪现/ })
  assert.equal(await idleFlash.getAttribute('data-timer-state'), 'idle')
  await click('置顶计时')
  await demo.locator('.pin-state.is-pinned').getByText('已置顶').waitFor()
  await click('取消计时置顶')
  await demo.locator('.pin-state').getByText('未置顶').waitFor()
  if (process.env.RIFTLENS_TIMER)
    await demo.screenshot({ path: process.env.RIFTLENS_TIMER })
  await demo.setViewportSize({ width: 304, height: 308 })
  assert.ok(
    await demo.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  await demo.getByRole('button', { name: '倒计时', exact: true }).click()
  const middle = demo.getByRole('article').nth(2)
  const target = middle.getByRole('button', { name: /闪现/ })
  const adjacent = middle.getByRole('button', { name: /引燃/ })
  await freezeElapsed(demo)
  await target.click()
  await adjacent.click()
  await adjacent.focus()
  await demo.evaluate(() =>
    scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2),
  )
  assert.ok(await demo.evaluate(() => scrollY > 0))
  await wheel(demo, target, 100, '4:55')
  await wheel(demo, target, -100, '5:00')
  assert.equal(await adjacent.innerText(), '3:00')
  assert.ok(
    await adjacent.evaluate((button) => document.activeElement === button),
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
            team: 'ORDER',
            level: 4,
            scores: { kills: 0, deaths: 1, assists: 2 },
            isDead: feed.timeLeft > 0,
            respawnTimer: feed.timeLeft,
          },
          ...(feed.enemySpell
            ? [
                {
                  summonerName: '对手',
                  team: 'CHAOS',
                  championId: 64,
                  level: 6,
                  items: [],
                  summonerSpells: {
                    summonerSpellOne: { rawDisplayName: 'SummonerFlash' },
                    summonerSpellTwo: { rawDisplayName: feed.enemySpell },
                  },
                },
              ]
            : []),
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
          { id: 12, cooldown: 360 },
          { id: 14, cooldown: 180 },
          { id: 32, cooldown: 80 },
        ]
      }
      const data = await original.call(this, input)
      if (input.url.endsWith('/current-summoner'))
        return { ...data, gameName: '本人', tagLine: 'HN10' }
      if (input.url === '/lol-gameflow/v1/session') {
        await feed.hold
        data.phase = feed.stage
        data.gameData.gameId = feed.game
        data.gameData.queue.gameMode = 'ARAM'
        if (feed.game === 426) {
          // A different public opponent in the next game.
          data.gameData.teamOne[0] = data.gameData.teamTwo.pop()
        }
        data.gameData.playerChampionSelections = [
          { ...data.gameData.teamOne[0], spell1Id: 4, spell2Id: 32 },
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
  let live = await open()
  const flash = live.getByRole('button', {
    name: /闪现 (?:开始|清除)倒计时/,
  })
  await flash.waitFor()
  assert.equal(await live.getByRole('article').count(), 1)
  assert.equal(await live.getByRole('article').getByRole('button').count(), 2)
  assert.equal(await flash.innerText(), '2:57')
  await freezeElapsed(live)
  await flash.click()
  await live.setViewportSize({ width: 304, height: 308 })
  await wheel(live, flash, 100, '2:52')
  // Spellbook swap in the same slot: Teleport countdown must not carry over to Ignite.
  await app.evaluate(({ app }) => {
    app.sampleClock.enemySpell = 'SummonerTeleport'
  })
  const teleport = live.getByRole('button', { name: /传送 (?:开始|清除)倒计时/ })
  await teleport.waitFor()
  const beforeSwap = await live.evaluate(() => window.respawnTimer.read())
  await teleport.click()
  assert.equal(await teleport.getAttribute('aria-pressed'), 'true')
  await app.evaluate(({ app }) => {
    app.sampleClock.enemySpell = 'SummonerDot'
  })
  const ignite = live.getByRole('button', { name: /引燃 (?:开始|清除)倒计时/ })
  await ignite.waitFor()
  const afterSwap = await live.evaluate(() => window.respawnTimer.read())
  assert.equal(afterSwap.round, beforeSwap.round, 'spell swap keeps the round')
  const igniteSpell = afterSwap.players[0].spells[1]
  assert.equal(igniteSpell.id, 14)
  const estimate = Math.ceil(igniteSpell.seconds)
  const clock = (seconds) =>
    Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  assert.equal(await ignite.getAttribute('aria-pressed'), 'false')
  assert.equal(await ignite.getAttribute('data-timer-state'), 'idle')
  assert.equal((await ignite.innerText()).trim(), clock(estimate))
  assert.equal(await live.locator('article button[aria-pressed=true]').count(), 1)
  await ignite.click()
  assert.equal(await ignite.getAttribute('aria-pressed'), 'true')
  const started = (await ignite.innerText()).trim()
  assert.ok(
    [clock(estimate), clock(estimate - 1)].includes(started),
    'ignite starts from its own estimate, got ' + started,
  )
  await ignite.click()
  // Swapping back must not resume the abandoned Teleport countdown.
  await app.evaluate(({ app }) => {
    app.sampleClock.enemySpell = 'SummonerTeleport'
  })
  await teleport.waitFor()
  assert.equal(await teleport.getAttribute('aria-pressed'), 'false')
  await app.evaluate(({ app }) => {
    delete app.sampleClock.enemySpell
  })
  await flash.waitFor()
  assert.equal(await flash.getAttribute('aria-pressed'), 'true')
  console.log('Spell swap resets countdown OK', clock(estimate))
  await click('显示计时小窗')
  await live.waitForFunction(() => document.hasFocus())
  assert.equal(app.windows().length, 2)
  assert.equal(await flash.getAttribute('aria-pressed'), 'true')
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
  await live.locator('.self-death').waitFor()
  assert.equal(await live.locator('.self-state').innerText(), '本人阵亡')
  const deathSize = await live
    .locator('.self-death-readout strong')
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
  assert.ok(deathSize >= 28 && deathSize <= 32, 'death readout ' + deathSize)
  assert.equal(
    await live
      .locator('.self-death progress')
      .evaluate((node) => node.getBoundingClientRect().height),
    6,
  )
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
  const reopen = async (nextGame) => {
    await live.close()
    await page.getByRole('button', { name: '打开计时小窗' }).waitFor()
    await app.evaluate(({ app }, nextGame) => {
      const feed = app.sampleClock
      feed.hold = new Promise((resolve) => {
        feed.release = resolve
      })
      if (nextGame) {
        feed.game++
        feed.timeLeft = 9
      }
    }, nextGame)
    live = await open()
    await live.getByText('等待对局').waitFor()
    const waiting = await live.evaluate(() => window.respawnTimer.read())
    assert.deepEqual(waiting.players, [])
    assert.equal(await live.getByRole('button').count(), 0)
    assert.equal(waiting.respawn, null)
    await app.evaluate(({ app }) => app.sampleClock.release())
  }
  await reopen(false)
  await live.getByText('复活倒计时 6 秒').waitFor()
  assert.equal(await live.getByRole('progressbar').getAttribute('max'), '13')
  await live.getByRole('button', { name: /闪现 开始倒计时/ }).waitFor()
  await reopen(true)
  await live.getByText('复活倒计时 9 秒').waitFor()
  assert.equal(await live.getByRole('progressbar').getAttribute('max'), '9')
  const next = await live.evaluate(() => window.respawnTimer.read())
  assert.deepEqual(
    next.players.map((player) => player.championId),
    [157],
  )
  await app.evaluate(({ app }) => {
    app.sampleClock.timeLeft = 0
  })
  await live.getByText('本人存活').waitFor()
  await live.locator('.self-death').waitFor({ state: 'detached' })
  await app.evaluate(({ app }) => {
    app.sampleClock.stage = 'Lobby'
  })
  await click('刷新阵容')
  await live.getByText('等待对局').waitFor()
  assert.equal(await live.getByRole('button').count(), 0)
  assert.equal(
    await live.locator('article button[aria-pressed=true]').count(),
    0,
  )
  await page.getByText('复活倒计时 9 秒').waitFor({ state: 'detached' })
  await click('连接与同步')
  const exit = live.waitForEvent('close')
  await click('断开连接')
  await exit
  assert.equal(app.windows().length, 1)
  console.log(
    'Live summary, timer isolation, adjustments, dual windows and disconnect OK',
  )
}
