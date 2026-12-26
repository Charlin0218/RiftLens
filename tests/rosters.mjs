import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export function fullGame(id, champion) {
  const match = game(id, champion)
  const self = match.participants[0]
  match.participantIdentities[0].player.gameName =
    '峡谷召唤师' + id + '超长昵称'.repeat(12)
  Object.assign(self, { spell1Id: 4, spell2Id: 14 })
  Object.assign(self.stats, {
    kills: 16,
    deaths: 0,
    assists: 4,
    item0: 3089,
    item1: 0,
    item6: 3340,
    perk0: 8112,
    perkSubStyle: 8200,
    goldEarned: 19200,
    totalDamageTaken: 12500,
    totalDamageDealtToChampions: 36100,
  })
  for (let i = 1; i <= 10; i++) {
    if (i === 5) continue
    match.participants.push({
      participantId: i,
      championId: 64,
      teamId: i < 5 ? 100 : 200,
      stats: {
        kills: 3,
        deaths: 4,
        assists: 4,
        win: i < 5,
        totalMinionsKilled: 145,
        neutralMinionsKilled: 10,
        totalDamageTaken: 12500,
        totalDamageDealtToChampions: 12500,
        visionScore: 12,
        goldEarned: 8100,
      },
    })
    match.participantIdentities.unshift({
      participantId: i,
      player: { puuid: 'test-ally-' + i, gameName: '结算' + id + '玩家' + i },
    })
  }
  return match
}

function personal(full) {
  const summary = game(full.gameId, full.participants[0].championId)
  const { kills, deaths, assists } = full.participants[0].stats
  Object.assign(summary.participants[0].stats, { kills, deaths, assists })
  return summary
}

async function mockRosters(app) {
  const slow = fullGame(13, 64)
  const retry = fullGame(12, 157)
  const complete = fullGame(11, 103)
  const partial = personal(slow)
  partial.participants.push(slow.participants[5])
  const list = history([partial, personal(retry), complete])
  await app.evaluate(
    ({ app }, data) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const calls = []
      app.on('test:roster-calls', (collect) => collect(calls))
      app.on('test:change-player', (profile, list) => {
        data.profile = profile
        data.list = list
      })
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ url, method }) => {
        if (method !== 'get') throw new Error('unexpected method')
        if (url === '/lol-summoner/v1/current-summoner') return data.profile
        if (url.includes('/matches?')) return data.list
        if (!url.includes('/games/')) throw new Error('unexpected request')
        const id = Number(url.split('/').pop())
        calls.push(id)
        if (id === 13) {
          await new Promise((resolve) =>
            app.once('test:complete-slow', resolve),
          )
          return data.slow
        }
        if (id === 12 && calls.filter((value) => value === 12).length === 1)
          return data.list.games.games[1]
        if (id === 12) return data.retry
        throw new Error('cached roster should not trigger a game request')
      }
    },
    { slow, retry, list, profile },
  )
}

export async function verifyRosters(page, app) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockRosters(app)
  const counts = () =>
    app.evaluate(
      ({ app }) =>
        new Promise((resolve) => app.emit('test:roster-calls', resolve)),
    )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const rows = page.locator('.match-row')
  await click('连接与同步')
  await click('连接国服大厅')
  await page.getByText(/已读取 3 局/).waitFor()
  await app.evaluate(
    ({ app }) =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('连接后未预加载两局')),
          3500,
        )
        function check() {
          app.emit('test:roster-calls', (calls) => {
            if (calls.length >= 2) {
              clearTimeout(timeout)
              resolve()
            } else setTimeout(check, 20)
          })
        }
        check()
      }),
  )
  assert.deepEqual(await counts(), [13, 12])
  await click('查看复盘')
  await rows.nth(2).waitFor()
  assert.equal(await page.locator('.match-roster').count(), 1)
  await rows.nth(2).click()
  const winner = page.locator('.scoreboard .self .mvp-badge')
  await winner.waitFor()
  await winner.scrollIntoViewIfNeeded()
  await page.locator('.mvp-badge.is-new').waitFor()
  for (const width of [920, 1250, 1440]) {
    await page.setViewportSize({ width, height: 830 })
    assert.ok(
      await winner.evaluate((badge) => {
        const area = badge.closest('td').getBoundingClientRect()
        const label = badge.getBoundingClientRect()
        return (
          badge.offsetWidth === 52 &&
          label.right <= area.right &&
          label.left >= area.left
        )
      }),
    )
  }
  assert.deepEqual(await counts(), [13, 12])
  await rows.first().click()
  await page.getByText(/正在读取双方结算/).waitFor()
  await rows.nth(1).click()
  await page.getByText(/本局结算不完整/).waitFor()
  assert.deepEqual(await counts(), [13, 12])
  await click('重试')
  await winner.waitFor()
  await app.evaluate(({ app }) => app.emit('test:complete-slow'))
  const current = page.locator('.self .summoner-name b')
  assert.match(await current.innerText(), /峡谷召唤师12/)
  const longName = page
    .locator('[data-game-id="13"]')
    .getByRole('button', { name: /查看峡谷召唤师13/ })
  assert.match(await longName.getAttribute('title'), /峡谷召唤师13超长昵称/)
  await page
    .locator('[data-game-id="13"] .roster-name')
    .filter({ hasText: '峡谷召唤师13' })
    .waitFor()
  assert.match(await current.innerText(), /峡谷召唤师12/)
  await page.setViewportSize({ width: 1250, height: 830 })
  await longName.hover()
  assert.ok(
    await longName.evaluate((button) => {
      const bounds = button.getBoundingClientRect()
      const target = document.elementFromPoint(
        bounds.left + bounds.width / 2,
        bounds.top + bounds.height / 2,
      )
      return target?.closest('[title]') === button
    }),
  )
  assert.equal(
    await page
      .locator('[data-game-id="12"] .roster-name')
      .filter({ hasText: '峡谷召唤师13' })
      .count(),
    0,
  )
  await rows.nth(1).click()
  assert.equal(await page.locator('[data-game-id="12"] .mvp-mini').count(), 1)
  await rows.nth(1).click()
  assert.deepEqual(await counts(), [13, 12, 12])
  await click('连接与同步')
  await click('立即刷新')
  await page
    .locator('.connections button:enabled')
    .filter({ hasText: '立即刷新' })
    .waitFor()
  await click('查看复盘')
  assert.equal(await page.locator('[data-game-id="12"] .mvp-mini').count(), 1)
  await click('保存到本机')
  await page.getByText(/已保存并合并到/).waitFor()
  const saved = await page.evaluate(async () => {
    const [entry] = await window.riftlens.list()
    return window.riftlens.load(entry.id)
  })
  const own = saved.find((row) => String(row.gameId) === '12')
  assert.equal(own.loadout.items[0], 3089)
  assert.equal(own.loadout.items[1], 0)
  assert.equal(own.killParticipation, 20 / 28)
  assert.doesNotMatch(
    JSON.stringify(saved),
    /峡谷召唤师|玩家|puuid|test-ally|never-persist|members/,
  )
  assert.equal(await page.locator('.mvp-mini').count(), 0)
  assert.equal(await page.locator('.roster-name').count(), 0)
  await rows.nth(1).click()
  await page.getByText(/当前仅有个人结算/).waitFor()

  // The account is signed in again, so the same game stays static.
  await click('连接与同步')
  await click('连接国服大厅')
  await click('查看复盘')
  await rows.nth(2).click()
  await winner.scrollIntoViewIfNeeded()
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  )
  assert.equal(await page.locator('.mvp-badge.is-new').count(), 0)

  // A new player with the same game ID gets a fresh name and award.
  const next = {
    ...profile,
    puuid: 'another-synthetic-player',
    summonerId: 56,
    accountId: 25,
  }
  const replay = fullGame(11, 103)
  replay.participantIdentities.find(
    (identity) => identity.participantId === 5,
  ).player = { ...next, gameName: '另一位召唤师' }
  await click('连接与同步')
  await click('断开连接')
  await app.evaluate(
    ({ app }, { next, list }) => app.emit('test:change-player', next, list),
    {
      next,
      list: { ...history([replay]), accountId: next.summonerId },
    },
  )
  await click('连接国服大厅')
  await click('查看复盘')
  assert.equal(await rows.count(), 1)
  await rows.first().click()
  await winner.scrollIntoViewIfNeeded()
  await page.locator('.mvp-badge.is-new').waitFor()
  assert.equal(await current.innerText(), '另一位召唤师')
  assert.doesNotMatch(
    await page.locator('.match-center').innerText(),
    /峡谷召唤师11/,
  )
  console.log(
    'Roster loading, retry, refresh, account isolation and award replay OK',
  )
}
