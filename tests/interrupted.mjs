import assert from 'node:assert/strict'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyInterrupted(page, app) {
  const older = fullGame(777, 103)
  older.queueId = 450
  const complete = fullGame(778, 64)
  const remake = fullGame(779, 157)
  for (const row of remake.participants)
    row.stats.gameEndedInEarlySurrender = true
  const aborted = fullGame(780, 22)
  aborted.endOfGameResult = 'Abort_Unexpected'
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ url, method }) => {
        if (method !== 'get') throw new Error('非预期写入')
        if (url.endsWith('/current-summoner')) return sample.profile
        if (url.includes('/matches?'))
          return app.nextHistory ? sample.current : sample.old
        return null
      }
    },
    {
      profile,
      old: history([older]),
      current: history([aborted, remake, complete]),
    },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('战绩中心')
  const champion = page.getByLabel('英雄筛选')
  const queue = page.getByLabel('模式筛选', { exact: true })
  const result = page.getByLabel('胜负筛选')
  const rows = page.locator('.match-row')
  await champion.selectOption('103')
  await queue.selectOption({ index: 1 })
  assert.equal(await rows.count(), 1)
  await app.evaluate(({ app, BrowserWindow }) => {
    app.nextHistory = true
    BrowserWindow.getAllWindows()[0].webContents.send('lobby:tick')
  })
  await page.locator('.match-item[data-game-id="778"]').waitFor()
  assert.equal(await champion.inputValue(), '0')
  assert.equal(await queue.inputValue(), '')
  const check = async (offline = false) => {
    assert.equal(await rows.count(), 3)
    assert.equal(await page.locator('.match-row.match-neutral').count(), 2)
    assert.match(
      await page.locator('.match-overview').textContent(),
      /1 胜\s*0 负/,
    )
    for (const label of ['重开', '中止']) {
      await result.selectOption(label)
      assert.equal(await rows.count(), 1)
      await rows.first().click()
      assert.equal(await page.getByRole('tab').count(), offline ? 1 : 7)
      if (offline)
        assert.doesNotMatch(
          await page.locator('.match-unavailable').innerText(),
          /个人复盘/,
        )
      assert.equal(
        await page.locator('.mvp-mini,.mvp-badge,.match-detail-ai').count(),
        0,
      )
      await page.keyboard.press('Escape')
    }
    await result.selectOption('全部')
  }
  await check()
  await page.locator('.match-item[data-game-id="780"] .match-row').click()
  await page.locator('.team-heading').first().waitFor()
  assert.equal(
    await page.locator('.team-heading').filter({ hasText: '中止' }).count(),
    2,
  )
  await page.locator('.opponents .player-link').first().click()
  await page.locator('.record-neutral').first().waitFor()
  assert.equal(await page.locator('.record-neutral').count(), 2)
  await page.keyboard.press('Escape')
  await click('保存到本机')
  await page.getByText(/已保存并合并到/).waitFor()
  await check(true)
  console.log('Refresh filters, remakes, aborts and local archive OK')
}
