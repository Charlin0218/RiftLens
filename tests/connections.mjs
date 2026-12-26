import assert from 'node:assert/strict'

import {
  historyFor,
  profile as parseProfile,
} from '../desktop-build/history.cjs'
import { game, profile, history } from './lobby.fixture.mjs'

export async function verifyConnections(page, app) {
  const status = page.getByRole('banner').getByRole('status')
  assert.match(await status.innerText(), /未连接.*演示数据.*未同步/s)
  await page.getByLabel('模式筛选').selectOption({ label: '极地大乱斗' })
  assert.equal(await page.locator('.match-row').count(), 2)
  await page.getByLabel('英雄筛选').selectOption('103')
  await page.getByLabel('胜负筛选').selectOption({ label: '失败' })
  await page.getByRole('button', { name: '重置筛选' }).click()
  assert.equal(await page.getByLabel('模式筛选').inputValue(), '')
  assert.equal(await page.locator('.match-row').count(), 12)
  const raw = history([game(10, 103)])
  async function respond(data, tick = false, historyError = 'none') {
    await app.evaluate(
      ({ app, BrowserWindow }, { data, profile, tick, historyError }) => {
        const local = process
          .getBuiltinModule('module')
          .createRequire(app.getAppPath() + '/package.json')
        const { HasagiClient } = local('@hasagi/core')
        HasagiClient.prototype.connect = async () => {
          if (data === null) throw new Error('unexpected connection failure')
        }
        HasagiClient.prototype.request = async ({
          url,
          method,
          proxy,
          maxRedirects,
        }) => {
          if (method !== 'get' || proxy !== false || maxRedirects !== 0)
            throw new Error('invalid options')
          if (url === '/lol-summoner/v1/current-summoner') return profile
          if (url === '/lol-gameflow/v1/gameflow-phase') return 'Lobby'
          const page = '/lol-match-history/v1/products/lol/'
          if (
            url ===
            page + profile.puuid + '/matches?begIndex=0&endIndex=19'
          ) {
            if (historyError === 'none') return data
            throw Object.assign(new Error('synthetic'), { statusCode: 400 })
          }
          if (
            url === page + 'current-summoner/matches' &&
            historyError !== 'none'
          ) {
            if (historyError === 'first') return data
            throw Object.assign(new Error('synthetic'), { statusCode: 400 })
          }
          if (url.includes('/games/')) {
            const selected = data.games.games.find((row) =>
              url.endsWith('/' + row.gameId),
            )
            if (!selected || selected.gameId !== 10) return selected
            const detail = structuredClone(selected)
            detail.participants[0].teamId = 200
            for (let i = 1; i <= 10; i++) {
              if (i === 5) continue
              detail.participants.push({
                participantId: i,
                teamId: i < 5 ? 200 : 100,
                championId: 64,
                stats: { kills: 4 },
              })
            }
            return detail
          }
          throw new Error('unexpected request')
        }
        if (tick)
          BrowserWindow.getAllWindows()[0].webContents.send('lobby:tick')
      },
      { data, profile, tick, historyError },
    )
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function checkRetry(name) {
    for (const [width, height] of [
      [736, 502],
      [613, 419],
    ]) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => window.scrollTo(0, 0))
      const box = await button(name).boundingBox()
      assert.ok(
        box.y >= 52 && box.y + box.height <= height,
        name + ' at ' + width,
      )
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      )
    }
    if (name === '重试刷新' && process.env.RIFTLENS_RETRY_SCREEN)
      await page.screenshot({
        path: process.env.RIFTLENS_RETRY_SCREEN,
        scale: 'css',
      })
    await page.setViewportSize({ width: 1250, height: 830 })
  }
  await button('连接与同步').click()
  await page.getByText('检测未开启').waitFor()
  await button('开启对局检测').click()
  await page.getByText(/最近检查/).waitFor()
  await button('关闭检测').click()
  await respond(null)
  await button('连接国服大厅').click()
  await page.getByText(/初始化连接失败/).waitFor()
  assert.equal(await page.getByText(/未找到大厅/).count(), 0)
  await respond(raw, false, 'both')
  await button('连接国服大厅').click()
  await page.getByText('已识别大厅 · 战绩未同步').waitFor()
  assert.match(await status.innerText(), /已识别.*演示数据.*同步失败/s)
  await page.getByText(/战绩请求返回 HTTP 400/).waitFor()
  await checkRetry('重试战绩')
  assert.equal(await button('选择游戏目录').count(), 0)
  assert.equal(await button('查看复盘').count(), 0)
  assert.equal(await page.getByText('未连接大厅').count(), 0)
  assert.equal(
    await page.evaluate(() => window.riftlens.setActions({ accept: true })),
    false,
  )
  assert.equal(
    await page.evaluate(async () => (await window.riftlens.teams('10')).state),
    'missing',
  )
  if (process.env.RIFTLENS_PENDING_SCREEN)
    await page.screenshot({
      path: process.env.RIFTLENS_PENDING_SCREEN,
      scale: 'css',
    })
  await button('断开连接').click()
  await button('连接国服大厅').waitFor()
  assert.equal(await button('重试战绩').count(), 0)
  assert.equal(
    await page.evaluate(
      async () => (await window.riftlens.refreshLobby()).state,
    ),
    'unavailable',
  )
  await button('连接国服大厅').click()
  await button('重试战绩').waitFor()
  await respond(raw, false, 'first')
  await button('重试战绩').click()
  await page.getByText(/已读取 1 局/).waitFor()
  assert.equal(await page.getByText(/战绩请求返回 HTTP 400/).count(), 0)
  assert.equal(await button('重试战绩').count(), 0)
  await page.setViewportSize({ width: 920, height: 660 })
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1250, height: 830 })
  if (process.env.RIFTLENS_CONNECTIONS_SCREEN)
    await page.screenshot({
      path: process.env.RIFTLENS_CONNECTIONS_SCREEN,
      scale: 'css',
    })
  await button('查看复盘').click()
  await page.locator('.match-row').first().click()
  assert.equal(
    await page.evaluate(
      async () => (await window.riftlens.teams('999999')).state,
    ),
    'missing',
  )
  await page.locator('.scoreboard').waitFor()
  await page.locator('.allies .self').waitFor()
  assert.equal(await page.locator('.opponents tbody tr').count(), 5)
  await page
    .locator('.match-detail')
    .getByRole('tab', { name: '个人复盘', exact: true })
    .click()
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].minimize(),
  )
  raw.games.games.unshift(game(11, 157))
  await respond(raw, true)
  await page
    .getByText(/大厅同步中 · 2 局/)
    .waitFor({ state: 'attached', timeout: 18000 })
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].restore(),
  )
  await page.getByText(/大厅同步中 · 2 局/).waitFor()
  assert.equal(await page.locator('.match-row').count(), 2)
  await page.getByLabel('英雄筛选').selectOption('157')
  await page.locator('.match-row').first().click()
  await page.getByText(/本局结算不完整/).waitFor()
  await page
    .locator('.match-detail')
    .getByRole('tab', { name: '个人复盘', exact: true })
    .click()
  await button('发育节奏').click()
  await page
    .locator('.fact')
    .getByText(/每分钟补刀/)
    .waitFor()
  const updatedStats = raw.games.games[0].participants[0].stats
  delete updatedStats.totalMinionsKilled
  updatedStats.goldEarned = 9012
  await respond(raw, true)
  await page
    .locator('.match-row [title="获得金币 9,012"]')
    .waitFor({ timeout: 18000 })
  await page
    .locator('.fact')
    .getByText(/每分钟补刀/)
    .waitFor({ timeout: 18000 })
  assert.equal(await button('发育节奏').count(), 1)
  assert.match(await page.locator('.fact').innerText(), /每分钟补刀 8\.6/)
  updatedStats.totalMinionsKilled = 0
  updatedStats.neutralMinionsKilled = 0
  updatedStats.goldEarned = 0
  await respond(raw, true)
  await page
    .locator('.match-row [title="获得金币 0"]')
    .waitFor({ timeout: 18000 })
  await page
    .locator('.fact')
    .getByText(/本局死亡/)
    .waitFor()
  await button('发育节奏').click()
  assert.match(await page.locator('.fact').innerText(), /每分钟补刀 0\.0/)
  assert.equal(await page.getByLabel('英雄筛选').inputValue(), '157')
  await page.getByLabel('英雄筛选').selectOption('0')
  await button('连接与同步').click()
  const plan = {
    account: historyFor(raw, parseProfile(profile)).id,
    profile: 'normal',
    accept: false,
    delay: 0,
    pick: [103],
    ban: [],
    playAgain: false,
  }
  const enable = () =>
    page.evaluate((input) => window.riftlens.setActions(input), plan)
  assert.equal(await enable(), true)
  assert.equal(await enable(), false, '已有授权时拒绝重复启用')
  await respond({})
  await button('立即刷新').click()
  await page.locator('.connections [role=alert]').waitFor()
  assert.match(await status.innerText(), /待复核.*旧快照.*刷新失败/s)
  assert.doesNotMatch(await status.innerText(), /已连接|本人|HN10/)
  await checkRetry('重试刷新')
  assert.equal(await enable(), false)
  assert.deepEqual(
    await page.evaluate(async () => {
      const bridge = window.riftlens
      return [
        await bridge.watchFlow([true, false, false]),
        await bridge.setQueue({}),
        await bridge.setPreset({}),
        (await bridge.manageReply({})).state,
      ]
    }),
    [false, 'offline', 'offline', 'offline'],
  )
  await button('查看复盘').click()
  assert.equal(await page.locator('.match-row').count(), 2)
  await status.getByRole('button').click()
  await respond(raw)
  await button('重试刷新').click()
  await status.getByText('已同步', { exact: true }).waitFor()
  await page.locator('.connections [role=alert]').waitFor({ state: 'hidden' })
  assert.match(await status.innerText(), /已连接.*HN10.*已同步/s)
  assert.equal(await enable(), true, '刷新失败时应已撤销原授权')
  await page.evaluate(() => window.riftlens.setActions(null))
  await respond(raw, false, 'both')
  await button('立即刷新').click()
  await button('重试刷新').waitFor()
  assert.equal(await enable(), false, '待复核时不能重新授权')
  await respond(history([game(16, 64, 'HN1')], 'HN1'))
  await button('重试刷新').click()
  await page
    .locator('.connections [role=alert]')
    .filter({ hasText: '账号或大区已改变' })
    .waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.riftlens.list().then((entries) => entries.length),
    ),
    0,
  )
  await button('战绩中心').click()
  assert.equal(await page.locator('.match-row').count(), 2)
  assert.match(await status.innerText(), /未连接.*离线快照/s)
  assert.doesNotMatch(await status.innerText(), /HN10|本人/)
  assert.equal(await page.locator('.roster-name').count(), 0)
  await status.getByRole('button').press('Enter')
  await button('连接国服大厅').click()
  await page.getByText(/HN1 · 已同步/).waitFor()
  assert.match(await status.innerText(), /已连接.*HN1 · 本人/s)
  assert.ok(
    await status
      .getByText(/HN1 · 本人/)
      .evaluate((label) => label.scrollWidth <= label.clientWidth),
  )
  await button('战绩中心').click()
  assert.equal(await page.locator('.match-row').count(), 1)
  assert.equal(await page.locator('[data-game-id="16"]').count(), 1)
  await status.getByRole('button').click()
  await button('断开连接').click()
  assert.match(await status.innerText(), /未连接.*离线快照/s)
  assert.equal(
    await page.evaluate(async () => (await window.riftlens.teams('16')).state),
    'missing',
  )
  await button('连接国服大厅').waitFor()
  assert.equal(
    await page.evaluate(
      async () => (await window.riftlens.refreshLobby()).state,
    ),
    'unavailable',
  )
  await button('连接国服大厅').click()
  await page.getByText(/HN1 · 已同步/).waitFor()
  await button('保存到本机').click()
  await page.getByText(/已保存并合并到/).waitFor()
  await page.locator('.match-row').first().waitFor()
  await button('本地档案').click()
  await button('打开').click()
  await page.locator('.match-row').first().waitFor()
  await button('本地档案').click()
  await button('删除').click()
  await button('确认删除').click()
  await page.getByText(/已删除本地档案/).waitFor()
  await page.locator('.notice button').click()
}
