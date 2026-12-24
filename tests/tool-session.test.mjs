import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { ToolSession } from '../desktop-build/tool-session.cjs'
import { game, history, profile as owner } from './lobby.fixture.mjs'

function setup() {
  const { id, server, matches } = historyFor(history([game()]), profile(owner))
  const directory = new PlayerDirectory()
  const state = {
    owner,
    changed: 0,
    answer: true,
    people: ['first', 'second', 'third'],
    page: () => ({ games: { games: [] } }),
  }
  const calls = []
  const writes = []
  const selection = {
    id,
    server,
    match: matches[0],
    connection: {
      createSession: () => ({
        connect: async () => {},
        disconnect() {},
        write: async (input) => {
          writes.push(input)
        },
        read: async (path) => {
          calls.push(path)
          if (path.endsWith('current-summoner')) return state.owner
          if (path.endsWith('/friends'))
            return state.people.map((name) => ({
              puuid: name + '-puuid',
              gameName: name,
              platformId: server,
              privacy: 'PUBLIC',
            }))
          if (path.endsWith('/skins-minimal'))
            return [
              {
                name: '测试 阿狸',
                championId: 103,
                id: 103001,
                disabled: false,
                isBase: false,
                ownership: { owned: true, rental: { rented: false } },
              },
            ]
          if (path.endsWith('summoner-profile')) return { backgroundSkinId: 0 }
          if (path.endsWith('matches?begIndex=0&endIndex=0'))
            return state.page(path)
          throw new Error('未预期的查询')
        },
      }),
    },
  }
  const service = new ToolSession(
    directory,
    (gameId) => (gameId && gameId !== '10' ? undefined : selection),
    async () => state.answer,
    () => state.changed++,
  )
  return { id, state, calls, writes, directory, service, selection }
}
test('账号不匹配、假局号、未列出的好友与畸形动作不连接', async () => {
  const { id, calls, directory, service } = setup()
  const fake = directory.register(profile(owner))
  for (const result of [
    await service.friends('other'),
    await service.lastGame(id, fake),
    await service.replay(id, '11'),
    await service.replay(id, 10),
    await service.act(id, 'delete', 2),
    await service.act(id, 'background', '10'),
    await service.act(id, 'watch', '11'),
  ])
    assert.ok(['offline', 'invalid'].includes(result.state))
  assert.deepEqual(calls, [])
})
test('只按手动选择查询一局，最多两路，停止后丢弃响应，名单更新撤销旧键', async () => {
  const { id, state, service, calls } = setup()
  const roster = await service.friends(id)
  const [first, second, third] = roster.friends.map(
    (friend) => friend.playerKey,
  )
  assert.deepEqual([...service.keys()], [first, second, third])
  assert.ok(!JSON.stringify(roster).includes('puuid'))
  assert.equal(calls.filter((path) => path.includes('matches')).length, 0)
  const hold = Promise.withResolvers()
  state.page = () => hold.promise
  const pending = [service.lastGame(id, first), service.lastGame(id, second)]
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal((await service.lastGame(id, third)).state, 'limited')
  assert.equal(calls.filter((path) => path.includes('matches')).length, 2)
  service.stopBatch()
  hold.resolve({ games: { games: [] } })
  for (const reply of await Promise.all(pending))
    assert.equal(reply.state, 'cancelled')
  assert.equal((await service.lastGame(id, third)).state, 'missing')
  state.people = ['third']
  assert.equal((await service.friends(id)).friends.length, 1)
  assert.deepEqual([...service.keys()], [third])
  assert.equal((await service.lastGame(id, first)).state, 'invalid')
})
test('单个查询限流，终止同批未返回请求，不吞掉限流结果', async () => {
  const { id, state, service } = setup()
  const hold = Promise.withResolvers()
  const [first, second] = (await service.friends(id)).friends.map(
    (friend) => friend.playerKey,
  )
  state.page = async (path) => {
    if (path.includes('second-puuid')) throw new LobbyError('limited')
    return hold.promise
  }
  const pending = service.lastGame(id, first)
  assert.equal((await service.lastGame(id, second)).state, 'limited')
  hold.resolve({ games: { games: [] } })
  assert.equal((await pending).state, 'cancelled')
})
test('同时只能确认一项操作，切号和关闭时不再写入', async () => {
  for (const close of [true, false]) {
    const { id, state, service, writes } = setup()
    const hold = Promise.withResolvers()
    state.answer = hold.promise
    const pending = service.act(id, 'background', 103001)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal((await service.act(id, 'background', 103001)).state, 'busy')
    if (close) service.close()
    else state.owner = { puuid: 'another-account' }
    hold.resolve(true)
    assert.equal((await pending).state, close ? 'cancelled' : 'changed')
    assert.equal(state.changed, close ? 0 : 1)
    assert.deepEqual(writes, [])
  }
})
