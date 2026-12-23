import assert from 'node:assert/strict'
import test from 'node:test'

import { baseline, summarize } from './analytics.ts'
import { buildReview } from './coach.ts'
import { demo } from './matches.ts'
import { archiveId, parseSaved, priorities, readBuddy } from './review.ts'

test('账号和大区共同确定档案键，未提供大区禁用持久化', async () => {
  const identity = { serverId: 1, puuid: 'self' }
  const id = await archiveId(identity)
  assert.match(id!, /^[a-f0-9]{64}$/)
  assert.equal(await archiveId({ ...identity, serverId: '1' }), id)
  assert.notEqual(await archiveId({ ...identity, serverId: 2 }), id)
  assert.notEqual(await archiveId({ ...identity, puuid: 'other' }), id)
  assert.equal(await archiveId({ puuid: 'self' }), null)
})
test('只接受有效本人胜负，不读未来版本', () => {
  const [row] = demo()
  const data = {
    puuid: 'self',
    games: { [row.gameId]: row },
    participants: { [row.gameId]: [{ ...row, puuid: 'self' }] },
  }
  assert.deepEqual(readBuddy(data).matches, [row])
  assert.throws(() => readBuddy({ ...data, version: 2 }))
  assert.throws(() =>
    readBuddy({
      ...data,
      participants: {
        [row.gameId]: [{ ...row, puuid: 'self', result: 'loss' }],
      },
    }),
  )
  assert.throws(() => parseSaved([{ ...row, creation: 9000000000000000 }]))
})
test('早于本局且同英雄同队列，最多20局，不重复', () => {
  const [match] = demo()
  const before = Array.from({ length: 22 }, (_, i) => ({
    ...match,
    creation: match.creation - i - 1,
    gameId: i,
  }))
  const others = [
    match,
    { ...before[0], gameId: '0' },
    { ...before[0], queueId: 450, gameId: 51 },
    { ...before[0], championId: 22, gameId: 52 },
    { ...match, creation: match.creation + 1, gameId: 53 },
  ]
  assert.deepEqual(baseline(match, [...before, ...others]), before.slice(0, 20))
  assert.deepEqual(baseline({ ...match, queueId: null }, before), [])
})
test('零值参与均值，空值按指标跳过，证据显示真实样本量', () => {
  const [match] = demo()
  const first = {
    ...match,
    gameId: 1,
    creation: 10,
    cs: 0,
    killParticipation: null,
    deaths: 0,
  }
  const second = { ...first, gameId: 2, cs: null, killParticipation: 0 }
  const rows = [first, second]
  assert.deepEqual(summarize(rows), {
    wins: 2,
    losses: 0,
    winRate: 100,
    kda: null,
    farm: 0,
    participation: 0,
  })
  assert.match(buildReview(match, rows).facts, /1 局均值 0.0%/)
  assert.equal(
    buildReview({ ...match, killParticipation: null }, rows).cards[1].reference,
    '1 局均值 0.0',
  )
})
test('AI 只接受存在且不重复的编号', () => {
  assert.deepEqual(priorities('[2,0]', 3), [2, 0])
  for (const answer of [
    '[2,2]',
    '[-1]',
    '[0,3]',
    '[0,1,2]',
    '["1"]',
    '[]',
    '[0] 虚构事件',
  ])
    assert.throws(() => priorities(answer, 3))
})
