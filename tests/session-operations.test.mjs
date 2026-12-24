import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { operationQuestion } from '../desktop-build/operation-question.cjs'
import { SessionOperations } from '../desktop-build/session-operations.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const { id, server, matches } = historyFor(history([game()]), profile(self))
const spells = { spell1Id: 4, spell2Id: 14 }
const plan = {
  account: id,
  runesEnabled: false,
  spellsEnabled: true,
  entries: [{ championId: 103, profile: 'ranked-middle', spells }],
}
const solo = {
  account: id,
  start: true,
  queueId: 420,
  leaderConfirmed: true,
  mode: 'solo',
}
function fixture() {
  const owner = { ...self, isLeader: true, allowedStartActivity: true }
  const state = {
    now: 1000,
    confirm: true,
    owner,
    phase: 'Lobby',
    party: 'demo-party',
    changed: 0,
    gameId: 9861,
    active: true,
  }
  const actions = [],
    events = [],
    questions = [],
    timers = new Set()
  const mine = { spell1Id: 7, spell2Id: 4 }
  const selection = {
    id,
    server,
    match: matches[0],
    connection: {
      createSession: () => ({
        connect: async () => {},
        disconnect() {},
        async read(path) {
          if (path.endsWith('current-summoner')) return state.owner
          if (path.endsWith('gameflow-phase')) return state.phase
          if (path.endsWith('lobby'))
            return {
              partyId: state.party,
              version: 7,
              canStartActivity: true,
              localMember: owner,
              members: [owner],
              invitations: [],
              gameConfig: {
                queueId: 420,
                gameMode: 'CLASSIC',
                isCustom: false,
              },
            }
          if (path.endsWith('/search'))
            return {
              isCurrentlyInQueue: false,
              searchState: 'Invalid',
              errors: [],
              lowPriorityData: { penaltyTime: 0, penaltyTimeRemaining: 0 },
              readyCheck: { state: 'Invalid' },
              lobbyId: '',
              queueId: 0,
            }
          if (path.endsWith('my-selection')) return { ...mine }
          if (path.endsWith('summoner-spells.json'))
            return [4, 14].map((id) => ({ id, gameModes: ['CLASSIC'] }))
          if (path.includes('gameflow'))
            return {
              phase: state.phase,
              gameData: {
                gameId: state.gameId,
                queue: { id: 420 },
                isCustomGame: false,
                teamOne: [self],
                teamTwo: [],
              },
            }
          if (path.endsWith('/session'))
            return {
              gameId: state.gameId,
              queueId: 420,
              localPlayerCellId: 0,
              myTeam: [
                {
                  ...self,
                  cellId: 0,
                  championId: 103,
                  assignedPosition: 'middle',
                },
              ],
              actions: [
                [
                  {
                    type: 'pick',
                    championId: 103,
                    completed: true,
                    actorCellId: 0,
                  },
                ],
              ],
            }
          throw new Error('非预期读取')
        },
        async write(command) {
          actions.push(command.kind)
          await state.pending
          if (command.kind === 'setSummonerSpells') Object.assign(mine, spells)
        },
      }),
    },
  }
  const service = new SessionOperations(
    () => (state.active ? selection : undefined),
    async (question) => {
      questions.push(question)
      return state.confirm
    },
    (event) => events.push(event),
    () => state.changed++,
    () => state.now,
    (work) => {
      timers.add(work)
      return () => timers.delete(work)
    },
  )
  async function tick(ms = 1000) {
    state.now += ms
    for (const work of [...timers]) {
      timers.delete(work)
      await work()
    }
  }
  return { service, state, actions, events, questions, timers, tick }
}
test('未授权、参数不合法、拒绝确认都不分配任务', async () => {
  const ctx = fixture()
  for (const [kind, input] of [
    ['preset', { ...plan, account: 'wrong' }],
    ['queue', { ...solo, expiresAt: 5 }],
    ['test', {}],
  ])
    assert.equal(await ctx.service.change(kind, input), 'invalid')
  assert.equal(ctx.questions.length, 0)
  ctx.state.confirm = false
  assert.equal(await ctx.service.change('queue', solo), 'cancelled')
  assert.equal(await ctx.service.change('preset', plan), 'cancelled')
  assert.equal(ctx.timers.size, 0)
  assert.deepEqual(ctx.actions, [])
})
test('确认期间断开、过期或手动停止，不复活旧计划', async () => {
  for (const reason of ['close', 'expire', 'stop', 'change']) {
    const ctx = fixture()
    const gate = Promise.withResolvers()
    ctx.state.confirm = gate.promise
    const result = ctx.service.change('queue', solo)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(ctx.questions.length, 1)
    assert.equal(await ctx.service.change('queue', solo), 'busy')
    if (reason === 'close') ctx.service.close()
    if (reason === 'expire') ctx.state.now += 7200000
    if (reason === 'stop') await ctx.service.change('queue', null)
    if (reason === 'change') ctx.state.active = false
    gate.resolve(true)
    assert.ok(['expired', 'cancelled', 'changed'].includes(await result))
    assert.equal(ctx.timers.size, 0)
    assert.deepEqual(ctx.actions, [])
  }
})
test('匹配与英雄预设互相独立，只分别提交一次，不向界面回传账号', async () => {
  const ctx = fixture()
  assert.equal(await ctx.service.change('preset', plan), 'armed')
  assert.equal(await ctx.service.change('queue', solo), 'armed')
  await ctx.tick(0)
  assert.equal(ctx.events.at(-1).deadline, 6000)
  await ctx.tick(4999)
  assert.deepEqual(ctx.actions, [])
  await ctx.tick(1)
  assert.deepEqual(ctx.actions, ['startMatchmaking'])
  assert.equal(ctx.events.at(-1).active, false)
  ctx.state.phase = 'ChampSelect'
  await ctx.tick()
  await ctx.tick()
  assert.deepEqual(ctx.actions, ['startMatchmaking', 'setSummonerSpells'])
  assert.equal(ctx.events.at(-1).result.spells.verification, 'verified')
  assert.equal(ctx.timers.size, 0)
  assert.doesNotMatch(
    JSON.stringify([ctx.events, ctx.questions]),
    /sample-|account|puuid|selection|demo-party/,
  )
})
test('手动接管、房间被换、账号改变分别中止', async () => {
  for (const reason of ['stop', 'party', 'owner']) {
    const ctx = fixture()
    await ctx.service.change('queue', solo)
    await ctx.tick()
    if (reason === 'party') ctx.state.party = 'another-party'
    if (reason === 'owner') ctx.state.owner = { puuid: 'other' }
    if (reason === 'stop') await ctx.service.change('queue', null)
    await ctx.tick(5000)
    assert.equal(ctx.events.at(-1).active, false)
    assert.equal(ctx.state.changed, reason === 'owner' ? 1 : 0)
    assert.equal(ctx.timers.size, 0)
    assert.deepEqual(ctx.actions, [])
  }
})
test('已提交未返回时接管只报未核实，迟到响应不再通知或重试', async () => {
  const ctx = fixture()
  const gate = Promise.withResolvers()
  ctx.state.pending = gate.promise
  await ctx.service.change('queue', { ...solo, delaySeconds: 0 })
  const result = ctx.tick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(ctx.actions, ['startMatchmaking'])
  assert.equal(await ctx.service.change('queue', null), 'unverified')
  gate.resolve()
  await result
  assert.equal(ctx.events.at(-1).state, 'unverified')
  assert.equal(ctx.timers.size, 0)
})

test('授权对话说明范围、专页编号与取消限制，不回显账号', async () => {
  const ctx = fixture()
  await ctx.service.change('queue', {
    ...solo,
    requeue: 'fixed-duration',
    timeoutSeconds: 120,
  })
  assert.match(
    operationQuestion(ctx.questions[0]).detail,
    /420.*5 秒[\s\S]*120 秒.*停止/,
  )
  const warn = operationQuestion({
    kind: 'preset',
    count: 2,
    runes: true,
    spells: true,
    pageId: 36,
  })
  assert.match(warn.detail, /2 条[\s\S]*36[\s\S]*D \/ F[\s\S]*30 分钟/)
  assert.doesNotMatch(warn.detail, /sample|puuid|account/)
  ctx.service.close()
})
