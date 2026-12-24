import assert from 'node:assert/strict'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

async function install(app) {
  await app.evaluate(
    ({ app, dialog }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const owner = {
        ...sample.profile,
        isLeader: true,
        allowedStartActivity: true,
      }
      const state = {
        approval: false,
        phase: 'Lobby',
        writes: [],
        confirmations: [],
        spells: { spell1Id: 7, spell2Id: 4 },
      }
      app.sessionTest = state
      dialog.showMessageBox = async (_parent, options) => {
        state.confirmations.push({
          cancelId: options.cancelId,
          defaultId: options.defaultId,
          message: options.message,
        })
        return { response: state.approval ? 1 : 0 }
      }
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          state.writes.push({ method, url, data })
          if (url.endsWith('/my-selection')) Object.assign(state.spells, data)
          return
        }
        if (url.endsWith('/current-summoner')) return owner
        if (url.includes('/matches')) return sample.history
        if (url.endsWith('/gameflow-phase')) return state.phase
        if (url.endsWith('/lobby'))
          return {
            version: 7,
            canStartActivity: true,
            partyId: 'sample-party',
            members: [owner],
            localMember: owner,
            invitations: [],
            gameConfig: { queueId: 420, gameMode: 'CLASSIC', isCustom: false },
          }
        if (url.endsWith('/search'))
          return {
            isCurrentlyInQueue: false,
            searchState: 'Invalid',
            errors: [],
            readyCheck: { state: 'Invalid' },
            lobbyId: '',
            queueId: 0,
            lowPriorityData: { penaltyTime: 0, penaltyTimeRemaining: 0 },
          }
        if (url.endsWith('/my-selection')) return { ...state.spells }
        if (url.endsWith('/summoner-spells.json'))
          return [4, 14].map((id) => ({ id, gameModes: ['CLASSIC'] }))
        if (url.endsWith('/lol-gameflow/v1/session'))
          return {
            phase: state.phase,
            gameData: {
              gameId: 9861,
              queue: { id: 420, gameMode: 'CLASSIC' },
              isCustomGame: false,
              teamOne: [owner],
              teamTwo: [],
            },
          }
        if (url.endsWith('/lol-champ-select/v1/session'))
          return {
            gameId: 9861,
            queueId: 420,
            localPlayerCellId: 0,
            myTeam: [
              {
                ...owner,
                cellId: 0,
                championId: 103,
                assignedPosition: 'middle',
                ...state.spells,
              },
            ],
            actions: [
              [
                {
                  type: 'pick',
                  championId: 103,
                  completed: true,
                  actorCellId: 0,
                },
              ],
            ],
          }
        throw new Error('模拟大厅不支持此读取')
      }
    },
    { profile, history: history([fullGame(33, 103)]) },
  )
}
export async function verifySessionControls(page, app) {
  await install(app)
  const command = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => command(name).click()
  const toggle = (name) =>
    page.getByRole('switch', { name, exact: true }).click()
  const getState = () => app.evaluate(({ app }) => app.sessionTest)
  await click('连接与同步')
  await click('连接国服大厅')
  await command('立即刷新').waitFor()
  await click('自动化')
  await click('自动游戏流程')
  assert.ok(await command('授权本次流程').isDisabled())
  await toggle('自动开排')
  assert.ok(await command('授权本次流程').isDisabled())
  await page.getByLabel('我是当前房主').check()
  await page.setViewportSize({ width: 920, height: 660 })
  await command('授权本次流程').scrollIntoViewIfNeeded()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  if (process.env.RIFTLENS_QUEUE)
    await page.screenshot({
      path: process.env.RIFTLENS_QUEUE,
      scale: 'css',
      fullPage: true,
    })
  await click('授权本次流程')
  await page
    .locator('.operation-summary')
    .filter({ hasText: '已取消授权' })
    .waitFor()
  assert.deepEqual((await getState()).writes, [])
  await app.evaluate(({ app }) => {
    app.sessionTest.approval = true
  })
  await toggle('自动接受对局')
  await click('启用本次大厅操作')
  await click('授权本次流程')
  await page
    .locator('.operation-summary')
    .filter({ hasText: '秒后复核' })
    .waitFor()
  await click('战绩中心')
  await click('停止大厅操作')
  await page.waitForFunction(
    () => document.querySelectorAll('.live-notice').length === 0,
  )
  assert.deepEqual((await getState()).writes, [])
  await click('自动化')
  await click('自动游戏流程')
  await toggle('自动开排')
  await page.getByLabel('我是当前房主').check()
  await page.getByLabel('开排延迟').selectOption('0')
  await click('授权本次流程')
  await page
    .locator('.operation-summary')
    .filter({ hasText: '匹配请求已提交' })
    .waitFor()
  await click('自动英雄配置')
  assert.ok(await command('授权本次选人').isDisabled())
  await app.evaluate(({ app }) => {
    app.sessionTest.phase = 'ChampSelect'
  })
  await toggle('自动技能')
  await click('授权本次选人')
  await page
    .locator('.operation-summary')
    .filter({ hasText: '技能已应用并核实' })
    .waitFor()
  const { confirmations, writes } = await getState()
  assert.equal(confirmations.length, 4)
  assert.ok(
    confirmations.every(
      (prompt) => prompt.defaultId === 0 && prompt.cancelId === 0,
    ),
  )
  assert.deepEqual(
    writes.map(({ method, url }) => [method, url]),
    [
      ['post', '/lol-lobby/v2/lobby/matchmaking/search'],
      ['patch', '/lol-champ-select/v1/session/my-selection'],
    ],
  )
  assert.deepEqual(writes[1].data, { spell1Id: 4, spell2Id: 14 })
  await click('连接与同步')
  await click('断开连接')
  await page.locator('.operation-summary').first().waitFor({ state: 'hidden' })
  console.log(
    'Session controls native confirmation, cancellation, global stop, queue and spells OK',
  )
}
