import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile, scoreboard } from '../desktop-build/history.cjs'
import { loadTeams } from '../desktop-build/lobby.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

function fixture() {
  const self = profile(user)
  const detail = game()
  detail.participants[0].teamId = 200
  const { id, server, matches } = historyFor(history([detail]), self)
  const selection = { id, server, match: matches[0] }
  for (let index = 1; index <= 10; index++) {
    if (index === 5) continue
    detail.participants.unshift({
      participantId: index,
      teamId: index < 5 ? 200 : 100,
      championId: 64,
      stats: { kills: 0, deaths: 0, totalMinionsKilled: 10 },
    })
    if (index !== 1)
      detail.participantIdentities.push({
        participantId: index,
        player: { puuid: 'hidden-id-' + index, gameName: '队员' + index },
      })
  }
  return { self, detail, selection }
}

test('本人红方，名单乱序及匿名玩家保留，空值不填零', () => {
  const { detail, self, selection } = fixture()
  const board = scoreboard(detail, self, selection)
  assert.equal(board.members.length, 10)
  assert.equal(board.hasVerifiedRoster, false)
  const own = board.members.find((row) => row.isSelf)
  assert.equal(own.team, 200)
  assert.equal(own.championId, 103)
  assert.equal(own.vision, 0)
  assert.equal(own.cs, 180)
  const other = board.members.find((row) => row.name === '队员10')
  assert.equal(other.team, 100)
  assert.equal(other.kills, 0)
  assert.equal(other.cs, null)
  assert.equal(board.members.filter((row) => row.name === null).length, 1)
  assert.doesNotMatch(
    JSON.stringify(board),
    /hidden-id|puuid|sample-self|accountId|summonerId/,
  )
})
test('列表与详情采用同一装备和技能映射，区分空槽、未返回与非法数值', () => {
  const { detail, self, selection } = fixture()
  const player = detail.participants.find((row) => row.participantId === 5)
  Object.assign(player, { spell1Id: 4, spell2Id: 14 })
  Object.assign(player.stats, {
    item0: 3089,
    item1: 0,
    item2: -1,
    item3: '3011',
    item6: 3340,
    perk0: 8112,
    perkSubStyle: 8200,
  })
  const expected = {
    items: [3089, 0, null, null, null, null, 3340],
    spell1Id: 4,
    spell2Id: 14,
    keystoneId: 8112,
    secondaryStyleId: 8200,
  }
  const [match] = historyFor(history([detail]), self).matches
  assert.deepEqual(match.loadout, expected)
  const board = scoreboard(detail, self, selection)
  assert.deepEqual(board.members.find((row) => row.isSelf).loadout, expected)
  assert.equal(board.members.find((row) => !row.isSelf).loadout, undefined)
})

test('仅在十个身份与两队结果一致时允许评选，匿名行仍可展示', () => {
  const { detail, self, selection } = fixture()
  detail.participantIdentities.push({
    participantId: 1,
    player: { puuid: 'hidden-id-1' },
  })
  for (const player of detail.participants) {
    player.stats.win = player.teamId === 200
    player.stats.totalDamageTaken = 0
  }
  const board = scoreboard(detail, self, selection)
  assert.equal(board.hasVerifiedRoster, true)
  assert.equal(board.members[0].damageTaken, 0)
  assert.doesNotMatch(JSON.stringify(board), /hidden-id|sample-self/)
  detail.participantIdentities.at(-1).player.puuid = 'hidden-id-2'
  assert.equal(scoreboard(detail, self, selection).hasVerifiedRoster, false)
  detail.participantIdentities.at(-1).player.puuid = 'hidden-id-1'
  detail.participants[0].stats.win = true
  assert.equal(scoreboard(detail, self, selection).hasVerifiedRoster, false)
})

test('拒绝身份冲突、重复、仅有个人数据和跨区同局号', () => {
  for (const mutate of [
    (detail) => {
      detail.platformId = 'HN1'
    },
    (detail) => {
      detail.gameId++
    },
    (detail) => {
      detail.gameCreation++
    },
    (detail) => {
      detail.participantIdentities[0].player.puuid = ''
    },
    (detail) => {
      detail.participantIdentities.push(detail.participantIdentities[0])
    },
    (detail) => {
      detail.participants.push(detail.participants[0])
    },
    (detail) => {
      detail.participants = detail.participants.slice(-1)
    },
  ]) {
    const { detail, self, selection } = fixture()
    mutate(detail)
    assert.equal(scoreboard(detail, self, selection), null)
  }
})
test('竞技场以小队分组，名次按结算，缺少小队号不强拆', () => {
  const { detail, self, selection } = fixture()
  detail.gameMode = 'CHERRY'
  detail.queueId = 1750
  selection.match.queueId = 1750
  for (const [index, player] of detail.participants.entries()) {
    player.stats.playerSubteamId = Math.floor(index / 2) + 1
    player.stats.subteamPlacement = 5 - Math.floor(index / 2)
  }
  const board = scoreboard(detail, self, selection)
  assert.equal(board.arena, true)
  assert.equal(new Set(board.members.map((row) => row.team)).size, 5)
  assert.equal(board.members.find((row) => row.isSelf).placement, 1)
  delete detail.participants[1].stats.playerSubteamId
  assert.equal(scoreboard(detail, self, selection), null)
})
test('切换账号前不取详情，途中切号丢弃结果，未切号允许展示', async () => {
  const { detail, selection } = fixture()
  for (const changeAt of [1, 2, 3]) {
    let profiles = 0
    const result = await loadTeams(async (path) => {
      if (path === '/lol-summoner/v1/current-summoner')
        return ++profiles === changeAt ? { ...user, puuid: 'other' } : user
      assert.notEqual(changeAt, 1)
      assert.equal(path, '/lol-match-history/v1/games/10')
      return detail
    }, selection)
    assert.equal(result.state, changeAt === 3 ? 'ready' : 'changed')
    if (changeAt !== 3) assert.ok(!('board' in result))
  }
})

test('同局同人明确限制优先于另一页缺字段，不连带公开玩家', async () => {
  const { historyBoards, MatchRestrictions } =
    await import('../desktop-build/history.cjs')
  const { detail, self, selection } = fixture()
  const register = (player) => 'test-' + player.puuid
  const visible = scoreboard(detail, self, selection, register)
  const member = (board, slot = 3) =>
    board.members.find((row) => row.detail.participantId === slot)
  assert.ok(member(visible).playerKey)
  for (const fields of [
    { isRestricted: true },
    { currentPlatformId: 'HN11' },
    { isPrivate: true },
  ]) {
    for (const complete of [false, true]) {
      const policy = new MatchRestrictions()
      const newer = structuredClone(detail)
      Object.assign(
        newer.participantIdentities.find((row) => row.participantId === 3)
          .player,
        fields,
      )
      if (!complete) {
        newer.participants = newer.participants.filter((row) =>
          [3, 5].includes(row.participantId),
        )
        newer.participantIdentities = newer.participantIdentities.filter(
          (row) => [3, 5].includes(row.participantId),
        )
      }
      const raw = history([newer])
      historyBoards(raw, self, historyFor(raw, self), register, policy)
      for (const board of [
        policy.visible('HN10', visible),
        scoreboard(detail, self, selection, register, policy),
      ]) {
        assert.equal(member(board).name, null)
        assert.equal(member(board).playerKey, undefined)
        assert.ok(member(board, 2).playerKey)
      }
      assert.equal(policy.visible('HN11', visible), visible)
      assert.equal(
        policy.blocks(
          'HN10',
          { ...visible, creation: visible.creation + 1 },
          3,
        ),
        false,
      )
      policy.clear()
      assert.equal(policy.visible('HN10', visible), visible)
    }
  }
})
