import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export async function verifyRoomStatus(page, app) {
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const probe = {
        phase: 'Lobby',
        writes: 0,
        reads: [],
        closed: false,
        changed: false,
      }
      app.roomProbe = probe
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url }) => {
        if (method !== 'get') {
          probe.writes++
          throw new Error('房间概览不应发起写入')
        }
        if (url.endsWith('/current-summoner'))
          return probe.changed
            ? { ...sample.profile, puuid: 'replaced' }
            : sample.profile
        if (url.includes('/matches?')) return sample.history
        if (url.includes('/games/')) return sample.history.games.games[0]
        if (url === '/lol-gameflow/v1/session') return { phase: probe.phase }
        if (url.endsWith('/gameflow-phase')) return probe.phase
        if (url.endsWith('/received-invitations'))
          return [
            {
              invitationId: 'private-in',
              state: 'Pending',
              fromSummonerName: 'private-name',
            },
          ]
        if (url === '/lol-lobby/v2/lobby') {
          if (probe.closed)
            throw Object.assign(new Error('已离开'), { statusCode: 404 })
          const self = { ...sample.profile, isLeader: true }
          return {
            partyId: 'private-room',
            gameConfig: { queueId: 440 },
            members: [
              self,
              { puuid: 'private-ally', isLeader: false },
              { puuid: 'private-third', isLeader: false },
            ],
            invitations: [],
            localMember: self,
          }
        }
        if (url === '/lol-matchmaking/v1/search')
          return {
            searchState: 'Searching',
            isCurrentlyInQueue: true,
            lobbyId: 'private-room',
            queueId: 440,
            timeInQueue: 42,
            estimatedQueueTime: 89,
          }
        probe.reads.push(url)
        throw new Error('意外请求')
      }
    },
    { profile, history: history([game()]) },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await click('连接与同步')
  await click('连接国服大厅')
  await page.getByText(/HN10 · 已同步/).waitFor()
  await click('关闭提示')
  await click('对局')
  const card = page.getByRole('region', { name: '房间状态' })
  await card.getByText('房间准备中').waitFor()
  const values = () => card.getByRole('definition').allTextContents()
  assert.deepEqual(await values(), ['3 人', '房主', '0', '1'])
  const update = async (patch) => {
    await app.evaluate(
      ({ app }, change) => Object.assign(app.roomProbe, change),
      patch,
    )
    await click('刷新阵容')
  }
  await update({ phase: 'Matchmaking' })
  await card.getByText('正在匹配').waitFor()
  assert.deepEqual(await values(), ['0:42', '1:29', '3 人', '房主', '0', '1'])
  const snapshot = await page.evaluate(() => window.riftlens.ongoing())
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /private|puuid|sample-self|partyId|summonerId/i,
  )
  for (const [width, height] of [
    [1250, 798],
    [920, 628],
    [736, 502],
    [613, 419],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    assert.ok(
      await card.evaluate(
        (element) =>
          document.body.scrollWidth <= innerWidth &&
          element.getBoundingClientRect().bottom <= innerHeight &&
          [...element.querySelectorAll('dd,dt')].every(
            (cell) => cell.scrollWidth <= cell.clientWidth + 1,
          ),
      ),
      '房间概览超出窗口 ' + width,
    )
  }
  await page.setViewportSize({ width: 920, height: 628 })
  if (process.env.RIFTLENS_ROOM_SCREEN)
    await page.screenshot({
      path: process.env.RIFTLENS_ROOM_SCREEN,
      scale: 'css',
    })
  await update({ phase: 'ReadyCheck' })
  await card.getByText('等待对局确认').waitFor()
  assert.deepEqual(await values(), ['3 人', '房主', '0', '1'])
  await update({ phase: 'Lobby', closed: true })
  await card.getByText('房间准备中').waitFor()
  assert.deepEqual(await values(), ['—', '—', '—', '1'])
  await update({ changed: true })
  await card.waitFor({ state: 'detached' })
  await page.getByText('尚未连接大厅').waitFor()
  assert.deepEqual(
    await app.evaluate(({ app }) => [
      app.roomProbe.writes,
      app.roomProbe.reads,
    ]),
    [0, []],
  )
  console.log('房间、排队时长、确认阶段、切号撤销与只读隔离通过')
}
