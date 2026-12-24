import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

function targetHistory(slot, champion, kills) {
  const row = game(9, champion)
  row.participantIdentities[0].player = {
    puuid: 'test-ally-' + slot,
    gameName: '玩家' + slot,
  }
  row.participants[0].stats.kills = kills
  return history([row])
}

export async function mockPlayers(app) {
  await app.evaluate(
    ({ app }, data) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const targets = []
      const release = new Promise((resolve) =>
        app.once('test:switch', () => {
          data.profile = { puuid: 'switched' }
          resolve()
        }),
      )
      app.on('test:targets', (read) => read(targets))
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ url, method }) => {
        if (method !== 'get') throw new Error('unexpected method')
        if (url === '/lol-summoner/v1/current-summoner') return data.profile
        if (url === '/lol-gameflow/v1/session') {
          app.rosterReads = (app.rosterReads ?? 0) + 1
          return {
            phase: 'InProgress',
            gameData: {
              gameId: 425,
              queue: { id: 450 },
              teamOne: [
                {
                  puuid: 'test-ally-6',
                  summonerName: '对手',
                  championId: app.nextHero ?? 64,
                },
                {
                  puuid: 'hidden',
                  nameVisibilityType: 'HIDDEN',
                  summonerName: '不该显示',
                },
              ],
              teamTwo: [
                { ...data.profile, championId: 103 },
                { puuid: 'test-ally-1', championId: 157 },
              ],
            },
          }
        }
        const match = url.match(
          /\/products\/lol\/([^/]+)\/matches\?begIndex=0&endIndex=19$/,
        )
        if (!match) throw new Error('unexpected endpoint')
        const target = match[1]
        if (target === data.profile.puuid) return data.self
        targets.push(target)
        if (target === 'test-ally-8') {
          await release
          return data.late
        }
        if (
          target === 'test-ally-6' &&
          targets.filter((key) => key === target).length === 1
        )
          return data.opponent
        if (target === 'test-ally-1') return data.ally
        throw Object.assign(new Error('denied'), { statusCode: 403 })
      }
    },
    {
      profile,
      self: history([fullGame(11, 103)]),
      opponent: targetHistory(6, 157, 17),
      ally: targetHistory(1, 103, 2),
      late: targetHistory(8, 64, 11),
    },
  )
}

async function checkWidth(page) {
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
}

export async function verifyPlayers(page, app) {
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const dialog = page.locator('dialog.history-dialog')
  const close = async () => {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  }
  await page.setViewportSize({ width: 1250, height: 830 })
  await click('对局')
  const recent = page.locator('.live-last')
  await recent.nth(29).waitFor()
  assert.equal(await page.locator('.live-card').count(), 10)
  await checkWidth(page)
  if (process.env.RIFTLENS_LIVE)
    await page.screenshot({ path: process.env.RIFTLENS_LIVE })
  const ownTotals = page.locator('.side-own .live-totals')
  assert.match(await ownTotals.textContent(), /5\/5 人 · 60 条战绩/)
  assert.equal(await page.locator('.live-mains').count(), 10)
  const lastColumn = page.locator('.live-mains .portrait[title="赵信"]')
  await lastColumn.first().waitFor()
  assert.equal(
    await lastColumn
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundOrigin),
    'border-box',
  )
  const common = page.locator('.side-own .live-overlap')
  await common.locator('summary').click()
  assert.equal(await common.locator('li').count(), 10)
  assert.equal(await common.locator('li b').first().textContent(), '12 局')
  await common.locator('summary').click()
  const opponent = page.locator('.side-other .live-last').first()
  await opponent.click()
  await dialog.locator('.record-body').waitFor()
  assert.equal(await dialog.locator('.record-summary').count(), 12)
  assert.equal(
    await dialog
      .locator('.record-summary')
      .first()
      .getAttribute('aria-expanded'),
    'true',
  )
  if (process.env.RIFTLENS_PLAYER)
    await page.screenshot({ path: process.env.RIFTLENS_PLAYER })
  await close()
  assert.ok(
    await opponent.evaluate((button) => button === document.activeElement),
  )
  await page.setViewportSize({ width: 920, height: 660 })
  await checkWidth(page)
  await page.locator('.side-own .live-player').first().press('Enter')
  await dialog.locator('.record-summary').first().click()
  await dialog.locator('.record-body').waitFor()
  await checkWidth(page)
  const list = dialog.locator('.record-list')
  await dialog.locator('.record-summary').last().click()
  await page.waitForFunction(() => {
    const area = document.querySelector('dialog .record-list')
    return (
      area.scrollTop > 0 &&
      area.querySelector('.record-body').getBoundingClientRect().bottom <=
        area.getBoundingClientRect().bottom + 1
    )
  })
  await dialog.getByLabel('玩家模式筛选').selectOption({ label: '单双排' })
  assert.equal(await list.evaluate((element) => element.scrollTop), 0)
  assert.equal(await dialog.locator('.record-summary').count(), 10)
  await close()
  await page.getByLabel('仅看同模式').check()
  assert.match(await ownTotals.textContent(), /5\/5 人 · 50 条战绩/)
  assert.equal(await common.locator('li b').first().textContent(), '10 局')
  await page.getByLabel('近期展示局数').selectOption('5')
  assert.equal(await recent.count(), 50)
  await checkWidth(page)
  await page.locator('.side-own .live-player').first().click()
  assert.equal(await dialog.getByLabel('玩家模式筛选').inputValue(), '420')
  assert.equal(await dialog.locator('.record-summary').count(), 10)
  await close()

  await mockPlayers(app)
  await page.setViewportSize({ width: 1250, height: 830 })
  await click('连接与同步')
  await click('连接国服大厅')
  await page.getByText(/已读取 1 局/).waitFor()
  await page.getByText(/双方阵容 1 \/ 1 局/).waitFor()
  await click('查看复盘')
  const row = page.locator('.match-row')
  const player = (container, number) =>
    page
      .locator(container + ' .player-link')
      .filter({ hasText: new RegExp('结算11玩家' + number + '$') })
  const record = dialog.locator('.record-summary')
  await player('.match-roster', 6).click()
  await record.waitFor()
  assert.match(await record.textContent(), /亚索.*17 \/ 3 \/ 8/)
  await close()
  assert.equal(await row.getAttribute('aria-expanded'), 'false')
  await row.click()
  await player('.allies .summoner-name', 1).click()
  await record.waitFor()
  assert.match(await record.textContent(), /阿狸.*2 \/ 3 \/ 8/)
  await close()
  assert.equal(await row.getAttribute('aria-expanded'), 'true')
  await player('.opponents .summoner-name', 7).click()
  await dialog.getByText('战绩未公开或暂无权限').waitFor()
  assert.equal(await record.count(), 0)
  await close()
  assert.deepEqual(
    await page.evaluate(() => window.riftlens.playerHistory('test-ally-1')),
    { state: 'hidden' },
  )
  await click('对局')
  await page.locator('.side-own .live-last').nth(1).waitFor()
  await page.locator('.side-other .live-last').waitFor()
  assert.match(await page.locator('.side-own h2').textContent(), /红方/)
  assert.equal(await page.locator('.side-other button.live-player').count(), 1)
  assert.doesNotMatch(
    await page.locator('.live-teams').textContent(),
    /不该显示/,
  )
  await page.getByLabel('仅看同模式').check()
  assert.equal(await recent.count(), 0)
  await page.locator('.side-other button.live-player').click()
  assert.equal(await dialog.getByLabel('玩家模式筛选').inputValue(), '450')
  await dialog.getByText('近期无同模式战绩').waitFor()
  assert.equal(await record.count(), 0)
  await dialog.getByText('查看全部战绩').click()
  await record.waitFor()
  assert.match(await record.textContent(), /亚索.*17 \/ 3 \/ 8/)
  await close()
  const queries = await app.evaluate(
    ({ app }) => new Promise((resolve) => app.emit('test:targets', resolve)),
  )
  assert.deepEqual(queries, ['test-ally-6', 'test-ally-1', 'test-ally-7'])
  await page.getByLabel('仅看同模式').uncheck()
  await page.locator('.side-other .live-last').click()
  await dialog.locator('.record-body').waitFor()
  const reply = await page.evaluate(async () => {
    const session = await window.riftlens.ongoing()
    return window.riftlens.playerPage(
      session.players.find((member) => member.name === '对手').playerKey,
      0,
    )
  })
  assert.equal(reply.state, 'denied')
  await dialog.getByText('战绩未公开或暂无权限').waitFor()
  assert.equal(await record.count(), 0)
  assert.equal(await page.locator('.side-other .live-last').count(), 0)
  assert.equal(await page.locator('.side-own .live-last').count(), 2)
  await close()
  await page.locator('.side-other button.live-player').click()
  await dialog.getByText('战绩未公开或暂无权限').waitFor()
  assert.equal(await record.count(), 0)
  await close()
  await click('战绩中心')
  await player('.match-roster', 8).click()
  await dialog.getByText('正在读取战绩…').waitFor()
  await app.evaluate(async ({ app }) => {
    for (let i = 0; i < 50; i++) {
      if (
        await new Promise((resolve) =>
          app.emit('test:targets', (calls) =>
            resolve(calls.includes('test-ally-8')),
          ),
        )
      )
        return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error('未收到换号前的查询')
  })
  await close()
  await app.evaluate(({ app }) => app.emit('test:switch'))
  await page.getByText(/账号或大区已改变/).waitFor()
  assert.equal(await page.locator('.match-roster').count(), 0)
  assert.equal(await page.locator('header .connected').count(), 0)
  console.log(
    'Player histories, same-region queries, live teams and keyboard navigation OK',
  )
}
