import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export async function verifyPractice(page, app) {
  const practice = {
    ...game(84, 81),
    queueId: 0,
    gameMode: 'PRACTICETOOL',
    gameType: 'CUSTOM_GAME',
    gameDuration: 3,
    endOfGameResult: 'Abort_Unexpected',
    teams: [{ teamId: 100, win: 'Win' }],
  }
  Object.assign(practice.participants[0].stats, {
    kills: 0,
    deaths: 0,
    assists: 0,
    goldEarned: 500,
    totalMinionsKilled: 0,
    neutralMinionsKilled: 0,
    totalDamageDealtToChampions: 0,
  })
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      app.details = []
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ url, method }) => {
        if (method !== 'get') throw new Error('不允许写入')
        if (url.endsWith('/current-summoner')) return sample.profile
        if (url.includes('/matches?')) return sample.history
        if (url.endsWith('/games/84')) {
          app.details.push(url)
          return sample.practice
        }
        if (url.includes('/timelines/')) app.details.push(url)
        return null
      }
    },
    { profile, history: history([{ ...practice, teams: [] }]), practice },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()

  await click('战绩中心')
  const row = page.locator('.match-row')
  await page.locator('.match-summary').getByText('单人结算').waitFor()
  assert.match(await row.innerText(), /中止/)
  await row.click()
  assert.equal(await page.locator('.team-heading').count(), 1)
  assert.equal(await page.locator('.allies tbody tr').count(), 1)
  assert.equal(
    await page
      .locator('.opponents,.mvp-badge,.mvp-mini,.match-detail-ai')
      .count(),
    0,
  )
  for (const name of ['图表', '详尽表格', '符文', '构建', '事件', '时间线']) {
    await page.getByRole('tab', { name, exact: true }).click()
    assert.ok(
      (await page.locator('[role="tabpanel"]:visible').innerText()).length > 0,
    )
  }
  await page.getByText(/单人结算未提供可核对的时间线/).waitFor()
  assert.equal((await app.evaluate(({ app }) => app.details)).length, 1)
  await page.keyboard.press('Escape')
  assert.equal(await row.getAttribute('aria-expanded'), 'false')
  console.log('Single-player practice, abort and preloaded result OK')
}
