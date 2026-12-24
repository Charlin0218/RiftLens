import assert from 'node:assert/strict'
import test from 'node:test'

import { demoBoard } from './demoBoard.ts'
import { demo } from './matches.ts'
import {
  centerGames,
  enrichMatch,
  fraction,
  recentSummary,
  refreshMatches,
  summarizeBoard,
} from './teamStats.ts'

test('十二局演示的双方击杀、自身参团和胜方 MVP 对齐', () => {
  for (const match of demo()) {
    const board = demoBoard(match)
    const view = summarizeBoard(board, match.win)!
    const [ours, theirs] = view.groups
    assert.equal(ours.totals.deaths, theirs.totals.kills)
    assert.equal(ours.totals.kills, theirs.totals.deaths)
    assert.equal(view.mvp?.team, (match.win ? ours : theirs).team)
    const enriched = enrichMatch({ ...match, killParticipation: null }, view)
    assert.equal(enriched.killParticipation, match.killParticipation)
    assert.equal(enriched.loadout?.items.length, 7)
    assert.doesNotMatch(JSON.stringify(enriched), /峡谷旅人|members|isSelf/)
  }
})

test('补齐本人装备和参团率后保留真实空槽，不把其他玩家信息带入个人记录', () => {
  const [match, other] = demo()
  const board = demoBoard(match)
  const self = board.members.find((row) => row.isSelf)!
  const summary = {
    ...match,
    killParticipation: null,
    loadout: structuredClone(self.loadout!),
  }
  self.loadout!.items[0] = null
  self.loadout!.items[1] = 0
  self.loadout!.spell1Id = null
  const [saved, untouched] = centerGames([summary, other], {
    [match.gameId]: board,
  })
  assert.equal(saved.match.loadout?.items[0], summary.loadout.items[0])
  assert.equal(saved.match.loadout?.items[1], 0)
  assert.equal(saved.match.loadout?.spell1Id, summary.loadout.spell1Id)
  assert.equal(saved.match.killParticipation, match.killParticipation)
  assert.doesNotMatch(
    JSON.stringify(saved.match),
    /峡谷旅人|听风过峡谷|members|isSelf|team|name/,
  )
  assert.equal(untouched.match, other)
  assert.equal(untouched.board, null)
})

test('队内占比逐项核验，本队有人缺承伤不影响经济和伤害', () => {
  const board = demoBoard(demo()[0])
  board.members[0].damageTaken = null
  board.members[0].gold = 0
  board.members[5].damage = null
  const [ours, theirs] = summarizeBoard(board, true)!.groups
  assert.equal(ours.totals.damageTaken, null)
  assert.equal(theirs.totals.damage, null)
  assert.ok(ours.totals.damage)
  assert.equal(fraction(0, ours.totals.gold), 0)
  assert.equal(fraction(0, 0), null)
  assert.equal(fraction(4, 3), null)
  assert.equal(fraction(1, 3), 1 / 3)
})

test('缺员、无法核实身份或竞技场不标 MVP，缺员时不展示队内占比', () => {
  const board = demoBoard(demo()[0])
  assert.equal(summarizeBoard({ ...board, arena: true }, true)?.mvp, null)
  assert.equal(
    summarizeBoard({ ...board, hasVerifiedRoster: false }, true)?.mvp,
    null,
  )
  board.members.pop()
  const view = summarizeBoard(board, true)!
  assert.equal(view.mvp, null)
  assert.equal(view.groups[0].totals.gold, null)
  board.members[0].isSelf = true
  assert.equal(summarizeBoard(board, true), null)
})

test('场均补刀只统计有效局，参团样本数独立计算', () => {
  const [first, second, third] = demo()
  const result = recentSummary([
    first,
    { ...second, cs: 0, killParticipation: null },
    { ...third, cs: null },
  ])
  assert.equal(result.averageCs, 106)
  assert.equal(result.participationCount, 2)
  assert.equal(recentSummary([]).averageCs, null)
})

test('同会话过期重载保留已核对的本人详情，局次变化不补值，技能冲突不拼接', () => {
  const [match] = demo()
  const board = demoBoard(match)
  const original = enrichMatch(match, summarizeBoard(board, match.win))
  const sparse = {
    ...match,
    killParticipation: null,
    visionScore: 0,
    loadout: {
      ...original.loadout!,
      spell1Id: original.loadout!.spell2Id,
      spell2Id: null,
    },
  }
  const [merged] = refreshMatches([original], [sparse])
  assert.equal(merged.killParticipation, 20 / Math.round(20 / 0.68))
  assert.equal(merged.visionScore, 0)
  assert.equal(merged.loadout!.spell2Id, null)
  for (const patch of [
    { queueId: 450 },
    { creation: 0 },
    { kills: 99 },
    { durationSec: 100 },
  ])
    assert.equal(
      refreshMatches([original], [{ ...sparse, ...patch }])[0]
        .killParticipation,
      null,
    )
  assert.deepEqual(refreshMatches([original], []), [])
})

test('对手视角不会改变原始结算、获选者或混用两方参团率', () => {
  const match = demo()[0]
  const raw = demoBoard(match)
  const local = summarizeBoard(raw, match.win)!
  const opponent = raw.members.find(
    (member) => member.team !== local.self.team,
  )!
  const flipped = {
    ...raw,
    members: raw.members.map((member) => ({
      ...member,
      isSelf: member === opponent,
    })),
  }
  const other = summarizeBoard(flipped, !match.win, true)!
  assert.equal(other.self.viewLabel, 'TA')
  assert.equal(other.groups[0].title, 'TA 方')
  assert.equal(other.groups[0].result, '失败')
  assert.equal(other.groups[0].totals.kills, local.groups[1].totals.kills)
  assert.equal(other.mvp?.playerKey, local.mvp?.playerKey)
  assert.equal(local.self.viewLabel, undefined)
  assert.ok(!('viewLabel' in opponent))
})

test('中止和重开保留参赛人，不判胜负、不参与统计、不给 MVP，刷新不混用有效对局', () => {
  const [sample] = demo()
  const board = demoBoard(sample)
  for (const status of ['remake', 'abort']) {
    const row = { ...sample, [status]: true }
    const [game] = centerGames([row], { [sample.gameId]: board })
    assert.equal(game.board?.mvp, null)
    assert.deepEqual(
      game.board?.groups.map((group) => group.result),
      Array(2).fill(status === 'remake' ? '重开' : '中止'),
    )
    const summary = recentSummary([row])
    assert.equal(summary.winRate, null)
    assert.equal(summary.wins + summary.losses, 0)
    assert.equal(summary.participationCount, 0)
    assert.equal(summary.kda, null)
    assert.equal(refreshMatches([sample], [{ ...row, cs: null }])[0].cs, null)
  }
})
