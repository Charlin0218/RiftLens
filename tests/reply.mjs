import assert from 'node:assert/strict'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

async function install(app) {
  return app.evaluateHandle(
    ({ app, dialog }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const friend = {
        id: 'chat-7',
        puuid: 'sample-friend',
        summonerId: 333,
        accountId: 444,
        platformId: 'HN10',
        privacy: 'PUBLIC',
        isP2PConversationMuted: false,
      }
      const listeners = new Map()
      let subscriptions = 0
      const sockets = new Set()
      const confirmations = []
      const writes = []
      const uri = '/lol-chat/v1/conversations/chat-7/messages/message-1'
      dialog.showMessageBox = async (_window, options) => {
        confirmations.push(options)
        return { response: confirmations.length === 1 ? 0 : 1 }
      }
      HasagiClient.prototype.connect = async function (options) {
        if (options.useWebSocket) sockets.add(this)
      }
      HasagiClient.prototype.addLCUEventListener = function (listener) {
        if (listener.path instanceof RegExp && listener.path.test(uri)) {
          subscriptions++
          listeners.set(listener, this)
        }
      }
      HasagiClient.prototype.removeAllLCUEventListeners = function () {
        for (const [listener, client] of listeners)
          if (client === this) listeners.delete(listener)
      }
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          writes.push({ method, url, data })
          return
        }
        if (url.endsWith('/current-summoner')) return sample.profile
        if (url.includes('/matches?')) return sample.history
        if (url === '/lol-chat/v1/me')
          return {
            ...sample.profile,
            id: 'my-chat',
            availability: 'away',
            platformId: 'HN10',
          }
        if (url === '/lol-chat/v1/friends') return [friend]
        throw new Error('模拟离开回复不支持此读取')
      }
      return {
        snapshot: () => ({
          confirmations,
          writes,
          subscriptions,
          listeners: listeners.size,
        }),
        deliver() {
          const event = {
            eventType: 'Create',
            uri,
            data: {
              id: 'message-1',
              fromId: friend.id,
              fromSummonerId: friend.summonerId,
              type: 'chat',
              isHistorical: false,
              timestamp: new Date().toISOString(),
              body: '合成聊天正文',
            },
          }
          for (const [listener, client] of listeners) {
            if (!sockets.has(client) || !listener.types?.includes('Create'))
              continue
            listener.callback(event)
            listener.callback(structuredClone(event))
          }
        },
        disconnect() {
          for (const client of new Set(listeners.values()))
            client.emit('disconnected')
        },
      }
    },
    { profile, history: history([fullGame(33, 103)]) },
  )
}

export async function verifyReplies(page, app) {
  const mock = await install(app)
  const snapshot = () => mock.evaluate((fixture) => fixture.snapshot())
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const input = page.locator('.reply-settings input')
  const fits = () =>
    input.evaluate((field) => {
      const bounds = field.getBoundingClientRect()
      return bounds.left >= 0 && bounds.right <= innerWidth
    })
  const text = '正在离开，回来后联系你'
  await page.setViewportSize({ width: 920, height: 660 })
  await click('连接与同步')
  await click('连接国服大厅')
  await button('立即刷新').waitFor()
  await click('设置')
  const notices = await page.evaluateHandle(() => {
    const events = []
    const stop = window.riftlens.onReplyNotice((notice) => events.push(notice))
    return { events, stop }
  })
  await input.fill(text)
  assert.ok(await fits())
  await click('启用离开回复')
  await page.waitForFunction(
    ({ events }) => events.some((event) => event.state === 'cancelled'),
    notices,
  )
  const cancelled = await snapshot()
  assert.equal(cancelled.confirmations.length, 1)
  assert.equal(cancelled.subscriptions, 0)
  assert.equal(cancelled.listeners, 0)
  assert.deepEqual(cancelled.writes, [])

  await click('启用离开回复')
  await button('停止离开回复').waitFor()
  assert.equal((await snapshot()).listeners, 1)
  await click('战绩中心')
  await mock.evaluate((fixture) => fixture.deliver())
  await page.waitForFunction(
    ({ events }) =>
      events.some((event) => event.state === 'submitted' && event.count === 1),
    notices,
  )
  await page.setViewportSize({ width: 1250, height: 830 })
  await click('设置')
  await button('停止离开回复').waitFor()
  assert.ok(await fits())
  assert.equal(await input.inputValue(), text)
  assert.ok(await input.isDisabled())
  await click('战绩中心')
  await click('停止大厅操作')
  await button('停止大厅操作').waitFor({ state: 'hidden' })
  assert.equal((await snapshot()).listeners, 0)

  await click('设置')
  await input.fill(text)
  await click('启用离开回复')
  await button('停止离开回复').waitFor()
  assert.equal((await snapshot()).listeners, 1)
  await mock.evaluate((fixture) => fixture.disconnect())
  await button('启用离开回复').waitFor()
  assert.equal((await snapshot()).listeners, 0)

  await input.fill(text)
  await click('启用离开回复')
  await button('停止离开回复').waitFor()
  assert.equal((await snapshot()).listeners, 1)
  await click('连接与同步')
  await click('断开连接')
  await button('连接国服大厅').waitFor()
  const result = await snapshot()
  assert.equal(result.listeners, 0)
  assert.equal(result.subscriptions, 3)
  assert.equal(result.confirmations.length, 4)
  for (const prompt of result.confirmations) {
    assert.equal(prompt.defaultId, 0)
    assert.equal(prompt.cancelId, 0)
    assert.ok(prompt.detail.includes(text))
  }
  assert.deepEqual(result.writes, [
    {
      method: 'post',
      url: '/lol-chat/v1/conversations/chat-7/messages',
      data: { body: text, type: 'chat', isHistorical: false },
    },
  ])
  const events = await notices.evaluate(({ events, stop }) => {
    stop()
    return events
  })
  assert.doesNotMatch(
    JSON.stringify(events),
    /sample-friend|chat-7|message-1|合成聊天正文/,
  )
  console.log('离开回复原生确认、跨页、消息去重、全局停止和断连回收通过')
}
