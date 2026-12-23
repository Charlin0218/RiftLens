import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyConnections(page, app, directory) {
  await page.getByLabel('模式筛选').selectOption({ label: '极地大乱斗' })
  assert.equal(await page.locator('.list button').count(), 2)
  await page.getByLabel('英雄筛选').selectOption('103')
  await page.getByLabel('胜负筛选').selectOption({ label: '失败' })
  await page.getByRole('button', { name: '重置筛选' }).click()
  assert.equal(await page.getByLabel('模式筛选').inputValue(), '')
  assert.equal(await page.locator('.list button').count(), 12)
  const file = join(directory, 'lol-matches-demo.json')
  const raw = {
    version: 1,
    puuid: 'sample-identity',
    serverId: 'T1',
    games: {},
    participants: {},
  }
  function addGame(gameId, championId) {
    raw.games[gameId] = {
      gameId,
      queueId: 420,
      creation: 1700000000000 + gameId * 60000,
      durationSec: 1250,
    }
    raw.participants[gameId] = [
      {
        puuid: raw.puuid,
        championId,
        kills: 6,
        deaths: 3,
        assists: 8,
        win: true,
        cs: 180,
      },
    ]
  }
  addGame(10, 103)
  await writeFile(file, JSON.stringify(raw))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('连接与同步').click()
  await page.getByText('检测未开启').waitFor()
  await button('开启对局检测').click()
  await page.getByText(/最近检查/).waitFor()
  await button('关闭检测').click()
  await button('关联汇总档').click()
  await page.getByText(/已读取 1 局/).waitFor()
  await page.setViewportSize({ width: 920, height: 660 })
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1250, height: 830 })
  if (process.env.RIFTLENS_CONNECTIONS_SCREEN)
    await page.screenshot({
      path: process.env.RIFTLENS_CONNECTIONS_SCREEN,
      scale: 'css',
    })
  await button('查看复盘').click()
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].minimize(),
  )
  addGame(11, 157)
  await writeFile(file, JSON.stringify(raw))
  await page
    .getByText(/已读取 2 局/)
    .waitFor({ state: 'attached', timeout: 18000 })
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].restore(),
  )
  await page.getByText(/已读取 2 局/).waitFor()
  assert.equal(await page.locator('.list button').count(), 2)
  await page.getByLabel('英雄筛选').selectOption('157')
  await button('发育节奏').click()
  await page.locator('.fact').getByText(/每分钟补刀/).waitFor()
  delete raw.participants[11][0].cs
  await writeFile(file, JSON.stringify(raw))
  await page.locator('.fact').getByText(/本局死亡/).waitFor({ timeout: 18000 })
  assert.equal(await button('发育节奏').count(), 0)
  assert.equal(await page.getByLabel('英雄筛选').inputValue(), '157')
  await page.getByLabel('英雄筛选').selectOption('0')
  await button('连接与同步').click()
  await writeFile(file, '{')
  await button('立即刷新').click()
  await page.locator('.connections [role=alert]').waitFor()
  await writeFile(file, JSON.stringify(raw))
  await button('立即刷新').click()
  await page.locator('.connections [role=alert]').waitFor({ state: 'hidden' })
  await writeFile(file, JSON.stringify({ ...raw, serverId: 'T2' }))
  await button('立即刷新').click()
  await page
    .locator('.connections [role=alert]')
    .filter({ hasText: '大区或账号不匹配' })
    .waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.riftlens.list().then((entries) => entries.length),
    ),
    0,
  )
  await button('对局复盘').click()
  assert.equal(await page.locator('.list button').count(), 2)
  await button('连接与同步').click()
  await button('关联汇总档').click()
  await button('解除关联').click()
  await button('关联汇总档').waitFor()
  await assert.rejects(
    page.evaluate(() => window.riftlens.readArchive()),
    /未选择汇总档/,
  )
  await button('本地档案').click()
  await button('清除当前视图，返回演示').click()
  await page.locator('.notice button').click()
}
