import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { game, history, profile } from './lobby.fixture.mjs'

export async function checkActions(page, app) {
  const trace = await app.evaluate(
    ({ app }, { profile, raw }) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const fs = process.getBuiltinModule('fs')
      const file = app.getPath('userData') + '/requests.txt'
      fs.writeFileSync(file, '')
      let index = 0
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          fs.appendFileSync(file, JSON.stringify([method, url, data]) + '\n')
          index++
          return
        }
        if (url.endsWith('/current-summoner')) return profile
        if (url.endsWith('/' + profile.puuid + '/matches?begIndex=0&endIndex=19'))
          return raw
        if (url.includes('/games/')) return raw.games.games[0]
        if (url.endsWith('/gameflow-phase'))
          return [
            'ReadyCheck',
            'ChampSelect',
            'ChampSelect',
            'EndOfGame',
            'Lobby',
          ][index]
        if (url.endsWith('/ready-check'))
          return { state: 'InProgress', playerResponse: 'None' }
        if (url.endsWith('/current-champion')) return 0
        if (url.endsWith('/bannable-champion-ids')) return [238, 7]
        if (url.endsWith('/pickable-champion-ids')) return [103, 61, 134]
        if (url === '/lol-gameflow/v1/session')
          return { phase: 'EndOfGame', gameData: { gameId: 100 } }
        if (url === '/lol-champ-select/v1/session')
          return {
            gameId: 100,
            queueId: 420,
            localPlayerCellId: 1,
            timer: { phase: 'BAN_PICK' },
            myTeam: [
              {
                cellId: 1,
                puuid: profile.puuid,
                assignedPosition: 'middle',
                championId: 0,
              },
              { cellId: 2, championId: 0, championPickIntent: 103 },
            ],
            theirTeam: [],
            bans: { myTeamBans: [], theirTeamBans: [] },
            actions: [
              [
                {
                  id: index + 6,
                  actorCellId: 1,
                  type: index === 1 ? 'ban' : 'pick',
                  championId: 0,
                  isInProgress: true,
                  completed: false,
                },
              ],
            ],
          }
        throw new Error('模拟大厅未配置此接口')
      }
      return file
    },
    { profile, raw: history([game()]) },
  )
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const toggle = (name) =>
    page.getByRole('switch', { name, exact: true }).click()
  assert.equal(
    await page.evaluate(() => window.riftlens.setActions({ accept: true })),
    false,
  )
  await click('连接与同步')
  await click('连接国服大厅')
  await button('立即刷新').waitFor()
  await click('自动化')
  await click('大厅操作')
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  assert.ok(await button('启用本次大厅操作').isDisabled())
  assert.equal(readFileSync(trace, 'utf8'), '')
  for (const key of [
    '自动接受对局',
    '自动选择英雄',
    '自动禁用英雄',
    '自动返回房间',
  ])
    await toggle(key)
  await page.getByLabel('接受延迟').selectOption('2')
  if (process.env.RIFTLENS_ACTIONS)
    await page.screenshot({
      path: process.env.RIFTLENS_ACTIONS,
      scale: 'css',
      fullPage: true,
    })
  await click('启用本次大厅操作')
  const banner = page.locator('.live-notice')
  await banner.filter({ hasText: '秒后接受' }).waitFor()
  await click('数据总览')
  await click('停止大厅操作')
  await banner.waitFor({ state: 'hidden' })
  await page.waitForTimeout(2300)
  assert.equal(readFileSync(trace, 'utf8'), '')
  await click('自动化')
  await click('大厅操作')
  for (const key of [
    '自动接受对局',
    '自动选择英雄',
    '自动禁用英雄',
    '自动返回房间',
  ])
    await toggle(key)
  await page.getByLabel('接受延迟').selectOption('0')
  await click('启用本次大厅操作')
  await banner.filter({ hasText: '已提交选用 · 奥莉安娜' }).waitFor()
  assert.equal(await page.getByText(/请回到大厅确认对局/).count(), 0)
  if (process.env.RIFTLENS_RUNNING)
    await page.screenshot({
      path: process.env.RIFTLENS_RUNNING,
      scale: 'css',
      fullPage: true,
    })
  await banner.filter({ hasText: '已提交返回房间' }).waitFor({ timeout: 12000 })
  assert.deepEqual(
    readFileSync(trace, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [
      ['post', '/lol-matchmaking/v1/ready-check/accept', null],
      [
        'patch',
        '/lol-champ-select/v1/session/actions/7',
        { type: 'ban', championId: 238, completed: true },
      ],
      [
        'patch',
        '/lol-champ-select/v1/session/actions/8',
        { type: 'pick', championId: 61, completed: true },
      ],
      ['post', '/lol-lobby/v2/play-again', null],
    ],
  )
  await click('连接与同步')
  await click('断开连接')
  await banner.waitFor({ state: 'hidden' })
  await page.reload()
  await click('自动化')
  await click('大厅操作')
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  assert.equal(await banner.count(), 0)
  console.log('Lobby actions integration OK')
}
