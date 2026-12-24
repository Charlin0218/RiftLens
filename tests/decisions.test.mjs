import assert from 'node:assert/strict'
import test from 'node:test'

import {
  chooseDraft,
  currentGame,
  draftKind,
  isPending,
  parsePlan,
} from '../desktop-build/decisions.cjs'
import { profile } from '../desktop-build/history.cjs'
import { profile as user } from './lobby.fixture.mjs'

const plan = {
  account: 'a'.repeat(64),
  profile: 'ranked-middle',
  pick: [103, 61, 134],
  ban: [238, 7],
  delay: 1,
  accept: true,
  playAgain: true,
}
const self = profile(user)
const member = {
  cellId: 0,
  championId: 0,
  assignedPosition: 'MIDDLE',
  puuid: user.puuid,
}
const other = { cellId: 1, championId: 0, championPickIntent: 103 }
const action = {
  type: 'pick',
  id: 0,
  actorCellId: 0,
  isInProgress: true,
  completed: false,
  championId: 0,
}
const session = {
  gameId: 42,
  queueId: 420,
  timer: { phase: 'BAN_PICK' },
  localPlayerCellId: 0,
  myTeam: [other, member],
  theirTeam: [],
  bans: { myTeamBans: [], theirTeamBans: [] },
  actions: [[action]],
}
const decide = (patch, ids = [103, 61, 134, 238, 7]) =>
  chooseDraft({ ...session, ...patch }, plan, self, ids)
test('仅接受本次账号明确启用的计划，拒绝重复、冲突、越界和任意写入字段', () => {
  assert.deepEqual(parsePlan(plan, plan.account), plan)
  for (const invalid of [
    { account: 'b'.repeat(64) },
    { delay: 11 },
    { ban: [7, 7] },
    { pick: [0] },
    { pick: [238] },
    { profile: 'aram' },
    { url: 'other' },
    { pick: [], ban: [], accept: false, playAgain: false },
  ])
    assert.equal(parsePlan({ ...plan, ...invalid }, plan.account), null)
})
test('选禁只取本人进行中动作与大厅可用列表的交集，避开队友预选、被禁与已选', () => {
  assert.deepEqual(decide({}).move, {
    gameId: '42',
    kind: 'pick',
    id: 0,
    championId: 61,
    cellId: 0,
  })
  assert.equal(decide({}, [134]).move.championId, 134)
  assert.equal(
    decide({ bans: { myTeamBans: [61], theirTeamBans: [] } }).move.championId,
    134,
  )
  assert.equal(
    decide({ theirTeam: [{ cellId: 6, championId: 61 }] }).move.championId,
    134,
  )
  const ban = {
    ...session,
    actions: [[{ ...action, type: 'ban' }]],
    myTeam: [member, { ...other, championPickIntent: 238 }],
  }
  assert.equal(decide(ban).move.championId, 7)
  assert.equal(draftKind(ban).kind, 'ban')
  assert.ok(decide({}, []).skip)
})
test('跳过错误身份、分路、队列、手动悬停、重复动作及非本人回合', () => {
  for (const patch of [
    { isSpectating: true },
    { isCustomGame: true },
    { localPlayerCellId: 1 },
    { myTeam: [{ ...member, puuid: 'other' }] },
    { myTeam: [{ ...member, assignedPosition: 'TOP' }] },
    { queueId: 450 },
    { queueId: 0 },
    { gameId: 0 },
    { timer: { phase: 'PLANNING' } },
    { actions: [[action, action]] },
    ...[
      { completed: true },
      { isInProgress: false },
      { actorCellId: 1 },
      { championId: 134 },
      { type: 'trade' },
    ].map((value) => ({ actions: [[{ ...action, ...value }]] })),
  ])
    assert.ok(decide(patch).skip)
  const fallback = currentGame(
    { phase: 'ChampSelect', gameData: { gameId: 42, queue: { id: 420 } } },
    'ChampSelect',
  )
  assert.equal(
    chooseDraft({ ...session, queueId: 0 }, plan, self, [61], fallback).move
      .championId,
    61,
  )
  assert.ok(
    chooseDraft(
      { ...session, queueId: 0, gameId: 43 },
      plan,
      self,
      [61],
      fallback,
    ).skip,
  )
})
test('仅响应待确认状态，结算要求有效同阶段局号', () => {
  assert.ok(isPending({ state: 'InProgress', playerResponse: 'None' }))
  for (const playerResponse of ['Accepted', 'Declined', null])
    assert.ok(!isPending({ state: 'InProgress', playerResponse }))
  assert.equal(
    currentGame(
      { phase: 'PreEndOfGame', gameData: { gameId: 12 } },
      'EndOfGame',
    ),
    null,
  )
  assert.equal(
    currentGame({ phase: 'EndOfGame', gameData: { gameId: 0 } }, 'EndOfGame'),
    null,
  )
})
test('选禁计划按分路单独覆盖，拒绝无效分路、范围和回退后的候选冲突', () => {
  const middle = { pick: [134, 61], ban: [] }
  const options = { ...plan, profile: 'ranked-default', lanes: { middle } }
  const checked = (patch) => parsePlan({ ...options, ...patch }, plan.account)
  assert.deepEqual(checked({}), options)
  assert.ok(checked({ profile: 'normal' }))
  for (const invalid of [
    { profile: 'ranked-top' },
    { profile: 'aram' },
    { preselect: 1 },
    { ignoreAllyIntent: 0 },
    { lockMode: 'manual' },
    { lockDelay: -1 },
    { banDelay: 11 },
    { banDelay: 2.5 },
    { lanes: { fake: middle } },
    { lanes: { top: { ...middle, ban: [134] } } },
    { lanes: { top: { ...middle, pick: [238] } } },
    { lanes: { top: { ...middle, pick: [1, 1] } } },
  ])
    assert.equal(checked(invalid), null)
  assert.equal(
    chooseDraft(session, options, self, [61, 134]).move.championId,
    134,
  )
  const ban = { ...session, actions: [[{ ...action, type: 'ban' }]] }
  assert.equal(chooseDraft(ban, options, self, [238]).move.championId, 238)
  const lanesOnly = checked({
    pick: [],
    ban: [],
    accept: false,
    playAgain: false,
  })
  assert.ok(lanesOnly)
  const top = { ...session, myTeam: [{ ...member, assignedPosition: 'TOP' }] }
  assert.ok(chooseDraft(top, lanesOnly, self, [61, 134]).skip)
  assert.equal(chooseDraft(top, options, self, [61, 134]).move.championId, 61)
})

test('克隆与无限火力按队列独立识别，拒绝随机、替补席和抽卡选人', () => {
  const queues = {
    normal: [400, 430, 480, 490],
    'ranked-default': [420, 440],
    arena: [1700, 1710, 1750],
    urf: [1900],
    'one-for-all': [1020],
    ultimate: [1400],
    bot: [870, 880, 890],
    aram: [],
  }
  for (const [profileName, supported] of Object.entries(queues)) {
    for (const queueId of [0, 450, 900, ...Object.values(queues).flat()]) {
      const decision = chooseDraft(
        { ...session, queueId },
        { ...plan, profile: profileName },
        self,
        [61],
      )
      assert.equal(
        !!decision.move,
        supported.includes(queueId),
        profileName + '/' + queueId,
      )
    }
  }
  for (const field of [
    'allowRerolling',
    'allowSubsetChampionPicks',
    'benchEnabled',
  ])
    assert.ok(decide({ [field]: true }).skip)
})

test('忽略队友意向只对选用生效，不能选择已锁定英雄或禁用队友意向', () => {
  const ignore = { ...plan, ignoreAllyIntent: true }
  assert.equal(chooseDraft(session, ignore, self, [103]).move.championId, 103)
  const taken = { ...session, myTeam: [member, { ...other, championId: 103 }] }
  assert.ok(chooseDraft(taken, ignore, self, [103]).skip)
  const ban = { ...session, actions: [[{ ...action, type: 'ban' }]] }
  assert.ok(chooseDraft(ban, { ...ignore, ban: [103] }, self, [103]).skip)
})

test('提前预选只使用本人唯一未完成的选用动作，保留手动预选', () => {
  const planning = {
    ...session,
    timer: { phase: 'PLANNING' },
    actions: [
      [{ ...action, type: 'ban', id: 1, isInProgress: false }],
      [{ ...action, isInProgress: false }],
    ],
  }
  const options = { ...plan, preselect: true }
  assert.equal(draftKind(planning), null)
  assert.equal(draftKind(planning, true).kind, 'pick')
  const intent = chooseDraft(planning, options, self, [61]).move
  assert.deepEqual(intent, { ...decide({}, [61]).move, stage: 'intent' })
  for (const patch of [
    { myTeam: [{ ...member, championPickIntent: 61 }] },
    { actions: [[{ ...action, isAllyAction: false }]] },
    { actions: [[{ ...action, completed: true }]] },
    { actions: [[{ ...action, actorCellId: 3 }]] },
    { actions: [[action, { ...action, id: 2 }]] },
  ])
    assert.ok(chooseDraft({ ...planning, ...patch }, options, self, [61]).skip)
})
