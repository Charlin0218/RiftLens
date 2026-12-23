import assert from 'node:assert/strict'
import test from 'node:test'

import { readBuddy, review, selectedCard } from './review.ts'

const player = {
  puuid: 'self',
  championId: 103,
  kills: 8,
  deaths: 0,
  assists: 5,
  win: true,
}
const game = { gameId: 10, durationSec: 1200, creation: 100 }
function fixture() {
  return {
    puuid: 'self',
    games: { 10: game },
    participants: { 10: [{ ...player, puuid: 'other', kills: 99 }, player] },
  }
}

test('仅提取本人，剔除标识符', () => {
  const [match] = readBuddy(fixture()).matches
  assert.equal(match.kills, 8)
  assert.equal('puuid' in match, false)
})
test('切号隔离', () =>
  assert.equal(
    readBuddy({ ...fixture(), puuid: 'other' }).matches[0].kills,
    99,
  ))
test('缺值区别于零', () => {
  assert.equal(review({ ...game, ...player }).farm, null)
  assert.equal(review({ ...game, ...player, cs: 0 }).farm, '0.0')
  assert.equal(review({ ...game, ...player, cs: 143 }).farm, '7.2')
  assert.equal(
    review({ ...game, ...player, killParticipation: 0 }).participation,
    '0%',
  )
})
test('排除重开、异常终止、零时长与重复身份', () => {
  for (const flags of [{ remake: true }, { abort: true }, { result: 'remake' }])
    assert.throws(() =>
      readBuddy({
        ...fixture(),
        participants: { 10: [{ ...player, ...flags }] },
      }),
    )
  assert.throws(() =>
    readBuddy({ ...fixture(), games: { 10: { ...game, durationSec: 0 } } }),
  )
  assert.throws(() =>
    readBuddy({ ...fixture(), participants: { 10: [player, player] } }),
  )
})
test('禁止模型添加新数字和未经验证的事件', () => {
  assert.equal(selectedCard('1', 2), 1)
  for (const answer of ['3', '-1', '23分钟团战失误', ''])
    assert.throws(() => selectedCard(answer, 2))
})
