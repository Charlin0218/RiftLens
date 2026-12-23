import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { X509Certificate } from 'node:crypto'
import test from 'node:test'

import { RIOT_GAMES_CERTIFICATE } from '@hasagi/core'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { loadHistory } from '../desktop-build/lobby.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

const self = profile(user)
const current = '/lol-summoner/v1/current-summoner'
const summary =
  '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=19'

test('大厅连接库的根证书与内置 Riot 证书一致', async () => {
  const certificate = new X509Certificate(
    await readFile('assets/riotgames.crt'),
  )
  assert.equal(
    new X509Certificate(RIOT_GAMES_CERTIFICATE).fingerprint256,
    certificate.fingerprint256,
  )
})

test('国服摘要按参赛者编号定位本人，补刀包含野怪，缺失时不编造数据', () => {
  const first = game()
  const second = game(11)
  delete second.participants[0].stats.neutralMinionsKilled
  const result = historyFor(history([first, second]), self)
  assert.equal(result.state, 'ready')
  assert.equal(result.matches[0].cs, null)
  const row = result.matches[1]
  assert.equal(row.visionScore, 0)
  assert.equal(row.cs, 180)
  assert.equal(row.damageToTowers, 9)
  assert.equal(row.killParticipation, null)
  assert.equal(row.position, 'MIDDLE')
  assert.ok(!JSON.stringify(result).includes(user.puuid))
  assert.ok(!JSON.stringify(result).includes('never-persist'))
  assert.match(result.id, /^[0-9a-f]{64}$/)
})

test('拒绝身份冲突、重复参赛者、异区、重开、异常中止及无效数据', () => {
  const other = game()
  other.participantIdentities[0].player.puuid = 'someone-else'
  const duplicate = game()
  duplicate.participants.push(duplicate.participants[0])
  const remake = game()
  remake.participants[0].stats.gameEndedInEarlySurrender = true
  for (const row of [
    null,
    other,
    duplicate,
    remake,
    game(1, 64, 'HN1'),
    { ...game(), endOfGameResult: 'Abort_Unexpected' },
  ]) {
    assert.equal(historyFor(history([row]), self).state, 'invalid')
  }
  assert.equal(historyFor(history([]), self).state, 'empty')
  assert.equal(historyFor({}, self).state, 'format')
  assert.equal(
    historyFor(history([game(10, 64, '')], ''), self).state,
    'region',
  )
  assert.equal(profile({ puuid: '00-0000' }), null)
})

test('按时间保留最近 20 局，ID 去重，账号及大区隔离', () => {
  const sample = Array.from({ length: 25 }, (_, i) => game(i + 1))
  const result = historyFor(
    history([...sample, { ...game(25), gameId: '25' }]),
    self,
  )
  assert.equal(result.matches.length, 20)
  assert.equal(result.matches[0].gameId, '25')
  assert.equal(result.matches.at(-1).gameId, '6')
  assert.equal(result.skipped, 1)
  const other = game()
  other.participantIdentities[0].player.puuid = 'new-user'
  assert.notEqual(
    result.id,
    historyFor(history([other]), profile({ puuid: 'new-user' })).id,
  )
  assert.notEqual(
    result.id,
    historyFor(history([game(5, 64, 'HN1')], 'HN1'), self).id,
  )
})

function fullGame() {
  const detail = game()
  for (let i = 1; i <= 10; i++) {
    if (i === 5) continue
    detail.participants.unshift({
      participantId: i,
      teamId: i <= 5 ? 100 : 200,
      stats: { kills: 4 },
    })
  }
  return detail
}
test('核对最新一局详情，只有同一场完整结算才计算参团率', async () => {
  for (const [detail, expected] of [
    [fullGame(), 14 / 22],
    [{ ...fullGame(), gameId: 2 }, null],
    [game(), null],
  ]) {
    const paths = []
    const result = await loadHistory(async (path) => {
      paths.push(path)
      return path === current
        ? user
        : path === summary
          ? history([game()])
          : detail
    })
    assert.deepEqual(paths, [
      current,
      summary,
      '/lol-match-history/v1/games/10',
      current,
    ])
    assert.equal(result.matches[0].killParticipation, expected)
  }
})
test('读取中切号不返回战绩，未登录时不请求历史', async () => {
  let calls = 0
  const result = await loadHistory(async (path) => {
    if (path === current) return ++calls === 1 ? user : { puuid: 'different' }
    return path === summary ? history([game()]) : game()
  })
  assert.deepEqual(result, { state: 'changed' })
  assert.deepEqual(
    await loadHistory(async (path) => {
      assert.equal(path, current)
      return {}
    }),
    { state: 'login' },
  )
})
test('仅当当前玩家接口不存在时尝试本人路径，拒绝访问不重试', async () => {
  const result = await loadHistory(async (path) => {
    if (path === current) return user
    if (path === summary)
      throw Object.assign(new Error('missing'), { statusCode: 404 })
    assert.equal(
      path,
      '/lol-match-history/v1/products/lol/' +
        user.puuid +
        '/matches?begIndex=0&endIndex=19',
    )
    return history([])
  })
  assert.equal(result.state, 'empty')
  let calls = 0
  await assert.rejects(
    loadHistory(async (path) => {
      calls++
      if (path === current) return user
      throw Object.assign(new Error('denied'), { statusCode: 403 })
    }),
    /denied/,
  )
  assert.equal(calls, 2)
})
