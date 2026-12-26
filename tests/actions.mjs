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
        if (
          url.endsWith('/' + profile.puuid + '/matches?begIndex=0&endIndex=19')
        )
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
  await click('自动游戏流程')
  const status = page.getByRole('status', { name: '方案与授权' })
  assert.match(await status.innerText(), /本次未授权.*不会自动操作大厅/s)
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  assert.ok(await button('启用本次大厅操作').isDisabled())
  assert.equal(readFileSync(trace, 'utf8'), '')
  await click('自动选择 / 禁用')
  assert.equal(await page.locator('.draft-lane').count(), 6)
  await click('普通模式')
  await toggle('自动选择英雄')
  await page.getByText('请添加至少一名选用英雄。').waitFor()
  await click('编辑上路选用优先级')
  const picker = page.getByRole('dialog', { name: '上路选用优先级' })
  await picker.getByLabel('搜索候选英雄').fill('李青')
  await picker.getByRole('button', { name: '李青', exact: true }).click()
  await picker.getByLabel('搜索候选英雄').fill('103')
  await picker.getByRole('button', { name: '阿狸', exact: true }).click()
  await click('前移阿狸')
  await click('保存优先级')
  assert.match(await button('编辑上路选用优先级').innerText(), /阿狸 → 李青/)
  await click('编辑上路选用优先级')
  await click('清空')
  await page.keyboard.press('Escape')
  assert.match(await button('编辑上路选用优先级').innerText(), /阿狸 → 李青/)
  await toggle('提前预选')
  await toggle('忽略队友预选')
  await page.getByRole('radio', { name: '亮出后延迟锁定' }).check()
  await page.getByLabel('锁定延迟').selectOption('3')
  if (process.env.RIFTLENS_DRAFT)
    await page.screenshot({
      path: process.env.RIFTLENS_DRAFT,
      scale: 'css',
      fullPage: true,
    })
  await click('英雄禁用')
  await toggle('自动禁用英雄')
  await page.getByLabel('禁用延迟').selectOption('2')
  await click('编辑默认禁用优先级')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '阿狸', exact: true })
    .click()
  await click('保存优先级')
  await page
    .getByRole('alert')
    .filter({ hasText: /上路.*阿狸/ })
    .waitFor()
  assert.ok(await button('启用本次大厅操作').isDisabled())
  await click('大乱斗类')
  assert.equal(await page.locator('.draft-lane').count(), 1)
  assert.equal(
    await page
      .getByRole('switch', { name: '自动换席' })
      .getAttribute('aria-checked'),
    'false',
  )
  await toggle('自动换席')
  assert.ok(await button('启用本次大厅操作').isDisabled())
  await click('编辑备选席优先级')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '阿狸', exact: true })
    .click()
  await click('保存优先级')
  await toggle('换到更高优先级')
  await page.getByLabel('换席延迟').selectOption('4')
  assert.ok(await button('启用本次大厅操作').isEnabled())
  await click('自动游戏流程')
  await page.getByText(/等待 4 秒 · 可换到更高优先级/).waitFor()
  await click('自动选择 / 禁用')
  if (process.env.RIFTLENS_BENCH)
    await page.screenshot({
      path: process.env.RIFTLENS_BENCH,
      scale: 'css',
      fullPage: true,
    })
  await click('普通模式')
  assert.equal(await page.getByLabel('锁定延迟').inputValue(), '3')
  await click('排位模式')
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  assert.ok(await page.getByRole('radio', { name: '立即锁定' }).isChecked())
  assert.equal(readFileSync(trace, 'utf8'), '')
  await click('自动游戏流程')
  for (const key of [
    '自动接受对局',
    '自动选择英雄',
    '自动禁用英雄',
    '自动返回房间',
  ])
    await toggle(key)
  await page.getByLabel('接受延迟').selectOption('2')
  await click('自动选择 / 禁用')
  assert.equal(
    await page
      .getByRole('switch', { name: '自动选择英雄' })
      .getAttribute('aria-checked'),
    'true',
  )
  await click('自动游戏流程')
  assert.equal(await page.getByLabel('接受延迟').inputValue(), '2')
  if (process.env.RIFTLENS_ACTIONS)
    await page.screenshot({
      path: process.env.RIFTLENS_ACTIONS,
      scale: 'css',
      fullPage: true,
    })
  assert.match(await status.innerText(), /偏好已保存.*本次未授权/s)
  await click('启用本次大厅操作')
  const banner = page.locator('.live-notice')
  await banner.filter({ hasText: '秒后接受' }).waitFor()
  assert.match(await status.innerText(), /已启用 · 大厅操作.*满足条件后执行/s)
  await click('数据总览')
  await click('停止大厅操作')
  await banner.waitFor({ state: 'hidden' })
  await page.waitForTimeout(2300)
  assert.equal(readFileSync(trace, 'utf8'), '')
  await click('自动化')
  await click('自动游戏流程')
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
  assert.match(await status.innerText(), /偏好已保存.*未连接大厅/s)
  await click('自动游戏流程')
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  assert.equal(await banner.count(), 0)
  await click('自动选择 / 禁用')
  await click('普通模式')
  assert.match(await button('编辑上路选用优先级').innerText(), /阿狸 → 李青/)
  assert.equal(await page.getByLabel('锁定延迟').inputValue(), '3')
  await click('英雄禁用')
  assert.equal(await page.getByLabel('禁用延迟').inputValue(), '2')
  await click('排位模式')
  console.log('Lobby actions integration OK')
}
