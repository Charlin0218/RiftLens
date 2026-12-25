import assert from 'node:assert/strict'
import test from 'node:test'

import {
  historyBoards,
  historyFor,
  MatchRestrictions,
  profile,
  sameMatch,
  scoreboard,
} from '../desktop-build/history.cjs'
import { loadHistory, loadTeams } from '../desktop-build/lobby.cjs'
import { matchMvp } from '../src/mvp.ts'
import { centerGames } from '../src/teamStats.ts'
import { game, history, profile as user } from './lobby.fixture.mjs'

const self = profile(user)

function practice() {
  return {
    ...game(),
    queueId: 0,
    gameMode: 'PRACTICETOOL',
    gameType: 'CUSTOM_GAME',
    teams: [{ teamId: 100, win: 'Win', towerKills: 0 }],
  }
}

function select(...games) {
  const raw = history(games)
  const result = historyFor(raw, self)
  assert.equal(result.state, 'ready')
  historyBoards(raw, self, result)
  return { id: result.id, server: result.server, match: result.matches[0] }
}

function detailBoard(detail, selection = select(practice()), register, policy) {
  return scoreboard(detail, self, selection, register, policy, 'getGame')
}

test('列表即使带结算和自报来源也不预载单人板，详情来源必须由调用方确认', async () => {
  const summary = { ...practice(), source: 'getGame', isDetail: true }
  const result = await loadHistory(async (path) => {
    if (path === '/lol-summoner/v1/current-summoner') return user
    assert.match(path, /^\/lol-match-history\/v1\/products\/lol\//)
    return history([summary])
  })
  assert.deepEqual(result.boards, {})
  const selection = select(summary)
  assert.equal(scoreboard(summary, self, selection), null)
  const untrusted = scoreboard(
    summary,
    self,
    selection,
    undefined,
    undefined,
    'history',
  )
  assert.equal(untrusted, null)
  assert.equal(detailBoard(summary, structuredClone(selection)), null)
  assert.equal(scoreboard(game(), self, select(game())), null)
  assert.equal(detailBoard(game(), select(game())), null)
})

test('明确训练或自定义详情仅展示本人和实际队伍，缺项留空且不参评', () => {
  for (const [gameMode, gameType, teamId] of [
    ['PRACTICETOOL', undefined, 100],
    ['CLASSIC', 'CUSTOM_GAME', 200],
  ]) {
    const detail = { ...practice(), gameMode, gameType }
    detail.participants[0].teamId = teamId
    detail.teams[0].teamId = teamId
    const summary = { ...detail, teams: [] }
    const selection = select(summary)
    const board = detailBoard(detail, selection)
    assert.equal(board.hasVerifiedRoster, false)
    assert.equal(board.arena, false)
    assert.equal(board.members.length, 1)
    const [member] = board.members
    assert.equal(member.isSelf, true)
    assert.equal(member.team, teamId)
    assert.equal(member.damageTaken, null)
    assert.equal(member.vision, 0)
    assert.deepEqual(Object.keys(board.objectives), [String(teamId)])
    assert.equal(board.objectives[teamId].towers, 0)
    assert.equal(board.objectives[teamId].dragons, null)
    assert.doesNotMatch(
      JSON.stringify(board),
      /sample-self|accountId|puuid|summonerId/,
    )
    assert.equal(matchMvp(board, true), null)
    const [view] = centerGames([selection.match], { [board.gameId]: board })
    assert.equal(view.board.groups.length, 1)
    assert.equal(view.board.groups[0].totals.gold, null)
    assert.equal(view.board.isStandard, false)
    assert.equal(view.board.mvp, null)
  }
})

test('队列零、短时长、仅摘要声明模式或互相矛盾的证据均无效', () => {
  for (const fields of [
    { gameType: undefined, gameMode: undefined },
    { gameType: undefined, gameMode: 'CLASSIC' },
    { gameType: 'MATCHED_GAME' },
    { gameMode: 'CHERRY' },
    { isCustomGame: false },
    { queueId: 420 },
    { queueId: 1750 },
  ]) {
    const detail = { ...practice(), gameDuration: 8, ...fields }
    assert.equal(detailBoard(detail, select(detail)), null)
    const selected = select({ ...practice(), gameDuration: 8 })
    assert.equal(detailBoard(detail, selected), null)
  }
  for (const fields of [
    { gameMode: 'CLASSIC' },
    { gameType: 'MATCHED_GAME' },
  ]) {
    const selection = select({ ...practice(), ...fields })
    assert.equal(detailBoard(practice(), selection), null)
    assert.equal(sameMatch(selection.match, select(practice()).match), false)
  }
})

test('缺少唯一本人、映射冲突或隐私受限时不注册身份', () => {
  for (const fields of [
    { puuid: undefined },
    { puuid: 'other' },
    { puuid: 'unknown' },
    { summonerId: 99 },
    { accountId: 88 },
    { currentAccountId: 77 },
    { currentPlatformId: 'HN1' },
    { isPrivate: true },
    { isBot: true },
  ]) {
    const detail = practice()
    Object.assign(detail.participantIdentities[0].player, fields)
    const register = () => assert.fail('不应注册被拒绝的身份')
    assert.equal(detailBoard(detail, select(practice()), register), null)
  }
  const detail = practice()
  Object.assign(detail.participantIdentities[0].player, {
    accountId: 0,
    currentAccountId: 0,
  })
  assert.equal(detailBoard(detail).members.length, 1)
  const restrictions = new MatchRestrictions()
  const hidden = practice()
  hidden.participantIdentities[0].player.isRestricted = true
  const selection = select(practice())
  restrictions.observe(hidden, selection.server, selection.match)
  const board = detailBoard(
    detail,
    selection,
    () => assert.fail(),
    restrictions,
  )
  assert.equal(board.members[0].name, null)
  assert.equal(board.members[0].playerKey, undefined)
})

test('跨局、额外成员、重复映射和缺失或冲突的队伍结算均不生成单人板', () => {
  for (const mutate of [
    (detail) => detail.gameId++,
    (detail) => detail.gameCreation++,
    (detail) => {
      detail.platformId = 'HN1'
    },
    (detail) => {
      detail.participantIdentities = []
    },
    (detail) =>
      detail.participantIdentities.push({ participantId: 6, player: {} }),
    (detail) => detail.participants.push({ participantId: 6, teamId: 100 }),
    (detail) => detail.participants.push({ participantId: 6, teamId: 200 }),
    (detail) => {
      detail.participantIdentities[0].participantId = 6
    },
    (detail) => {
      detail.participants[0].stats.participantId = 6
    },
    (detail) => {
      detail.participants[0].timeline.participantId = 6
    },
    (detail) => {
      detail.participants[0].puuid = 'other'
    },
    (detail) => {
      detail.participants[0].stats.gameId = 11
    },
    (detail) => {
      detail.participants[0].stats.playerSubteamId = 1
    },
    (detail) => {
      detail.teams = undefined
    },
    (detail) => {
      detail.teams = []
    },
    (detail) => {
      detail.teams[0].teamId = 200
    },
    (detail) => {
      detail.teams[0].gameId = 99
    },
    (detail) => {
      detail.teams[0].win = 'Fail'
    },
    (detail) => detail.teams.push({ teamId: 100 }),
    (detail) => detail.teams.push({ teamId: 200 }),
    (detail) => {
      detail.participants[0].participantId = 6
      detail.participantIdentities[0].participantId = 6
    },
  ]) {
    const detail = practice()
    mutate(detail)
    assert.equal(detailBoard(detail), null, String(mutate))
  }
})

test('重复局号、异常摘要和跨账号选择不能核实单人详情', () => {
  const malformed = { ...practice(), participants: [] }
  const extra = practice()
  extra.participants.push({ participantId: 6, teamId: 200 })
  const hidden = practice()
  hidden.participantIdentities[0].player.isDenied = true
  for (const selection of [
    select(practice(), practice()),
    select(malformed, practice()),
    select(practice(), malformed),
    select(extra),
    select(hidden),
    { ...select(practice()), id: 'other-account' },
  ])
    assert.equal(detailBoard(practice(), selection), null)
})

test('两队自定义结算沿用原有多队契约，详情补全不等同于刷新列表', () => {
  const detail = { ...practice(), gameMode: 'CLASSIC' }
  const selection = select(detail)
  detail.teams.push({ teamId: 200, win: 'Fail' })
  detail.participants.push({ participantId: 6, teamId: 200 })
  const verified = historyFor(history([detail]), self)
  assert.equal(sameMatch(verified.matches[0], selection.match), true)
  assert.equal(sameMatch(select(detail).match, selection.match), false)
  const board = detailBoard(detail, selection)
  assert.deepEqual(
    board.members.map((member) => member.team),
    [100, 200],
  )
  assert.equal(board.hasVerifiedRoster, false)
  assert.deepEqual(board, scoreboard(detail, self, selection))
})

test('明确短时中止与重开沿用原有标识，不能套用普通局详情', () => {
  for (const [endOfGameResult, flag, label] of [
    ['Abort_Unexpected', 'abort', '中止'],
    ['Remake', 'remake', '重开'],
    ['GameComplete', 'remake', '重开'],
  ]) {
    const detail = { ...practice(), gameDuration: 9, endOfGameResult }
    if (endOfGameResult === 'GameComplete')
      detail.participants[0].stats.gameEndedInEarlySurrender = true
    const selection = select(detail)
    assert.equal(selection.match[flag], true)
    const board = detailBoard(detail, selection)
    assert.equal(board.hasVerifiedRoster, false)
    const [view] = centerGames([selection.match], { [board.gameId]: board })
    assert.equal(view.board.groups[0].result, label)
    assert.equal(view.board.mvp, null)
    assert.equal(
      detailBoard({ ...practice(), gameDuration: 9 }, selection),
      null,
    )
  }
})

test('本人大厅按局补齐支持单人训练，普通摘要和错局仍为不完整', async () => {
  const summary = practice()
  const records = await loadHistory(async (path) =>
    path.endsWith('/current-summoner') ? user : history([summary]),
  )
  const selection = {
    id: records.id,
    server: records.server,
    match: records.matches[0],
  }
  const fetchBoard = (detail) =>
    loadTeams(
      async (path) => (path.endsWith('/current-summoner') ? user : detail),
      selection,
    )
  assert.deepEqual(records.boards, {})
  const result = await fetchBoard(summary)
  assert.equal(result.state, 'ready')
  assert.equal(result.board.members.length, 1)
  assert.equal((await fetchBoard(game())).state, 'incomplete')
  assert.equal(
    (await fetchBoard({ ...summary, gameId: 12 })).state,
    'incomplete',
  )
})
