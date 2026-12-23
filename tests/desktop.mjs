import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import electron from 'electron'
import { _electron } from 'playwright-core'

import { checkActions } from './actions.mjs'
import { checkAutomation } from './automation.mjs'
import { verifyConnections } from './connections.mjs'
import { checkDiagnostics } from './diagnostics.mjs'
import { checkFolder } from './folder.mjs'

async function withWindow(directory, verify) {
  const app = await _electron.launch({
    executablePath: electron,
    args: ['--user-data-dir=' + directory, '.'],
  })
  try {
    const location = await app.evaluate(({ app }) => app.getPath('userData'))
    assert.equal(realpathSync(location), realpathSync(directory))
    const page = await app.firstWindow()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(7000)
    await page.locator('h1').waitFor()
    await verify(page, app)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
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
      const splash = page.locator('.hero .splash img')
      await splash.evaluate((image) => image.decode())
      assert.equal(await splash.getAttribute('src'), './splashes/103.jpg')
      if (process.env.RIFTLENS_SCREEN)
        await page.screenshot({ path: process.env.RIFTLENS_SCREEN })
      await page.locator('.list button').nth(1).click()
      await splash.evaluate((image) => image.decode())
      assert.equal(await splash.getAttribute('src'), './splashes/157.jpg')
      await splash.dispatchEvent('error')
      await page.locator('.hero .art svg').waitFor()
      await page.locator('.list button').first().click()
      await splash.evaluate((image) => image.decode())
      assert.equal(await splash.getAttribute('src'), './splashes/103.jpg')
      const toggle = (name) =>
        page.getByRole('button', { name, exact: true }).click()
      await toggle('双方战绩')
      const board = page.locator('.scoreboard')
      await board.waitFor()
      if (process.env.RIFTLENS_BOARD)
        await page.screenshot({
          path: process.env.RIFTLENS_BOARD,
          scale: 'css',
          fullPage: true,
        })
      for (let i = 0; i < 12; i++) {
        await page.locator('.list button').nth(i).click()
        for (const side of ['allies', 'opponents'])
          assert.equal(await board.locator('.' + side + ' tbody tr').count(), 5)
        assert.equal(await board.locator('.self').count(), 1)
        assert.equal(
          await board.locator('.self td').nth(1).innerText(),
          await page
            .locator('.list button')
            .nth(i)
            .locator('b')
            .last()
            .innerText(),
        )
        const ownKills = await board
          .locator('.allies tbody td:nth-child(2)')
          .evaluateAll((cells) =>
            cells.reduce(
              (total, cell) => total + parseInt(cell.textContent),
              0,
            ),
          )
        const [kills, , assists] = (
          await board.locator('.self td').nth(1).innerText()
        )
          .split(' / ')
          .map(Number)
        assert.equal(
          await page.locator('.stats strong').nth(2).textContent(),
          Math.round((100 * (kills + assists)) / ownKills) + '%',
        )
      }
      await page.locator('.list button').first().click()
      await page.setViewportSize({ width: 920, height: 660 })
      assert.ok(
        await board.evaluate((panel) =>
          Array.from(panel.querySelectorAll('section')).every(
            (section) => section.scrollWidth <= section.clientWidth,
          ),
        ),
      )
      await page.setViewportSize({ width: 1250, height: 830 })
      await toggle('个人复盘')
      await verifyConnections(page, app)
      await page.getByText('数据总览', { exact: true }).click()
      await page.getByText('查看对局 →').first().click()
      assert.equal(await page.locator('.list button').count(), 5)
      await page.getByLabel('胜负筛选').selectOption({ label: '失败' })
      assert.equal(await page.locator('.list button').count(), 1)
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
      await page.getByRole('heading', { name: /李青/ }).waitFor()
      await page.setViewportSize({ width: 920, height: 660 })
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      )
      await page.getByText('保存到本机').click()
      await page.getByText(/已保存并合并到/).waitFor()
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
      assert.ok(!calls[0].includes(puuid) && !calls[0].includes('test-region'))
      await page.locator('form button').click()
      await page.locator('.model [role=alert]').waitFor()
      assert.equal(await page.locator('.plan').count(), 0)
      await upload({})
      await page.locator('.notice[role=alert]').waitFor()
      assert.match(await page.locator('h1').innerText(), /李青/)
    })
    await withWindow(directory, async (page) => {
      await page.getByText('本地档案', { exact: true }).first().click()
      await page.getByText('打开', { exact: true }).click()
      await page.getByRole('heading', { name: /李青/ }).waitFor()
      assert.match(await page.locator('.hero').innerText(), /打野/)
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
    await withWindow(directory, checkAutomation)
    await withWindow(directory, checkActions)
    await withWindow(directory, checkFolder)
    await withWindow(directory, checkDiagnostics)
    console.log('Electron integration OK')
  } finally {
    server.close()
    rmSync(directory, { recursive: true })
  }
}
await verifyDesktop()
