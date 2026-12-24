import assert from 'node:assert/strict'
import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyTimelineIPC(page, app) {
  const listed = [fullGame(31, 103), fullGame(30, 157)]
  await app.evaluate(
    ({ app }, data) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const counts = []
      app.on('test:timeline-correct', () => {
        data.list.games.games[1].gameDuration += 180
      })
      app.on('test:timeline-requests', (read) => read(counts))
      const hold = new Promise((resolve) =>
        app.once('test:timeline-release', resolve),
      )
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url }) => {
        if (method !== 'get') throw new Error('只读测试')
        if (url.endsWith('current-summoner')) return data.profile
        if (url.includes('/matches?')) return data.list
        const key = Number(url.split('/').at(-1))
        const game = data.list.games.games.find((match) => match.gameId === key)
        if (!game) throw new Error('非白名单对局')
        if (url.includes('/games/')) return game
        if (!url.includes('/game-timelines/')) throw new Error('非时间线路径')
        counts.push(key)
        if (key === 31) await hold
        if (key === 30 && counts.filter((id) => id === 30).length === 1)
          return { gameId: 32, frames: [] }
        const participantFrames = Object.fromEntries(
          game.participants.map((player) => [
            player.participantId,
            {
              participantId: player.participantId,
              totalGold: player.stats.goldEarned,
            },
          ]),
        )
        return {
          frames: [
            {
              timestamp: 50000,
              participantFrames,
              events: [
                {
                  timestamp: game.gameDuration > 1250 ? 49000 : 43000,
                  type: 'CHAMPION_KILL',
                  killerId: 5,
                  victimId: 6,
                  assistingParticipantIds: [1, 2],
                },
              ],
            },
          ],
        }
      }
    },
    { profile, list: history(listed) },
  )
  const requests = () =>
    app.evaluate(
      ({ app }) =>
        new Promise((resolve) => app.emit('test:timeline-requests', resolve)),
    )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click()
  const row = (index) => page.locator('.match-row').nth(index)
  await click('连接与同步')
  await click('连接国服大厅')
  await page.getByText(/已读取 2 局/).waitFor()
  await click('查看复盘')
  await row(0).click()
  await tab('图表')
  await tab('符文')
  assert.deepEqual(await requests(), [])
  for (const id of [30, '29', 'not-a-game', {}, null]) {
    assert.deepEqual(
      await page.evaluate((key) => window.riftlens.timeline(key), id),
      { state: 'missing' },
    )
  }
  await tab('时间线')
  await page.getByText(/正在核对本局时间线/).waitFor()
  await tab('事件')
  await row(1).click()
  await tab('事件')
  await page.getByText(/时间线与结算无法核对/).waitFor()
  await click('重试时间线')
  await page.locator('.event-line').waitFor()
  assert.match(
    await page.locator('.timeline-source').textContent(),
    /响应未附局号/,
  )
  await app.evaluate(({ app }) => app.emit('test:timeline-release'))
  await tab('构建')
  assert.equal(await page.getByText('未提供加点顺序').count(), 2)
  assert.equal(await page.locator('.build-event').count(), 0)
  assert.match(
    await page.locator('.pair-name').first().textContent(),
    /峡谷召唤师30/,
  )
  await tab('计分板')
  await tab('事件')
  await page.locator('.event-line').waitFor()
  assert.deepEqual(await requests(), [31, 30, 30])
  const response = await page.evaluate(() => window.riftlens.timeline('30'))
  assert.equal(response.timeline.gameId, '30')
  assert.doesNotMatch(
    JSON.stringify(response),
    /puuid|test-ally|sample-self|峡谷召唤师/,
  )
  await app.evaluate(({ app, BrowserWindow }) => {
    app.emit('test:timeline-correct')
    BrowserWindow.getAllWindows()[0].webContents.send('lobby:tick')
  })
  await page.locator('.event-line').getByText('0:49', { exact: true }).waitFor()
  assert.deepEqual(await requests(), [31, 30, 30, 30])
  await page.evaluate(() => window.riftlens.stopLobby())
  assert.deepEqual(await page.evaluate(() => window.riftlens.timeline('30')), {
    state: 'missing',
  })
  console.log(
    'Timeline IPC allowlist, deferred response, wrong match, retry, missing data, cache invalidation OK',
  )
}
