import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { ToolSession } from '../desktop-build/tool-session.cjs'
import { fullGame } from './rosters.mjs'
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
          return state.onWrite?.(input)
        },
        read: async (path) => {
          calls.push(path)
          if (path.endsWith('current-summoner')) return state.owner
          if (path === '/lol-game-data/assets/v1/champions/103.json')
            return state.champion()
          if (path.endsWith('/grants?status=PENDING_SELECTION')) return []
          if (path.endsWith('/missions')) return []
          if (path.endsWith('/friends'))
            return state.people.map((name) => ({
              puuid: name + '-puuid',
              gameName: name,
              summonerId: state.summonerId,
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
          if (path.endsWith('/configuration'))
            return {
              gameVersion: '16.24.1.1',
              minServerVersion: '16.1',
              isLoggedIn: true,
              isReplaysEnabled: true,
              isReplaysForMatchHistoryEnabled: true,
              isPlayingGame: false,
              isPlayingReplay: false,
              isPatching: false,
              isInTournament: false,
            }
          if (path.endsWith('/games/10'))
            return {
              ...game(),
              gameVersion: '16.24.1.1',
              gameType: 'MATCHED_GAME',
            }
          if (path.endsWith('/metadata/10'))
            return { gameId: 10, state: 'download' }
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

test('录像已提交且同局更正时长，报告未核实而非用户取消', async () => {
  const { id, service, state, writes, selection } = setup()
  state.onWrite = () => {
    selection.match = {
      ...selection.match,
      durationSec: selection.match.durationSec + 1,
    }
  }
  const response = await service.act(id, 'download', '10')
  assert.equal(writes.length, 1)
  assert.equal(response.state, 'unverified')
})
test('计分板登记后好友名单补齐编号，近局的同名同标识但编号冲突不展示', async () => {
  const { id, service, state, directory } = setup()
  const target = { puuid: 'first-puuid', summoner: null, account: null }
  const key = directory.register(target)
  state.people = ['first']
  state.summonerId = 98765
  const match = fullGame(10, 103)
  match.participantIdentities.find(
    (person) => person.participantId === 6,
  ).player = { gameName: 'first', puuid: target.puuid, summonerId: 61 }
  state.page = () => history([match])
  const friend = (await service.friends(id)).friends[0]
  assert.equal(friend.playerKey, key)
  assert.deepEqual(await service.lastGame(id, key), { state: 'hidden' })
  assert.equal(target.summoner, null)
})

test('确认期间背景改变后即使改回或监听断开也停止，监听随操作释放', async () => {
  for (const changed of [true, false]) {
    const { id, state, service, writes, selection } = setup()
    const gate = Promise.withResolvers()
    state.answer = gate.promise
    let invalidate
    let lifetime
    selection.connection.observeBackground = async (signal, update) => {
      lifetime = signal
      invalidate = update
    }
    const pending = service.act(id, 'background', 103001)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(lifetime.aborted, false)
    if (changed) invalidate()
    gate.resolve(true)
    assert.equal((await pending).state, changed ? 'stale' : 'unverified')
    assert.equal(writes.length, changed ? 0 : 1)
    assert.ok(lifetime.aborted)
  }
})

test('英雄图鉴校验编号和账号，关闭连接后丢弃旧请求', async () => {
  const { id, state, service, calls, writes } = setup()
  assert.equal((await service.championInfo(id, '103')).state, 'invalid')
  assert.equal((await service.championInfo('other', 103)).state, 'offline')
  assert.deepEqual(calls, [])
  state.champion = () => ({ id: 103, name: '阿狸' })
  const result = await service.championInfo(id, 103)
  assert.equal(result.state, 'ready')
  assert.equal(result.name, '阿狸')
  const hold = Promise.withResolvers()
  state.champion = () => hold.promise
  const pending = service.championInfo(id, 103)
  await new Promise((resolve) => setImmediate(resolve))
  service.close()
  hold.resolve({ id: 103, name: '过期数据' })
  assert.equal((await pending).state, 'cancelled')
  assert.deepEqual(writes, [])
})

test('奖励明细只能用当前连接查询且不执行领取', async () => {
  const { id, service, calls, writes } = setup()
  assert.equal((await service.rewardChoices('other')).state, 'offline')
  assert.deepEqual(calls, [])
  assert.deepEqual(await service.rewardChoices(id), {
    state: 'ready',
    groups: [],
  })
  assert.equal((await service.act(id, 'claim', 1)).state, 'invalid')
  service.close()
  assert.equal((await service.rewardChoices(id)).state, 'offline')
  assert.deepEqual(writes, [])
})
