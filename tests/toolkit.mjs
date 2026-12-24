import assert from 'node:assert/strict'
import { join } from 'node:path'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyToolkit(page, app) {
  const games = [fullGame(24, 103), fullGame(23, 157)].map((game) => ({
    ...game,
    gameVersion: '16.24.1.2',
    gameType: 'MATCHED_GAME',
  }))
  await app.evaluate(
    ({ app, dialog }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const test = {
        answers: [0, 1, 1],
        writes: [],
        checks: [],
        calls: 0,
        background: 103001,
      }
      app.testTools = test
      dialog.showMessageBox = async (_window, prompt) => {
        test.checks.push([prompt.defaultId, prompt.cancelId, prompt.message])
        return { response: test.answers.shift() }
      }
      HasagiClient.prototype.connect = async () => {}
      const friend = {
        puuid: 'test-ally-6',
        gameName: '微风',
        tagLine: '21',
        platformId: 'HN10',
        privacy: 'PUBLIC',
        availability: 'chat',
        groupName: '周末开黑',
      }
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          test.writes.push(url)
          if (url.endsWith('/summoner-profile')) test.background = data.value
          return
        }
        if (url.endsWith('/current-summoner')) return sample.profile
        if (url.includes('/matches?')) {
          if (url.includes('test-ally-6')) {
            test.calls++
            return { platformId: 'HN10', games: { games: [sample.games[0]] } }
          }
          return sample.history
        }
        if (url.includes('/games/'))
          return sample.games.find((game) => url.endsWith('/' + game.gameId))
        if (url.includes('/metadata/'))
          return { gameId: Number(url.split('/').at(-1)), state: 'download' }
        if (url.endsWith('/configuration'))
          return {
            gameVersion: '16.24.1.2',
            minServerVersion: '16.9',
            isLoggedIn: true,
            isReplaysEnabled: true,
            isReplaysForMatchHistoryEnabled: true,
            isPlayingGame: false,
            isPlayingReplay: false,
            isPatching: false,
            isInTournament: false,
          }
        if (url.endsWith('/friends'))
          return [
            friend,
            {
              ...friend,
              puuid: 'test-held',
              gameName: '不展示受限玩家',
              isHidden: true,
            },
          ]
        if (url.endsWith('/summoner-profile'))
          return { backgroundSkinId: test.background }
        if (url.endsWith('/skins-minimal'))
          return ['高丽风情 阿狸', '暗影妖狐 阿狸', '长者之森 阿狸'].map(
            (name, index) => ({
              id: 103001 + index,
              championId: 103,
              name,
              isBase: false,
              disabled: false,
              ownership: { owned: true, rental: { rented: false } },
            }),
          )
        if (url.endsWith('/player-loot-map'))
          return {
            first: {
              localizedName: '蓝色精萃',
              type: '材料',
              count: 1500,
              redeemableStatus: 'NOT_REDEEMABLE',
            },
            second: {
              localizedName: '英雄碎片',
              type: '碎片',
              count: 1,
              redeemableStatus: 'REDEEMABLE',
            },
          }
        if (url.includes('/grants?'))
          return [{ info: { status: 'PENDING_SELECTION' } }]
        if (url.endsWith('/missions')) return []
        if (url.includes('/summoners/puuid/'))
          return { ...friend, summonerLevel: 100 }
        if (url.includes('champion-mastery')) return []
        if (url.includes('/ranked-stats/')) return { queues: [] }
        throw new Error('测试中未配置的工具读取')
      }
    },
    { games, profile, history: history(games) },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const snapshot = async (name) => {
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
    if (process.env.RIFTLENS_TOOLS)
      await page.screenshot({
        path: join(process.env.RIFTLENS_TOOLS, name + '.png'),
      })
  }
  const record = () => app.evaluate(({ app }) => app.testTools)
  await page.setViewportSize({ width: 920, height: 660 })
  await click('工具集')
  await click('前往连接')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('战绩中心')
  await page.locator('.match-row').nth(1).click()
  await click('查看本局录像')
  await page.locator('.replay-info').getByText('#23', { exact: true }).waitFor()
  await click('下载录像')
  await page.getByText('已取消', { exact: true }).waitFor()
  assert.equal((await record()).writes.length, 0)
  await click('下载录像')
  await page.getByText(/已向大厅提交请求/).waitFor()
  await page.getByText('可申请下载', { exact: true }).waitFor()
  await snapshot('录像')
  await click('战利品与奖励')
  await page.getByText('蓝色精萃').waitFor()
  await page.getByLabel('仅看可兑换').check()
  assert.equal(await page.getByText('蓝色精萃').count(), 0)
  await page.getByText('英雄碎片', { exact: true }).waitFor()
  await snapshot('战利品')
  await click('生涯背景')
  await page.getByRole('button', { name: /暗影妖狐/ }).click()
  await click('应用背景')
  await page.getByText(/已核对当前生涯背景/).waitFor()
  await page.getByRole('button', { name: /暗影妖狐.*当前背景/ }).waitFor()
  await snapshot('背景')
  await click('好友近况')
  await page.getByText('受限好友').waitFor()
  assert.doesNotMatch(
    await page.locator('.friend-table').innerText(),
    /不展示受限玩家/,
  )
  assert.equal((await record()).calls, 0)
  await page.getByLabel('选择可见好友').check()
  await click('查询选中 · 1')
  await page.locator('.friend-result').waitFor()
  assert.match(await page.locator('.friend-result').innerText(), /失败/)
  await snapshot('好友')
  const result = await record()
  assert.equal(result.calls, 1)
  assert.deepEqual(result.writes, [
    '/lol-replays/v1/rofls/23/download',
    '/lol-summoner/v1/current-summoner/summoner-profile',
  ])
  assert.deepEqual(
    result.checks.map((row) => row.slice(0, 2)),
    [
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  )
  await page.locator('.friend-name button').click()
  await page.locator('.profile-identity h2').getByText('微风').waitFor()
  await page.locator('.players-page .match-row').first().waitFor()
  console.log(
    'Toolkit native confirmation, matching replay, owned skin, loot filters and public friend link OK',
  )
}
