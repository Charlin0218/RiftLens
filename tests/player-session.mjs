import assert from 'node:assert/strict'
import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyPlayerSession(page, app) {
  const games = Array.from({ length: 21 }, (_, index) =>
    fullGame(50 - index, 103),
  )
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const initial = new Promise((resolve) =>
        app.once('start:test-login', resolve),
      )
      const other = new Promise((resolve) =>
        app.once('start:test-query', resolve),
      )
      const pendingSearch = new Promise((resolve) =>
        app.once('finish:test-search', resolve),
      )
      const change = { owner: sample.profile }
      app.once('refresh:test-tags', () => {
        sample.self.games.games.push(sample.all[1])
      })
      app.once('change:test-user', () => {
        change.owner = { puuid: 'other-account' }
      })
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ url, method, data }) => {
        if (url === '/lol-summoner/v1/current-summoner') return change.owner
        const peer = {
          puuid: 'test-ally-6',
          gameName: '对手甲',
          tagLine: '777',
        }
        const ally = {
          puuid: 'test-ally-1',
          gameName: '队友乙',
          tagLine: '123',
        }
        if (method === 'post' && url.endsWith('/summoners/aliases')) {
          if (data[0].gameName === '队友丙') {
            await pendingSearch
            return [
              { puuid: 'test-ally-3', gameName: '队友丙', tagLine: '321' },
            ]
          }
          return [peer, ally].filter(
            (row) =>
              row.gameName === data[0].gameName &&
              row.tagLine === data[0].tagLine,
          )
        }
        if (method !== 'get') throw new Error('非预期写入')
        if (url.includes('/summoners/puuid/')) {
          if (url.endsWith('test-ally-1')) return null
          if (url.endsWith('test-ally-3'))
            return {
              puuid: 'test-ally-3',
              gameName: '队友丙',
              tagLine: '321',
              summonerLevel: 37,
            }
          return {
            ...(url.endsWith('test-ally-6')
              ? peer
              : { ...sample.profile, gameName: '本机玩家' }),
            summonerLevel: 42,
          }
        }
        if (url.includes('/ranked-stats/'))
          return {
            queues: [
              {
                queueType: 'RANKED_SOLO_5x5',
                tier: 'EMERALD',
                division: 'II',
                leaguePoints: 0,
                wins: 6,
                losses: 4,
              },
            ],
          }
        if (url.includes('champion-mastery'))
          return [{ championId: 64, championPoints: 18934, championLevel: 12 }]
        if (url.includes('/matches?')) {
          if (url.includes('sample-self')) {
            await initial
            return sample.self
          }
          if (url.includes('test-ally-1')) {
            await other
            return sample.self
          }
          return url.includes('begIndex=20') ? sample.next : sample.full
        }
        if (url.includes('/games/'))
          return sample.all.find((game) => url.endsWith('/' + game.gameId))
        if (url.includes('/game-timelines/')) {
          const game = sample.all.find((game) =>
            url.endsWith('/' + game.gameId),
          )
          return {
            gameId: game.gameId,
            frames: [
              {
                timestamp: 45000,
                participantFrames: Object.fromEntries(
                  game.participants.map((row) => [
                    row.participantId,
                    {
                      participantId: row.participantId,
                      totalGold: row.stats.goldEarned,
                    },
                  ]),
                ),
                events: [
                  {
                    timestamp: 20000,
                    type: 'CHAMPION_KILL',
                    killerId: 6,
                    victimId: 5,
                    assistingParticipantIds: [],
                  },
                ],
              },
            ],
          }
        }
        throw new Error('意外读取')
      }
    },
    {
      profile,
      all: games,
      self: history([games[0]]),
      full: history(games.slice(0, 20)),
      next: history(games.slice(19)),
    },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const rows = page.locator('.players-page .match-row')
  const search = async (value) => {
    await page.getByLabel('Riot ID').fill(value)
    await click('精确查询')
  }
  await page.setViewportSize({ width: 1250, height: 830 })
  await click('连接与同步')
  await click('连接国服大厅')
  await click('玩家查询')
  await page.getByText('演示玩家', { exact: true }).waitFor()
  await app.evaluate(({ app }) => app.emit('start:test-login'))
  await page.locator('header .connected').waitFor()
  await page.locator('.profile-identity h2').getByText('本机玩家').waitFor()
  assert.equal(await rows.count(), 1)
  assert.doesNotMatch(
    await page.locator('.players-page').innerText(),
    /峡谷旅人|演示玩家/,
  )
  await search('对手甲#777')
  await page.locator('.profile-identity h2').getByText('对手甲').waitFor()
  await rows.nth(19).waitFor()
  await page.getByText('流光翡翠 II 0 胜点').waitFor()
  await click('☆ 标记玩家')
  const mark = page.getByRole('dialog', { name: '本地玩家标记' })
  await mark.getByLabel('玩家标签').fill('擅长打野，控龙，控龙')
  await mark.getByLabel('玩家备注').fill('适合双排')
  await click('☆ 收藏')
  await click('保存标记')
  await click('★ 收藏 · 1 局')
  assert.equal(await mark.locator('.meetings li').count(), 1)
  assert.match(await mark.locator('.meetings li').innerText(), /对手/)
  assert.equal(await mark.getByLabel('玩家标签').inputValue(), '擅长打野，控龙')
  await page.setViewportSize({ width: 920, height: 660 })
  if (process.env.RIFTLENS_MARK)
    await page.screenshot({ path: process.env.RIFTLENS_MARK, scale: 'css' })
  await mark.getByLabel('玩家备注').fill('草稿仍在')
  await app.evaluate(({ app, BrowserWindow }) => {
    app.emit('refresh:test-tags')
    BrowserWindow.getAllWindows()[0].webContents.send('lobby:tick')
  })
  await mark.locator('.meetings li').nth(1).waitFor()
  assert.equal(await mark.getByLabel('玩家备注').inputValue(), '草稿仍在')
  await page.keyboard.press('Escape')
  await mark.waitFor({ state: 'hidden' })
  assert.equal(
    await page
      .locator('.player-mark')
      .evaluate((button) => document.activeElement === button),
    true,
  )
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1250, height: 830 })
  assert.match(await rows.first().innerText(), /失败/)
  await rows.first().click()
  await page
    .locator('.allies .self')
    .getByText(/结算50玩家6/)
    .waitFor()
  assert.equal(await page.getByRole('tab').count(), 7)
  if (process.env.RIFTLENS_PROFILE)
    await page.screenshot({ path: process.env.RIFTLENS_PROFILE, scale: 'css' })
  await page.getByRole('tab', { name: '事件', exact: true }).click()
  await page
    .locator('.event-line')
    .getByText(/（TA）/)
    .waitFor()
  await click('下一页')
  await page.getByText('第 2 页', { exact: true }).waitFor()
  await rows.first().waitFor()
  assert.equal(await rows.count(), 1, '分页边界去重')
  await click('★ 收藏 · 2 局')
  assert.equal(await mark.locator('.meetings li').count(), 2)
  assert.equal(await mark.getByLabel('玩家备注').inputValue(), '适合双排')
  await click('取消')
  assert.ok(await page.getByRole('button', { name: '下一页' }).isDisabled())
  await click('上一页')
  await rows.nth(19).waitFor()
  await search('队友乙#123')
  await page.locator('.profile-identity h2').getByText('队友乙').waitFor()
  await page.getByText(/资料 · 没有对应记录/).waitFor()
  assert.equal(await rows.count(), 0)
  assert.equal(await page.locator('.profile-rank').count(), 0)
  assert.ok(await page.getByRole('button', { name: '下一页' }).isDisabled())
  await app.evaluate(({ app }) => app.emit('start:test-query'))
  await rows.first().waitFor()
  assert.match(await rows.first().innerText(), /胜利/)
  await click('☆ 标记玩家')
  assert.equal(await mark.getByLabel('玩家备注').inputValue(), '')
  await click('取消')
  await click('对手甲')
  await rows.nth(19).waitFor()
  await search('队友丙#321')
  await page.getByRole('button', { name: '查询中…' }).waitFor()
  await click('关闭 队友乙')
  await app.evaluate(({ app }) => app.emit('finish:test-search'))
  await page.locator('.profile-identity h2').getByText('队友丙').waitFor()
  assert.deepEqual(
    await page.locator('.player-tab button:first-child').allTextContents(),
    ['本人', '对手甲', '队友丙'],
  )
  await click('关闭 队友丙')
  await rows.nth(19).waitFor()
  await page.locator('.profile-identity h2').getByText('对手甲').waitFor()
  await page.locator('.players-page .match-roster').nth(19).waitFor()
  await click('★ 收藏 · 2 局')
  assert.equal(await mark.getByLabel('玩家备注').inputValue(), '适合双排')
  await mark.getByLabel('玩家备注').fill('甲'.repeat(241))
  await click('删除标记')
  await app.evaluate(({ app }) => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const { join } = process.getBuiltinModule('node:path')
    app.tagWriter = new DatabaseSync(
      join(app.getPath('userData'), 'player-tags.sqlite'),
    )
    app.tagWriter.exec('BEGIN IMMEDIATE')
  })
  try {
    await click('确认删除')
    await mark.getByText(/删除失败/).waitFor()
    assert.doesNotMatch(await mark.innerText(), /备注最多 240 字/)
  } finally {
    await app.evaluate(({ app }) => {
      app.tagWriter.exec('ROLLBACK')
      app.tagWriter.close()
    })
  }
  await click('确认删除')
  await page.getByRole('button', { name: '☆ 标记玩家' }).waitFor()
  await app.evaluate(({ app }) => app.emit('change:test-user'))
  await click('刷新')
  await page.getByText(/账号或大区已改变/).waitFor()
  assert.equal(await rows.count(), 0)
  assert.equal(await page.locator('.player-tab').count(), 0)
  console.log(
    'Scoped player details, login switches, independent profiles and overlapping pages OK',
  )
}
