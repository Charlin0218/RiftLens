import assert from 'node:assert/strict'
import test from 'node:test'

import { demoBoard } from './demoBoard.ts'
import { demo } from './matches.ts'
import {
  enrichMatch,
  fraction,
  recentSummary,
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
