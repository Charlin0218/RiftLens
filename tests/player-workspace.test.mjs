import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { PlayerWorkspace } from '../desktop-build/player-workspace.cjs'
import { history, profile as owner } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

function setup() {
  const root = fullGame(21, 103)
  const all = history([root])
  const { id, server, matches } = historyFor(all, profile(owner))
  const directory = new PlayerDirectory()
  const workspace = new PlayerWorkspace(directory, () => workspace.publicKeys())
  const calls = []
  const alias = { puuid: 'test-ally-6', gameName: '目标玩家', tagLine: '123' }
  const state = {
    owner,
    page: all,
    info: alias,
    detail: root,
    timeline: { gameId: 21, frames: [] },
  }
  const connection = {
    createSession: () => ({
      connect: async () => {},
      disconnect() {},
      lookup: async (name, tag) => {
        assert.deepEqual([name, tag], ['目标玩家', '123'])
        return [alias]
      },
      read: async (path) => {
        calls.push(path)
        if (path.endsWith('current-summoner')) return state.owner
        if (path.includes('gameflow/v1/session'))
          return {
            phase: 'InProgress',
            gameData: {
              gameId: state.gameId ?? 801,
              teamOne: [owner],
              teamTwo: [alias],
            },
          }
        if (path.includes('/matches?')) return state.page
        if (path.includes('/games/')) return state.detail
        if (path.includes('/game-timelines/')) return state.timeline
        if (path.includes('/summoners/puuid/')) return state.info
        if (path.includes('mastery')) return []
        if (path.includes('ranked')) return { queues: [] }
        throw new Error('未授权的请求')
      },
    }),
  }
  const selection = { id, server, match: matches[0], connection }
  return { directory, workspace, state, selection, calls, root }
}
test('精确搜索返回临时键，目标、本人同局不同队，查看局号来自各自列表', async () => {
  const { workspace, selection, calls } = setup()
  assert.equal(
    (await workspace.page(selection, 'test-ally-6', 0)).state,
    'hidden',
  )
  assert.equal(calls.length, 0)
  const result = await workspace.find(selection, '目标玩家#123')
  assert.equal(result.state, 'ready')
  const key = result.playerKey
  assert.notEqual(key, 'test-ally-6')
  assert.equal((await workspace.profile(selection, key)).name, '目标玩家')
  assert.equal(
    (await workspace.detail(selection, key, 0, '21', false)).state,
    'hidden',
  )
  const history = await workspace.page(selection, key, 0)
  assert.equal(history.matches[0].kills, 3)
  assert.equal(
    (await workspace.page(selection, 'self', 0)).matches[0].kills,
    16,
  )
  assert.equal(
    (await workspace.detail(selection, key, 0, '1234', false)).state,
    'hidden',
  )
  const target = await workspace.detail(selection, key, 0, '21', false)
  const own = await workspace.detail(selection, 'self', 0, '21', false)
  assert.equal(target.board.members.find((member) => member.isSelf).team, 200)
  assert.equal(own.board.members.find((member) => member.isSelf).team, 100)
  const timeline = await workspace.detail(selection, key, 0, '21', true)
  assert.equal(
    timeline.timeline.players.find((player) => player.isSelf).participantId,
    6,
  )
  assert.doesNotMatch(
    JSON.stringify([history, target, own, timeline]),
    /test-ally|sample-self|puuid|accountId/,
  )
  assert.equal((await workspace.page(selection, key, 1)).state, 'ready')
  assert.ok(calls.at(-2).endsWith('begIndex=20&endIndex=39'))
  for (const index of [-1, 100, 1.2, '1'])
    assert.equal((await workspace.page(selection, key, index)).state, 'invalid')
  workspace.forget(key)
  assert.equal(
    (await workspace.detail(selection, key, 0, '21', true)).state,
    'hidden',
  )
})
test('过期、隐藏、换号和迟到响应不得变为受信详情', async () => {
  const { workspace, selection, state, root } = setup()
  const { playerKey: key } = await workspace.find(selection, '目标玩家#123')
  const gate = Promise.withResolvers()
  const initial = state.page
  state.page = gate.promise
  const late = workspace.page(selection, key, 0)
  await new Promise((resolve) => setImmediate(resolve))
  state.page = initial
  assert.equal((await workspace.page(selection, key, 1)).state, 'ready')
  gate.resolve(initial)
  assert.equal((await late).state, 'cancelled')
  assert.equal(
    (await workspace.detail(selection, key, 0, '21', false)).state,
    'hidden',
  )
  const hidden = structuredClone(root)
  hidden.participantIdentities.find(
    (item) => item.participantId === 6,
  ).player.isHidden = true
  state.detail = hidden
  assert.equal(
    (await workspace.detail(selection, key, 1, '21', false)).state,
    'hidden',
  )
  state.owner = { puuid: 'another' }
  assert.equal((await workspace.page(selection, key, 0)).state, 'changed')
  workspace.close()
  assert.equal(workspace.publicKeys().size, 0)
})

test('分页撤销目标或关闭玩家页后，先前的资料响应不再有效', async () => {
  for (const action of ['denied', 'closed']) {
    const { workspace, selection, state, root } = setup()
    const { playerKey: key } = await workspace.find(selection, '目标玩家#123')
    const allowedInfo = state.info
    const gate = Promise.withResolvers()
    state.info = gate.promise
    const late = workspace.profile(selection, key)
    await new Promise((resolve) => setImmediate(resolve))
    if (action === 'denied') {
      root.participantIdentities.find(
        (member) => member.participantId === 6,
      ).player.isHidden = true
      assert.equal((await workspace.page(selection, key, 0)).state, 'hidden')
    } else workspace.forget(key)
    gate.resolve(allowedInfo)
    assert.equal((await late).state, 'cancelled')
    assert.ok(!workspace.publicKeys().has(key))
  }
})

test('只有本人已核验的分页计分板可回填，刷新本页、关页或账号失效即清除', async () => {
  const { workspace, selection, state } = setup()
  const older = fullGame(11, 103)
  state.page = history([older])
  state.detail = older
  const { playerKey: key } = await workspace.find(selection, '目标玩家#123')
  assert.equal((await workspace.page(selection, key, 1)).state, 'ready')
  assert.equal(
    (await workspace.detail(selection, key, 1, '11', false)).state,
    'ready',
  )
  assert.equal(workspace.ownDetail('11'), undefined)
  assert.equal((await workspace.page(selection, 'self', 1)).state, 'ready')
  assert.equal(
    (await workspace.detail(selection, 'self', 1, '11', false)).state,
    'ready',
  )
  assert.equal(workspace.ownDetail('11').match.gameId, '11')
  assert.equal([...workspace.ownBoards()].length, 1)
  state.page = history([])
  assert.equal((await workspace.page(selection, 'self', 1)).state, 'empty')
  assert.deepEqual([...workspace.ownBoards()], [])
  state.page = history([older])
  await workspace.page(selection, 'self', 1)
  await workspace.detail(selection, 'self', 1, '11', false)
  assert.equal([...workspace.ownBoards()].length, 1)
  workspace.forget('self')
  assert.equal(workspace.ownDetail('11'), undefined)
  workspace.close()
  assert.deepEqual([...workspace.ownBoards()], [])
})

test('对局卡片只能预览当前阵容已经取得的战绩，不覆盖玩家分页或本人标记', async () => {
  const { workspace, directory, state, selection, calls } = setup()
  state.gameId = 801
  const key = (await directory.roster(selection)).players[1].playerKey
  const open = (id = '21', timeline = false) =>
    workspace.detail(selection, key, 'roster', id, timeline)
  assert.equal((await open()).state, 'hidden')
  assert.equal(
    (await directory.history(selection, key, new Set())).state,
    'ready',
  )
  assert.equal((await open('22')).state, 'hidden')
  assert.equal(calls.filter((path) => path.includes('/games/')).length, 0)
  const result = await open()
  assert.equal(result.board.members.find((member) => member.isSelf).team, 200)
  assert.equal(
    (await open('21', true)).timeline.players.find((row) => row.isSelf)
      .participantId,
    6,
  )
  assert.equal(
    (await workspace.detail(selection, key, 0, '21', false)).state,
    'hidden',
  )
  assert.equal(workspace.ownDetail('21'), undefined)
  assert.equal(calls.filter((path) => path.includes('/matches?')).length, 1)
  const gate = Promise.withResolvers()
  state.detail = gate.promise
  const old = open()
  await new Promise((resolve) => setImmediate(resolve))
  state.gameId = 802
  await directory.roster(selection)
  gate.resolve(fullGame(21, 103))
  assert.equal((await old).state, 'cancelled')
  assert.equal(workspace.publicKeys().size, 0)
  assert.equal((await open()).state, 'hidden')
  directory.close()
  workspace.close()
})
