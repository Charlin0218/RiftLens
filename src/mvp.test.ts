import assert from 'node:assert/strict'
import test from 'node:test'

import { findMvpMemberIndex, type MvpMember } from './mvp.ts'

function members(): MvpMember[] {
  return Array.from({ length: 10 }, (_, index) => ({
    team: index < 5 ? 100 : 200,
    isSelf: index === 0,
    kills: index === 0 ? 12 : 2,
    deaths: index === 0 ? 3 : 6,
    assists: index === 0 ? 8 : 4,
    cs: index === 0 ? 220 : 130,
    gold: index === 0 ? 14000 : 9000,
    damage: index === 0 ? 32000 : 12000,
    vision: index === 0 ? 28 : 12,
  }))
}

test('完整十人数据只选出一名胜方 MVP', () => {
  assert.equal(findMvpMemberIndex(members(), true), 0)
})

test('缺字段或不是十人数据不推断 MVP', () => {
  const missing = members()
  missing[0].damage = null
  assert.equal(findMvpMemberIndex(missing, true), null)
  assert.equal(findMvpMemberIndex(missing.slice(0, 9), true), null)
})

test('最高分并列时不显示 MVP', () => {
  const tied = members()
  tied[1] = { ...tied[0], isSelf: false }
  assert.equal(findMvpMemberIndex(tied, true), null)
})

test('本人红方且落败时，只在胜方选人，乱序不改变结果', () => {
  const rows = members()
  rows[0].isSelf = false
  rows[6].isSelf = true
  rows[6].kills = 90
  rows[6].deaths = 0
  rows[6].damage = 1000000
  const shuffled = [...rows].reverse()
  assert.equal(findMvpMemberIndex(Object.freeze(shuffled), false), 9)
  assert.equal(findMvpMemberIndex(rows, true), 6)
})

test('人数、队伍编号、本人标记或数值异常时不授予 MVP', () => {
  for (const value of [
    { team: 200 },
    { team: 300 },
    { isSelf: true },
    { damage: -1 },
    { vision: NaN },
    { kills: Infinity },
  ]) {
    const rows = members()
    Object.assign(rows[1], value)
    assert.equal(findMvpMemberIndex(rows, true), null)
  }
  const missing = members()
  missing[0].isSelf = false
  assert.equal(findMvpMemberIndex(missing, true), null)
})

test('整队零值不导致除零，零死亡按一次计入评分', () => {
  const rows = members()
  for (const row of rows) {
    row.gold = row.damage = row.vision = row.cs = row.deaths = 0
  }
  assert.equal(findMvpMemberIndex(rows, true), 0)
  for (const row of rows) row.kills = row.assists = 0
  assert.equal(findMvpMemberIndex(rows, true), null)
})
