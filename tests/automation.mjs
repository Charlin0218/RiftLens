import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export async function checkAutomation(page, app) {
  const click = (label) =>
    page.getByRole('button', { name: label, exact: true }).click()
  const toggle = (label) =>
    page.getByRole('switch', { name: label, exact: true }).click()
  await click('自动化')
  const status = page.getByRole('status', { name: '方案与授权' })
  assert.match(await status.innerText(), /默认偏好.*未连接大厅/s)
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  assert.equal(
    await page.evaluate(() => window.riftlens.watchFlow([true, false, false])),
    false,
  )
  await click('自动英雄配置')
  await page.locator('.hero-presets .preset-rune').first().waitFor()
  if (process.env.RIFTLENS_HERO_PRESETS)
    await page.screenshot({
      path: process.env.RIFTLENS_HERO_PRESETS,
      scale: 'css',
      fullPage: true,
    })
  await click('技能')
  await click('更改 F 技能')
  await click('闪现')
  await page.getByText('两个召唤师技能不能相同。').waitFor()
  assert.ok(
    await page
      .getByRole('button', { name: '保存预设', exact: true })
      .isDisabled(),
  )
  await click('传送')
  await click('保存预设')
  assert.match(await status.innerText(), /偏好已保存.*未连接大厅/s)
  await page.getByText(/当前预设.*电刑.*闪现.*传送/).waitFor()
  await click('大厅提醒')
  await toggle('匹配确认')
  await toggle('选人和英雄预设')
  await toggle('赛后复盘')
  await page.reload()
  await click('自动化')
  assert.match(await status.innerText(), /偏好已保存.*未连接大厅/s)
  await click('大厅提醒')
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 3)
  assert.match(await page.locator('.preset').innerText(), /电刑.*闪现.*传送/)
  await click('管理英雄预设')
  await click('技能')
  await click('更改 F 技能')
  assert.equal(
    await page
      .getByRole('button', { name: '传送', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  )
  await click('大厅提醒')
  await page.locator('.preset img').evaluate((image) => image.decode())
  if (process.env.RIFTLENS_REMINDERS)
    await page.screenshot({
      path: process.env.RIFTLENS_REMINDERS,
      scale: 'css',
      fullPage: true,
    })
  await click('流程演练')
  assert.ok(await page.getByRole('button', { name: '开始演练' }).isDisabled())
  for (const label of [
    '自动接受对局',
    '自动禁用英雄',
    '自动选择英雄',
    '自动返回房间',
  ])
    await toggle(label)
  await click('开始演练')
  await click('停止演练')
  await page.getByText('已停止', { exact: true }).waitFor()
  await page.getByLabel('模拟接受延迟').selectOption('0')
  await page.getByLabel('添加选用英雄').selectOption('64')
  await click('前移李青')
  await click('移除选用李青')
  await page.getByLabel('队友预选').selectOption('103')
  await click('开始演练')
  await page.getByText('演练完成', { exact: true }).waitFor()
  const log = await page.locator('.runlog').innerText()
  assert.match(log, /跳过阿狸 · 队友预选/)
  assert.match(log, /奥莉安娜/)
  if (process.env.RIFTLENS_PRACTICE)
    await page.screenshot({
      path: process.env.RIFTLENS_PRACTICE,
      scale: 'css',
      fullPage: true,
    })
  await page.setViewportSize({ width: 920, height: 660 })
  for (const label of [
    '流程演练',
    '自动选择 / 禁用',
    '自动游戏流程',
    '自动英雄配置',
    '大厅提醒',
  ]) {
    await click(label)
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    )
  }
  await page.setViewportSize({ width: 1250, height: 830 })
  await page.getByLabel('当前方案').selectOption('normal')
  await page.getByText('未保存预设。', { exact: false }).waitFor()
  await page.getByLabel('当前方案').selectOption('ranked-middle')
  await click('前往连接')
  const raw = history([game()])
  const mock = async (phase, current = profile) => {
    await app.evaluate(
      ({ app }, { raw, phase, current }) => {
        const local = process
          .getBuiltinModule('module')
          .createRequire(app.getAppPath() + '/package.json')
        const { HasagiClient } = local('@hasagi/core')
        HasagiClient.prototype.connect = async () => {}
        HasagiClient.prototype.request = async ({ method, url }) => {
          if (method !== 'get') throw new Error('只允许 GET')
          if (url.endsWith('/current-summoner')) return current
          if (
            url.endsWith(
              '/' + current.puuid + '/matches?begIndex=0&endIndex=19',
            )
          )
            return raw
          if (url.includes('/games/')) return raw.games.games[0]
          if (url.endsWith('/' + phase))
            throw Object.assign(new Error('拒绝提醒'), { statusCode: 403 })
          if (url.endsWith('/gameflow-phase'))
            return phase === 'current-champion' ? 'ChampSelect' : phase
          if (url.endsWith('/current-champion')) return 103
          throw new Error('未预期的请求')
        }
      },
      { raw, phase, current },
    )
  }
  await mock('gameflow-phase')
  await click('连接国服大厅')
  const failed = page.getByText(/大厅拒绝读取提醒信息/)
  await failed.waitFor()
  await page.locator('header .connected').waitFor()
  for (const phase of ['current-champion', 'ReadyCheck']) {
    await mock(phase)
    const result = await page.evaluate(async () => {
      const next = Promise.withResolvers()
      const remove = window.riftlens.onFlow(next.resolve)
      const timer = setTimeout(
        () => next.reject(new Error('未收到新的提醒状态')),
        5000,
      )
      try {
        if (!(await window.riftlens.watchFlow([true, true, false])))
          throw new Error('未启动提醒')
        return await next.promise
      } finally {
        clearTimeout(timer)
        remove()
      }
    })
    assert.equal(
      result.state,
      phase === 'current-champion' ? 'denied' : 'ready',
    )
    if (phase === 'current-champion') {
      assert.equal(result.disconnect, false)
      await failed.waitFor()
      await page.locator('header .connected').waitFor()
    }
  }
  await page.getByText('匹配成功，请回到大厅确认对局。').waitFor()
  assert.equal(await page.locator('.flow-notice').count(), 1)
  raw.games.games.unshift(game(12, 157))
  await mock('ChampSelect')
  await click('立即刷新')
  await page
    .locator('.flow-notice')
    .filter({ hasText: /阿狸.*排位.*中路.*传送/ })
    .waitFor({ timeout: 12000 })
  const review = page.getByRole('button', { name: '复盘最新一局' })
  await review.waitFor()
  const newest = raw.games.games.shift()
  raw.games.games[0] = game(11, 157)
  await mock('ChampSelect')
  await click('立即刷新')
  await review.waitFor({ state: 'hidden' })
  raw.games.games.unshift(newest)
  await mock('ChampSelect')
  await click('立即刷新')
  await click('复盘最新一局')
  await page.locator('.match-row').first().waitFor()
  assert.match(
    await page.locator('.match-row[aria-expanded=true]').innerText(),
    /亚索/,
  )
  assert.equal(
    await page
      .getByRole('tab', { name: '个人复盘' })
      .getAttribute('aria-selected'),
    'true',
  )
  await mock('ReadyCheck', { ...profile, puuid: 'account-changed' })
  await page
    .getByText(/账号或大区已改变，已停止同步/)
    .waitFor({ timeout: 12000 })
  assert.equal(await page.locator('header .connected').count(), 0)
  assert.equal(
    await page.evaluate(
      async () => (await window.riftlens.refreshLobby()).state,
    ),
    'unavailable',
  )
  assert.equal(await page.locator('.flow-notice').count(), 0)
  assert.equal(
    await page.evaluate(() => window.riftlens.watchFlow([true, false, false])),
    false,
  )
  console.log('Automation integration OK')
}
