import assert from 'node:assert/strict'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyIdentityRefresh(page, app) {
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url }) => {
        if (method !== 'get') throw new Error('unexpected write')
        if (url.endsWith('/current-summoner')) {
          if (app.ownerState === 'logout')
            throw Object.assign(new Error('logged out'), { statusCode: 404 })
          if (app.ownerState === 'other')
            return { ...sample.owner, puuid: 'second-owner' }
          return sample.owner
        }
        if (url.includes('/matches?'))
          return app.ownerState === 'other' ? sample.empty : sample.games
        throw new Error('unexpected read')
      }
    },
    {
      owner: profile,
      games: history([fullGame(1001, 103)]),
      empty: history([]),
    },
  )
  const action = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await action('连接与同步')
  const selectPlayer = async () => {
    await action('连接国服大厅')
    await page.locator('header .connected').waitFor()
    return page.evaluate(async () => {
      const detail = await window.riftlens.teams('1001')
      return detail.board.members.find(
        (member) => member.name === '结算1001玩家6',
      ).playerKey
    })
  }
  const original = { note: '合成标记', tags: ['未更改'], favorite: false }
  let key = await selectPlayer()
  const saved = await page.evaluate(
    ([target, input]) => window.riftlens.savePlayerTag(target, input),
    [key, original],
  )
  assert.equal(saved.note, original.note)
  for (const state of ['other', 'logout']) {
    await app.evaluate(({ app, BrowserWindow }, next) => {
      app.ownerState = next
      BrowserWindow.getAllWindows()[0].webContents.send('lobby:tick')
    }, state)
    await page.locator('header .connected').waitFor({ state: 'detached' })
    assert.deepEqual(
      await page.evaluate(async (target) => {
        const bridge = window.riftlens
        return [
          await bridge.playerTag(target),
          await bridge.savePlayerTag(target, {
            note: '旧键改写',
            tags: [],
            favorite: true,
          }),
          await bridge.removePlayerTag(target),
          (await bridge.refreshLobby()).state,
        ]
      }, key),
      [null, null, false, 'unavailable'],
    )
    await app.evaluate(({ app }) => {
      app.ownerState = 'owner'
    })
    const fresh = await selectPlayer()
    assert.notEqual(fresh, key)
    assert.deepEqual(
      await page.evaluate((target) => window.riftlens.playerTag(target), fresh),
      saved,
    )
    key = fresh
  }
  console.log(
    'Account switch and logout invalidate old tag keys; original records preserved',
  )
}
