import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyRosterHandoff(page, app) {
  const player = { puuid: 'only-in-roster', gameName: '阵容对手' }
  const other = game(28, 157)
  other.participantIdentities[0].player = player
  await app.evaluate(
    ({ app }, fixture) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ url, method }) => {
        if (method !== 'get') throw new Error('非预期写入')
        if (url.endsWith('/current-summoner')) return fixture.profile
        if (url.endsWith('/summoners/puuid/only-in-roster'))
          return { ...fixture.player, summonerLevel: 76 }
        if (url === '/lol-gameflow/v1/session')
          return {
            phase: 'InProgress',
            gameData: {
              gameId: 101,
              queue: { id: 420 },
              teamOne: [fixture.profile],
              teamTwo: [fixture.player],
            },
          }
        if (url.includes('/matches?'))
          return url.includes('/only-in-roster/')
            ? fixture.opponent
            : fixture.own
        if (url.includes('/ranked-stats/')) return { queues: [] }
        if (url.includes('champion-mastery')) return []
        return null
      }
    },
    {
      profile,
      player,
      own: history([fullGame(13, 103)]),
      opponent: history([other]),
    },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('对局')
  await page.locator('.side-other .live-last').waitFor()
  const key = await page.evaluate(
    async () => (await window.riftlens.ongoing()).players[1].playerKey,
  )
  assert.ok(key)
  await page.locator('.side-other .live-last').click()
  assert.equal(app.windows().length, 1)
  await click('打开玩家页')
  await page.locator('.match-item[data-game-id="28"]').waitFor()
  await page.locator('.player-mark').waitFor()
  assert.match(await page.locator('.profile-identity').innerText(), /阵容对手/)
  await click('关闭 阵容对手')
  assert.equal(
    await page.evaluate(
      async (key) => (await window.riftlens.playerPage(key, 0)).state,
      key,
    ),
    'hidden',
  )
  console.log('Roster to player tab handoff and release OK')
}
