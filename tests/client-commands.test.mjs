import assert from 'node:assert/strict'
import test from 'node:test'

import { HasagiClient } from '@hasagi/core'

import { createHasagiProvider } from '../desktop-build/hasagi.cjs'

const fixture = (context) => {
  const requests = []
  context.mock.method(HasagiClient.prototype, 'request', async (request) => {
    requests.push(request)
    return { id: 37 }
  })
  const controller = new AbortController()
  const session = createHasagiProvider().createSession(controller.signal)
  return { session, controller, requests }
}

test('固定的配置、回放和背景操作沿用现有连接，禁止重试和重定向', async (context) => {
  const { session, controller, requests } = fixture(context)
  const operations = [
    [
      { kind: 'downloadReplay', gameId: '322' },
      'post',
      '/lol-replays/v1/rofls/322/download',
    ],
    [
      { kind: 'watchReplay', gameId: '322' },
      'post',
      '/lol-replays/v1/rofls/322/watch',
    ],
    [
      { kind: 'setBackground', skinId: 103001 },
      'post',
      '/lol-summoner/v1/current-summoner/summoner-profile',
    ],
    [
      { kind: 'createRunePage', name: 'RiftLens', primaryStyleId: 8100 },
      'post',
      '/lol-perks/v1/pages/',
    ],
    [
      {
        kind: 'updateRunePage',
        pageId: 37,
        name: 'RiftLens',
        primaryStyleId: 8100,
        subStyleId: 8200,
        selectedPerkIds: [8112, 8126, 8137, 8105, 8226, 8237, 5008, 5008, 5001],
      },
      'put',
      '/lol-perks/v1/pages/37',
    ],
    [
      { kind: 'selectRunePage', pageId: 37 },
      'put',
      '/lol-perks/v1/currentpage',
    ],
    [
      { kind: 'setSummonerSpells', spell1Id: 4, spell2Id: 14 },
      'patch',
      '/lol-champ-select/v1/session/my-selection',
    ],
    [
      { kind: 'reply', conversationId: 'chat-7', body: '我现在离开，稍后回复' },
      'post',
      '/lol-chat/v1/conversations/chat-7/messages',
    ],
  ]
  for (const [input, method, url] of operations) {
    assert.deepEqual(await session.write(input), { id: 37 })
    const request = requests.at(-1)
    assert.equal(request.method, method)
    assert.equal(request.url, url)
    assert.equal(request.retryOptions.maxRetries, 0)
    assert.equal(request.maxRedirects, 0)
    assert.equal(request.proxy, false)
    assert.equal(request.signal, controller.signal)
    assert.ok(request.timeout > 0)
  }
  assert.deepEqual(requests[2].data, { key: 'backgroundSkinId', value: 103001 })
  assert.equal(requests[4].data.id, 37)
  assert.equal(requests[5].data, 37)
  assert.deepEqual(requests[6].data, { spell1Id: 4, spell2Id: 14 })
  assert.deepEqual(requests[7].data, {
    body: '我现在离开，稍后回复', type: 'chat', isHistorical: false,
  })
  assert.equal(requests.length, 8)
})

test('匹配、取消和重连只有固定接口，普通回包不是本请求取消的证据', async (context) => {
  const requests = []
  context.mock.method(HasagiClient.prototype, 'request', async (options) => {
    requests.push([
      options.method,
      options.url,
      options.retryOptions.maxRetries,
    ])
    return { cancelledByThisRequest: true }
  })
  const session = createHasagiProvider().createSession(
    new AbortController().signal,
  )
  await session.write({ kind: 'startMatchmaking' })
  assert.equal(await session.write({ kind: 'cancelMatchmaking' }), undefined)
  await session.write({ kind: 'reconnect' })
  await assert.rejects(
    session.write({ kind: 'startMatchmaking', extra: 'ignored' }),
  )
  assert.deepEqual(requests, [
    ['post', '/lol-lobby/v2/lobby/matchmaking/search', 0],
    ['delete', '/lol-lobby/v2/lobby/matchmaking/search', 0],
    ['post', '/lol-gameflow/v1/reconnect', 0],
  ])
})

test('畸形输入、非专页和已撤销会话不会发出请求', async (context) => {
  const { session, controller, requests } = fixture(context)
  for (const input of [
    undefined,
    { kind: 'watchReplay', gameId: '0' },
    { kind: 'downloadReplay', gameId: '1/2' },
    { kind: 'deletePage' },
    { kind: 'setBackground', skinId: 2, path: 'fixture' },
    { kind: 'createRunePage', name: 'other', primaryStyleId: 1 },
    { kind: 'selectRunePage', pageId: -1 },
    { kind: 'setSummonerSpells', spell1Id: 4, spell2Id: 4 },
    { kind: 'reply', conversationId: 'chat/7', body: '稍后回复' },
    { kind: 'reply', conversationId: 'chat-7', body: 'https://example.invalid' },
  ])
    await assert.rejects(session.write(input))
  controller.abort()
  await assert.rejects(session.write({ kind: 'watchReplay', gameId: '322' }))
  assert.equal(requests.length, 0)
})
