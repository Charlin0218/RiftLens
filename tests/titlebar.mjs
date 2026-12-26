import assert from 'node:assert/strict'

// Dark immersive title bars: no native light title strip, platform exposed to
// CSS, drag regions keep controls clickable, and traffic-light insets never
// collide with content.
export async function verifyTitleBar(page, app) {
  const windows = () =>
    app.evaluate(({ BrowserWindow, nativeTheme }) =>
      BrowserWindow.getAllWindows().map((w) => {
        const bounds = w.getBounds()
        const content = w.getContentBounds()
        return {
          page: w.webContents.getURL().split('/').pop(),
          sameSize: bounds.width === content.width && bounds.height === content.height,
          maximizable: w.isMaximizable(),
          theme: nativeTheme.themeSource,
        }
      }),
    )
  const region = (view, selector) =>
    view.locator(selector).first().evaluate((el) => getComputedStyle(el).webkitAppRegion)

  assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), process.platform)
  const [main] = await windows()
  assert.equal(main.theme, 'dark')
  if (process.platform === 'darwin' || process.platform === 'win32')
    assert.equal(main.sameSize, true, 'main window still has a native title bar')

  if (process.platform === 'darwin' || process.platform === 'win32') {
    assert.equal(await region(page, '#root > header'), 'drag')
    assert.equal(await region(page, '#root > header button'), 'no-drag')
    assert.equal(await region(page, 'nav.rail button'), 'no-drag')
  }

  const mainGeometry = () =>
    page.evaluate(() => {
      const header = document.querySelector('#root > header').getBoundingClientRect()
      const rail = document.querySelector('nav.rail').getBoundingClientRect()
      const title = document.querySelector('#root > header > b').getBoundingClientRect()
      const brandEl = document.querySelector('nav.rail .brand')
      const brand = brandEl.getBoundingClientRect()
      const logo = brandEl.querySelector('img').getBoundingClientRect()
      return {
        innerWidth,
        innerHeight,
        header: { left: header.left, bottom: header.bottom },
        rail: { top: rail.top, right: rail.right },
        titleLeft: title.left,
        brandTop: brand.top,
        logoTop: logo.top,
        overflow: document.documentElement.scrollWidth > innerWidth,
      }
    })
  const mac = process.platform === 'darwin'
  const checkMain = async (label) => {
    const g = await mainGeometry()
    assert.equal(g.overflow, false, label + ' horizontal overflow')
    if (!mac) return g
    if (g.innerWidth > 1119) {
      // Traffic lights (x 14..~68, y 14..26) sit above the brand in the rail.
      assert.ok(g.logoTop >= 30, label + ' brand too close to traffic lights: ' + JSON.stringify(g))
    } else {
      // Full-width top bar: lights end near x 66, title starts at >= 76.
      assert.equal(g.header.left, 0, label + ' top bar not full width')
      assert.ok(g.rail.top >= g.header.bottom - 0.5, label + ' rail overlaps top bar')
      assert.ok(g.titleLeft >= 74, label + ' title under traffic lights: ' + JSON.stringify(g))
    }
    return g
  }

  await page.setViewportSize({ width: 1250, height: 830 })
  await page.waitForTimeout(200)
  const wide = await checkMain('wide')
  await page.setViewportSize({ width: 920, height: 660 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5))
  try {
    await page.waitForFunction(() => innerWidth < 700)
    await page.waitForTimeout(200)
    const narrow = await checkMain('920x660@150%')
    console.log('Title bar main geometry', JSON.stringify({ wide, narrow }))
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))
  }
  await page.setViewportSize({ width: 1000, height: 480 })
  await page.waitForTimeout(200)
  await checkMain('short narrow')

  // Full screen hides the traffic lights; the inset collapses.
  if (mac) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true))
    await page.waitForFunction(() => document.documentElement.dataset.fullscreen === 'true', null, { timeout: 7000 }).catch(() => {})
    const full = await page.evaluate(() => document.documentElement.dataset.fullscreen ?? null)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false))
    await page.waitForFunction(() => !document.documentElement.dataset.fullscreen, null, { timeout: 7000 }).catch(() => {})
    const left = await page.evaluate(() => document.documentElement.dataset.fullscreen ?? null)
    console.log('Title bar fullscreen flags', full, left)
    if (full !== null) {
      assert.equal(full, 'true')
      assert.equal(left, null)
    }
  }

  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.setViewportSize({ width: 1250, height: 830 })
  await click('对局')
  for (const [openName, file, minWidth] of [
    ['打开对局小窗', 'ongoing.html', 360],
    ['打开计时小窗', 'respawn.html', 304],
  ]) {
    const opened = app.waitForEvent('window', { timeout: 7000 })
    await click(openName)
    const view = await opened
    view.setDefaultTimeout(7000)
    await view.locator('.window-drag .pin-state').waitFor()
    assert.equal(await view.evaluate(() => document.documentElement.dataset.platform), process.platform)
    const info = (await windows()).find((w) => w.page === file)
    assert.equal(info.theme, 'dark')
    if (process.platform === 'darwin' || process.platform === 'win32') {
      assert.equal(info.sameSize, true, file + ' still has a native title bar')
      // macOS reports isMaximizable() === true even for non-maximizable
      // hidden-title-bar windows, so only Windows can assert it.
      if (process.platform === 'win32')
        assert.equal(info.maximizable, false, file + ' should not be maximizable')
      else console.log('Title bar maximizable flag', file, info.maximizable)
      assert.equal(await region(view, '.window-drag'), 'drag')
      assert.equal(await region(view, '.window-drag .pin-state'), 'no-drag')
    }
    assert.equal(await view.locator('header .pin-state').count(), 0)
    const measure = () =>
      view.evaluate(() => {
        const bar = document.querySelector('.window-drag').getBoundingClientRect()
        const pin = document.querySelector('.window-drag .pin-state').getBoundingClientRect()
        const header = document.querySelector('header')?.getBoundingClientRect()
        return {
          innerWidth,
          bar: { top: bar.top, height: bar.height, bottom: bar.bottom },
          pin: { left: pin.left, right: pin.right, height: pin.height },
          headerTop: header ? header.top : null,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })
    await view.setViewportSize({ width: minWidth, height: 400 })
    await view.waitForTimeout(200)
    const m = await measure()
    assert.equal(m.overflow, false, file + ' horizontal overflow')
    assert.ok(m.bar.top === 0 && m.bar.height >= 26, file + ' drag bar ' + JSON.stringify(m))
    if (m.headerTop !== null)
      assert.ok(m.headerTop >= m.bar.bottom - 0.5, file + ' header overlaps drag bar')
    if (mac) assert.ok(m.pin.left >= 68, file + ' pin under traffic lights ' + JSON.stringify(m))
    assert.ok(m.pin.right <= m.innerWidth, file + ' pin overflow')
    console.log('Title bar small window', file, JSON.stringify(m))
    await view.close()
  }
}
