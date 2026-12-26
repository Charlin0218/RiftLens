import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import electron from 'electron'
import { _electron } from 'playwright-core'

import { checkActions } from './actions.mjs'
import { verifyAdvancedFilters } from './advanced-filters.mjs'
import { verifyAutoConnect } from './auto-connect.mjs'
import { checkAutomation } from './automation.mjs'
import { verifyConnections } from './connections.mjs'
import { checkDiagnostics } from './diagnostics.mjs'
import { verifyDraftModes } from './draft-modes.mjs'
import { checkFolder } from './folder.mjs'
import { verifyIdentityRefresh } from './identity-refresh.mjs'
import { verifyInterrupted } from './interrupted.mjs'
import { verifyLongList, verifyMatchCenter, verifyScaledKdaSpacing } from './match-center.mjs'
import { verifyPanelWindow } from './ongoing-window.mjs'
import { verifyOverview } from './overview.mjs'
import { verifyPanels } from './panels.mjs'
import { verifyPlayers } from './players.mjs'
import { verifyPlayerPage } from './player-page.mjs'
import { verifyPlayerSession } from './player-session.mjs'
import { verifyPractice } from './practice.mjs'
import { verifyReplies } from './reply.mjs'
import { verifyRoomTools } from './room-tools.mjs'
import { verifyRoomStatus } from './room-status.mjs'
import { verifyRosterHandoff } from './roster-handoff.mjs'
import { verifyRosters } from './rosters.mjs'
import { verifySessionControls } from './session-controls.mjs'
import { verifySettings } from './settings.mjs'
import { verifyTagDirectory, verifyToolkit } from './toolkit.mjs'
import { verifyTimerWindow } from './timer-window.mjs'
import { verifyTitleBar } from './titlebar.mjs'
import { verifyTimelineIPC } from './timeline-ipc.mjs'

async function withWindow(directory, verify) {
  const app = await _electron.launch({
    executablePath: electron,
    args: ['--user-data-dir=' + directory, '.'],
  })
  const mainErrors = []
  app.process().stderr?.on('data', (chunk) => mainErrors.push(String(chunk)))
  try {
    const location = await app.evaluate(({ app }) => app.getPath('userData'))
    assert.equal(realpathSync(location), realpathSync(directory))
    await app.evaluate(({ app }) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      local('./desktop-build/live.cjs').gameReader = () => async () => {
        throw Object.assign(new Error('模拟未开局'), { code: 'ECONNREFUSED' })
      }
    })
    const page = await app.firstWindow()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(7000)
    await page.locator('h1').waitFor()
    await verify(page, app)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
    await new Promise((resolve) => setTimeout(resolve, 300))
    // Main-process uncaught exceptions, e.g. touching a destroyed window on close.
    const crashed = mainErrors.filter((text) =>
      /Uncaught Exception|Object has been destroyed/i.test(text),
    )
    assert.deepEqual(crashed, [], 'main process raised an uncaught exception')
  }
}

async function verifyDesktop() {
  const directory = mkdtempSync(join(tmpdir(), 'riftlens-desktop-'))
  const calls = []
  const server = createServer(async (request, response) => {
    let received = ''
    for await (const chunk of request) received += chunk
    calls.push(received)
    const content = calls.length === 1 ? '[1,0]' : '比赛第24分钟失误'
    response.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  try {
    await new Promise((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve),
    )
    await withWindow(directory, async (page, app) => {
      // Register before any renderer module runs, including on a cold start.
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          throw new Error(
            `CSP violation: ${event.effectiveDirective} (${event.blockedURI})`,
          )
        })
      })
      await page.reload()
      await page.locator('h1').waitFor()
      await verifyMatchCenter(page)
      await verifyConnections(page, app)
      await page.getByText('数据总览', { exact: true }).click()
      await page.getByText('查看对局 →').first().click()
      assert.equal(await page.locator('.match-row').count(), 5)
      await page.getByLabel('胜负筛选').selectOption({ label: '失败' })
      assert.equal(await page.locator('.match-row').count(), 1)
      const upload = (data) =>
        page.locator('input[type=file]').setInputFiles({
          name: 'lol-matches-test.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(data)),
        })
      const puuid = 'private-test-identity'
      const data = {
        version: 1,
        puuid,
        serverId: 'test-region',
        games: {
          1: {
            gameId: 1,
            creation: 1700000000000,
            durationSec: 900,
            queueId: 420,
          },
        },
        participants: {
          1: [
            {
              puuid,
              championId: 64,
              kills: 2,
              deaths: 2,
              assists: 6,
              cs: 120,
              position: 'JUNGLE',
              visionScore: 0,
              damageDealt: 18300,
              win: true,
            },
          ],
        },
      }
      await upload(data)
      await page.getByText(/已载入 1 局/).waitFor()
      await page.locator('.match-row').first().waitFor()
      assert.match(await page.locator('.match-row').first().innerText(), /李青/)
      await page.setViewportSize({ width: 920, height: 660 })
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      )
      await page.getByText('保存到本机').click()
      await page.getByText(/已保存并合并到/).waitFor()
      await page.locator('.match-row').first().click()
      await page
        .locator('.match-detail')
        .getByRole('tab', { name: '个人复盘', exact: true })
        .click()
      await page.locator('.model summary').click()
      await page.locator('input[name=model]').fill('test-model')
      const url = page.locator('input[name=url]')
      await url.fill(
        'http://127.0.0.1:' + server.address().port + '/v1/chat/completions',
      )
      assert.equal(calls.length, 0)
      await page.locator('form button').click()
      await page.locator('.plan').waitFor()
      assert.match(await page.locator('.plan').innerText(), /1. 发育节奏/)
      await page.locator('.match-close').click()
      await page.locator('.match-row').first().click()
      await page.locator('.match-detail-ai').click()
      assert.match(await page.locator('.plan').innerText(), /1. 发育节奏/)
      assert.equal(calls.length, 1)
      await page.locator('input[name=model]').fill('test-model')
      await url.fill(
        'http://127.0.0.1:' + server.address().port + '/v1/chat/completions',
      )
      assert.ok(!calls[0].includes(puuid) && !calls[0].includes('test-region'))
      await page.locator('form button').click()
      await page.locator('.model [role=alert]').waitFor()
      assert.equal(await page.locator('.plan').count(), 0)
      await upload({})
      await page.locator('.notice[role=alert]').waitFor()
      assert.equal(await page.locator('.match-player b').innerText(), '李青')
    })
    await withWindow(directory, async (page) => {
      await page.getByText('本地档案', { exact: true }).first().click()
      await page.getByText('打开', { exact: true }).click()
      await page.locator('.match-row').first().waitFor()
      assert.match(await page.locator('.match-row').first().innerText(), /打野/)
      await page.locator('.match-row').first().click()
      await page
        .locator('.match-detail')
        .getByRole('tab', { name: '个人复盘', exact: true })
        .click()
      await page.locator('.result-details summary').click()
      assert.deepEqual(
        await page.locator('.result-details strong').allTextContents(),
        ['—', '—', '0', '18,300', '—', '—'],
      )
      await page.getByRole('button', { name: '本地档案' }).click()
      await page.getByText('删除', { exact: true }).click()
      await page.getByText('确认删除').click()
      await page.getByText(/已删除本地档案/).waitFor()
      assert.equal(await page.locator('.entry').count(), 0)
    })
    // Only the two archive windows above intentionally reuse userData. The
    // remaining scenarios may persist marks, preferences and window positions.
    const scenarios = [
      verifyAutoConnect,
      verifyLongList,
      verifyAdvancedFilters,
      verifyRosters,
      verifyInterrupted,
      verifyPractice,
      verifyRosterHandoff,
      verifyPlayers,
      verifyPanelWindow,
      verifyTimerWindow,
      verifyTitleBar,
      verifyScaledKdaSpacing,
      verifyPlayerPage,
      verifyPlayerSession,
      verifyIdentityRefresh,
      verifyPanels,
      verifyTimelineIPC,
      verifyToolkit,
      verifyTagDirectory,
      verifySessionControls,
      verifyReplies,
      verifyRoomTools,
      verifyRoomStatus,
      verifyOverview,
      checkAutomation,
      checkActions,
      verifyDraftModes,
      checkFolder,
      checkDiagnostics,
      verifySettings,
    ]
    for (const scenario of scenarios) {
      const profile = mkdtempSync(join(directory, scenario.name + '-'))
      await withWindow(profile, scenario)
    }
    console.log('Electron integration OK')
  } finally {
    server.close()
    rmSync(directory, { recursive: true })
  }
}
await verifyDesktop()
