import assert from 'node:assert/strict'
import test from 'node:test'

import {
  availableMetrics,
  categories,
  compareMetric,
  labels,
} from './comparison.ts'
import { demoBoard } from './demoBoard.ts'
import { demo } from './matches.ts'
import { summarizeBoard } from './teamStats.ts'

test('图表只显示有值字段，统一刻度与队内占比分开，缺字段不影响其他队', () => {
  const match = demo()[0]
  const board = demoBoard(match)
  const own = board.members.filter((member) => member.team === 100)
  const other = board.members.filter((member) => member.team === 200)
  own.forEach((member, index) => (member.damage = index * 10))
  other.forEach((member, index) => (member.damage = index ? 300 : null))
  const summary = summarizeBoard(board, match.win)!
  const { teams, peak } = compareMetric(summary, 'damage', null, true)
  assert.equal(peak, 300)
  assert.equal(teams[0].points[0].share, 0.4)
  assert.equal(teams[0].points.at(-1)!.share, 0)
  assert.equal(teams[1].total, null)
  assert.equal(teams[1].points.at(-1)!.value, null)
  assert.ok(teams[1].points.every((point) => point.share === null))
  assert.equal(compareMetric(summary, 'damage', 120, true).peak, 150)
  assert.equal(
    compareMetric(summary, 'level', 120, true).peak,
    compareMetric(summary, 'level', null, true).peak,
  )
  board.members.forEach((member) => {
    member.damage = null
    member.vision = 0
  })
  const fields = availableMetrics(summary).flatMap((group) => group.fields)
  assert.equal(fields.includes('damage'), false)
  assert.equal(fields.includes('vision'), true)
  assert.equal(
    compareMetric(summary, 'vision', null, false).teams[0].points[0].share,
    null,
  )
})

test('各指标恰好归入一组，非完整对局不推算个人占比', () => {
  assert.deepEqual(
    Object.values(categories).flat().sort(),
    Object.keys(labels).sort(),
  )
  const match = demo()[0]
  const board = demoBoard(match)
  board.members.pop()
  const summary = summarizeBoard(board, match.win)!
  assert.ok(
    compareMetric(summary, 'gold', null, false).teams.every(
      (group) => group.total === null,
    ),
  )
})
