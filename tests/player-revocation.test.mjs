import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { PlayerWorkspace } from '../desktop-build/player-workspace.cjs'
import { ToolSession } from '../desktop-build/tool-session.cjs'
import { history, profile as owner } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

async function setup() {
  const games = history([fullGame(21, 103)])
  const { id, server, matches } = historyFor(games, profile(owner))
  const directory = new PlayerDirectory()
  const friend = {
    puuid: 'test-ally-6',
    gameName: '玩家六',
    privacy: 'PUBLIC',
    platformId: server,
  }
  const state = { result: () => games }
  const selection = {
    id,
    server,
    match: matches[0],
    connection: {
      createSession: () => ({
        connect: async () => {},
        disconnect() {},
        read: async (path) => {
          if (path.endsWith('current-summoner')) return owner
          if (path.endsWith('/friends')) return [friend]
          if (path.includes('/matches?')) return state.result()
          if (path.includes('/games/')) return games.games.games[0]
          throw new Error('意外查询')
        },
      }),
    },
  }
  const tools = new ToolSession(
    directory,
    () => selection,
    async () => false,
    () => assert.fail('不应切号'),
  )
  const key = (await tools.friends(id)).friends[0].playerKey
  assert.ok(key)
  const allowed = new Set([key])
  const workspace = new PlayerWorkspace(directory, () => allowed)
  const board = () => directory.history(selection, key, allowed)
  const recent = () => tools.lastGame(id, key)
  const page = () => workspace.page(selection, key, 0)
  const detail = () => workspace.detail(selection, key, 0, '21', false)
  return {
    state,
    games,
    board,
    page,
    recent,
    detail,
    directory,
    allowed,
    key,
    friend,
  }
}

for (const origin of ['page', 'recent']) {
  test(
    origin + ' 拒绝查询后，旧计分板与分页权限均失效，不影响其他玩家',
    async () => {
      const ctx = await setup()
      const another = ctx.directory.register({
        puuid: 'test-ally-7',
        summoner: null,
        account: null,
      })
      ctx.allowed.add(another)
      assert.equal((await ctx.board()).state, 'ready')
      assert.equal((await ctx.page()).state, 'ready')
      assert.equal((await ctx.detail()).state, 'ready')
      ctx.state.result = () => {
        throw new LobbyError('denied')
      }
      assert.equal((await ctx[origin]()).state, 'denied')
      assert.equal((await ctx.board()).state, 'hidden')
      assert.equal((await ctx.detail()).state, 'hidden')
      assert.equal((await ctx.page()).state, 'hidden')
      assert.equal((await ctx.recent()).state, 'invalid')
      assert.ok(ctx.directory.resolve(another, ctx.allowed))
      assert.notEqual(ctx.directory.register(ctx.friend), ctx.key)
      assert.equal((await ctx.board()).state, 'hidden')
    },
  )
}
for (const [first, second] of [
  ['board', 'recent'],
  ['board', 'page'],
  ['page', 'recent'],
  ['recent', 'board'],
  ['page', 'board'],
]) {
  test(first + ' 在途成功被 ' + second + ' 的拒绝作废', async () => {
    const ctx = await setup()
    const gate = Promise.withResolvers()
    const began = Promise.withResolvers()
    ctx.state.result = () => {
      began.resolve()
      return gate.promise
    }
    const result = ctx[first]()
    await began.promise
    ctx.state.result = () => {
      throw new LobbyError('denied')
    }
    assert.equal((await ctx[second]()).state, 'denied')
    gate.resolve(ctx.games)
    assert.ok(['hidden', 'cancelled'].includes((await result).state))
    assert.equal((await ctx.board()).state, 'hidden')
    assert.equal((await ctx.detail()).state, 'hidden')
  })
}
