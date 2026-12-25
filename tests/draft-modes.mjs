import assert from 'node:assert/strict'

import { game, history, profile } from './lobby.fixture.mjs'

export async function verifyDraftModes(page, app) {
  await app.evaluate(
    ({ app, BrowserWindow }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      BrowserWindow.getAllWindows()[0].setContentSize(920, 660)
      const own = {
        ...sample.profile,
        cellId: 0,
        championId: 22,
        championPickIntent: 0,
      }
      const action = {
        id: 9,
        actorCellId: 0,
        type: 'ban',
        championId: 0,
        isInProgress: true,
        completed: false,
      }
      app.commands = []
      app.bench = true
      app.custom = false
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          app.commands.push({ method, url, data, at: Date.now() })
          if (method === 'patch') Object.assign(action, data)
          return
        }
        if (url.endsWith('/current-summoner')) return sample.profile
        if (url.includes('/matches?')) return sample.matches
        if (url.includes('/games/')) return sample.matches.games.games[0]
        if (url.endsWith('/gameflow-phase')) return 'ChampSelect'
        if (url.endsWith('/bannable-champion-ids')) return [103]
        if (url.endsWith('/pickable-champion-ids')) return [61, 103]
        if (url.endsWith('/ongoing-champion-swap')) return null
        const gameId = app.bench ? 58 : app.custom ? 60 : 59
        const queueId = app.bench ? 450 : app.custom ? 0 : 420
        if (url.endsWith('gameflow/v1/session'))
          return {
            phase: 'ChampSelect',
            gameData: {
              gameId,
              isCustomGame: app.custom,
              queue: { id: queueId, gameMode: app.bench ? 'ARAM' : 'CLASSIC' },
            },
          }
        if (url.endsWith('champ-select/v1/session')) {
          const base = {
            gameId,
            queueId,
            localPlayerCellId: 0,
            isCustomGame: app.custom,
            isSpectating: false,
            trades: [],
            theirTeam: [],
            bans: { myTeamBans: [], theirTeamBans: [] },
          }
          if (!app.bench)
            return {
              ...base,
              myTeam: [{ ...own, championId: 0 }],
              timer: { phase: 'BAN_PICK' },
              actions: [[action]],
            }
          return {
            ...base,
            myTeam: [own],
            timer: { phase: 'FINALIZATION' },
            benchEnabled: true,
            benchChampions: [{ championId: 103 }],
            actions: [],
          }
        }
        throw new Error('意外读取')
      }
    },
    { profile, matches: history([game()]) },
  )
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const toggle = (name) =>
    page.getByRole('switch', { name, exact: true }).click()
  const add = async (name) => {
    await click('编辑' + name + '优先级')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '阿狸', exact: true })
      .click()
    await click('保存优先级')
  }
  const commands = () => app.evaluate(({ app }) => app.commands)
  await click('连接与同步')
  await click('连接国服大厅')
  await button('立即刷新').waitFor()
  await click('自动化')
  await click('自动选择 / 禁用')
  assert.equal(await page.locator('.draft-modes button').count(), 9)
  await click('大乱斗类')
  await add('备选席')
  await toggle('自动换席')
  await page.getByLabel('换席延迟').selectOption('0')
  await click('启用本次大厅操作')
  await page
    .locator('.live-notice')
    .filter({ hasText: /换席.*阿狸|本局已提交换席/ })
    .waitFor()
  await page
    .locator('.live-notice')
    .filter({ hasText: '本局已提交换席' })
    .waitFor()
  await click('停止本次方案')
  const [swap] = await commands()
  assert.equal(swap.method, 'post')
  assert.equal(swap.url, '/lol-champ-select/v1/session/bench/swap/103')
  assert.equal((await commands()).length, 1)
  await click('自动选择 / 禁用')
  await app.evaluate(({ app }) => {
    app.bench = false
  })
  await click('自定义对局')
  await click('英雄禁用')
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 0)
  await add('默认禁用')
  await toggle('自动禁用英雄')
  await page.getByRole('radio', { name: '亮出后延迟禁用' }).check()
  await page.getByLabel('禁用延迟').selectOption('1')
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  )
  if (process.env.RIFTLENS_CUSTOM)
    await page.screenshot({
      path: process.env.RIFTLENS_CUSTOM,
      scale: 'css',
      fullPage: true,
    })
  await click('启用本次大厅操作')
  await page.locator('.live-notice').filter({ hasText: '自定义对局' }).waitFor()
  assert.equal((await commands()).length, 1)
  await app.evaluate(({ app }) => {
    app.custom = true
  })
  await page.locator('.live-notice').filter({ hasText: '已提交禁用' }).waitFor()
  await click('停止本次方案')
  const writes = await commands()
  assert.equal(writes.length, 3)
  const [, hover, ban] = writes
  for (const item of [hover, ban]) {
    assert.equal(item.method, 'patch')
    assert.equal(item.url, '/lol-champ-select/v1/session/actions/9')
    assert.deepEqual(item.data, {
      type: 'ban',
      championId: 103,
      completed: item === ban,
    })
  }
  assert.ok(ban.at - hover.at >= 1000)
  console.log(
    'ARAM bench swap, custom lobby confirmation, separate ban delay OK',
  )
}
