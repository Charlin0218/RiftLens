import assert from 'node:assert/strict'
import test from 'node:test'

import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import {
  historyFor,
  profile,
  sameMatch,
  scoreboard,
} from '../desktop-build/history.cjs'
import { loadHistory } from '../desktop-build/lobby.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

const self = profile(user)
const current = '/lol-summoner/v1/current-summoner'
const summary =
  '/lol-match-history/v1/products/lol/' +
  user.puuid +
  '/matches?begIndex=0&endIndex=19'
const currentHistory =
  '/lol-match-history/v1/products/lol/current-summoner/matches'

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

test('拒绝身份冲突、重复参赛者、异区、损坏的重开标识及无效数据', () => {
  const other = game()
  other.participantIdentities[0].player.puuid = 'someone-else'
  const duplicate = game()
  duplicate.participants.push(duplicate.participants[0])
  const remake = game()
  remake.participants[0].stats.gameEndedInEarlySurrender = 'false'
  for (const row of [
    null,
    other,
    duplicate,
    remake,
    game(1, 64, 'HN1'),
    { ...game(), participants: [], endOfGameResult: 'Abort_Unexpected' },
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
    detail.participantIdentities.push({
      participantId: i,
      player: { puuid: 'sample-' + i },
    })
    detail.participants.unshift({
      participantId: i,
      teamId: i <= 5 ? 100 : 200,
      stats: { kills: 4 },
    })
  }
  return detail
}
test('首屏只读列表，复用已有完整结算，不推测其余场次', async () => {
  const paths = []
  const result = await loadHistory(async (path) => {
    paths.push(path)
    if (path === current) return user
    assert.equal(path, summary)
    return history([game(11), fullGame()])
  })
  assert.deepEqual(paths, [current, summary, current])
  assert.equal(result.matches[0].killParticipation, null)
  assert.equal(result.matches[1].killParticipation, 14 / 22)
  assert.deepEqual(Object.keys(result.boards), ['10'])
  assert.equal(result.boards['10'].members.length, 10)
  assert.doesNotMatch(JSON.stringify(result.matches), /never-persist|members/)
  assert.doesNotMatch(JSON.stringify(result.boards), /sample-self|puuid/)
})
test('只返回两名参赛者的列表保留本人摘要，留待后台补齐完整阵容', async () => {
  const partial = fullGame()
  partial.participants = partial.participants.filter((row) =>
    [5, 6].includes(row.participantId),
  )
  const result = await loadHistory(async (path) =>
    path === current ? user : history([partial]),
  )
  assert.equal(result.matches[0].gameId, '10')
  assert.deepEqual(Object.keys(result.boards), [])
})
test('重复局号的其他对局或其他 KDA 不得补到当前摘要', async () => {
  const duplicate = fullGame()
  duplicate.participants.find((row) => row.participantId === 5).stats.kills++
  const result = await loadHistory(async (path) =>
    path === current
      ? user
      : history([game(), duplicate, { ...fullGame(), gameCreation: 1 }]),
  )
  assert.deepEqual(result.boards, {})
  assert.equal(result.matches[0].killParticipation, null)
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
test('本人分页仅在 400 或 404 时改用无分页当前召唤师接口，前后均校验身份', async () => {
  for (const issue of ['badRequest', 'missing']) {
    const calls = []
    const result = await loadHistory(async (path) => {
      calls.push(path)
      if (path === current) return user
      if (path === summary) throw new LobbyError(issue)
      assert.equal(path, currentHistory)
      return history([])
    })
    assert.equal(result.state, 'empty')
    assert.deepEqual(calls, [
      current,
      summary,
      current,
      currentHistory,
      current,
    ])
  }
  for (const issue of [
    'denied',
    'limited',
    'timeout',
    'certificate',
    'unavailable',
  ]) {
    const calls = []
    await assert.rejects(
      loadHistory(async (path) => {
        calls.push(path)
        if (path === current) return user
        throw new LobbyError(issue)
      }),
      (reason) => reason.issue === issue,
    )
    assert.deepEqual(calls, [current, summary])
  }
})

test('主请求返回 400 时如果已切号，停止查询，不请求另一个账号的战绩', async () => {
  const calls = []
  const result = await loadHistory(async (path) => {
    calls.push(path)
    if (path === current)
      return calls.length === 1 ? user : { ...user, accountId: 88 }
    if (path === summary) throw new LobbyError('badRequest')
    assert.fail('切号后不应继续')
  })
  assert.deepEqual(result, { state: 'changed' })
  assert.deepEqual(calls, [current, summary, current])
})

test('重开和中止保留已核实的参与数据，结算标识不同不能复用完整局', () => {
  const valid = fullGame()
  const normal = historyFor(history([valid]), self)
  const remade = fullGame()
  remade.participants.find(
    (row) => row.participantId === 5,
  ).stats.gameEndedInEarlySurrender = true
  for (const [input, flag] of [
    [remade, 'remake'],
    [{ ...valid, endOfGameResult: 'Remake' }, 'remake'],
    [{ ...valid, endOfGameResult: 'Abort_Unexpected' }, 'abort'],
    [{ ...remade, endOfGameResult: 'Abort_TooFewPlayers' }, 'abort'],
  ]) {
    const result = historyFor(history([input]), self)
    assert.equal(result.state, 'ready')
    const match = result.matches[0]
    assert.equal(match[flag], true)
    assert.equal(match[flag === 'abort' ? 'remake' : 'abort'], undefined)
    assert.equal(sameMatch(normal.matches[0], match), false)
    const selected = { id: result.id, server: result.server, match }
    assert.equal(scoreboard(valid, self, selected), null)
    const board = scoreboard(input, self, selected)
    assert.equal(board.members.length, 10)
    assert.equal(board.hasVerifiedRoster, false)
  }
})
