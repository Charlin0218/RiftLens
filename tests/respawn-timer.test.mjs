import assert from 'node:assert/strict'
import test from 'node:test'

import { parseRespawnTimer, readRespawnTimer } from '../desktop-build/respawn-timer.cjs'

const players = [
  { riotId: 'Other#HN1', isDead: true, respawnTimer: 31.8 },
  { riotId: 'Self#HN1', isDead: true, respawnTimer: 12.4 },
]

test('按 Riot ID 精确匹配本人并保留死亡倒计时', () => {
  assert.deepEqual(parseRespawnTimer(players, 'Self#HN1'), {
    isDead: true,
    timeLeft: 12.4,
    totalTime: 12.4,
    playerName: 'Self#HN1',
  })
  assert.equal(parseRespawnTimer(players, 'self#HN1'), null)
})

test('支持仅有召唤师名的本人和存活状态', () => {
  assert.deepEqual(
    parseRespawnTimer([{ summonerName: 'Self', isDead: false, respawnTimer: 0 }], 'Self'),
    { isDead: false, timeLeft: 0, totalTime: 0, playerName: 'Self' },
  )
})

test('拒绝空身份、错误数组、负数和过大的倒计时', () => {
  assert.equal(parseRespawnTimer(players, null), null)
  assert.equal(parseRespawnTimer({}, 'Self#HN1'), null)
  assert.equal(parseRespawnTimer([{ riotId: 'Self#HN1', isDead: true, respawnTimer: -1 }], 'Self#HN1'), null)
  assert.equal(parseRespawnTimer([{ riotId: 'Self#HN1', isDead: true, respawnTimer: 3601 }], 'Self#HN1'), null)
})

test('读取接口时区分空闲、缺失和成功', async () => {
  const calls = []
  const success = await readRespawnTimer(async (resource) => {
    calls.push(resource)
    return resource === 'activeplayer' ? { riotId: 'Self#HN1' } : players
  })
  assert.equal(success.state, 'ready')
  assert.deepEqual(calls, ['activeplayer', 'playerlist'])
  assert.equal((await readRespawnTimer(async () => ({}))).state, 'idle')
  assert.equal(
    (await readRespawnTimer(async (resource) => resource === 'activeplayer' ? { riotId: 'Self#HN1' } : [])).state,
    'missing',
  )
})

test('异常状态脱敏且不会重试', async () => {
  let count = 0
  const result = await readRespawnTimer(async () => {
    count++
    const error = new Error('private payload')
    error.code = 'ETIMEDOUT'
    throw error
  })
  assert.deepEqual(result, { state: 'timeout' })
  assert.equal(count, 1)
})
