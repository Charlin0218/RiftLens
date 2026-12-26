import assert from 'node:assert/strict'

async function checkBoard(page, row) {
  const board = page.locator('.scoreboard')
  assert.equal(await page.locator('.match-detail').count(), 1)
  assert.equal(await row.getAttribute('aria-expanded'), 'true')
  for (const side of ['allies', 'opponents'])
    assert.equal(await board.locator('.' + side + ' tbody tr').count(), 5)
  const self = board.locator('.self')
  assert.equal(await self.count(), 1)
  assert.ok(
    (await self.locator('.summoner small').innerText()).includes(
      await row.locator('.match-player b').innerText(),
    ),
  )
  const stats = await self.locator('.score-kda').textContent()
  assert.equal(stats, await row.locator('.score-kda').textContent())
  const ownKills = await board
    .locator('.allies tbody .score-kda')
    .evaluateAll((cells) =>
      cells.reduce((total, cell) => total + parseInt(cell.textContent), 0),
    )
  const [kills, , assists] = stats.split(' / ').map(Number)
  const participation = Math.round((100 * (kills + assists)) / ownKills) + '%'
  assert.equal(await row.locator('.participation').textContent(), participation)
  assert.equal(
    await page.locator('.stats strong').nth(2).textContent(),
    participation,
  )

  const icons = (root) =>
    root
      .locator('.game-icon')
      .evaluateAll((cells) => cells.map((cell) => cell.title))
  const build = await icons(self)
  assert.equal(build.length, 11)
  assert.deepEqual(build, await icons(row))
  assert.equal(await board.locator('.mvp-badge').count(), 1)
  const won = await row.evaluate((button) =>
    button.classList.contains('match-win'),
  )
  const winners = board.locator(won ? '.allies' : '.opponents')
  assert.equal(await winners.locator('.mvp-badge').innerText(), '★ MVP')
  assert.equal(await row.locator('..').locator('.mvp-mini').count(), 0)
}

async function checkAnimation(page, isNew) {
  const badge = page.locator('.mvp-badge')
  if (isNew) await page.locator('.mvp-badge.is-new').waitFor()
  const styles = await badge.evaluate((element) => [
    getComputedStyle(element).animationName,
    getComputedStyle(element, '::after').animationName,
    element.offsetWidth,
    element.offsetHeight,
  ])
  assert.deepEqual(styles, [
    isNew ? 'mvp-enter' : 'none',
    isNew ? 'mvp-light' : 'none',
    52,
    20,
  ])
}

async function checkKeys(page, row) {
  const boardTab = page.getByRole('tab', { name: '计分板' })
  const reviewTab = page.getByRole('tab', { name: '个人复盘' })
  await row.press('Enter')
  await checkAnimation(page, true)
  await boardTab.press('ArrowRight')
  const charts = page.getByRole('tab', { name: '图表', exact: true })
  assert.equal(await charts.getAttribute('aria-selected'), 'true')
  assert.ok(await charts.evaluate((el) => el === document.activeElement))
  await charts.press('End')
  assert.equal(await reviewTab.getAttribute('aria-selected'), 'true')
  assert.ok(await reviewTab.evaluate((el) => document.activeElement === el))
  await reviewTab.press('Escape')
  assert.equal(await page.locator('.match-detail').count(), 0)
  assert.ok(await row.evaluate((el) => document.activeElement === el))
  await row.press('Space')
  assert.equal(await reviewTab.getAttribute('aria-selected'), 'true')
  await reviewTab.press('ArrowLeft')
  assert.equal(
    await page
      .getByRole('tab', { name: '时间线', exact: true })
      .getAttribute('aria-selected'),
    'true',
  )
  await page.keyboard.press('Home')
  await checkAnimation(page, false)
  await page.locator('.match-detail-ai').click()
  assert.ok(await page.locator('.model').evaluate((el) => el.open))
  await page.locator('.model summary').press('Escape')
  assert.ok(await row.evaluate((el) => document.activeElement === el))
  await row.press('Enter')
  await boardTab.click()
}

async function checkFocusAndReplay(page, row) {
  const clickTextAndClose = async (text) => {
    await text.click()
    await page.keyboard.press('Escape')
    assert.equal(await row.getAttribute('aria-expanded'), 'false')
    assert.ok(
      await row.evaluate((element) => document.activeElement === element),
    )
  }
  await clickTextAndClose(
    page.locator('.allies tbody tr').first().locator('td').nth(3),
  )
  await row.press('Enter')
  await page.getByRole('tab', { name: '个人复盘' }).click()
  await clickTextAndClose(page.locator('.coach > p'))
  await page.getByRole('button', { name: '数据总览', exact: true }).click()
  await page.getByRole('button', { name: '战绩中心', exact: true }).click()
  await row.click()
  await page.locator('.mvp-badge').scrollIntoViewIfNeeded()
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  )
  await checkAnimation(page, false)
}

async function checkSize(page, width, height) {
  await page.setViewportSize({ width, height })
  const hasProfile = await page.locator('.match-profile').isVisible()
  const available = await page.getByRole('main').evaluate((main) => {
    const style = getComputedStyle(main)
    return (
      main.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight)
    )
  })
  assert.equal(hasProfile, available >= 1132)
  const list = await page.locator('.match-list').boundingBox()
  if (hasProfile || width === 1250) assert.ok(list.width >= 952)
  assert.equal(
    await page.locator('.roster-name').first().isVisible(),
    list.width >= 952,
  )
  const navigation = page.getByRole('navigation', { name: '主导航' })
  assert.equal((await navigation.boundingBox()).width, width >= 1120 ? 152 : 64)
  assert.equal((await page.getByRole('banner').boundingBox()).height, 52)
  const fits = await page.evaluate(
    () =>
      document.body.scrollWidth <= innerWidth &&
      [
        ...document.querySelectorAll(
          '.match-row,.scoreboard section,.scoreboard td,.match-metrics,.match-overview,.match-player-info',
        ),
      ].every((element) => element.scrollWidth <= element.clientWidth + 1),
  )
  assert.ok(fits, 'match center overflows at ' + width)
  assert.ok(await page.locator('.mvp-badge').isVisible())
}

async function checkShell(page) {
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const center = navigation.getByRole('button', { name: '战绩中心' })
  const focused = () => page.evaluate(() => document.activeElement.ariaLabel)
  await center.press('ArrowDown')
  assert.equal(await focused(), '对局')
  assert.equal(await center.getAttribute('aria-current'), 'page')
  await page.keyboard.press('End')
  assert.equal(await focused(), '设置')
  await page.keyboard.press('Escape')
  assert.equal(await focused(), '战绩中心')

  const overview = page.getByRole('region', { name: '近期战绩概览' })
  for (const text of ['58%', '7 胜', '5 负']) {
    const bounds = await overview.getByText(text, { exact: true }).boundingBox()
    assert.ok(bounds.height >= 18, text + ' 应完整可见')
  }
  const hero = page.getByLabel('英雄筛选')
  await hero.selectOption('103')
  const count = page.getByRole('heading', { name: /最近对局/ })
  assert.match(await count.textContent(), /5 \/ 12 局/)
  const reset = page.getByRole('button', { name: '重置筛选' })
  await reset.press('Enter')
  assert.equal(await hero.inputValue(), '0')
  assert.ok(
    await hero.evaluate((element) => document.activeElement === element),
  )
  await page.getByLabel('胜负筛选').selectOption('重开')
  await page.getByText('没有符合条件的对局。').waitFor()
  await reset.press('Space')
  assert.equal(await page.getByLabel('胜负筛选').inputValue(), '全部')
}

export async function verifyMatchCenter(page) {
  await page.setViewportSize({ width: 1250, height: 830 })
  await checkShell(page)
  for (const [width, height] of [
    [736, 528],
    [736, 502],
    [613, 419],
  ]) {
    await page.setViewportSize({ width, height })
    const navigation = page.getByRole('navigation', { name: '主导航' })
    const entries = navigation.getByRole('button')
    assert.equal(await entries.count(), 9)
    assert.ok(
      await entries.evaluateAll((buttons) =>
        buttons.every((button) => {
          const box = button.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= innerHeight
        }),
      ),
    )
    const first = page.getByRole('article').first()
    const bounds = await first.boundingBox()
    assert.equal(bounds.height, 112)
    assert.ok(bounds.y >= 52 && bounds.y + bounds.height <= height)
    const overview = page.getByRole('region', { name: '近期战绩概览' })
    assert.equal((await overview.boundingBox()).height, 62)
    assert.ok(
      await overview.evaluate((element) =>
        [...element.querySelectorAll('b,small')].every(
          (label) => label.scrollWidth <= label.clientWidth + 1,
        ),
      ),
    )
    const portraits = first.locator('.match-roster .portrait:visible')
    assert.equal(await portraits.count(), 10)
    assert.ok(
      await portraits.evaluateAll((items) =>
        items.every((item) => {
          const box = item.getBoundingClientRect()
          return (
            box.top >= 52 &&
            box.bottom <= innerHeight &&
            box.right <= innerWidth
          )
        }),
      ),
    )
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    )
  }
  await page.setViewportSize({ width: 1250, height: 830 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const rows = page.locator('.match-row')
  const splash = page.locator('.match-profile-art img')
  await splash.evaluate((image) => image.decode())
  assert.equal(await splash.getAttribute('src'), './splashes/103.jpg')
  assert.equal(await rows.count(), 12)
  assert.equal(await page.locator('.mvp-mini').count(), 12)
  assert.equal(await page.locator('.scoreboard').count(), 0)
  const visible = await rows.evaluateAll(
    (items) =>
      items.filter((item) => item.getBoundingClientRect().bottom <= innerHeight)
        .length,
  )
  assert.ok(visible >= 5)
  assert.ok(await page.locator('.roster-name').first().isVisible())
  await page.setViewportSize({ width: 1336, height: 830 })
  const common = page.locator('.match-common button b')
  assert.equal(await common.count(), 3)
  assert.ok(
    await common.evaluateAll((names) =>
      names.every((name) => name.scrollWidth <= name.clientWidth),
    ),
    '常用英雄不应截断两个字的英雄名',
  )
  await page.setViewportSize({ width: 1234, height: 790 })
  assert.ok(
    await rows
      .nth(4)
      .evaluate(
        (row) =>
          row.parentElement.getBoundingClientRect().bottom <= innerHeight,
      ),
  )
  await page.setViewportSize({ width: 1250, height: 830 })
  if (process.env.RIFTLENS_SCREEN)
    await page.screenshot({ path: process.env.RIFTLENS_SCREEN, scale: 'css' })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await rows.nth(1).click()
  await checkAnimation(page, false)
  await splash.evaluate((image) => image.decode())
  assert.equal(await splash.getAttribute('src'), './splashes/157.jpg')
  await splash.dispatchEvent('error')
  await page.locator('.match-profile-art .art svg').waitFor()
  await rows.nth(1).click()
  await page.setViewportSize({ width: 1250, height: 830 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await checkKeys(page, rows.first())
  await checkFocusAndReplay(page, rows.first())
  await splash.evaluate((image) => image.decode())
  assert.equal(await splash.getAttribute('src'), './splashes/103.jpg')
  if (process.env.RIFTLENS_BOARD)
    await page.locator('.match-item').first().screenshot({
      path: process.env.RIFTLENS_BOARD,
      scale: 'css',
      animations: 'disabled',
    })
  for (let i = 0; i < 12; i++) {
    const row = rows.nth(i)
    if (i > 0) await row.click()
    await checkBoard(page, row)
    if (i === 3) {
      const badge = page.locator('.opponents .mvp-badge')
      assert.ok(
        await badge.evaluate(
          (element) => element.getBoundingClientRect().top > innerHeight,
        ),
      )
      await checkAnimation(page, false)
      await badge.scrollIntoViewIfNeeded()
      await checkAnimation(page, true)
    }
  }
  await rows.first().click()
  await checkSize(page, 920, 660)
  await checkSize(page, 980, 680)
  await checkSize(page, 1000, 720)
  await checkSize(page, 1047, 720)
  await checkSize(page, 1048, 720)
  await checkSize(page, 1120, 750)
  await checkSize(page, 1180, 750)
  await checkSize(page, 1315, 830)
  await checkSize(page, 1316, 830)
  await checkSize(page, 1440, 900)
  await checkSize(page, 1250, 830)
  await page.getByRole('tab', { name: '个人复盘' }).click()
}

export async function verifyLongList(page) {
  const data = { version: 1, puuid: 'mock-player', games: {}, participants: {} }
  for (let i = 1; i <= 100; i++) {
    data.games[i] = {
      gameId: i,
      creation: 1700000000000 + i * 60000,
      durationSec: 1500,
      queueId: 420,
    }
    data.participants[i] = [
      {
        puuid: data.puuid,
        championId: i % 2 ? 64 : 103,
        kills: i % 10,
        deaths: 0,
        assists: 10,
        cs: 0,
        win: !!(i % 2),
      },
    ]
  }
  await page.locator('input[type=file]').setInputFiles({
    name: 'archive.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  await page.getByText(/已载入 100 局/).waitFor()
  const rows = page.locator('.match-row')
  assert.equal(await rows.count(), 100)
  await rows.nth(58).click()
  await page.getByRole('tab', { name: '个人复盘' }).click()
  const target = rows.nth(59)
  await target.evaluate((element) =>
    element.scrollIntoView({ block: 'center' }),
  )
  const before = await target.boundingBox()
  await target.click()
  const after = await target.boundingBox()
  const shift = Math.abs(before.y - after.y)
  assert.ok(shift < 1, 'target row moved by ' + shift + 'px')
  assert.equal(await page.locator('.match-detail').count(), 1)
  assert.equal(await target.getAttribute('aria-expanded'), 'true')
  assert.equal(await target.locator('.participation').innerText(), '—')
  await page.getByLabel('英雄筛选').selectOption('64')
  assert.equal(await rows.count(), 50)
  assert.equal(await page.locator('.match-detail').count(), 1)
  await page.getByLabel('英雄筛选').selectOption('103')
  assert.equal(await page.locator('.match-detail').count(), 0)
  assert.equal(await page.locator('.mvp-mini').count(), 0)
  console.log('100 games, row 59 → 60 moved ' + shift + 'px')
}

// 920x660 at 150% scaling (CSS viewport ~613px): the KDA assist number must
// stay clear of the 参团 metric label, including two-digit K/D/A values.
export async function verifyScaledKdaSpacing(page, app) {
  await page.setViewportSize({ width: 920, height: 660 })
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5)
  })
  try {
    await page.waitForFunction(() => innerWidth < 700)
    await page.locator('.match-row .score-kda').first().waitFor()
    const measure = () =>
      page.evaluate(() => {
        const results = document.querySelector('.match-row').closest('[class]')
        return {
          innerWidth,
          dpr: devicePixelRatio,
          rows: [...document.querySelectorAll('.match-row')].map((row) => {
            const kda = row.querySelector('.score-kda').getBoundingClientRect()
            const player = row.querySelector('.match-player').getBoundingClientRect()
            const metrics = row.querySelector('.match-metrics').getBoundingClientRect()
            const label = row.querySelector('.match-metrics span').getBoundingClientRect()
            return {
              text: row.querySelector('.score-kda').textContent.replace(/\s+/g, ' ').trim(),
              kdaRight: kda.right,
              playerRight: player.right,
              metricsLeft: metrics.left,
              labelLeft: label.left,
              font: getComputedStyle(row.querySelector('.score-kda')).fontSize,
            }
          }),
          overflow: document.documentElement.scrollWidth > innerWidth,
          results,
        }
      })
    const original = await measure()
    assert.ok(original.rows.length > 0)
    assert.equal(original.overflow, false)
    for (const row of original.rows) {
      assert.ok(
        row.kdaRight + 4 <= row.metricsLeft,
        'KDA overlaps metrics: ' + JSON.stringify(row),
      )
    }
    await page.evaluate(() => {
      for (const row of document.querySelectorAll('.match-row')) {
        const nums = row.querySelectorAll('.score-kda .kda-num')
        ;['12', '10', '18'].forEach((value, index) => {
          if (nums[index]) nums[index].textContent = value
        })
      }
    })
    const wide = await measure()
    for (const row of wide.rows) {
      assert.ok(
        row.kdaRight + 4 <= row.metricsLeft,
        'two-digit KDA overlaps metrics: ' + JSON.stringify(row),
      )
      assert.ok(row.kdaRight <= row.playerRight + 0.5, 'KDA leaves player column')
    }
    if (process.env.RIFTLENS_BUGFIX_SHOT) {
      await page.screenshot({ path: process.env.RIFTLENS_BUGFIX_SHOT })
    }
    console.log(
      'Scaled KDA spacing OK',
      JSON.stringify({ innerWidth: wide.innerWidth, dpr: wide.dpr, rows: wide.rows }),
    )
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1)
    })
  }
}
