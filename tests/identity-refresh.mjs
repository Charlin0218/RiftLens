import assert from 'node:assert/strict'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyIdentityRefresh(page, app) {
  // The lobby only knows the personal summary. A later self-page fetch
  // supplies a verified board for the same match before the first mark.
  const overlap = fullGame(80, 64)
  const summary = {
    ...overlap,
    participants: [overlap.participants[0]],
    participantIdentities: overlap.participantIdentities.filter(
      (entry) => entry.participantId === 5,
    ),
  }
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
          if (app.ownerState === 'denied')
            throw Object.assign(new Error('denied'), { statusCode: 403 })
          if (app.ownerState === 'otherRegion')
            return { ...sample.owner, currentPlatformId: 'HN11' }
          if (app.ownerState === 'logout')
            throw Object.assign(new Error('logged out'), { statusCode: 404 })
          if (app.ownerState === 'other')
            return { ...sample.owner, puuid: 'second-owner' }
          return sample.owner
        }
        if (url.includes('/test-ally-6/matches'))
          throw Object.assign(new Error('player denied'), { statusCode: 403 })
        if (url.includes('begIndex=20&endIndex=39')) return sample.older
        if (url.endsWith('/games/80')) {
          return app.allowOverlap
            ? sample.older.games.games[0]
            : sample.games.games.games[1]
        }
        if (url.endsWith('/games/79')) return sample.older.games.games[1]
        if (url.includes('/matches?'))
          return app.ownerState === 'other' ? sample.empty : sample.games
        throw new Error('unexpected read')
      }
    },
    {
      owner: profile,
      games: history([fullGame(1001, 103), summary]),
      older: history([overlap, fullGame(79, 86)]),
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
  assert.equal(
    (await page.evaluate(() => window.riftlens.teams('80'))).state,
    'incomplete',
  )
  await app.evaluate(({ app }) => {
    app.allowOverlap = true
  })
  const ownDetail = (id) =>
    page.evaluate(
      (game) => window.riftlens.playerDetail('self', 1, game, false),
      id,
    )
  assert.equal(
    (await page.evaluate(() => window.riftlens.playerPage('self', 1))).state,
    'ready',
  )
  assert.equal((await ownDetail('80')).state, 'ready')
  const first = await page.evaluate(
    ([target, input]) => window.riftlens.savePlayerTag(target, input),
    [key, original],
  )
  assert.deepEqual(
    first.encounters.map((game) => game.gameId),
    ['1001', '80'],
  )
  assert.equal((await ownDetail('79')).state, 'ready')
  const saved = await page.evaluate(
    (target) => window.riftlens.playerTag(target),
    key,
  )
  assert.deepEqual(
    saved.encounters.map((game) => game.gameId),
    ['1001', '80', '79'],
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
  for (const [method, state] of [
    ['ongoing', 'logout'],
    ['playerHistory', 'logout'],
    ['ongoing', 'denied'],
    ['playerHistory', 'denied'],
    ['ongoing', 'otherRegion'],
    ['playerHistory', 'otherRegion'],
  ]) {
    await app.evaluate(({ app }, next) => {
      app.ownerState = next
    }, state)
    const result = await page.evaluate(
      async ([method, key]) => {
        const bridge = window.riftlens
        let notifications = 0
        let reason
        const remove = bridge.onLobbyTick((_id, cause) => {
          notifications++
          reason = cause
        })
        await bridge[method](key)
        const oldTag = await bridge.playerTag(key)
        const linked = await bridge.teams('1001')
        remove()
        return { oldTag, notifications, reason, status: linked.state }
      },
      [method, key],
    )
    assert.deepEqual(
      result,
      {
        oldTag: null,
        notifications: 1,
        reason: { denied: 'denied', otherRegion: 'changed', logout: 'login' }[
          state
        ],
        status: 'missing',
      },
      method + ' ' + state,
    )
    const expected = {
      denied: /客户端拒绝访问/,
      otherRegion: /账号或大区已改变/,
      logout: /请登录国服/,
    }
    await page.getByText(expected[state]).first().waitFor()
    await page.locator('header .connected').waitFor({ state: 'detached' })
    await app.evaluate(({ app }) => {
      app.ownerState = 'owner'
    })
    key = await selectPlayer()
  }
  assert.equal(
    (
      await page.evaluate(
        (target) => window.riftlens.playerHistory(target),
        key,
      )
    ).state,
    'denied',
  )
  assert.equal(
    (await page.evaluate(() => window.riftlens.teams('1001'))).state,
    'ready',
  )
  console.log(
    'Account switch and logout invalidate old tag keys; original records preserved',
  )
}
