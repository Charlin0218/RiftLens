import assert from 'node:assert/strict'
import test from 'node:test'
import { demoBoard } from './demoBoard.ts'
import { demoTimeline } from './demoTimeline.ts'
import { demo } from './matches.ts'
import { summarizeBoard } from './teamStats.ts'
import {
  clockText,
  involves,
  lineSegments,
  nearest,
  sameRoster,
  series,
} from './timelineView.ts'

test('演示事件与各局击杀、助攻和终局金币对齐，不能按英雄猜测参与者', () => {
  for (const match of demo()) {
    const board = summarizeBoard(demoBoard(match), match.win)!
    const data = demoTimeline(match, board)
    assert.ok(sameRoster(data, board, String(match.gameId)))
    assert.ok(!sameRoster(data, board, 'wrong'))
    for (const [flag, eventType] of [
      ['firstBlood', 'CHAMPION_KILL'],
      ['firstTower', 'BUILDING_KILL'],
    ] as const) {
      const recipients = board.groups
        .flatMap((group) => group.players)
        .filter((player) => player.detail?.[flag])
      assert.equal(recipients.length, 1)
      assert.equal(
        data.events.find((event) => event.type === eventType)?.killerId,
        recipients[0].detail!.participantId,
      )
    }
    assert.deepEqual(
      demoTimeline(match, { ...board, groups: [...board.groups].reverse() })
        .events,
      data.events,
    )
    assert.ok(
      data.events.every((row) => row.timestamp <= match.durationSec * 1000),
    )
    const frame = data.frames.at(-1)!
    assert.equal(frame.timestamp, match.durationSec * 1000)
    for (const member of board.groups.flatMap((group) => group.players)) {
      const slot = member.detail!.participantId
      const events = data.events.filter(
        (event) => event.type === 'CHAMPION_KILL' && involves(event, slot),
      )
      assert.equal(
        events.filter((event) => event.killerId === slot).length,
        member.kills,
      )
      assert.equal(
        events.filter((event) => event.victimId === slot).length,
        member.deaths,
      )
      assert.equal(
        events.filter((event) => event.assistingParticipantIds.includes(slot))
          .length,
        member.assists,
      )
      assert.equal(
        frame.players.find((row) => row.participantId === slot)?.totalGold,
        member.gold,
      )
    }
    data.players[0].isSelf = !data.players[0].isSelf
    assert.ok(!sameRoster(data, board, String(match.gameId)))
  }
})
test('非整分钟采样按时间定位，缺帧断线，零值有意义', () => {
  const match = demo()[0]
  const data = demoTimeline(match, summarizeBoard(demoBoard(match), match.win)!)
  data.frames[1].teams[1].cs = null
  const points = series(
    data.frames,
    { kind: 'team', id: 100 },
    { kind: 'team', id: 200 },
    'cs',
    5,
  )
  assert.equal(points[0].difference, 0)
  assert.equal(points[1].difference, null)
  assert.equal(
    lineSegments(
      points,
      (i) => points[i].difference,
      (n) => n,
      (n) => n,
    ).length,
    2,
  )
  assert.equal(
    nearest(points, match.durationSec * 1000 - 10),
    points.length - 1,
  )
  assert.equal(clockText(614693), '10:14')
})
