import assert from 'node:assert/strict'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyRoomTools(page, app) {
  const mock = await app.evaluateHandle(
    ({ app, dialog }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const prompts = []
      const writes = []
      const channel = 'lol-champ-select-room'
      const self = sample.profile
      let gameId = 987
      dialog.showMessageBox = async (_window, options) => {
        prompts.push(options)
        if (prompts.length === 2) gameId++
        return { response: prompts.length === 1 ? 0 : 1 }
      }
      HasagiClient.prototype.connect = async function () {}
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          writes.push({ method, url, data })
          return
        }
        if (url.endsWith('/current-summoner')) return self
        if (url.includes('/matches?')) return sample.history
        if (url === '/lol-gameflow/v1/gameflow-phase') return 'ChampSelect'
        if (url === '/lol-gameflow/v1/session')
          return { phase: 'ChampSelect', gameData: { gameId } }
        if (url === '/lol-champ-select/v1/session')
          return {
            gameId,
            localPlayerCellId: 0,
            myTeam: [{ ...self, cellId: 0 }],
            chatDetails: { multiUserChatId: channel },
          }
        if (url === '/lol-chat/v1/conversations')
          return [{ id: channel, type: 'championSelect', isMuted: false }]
        if (url === '/lol-chat/v1/conversations/' + channel + '/participants')
          return [self, { puuid: 'sample-other', summonerId: 333 }]
        throw new Error('未预期的房间请求')
      }
      return { writes, prompts }
    },
    { profile, history: history([fullGame(33, 103)]) },
  )
  const copy = await page.evaluateHandle(() => {
    const captured = []
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value) => captured.push(value) },
    })
    return captured
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const field = page.getByLabel('消息内容', { exact: true })
  const message = '先一起布置视野'
  const quick = () => click('快捷消息')
  const send = '核对房间并发送'
  const list = page.getByRole('group', { name: '消息模板' }).getByRole('button')
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
  await page.setViewportSize({ width: 920, height: 660 })
  await click('连接与同步')
  await click('连接国服大厅')
  await button('立即刷新').waitFor()
  await click('工具集')
  await quick()
  for (const bad of ['/all hello', 'https://example.org', '验证码']) {
    await field.fill(bad)
    assert.ok(await button(send).isDisabled())
    assert.ok(await button('保存模板').isDisabled())
  }
  await field.fill('中路集合')
  await click('保存模板')
  await click('＋ 新建消息')
  await field.fill(message)
  await click('保存模板')
  await click('上移')
  assert.match(await list.nth(1).innerText(), /先一起布置视野/)
  await click('删除模板')
  assert.ok(
    await button('取消').evaluate((item) => item === document.activeElement),
  )
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.activeElement?.textContent === '删除模板',
  )
  assert.equal(await list.count(), 3)
  await click('复制文本')
  await page.getByText(/已复制，可在游戏内/).waitFor()
  assert.deepEqual(await copy.jsonValue(), [message])
  await fits()
  assert.deepEqual(await mock.jsonValue(), { writes: [], prompts: [] })
  await click(send)
  await page.getByText('已取消', { exact: true }).waitFor()
  await click(send)
  await page.getByText(/大厅信息有变化/).waitFor()
  assert.equal((await mock.jsonValue()).writes.length, 0)
  await click(send)
  await page.getByText(/消息已提交/).waitFor()
  await click(send)
  await page.getByText(/至少间隔 10 秒/).waitFor()
  const { prompts, writes } = await mock.jsonValue()
  assert.equal(prompts.length, 3)
  assert.ok(
    prompts.every(
      (prompt) =>
        prompt.defaultId === 0 &&
        prompt.cancelId === 0 &&
        prompt.detail.includes(message) &&
        prompt.detail.includes('选人聊天'),
    ),
  )
  assert.deepEqual(writes, [
    {
      method: 'post',
      url: '/lol-chat/v1/conversations/lol-champ-select-room/messages',
      data: { type: 'chat', body: message, isHistorical: false },
    },
  ])
  await page.setViewportSize({ width: 1250, height: 830 })
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('riftlens.quickMessages.')) {
        Storage.prototype.setItem = original
        throw new DOMException('quota', 'QuotaExceededError')
      }
      original.call(this, key, value)
    }
  })
  await field.fill('换一路')
  await click('更新模板')
  await page.getByText(/保存失败，原模板已保留/).waitFor()
  assert.equal(await field.inputValue(), '换一路')
  await click('战绩中心')
  await click('工具集')
  await quick()
  await list.nth(1).click()
  assert.equal(await field.inputValue(), message)
  await fits()
  await click('删除模板')
  await click('确认删除')
  assert.equal(await list.count(), 2)
  assert.match(await list.nth(1).innerText(), /中路集合/)
  console.log('快捷消息模板、存储故障、模拟复制、原生确认、换房与单次提交通过')
}
