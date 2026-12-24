// Usage: node tests/hn10.mjs <snapshot>/lcu/match-history
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const queues = [420, 430, 440, 450, 480, 900, 1700, 1750, 2300, 2400, 4210, 4220, 4240, 4250, 4260]
const anonymousQueues = [4210, 4220, 4240, 4250, 4260]

function files(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.name.endsWith('.json'))
    .map(entry => {
      assert.ok(entry.isFile())
      return entry.name
    }).sort()
}

function indexBy(rows, size, key = row => row.participantId) {
  const entries = new Map(rows.map(row => [key(row), row]))
  assert.equal(rows.length, size)
  assert.equal(entries.size, size)
  return entries
}

function roster(game) {
  const { queueId, participants, participantIdentities } = game
  const arena = queueId === 1700 || queueId === 1750
  const size = queueId === 1700 ? 16 : queueId === 1750 ? 18 : 10
  const identities = indexBy(participantIdentities, size)
  const players = indexBy(participants, size)
  const teams = new Map()
  const anonymous = new Set()
  for (const [slot, player] of players) {
    assert.ok(Number.isSafeInteger(slot) && slot > 0)
    const { puuid } = identities.get(slot).player
    if (/^[-0]+$/.test(puuid)) anonymous.add(slot)
    const team = arena ? player.stats.playerSubteamId : player.teamId
    assert.ok(arena ? Number.isInteger(team) && team > 0 : [100, 200].includes(team))
    teams.set(slot, team)
  }
  const groupSize = queueId === 1700 ? 2 : queueId === 1750 ? 3 : 5
  for (const group of Map.groupBy(teams.values(), team => team).values())
    assert.equal(group.length, groupSize)
  assert.equal(anonymous.size, anonymousQueues.includes(queueId) ? 5 : 0)
  const self = participants.find(player => !anonymous.has(player.participantId)).participantId
  return { arena, players, identities, teams, anonymous, self }
}

function expectedEvent(event, teams) {
  const { timestamp, type, killerId, victimId, assistingParticipantIds } = event
  assert.ok(['CHAMPION_KILL', 'BUILDING_KILL', 'ELITE_MONSTER_KILL'].includes(type))
  for (const slot of [killerId, victimId, ...assistingParticipantIds])
    assert.ok(slot === 0 || teams.has(slot))
  return {
    timestamp, type, killerId, victimId: victimId || null,
    assistingParticipantIds: assistingParticipantIds.filter(slot => slot !== 0),
    teamId: event.teamId || null, killerTeamId: teams.get(killerId) ?? null,
    buildingType: event.buildingType || null, towerType: event.towerType || null,
    laneType: event.laneType || null, monsterType: event.monsterType || null,
    monsterSubType: event.monsterSubType || null,
  }
}

// Count full records, including identical ones. Order within a millisecond is immaterial.
function multiset(events) {
  const counts = new Map()
  for (const event of events) {
    const key = JSON.stringify(event, Object.keys(event).sort())
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

function verifyEvents(rawEvents, events, teams, queueId) {
  const expected = rawEvents.map(event => expectedEvent(event, teams))
  assert.equal(events.length, expected.length)
  assert.deepEqual(multiset(events), multiset(expected))
  assert.deepEqual(events.map(event => event.timestamp),
    expected.map(event => event.timestamp).sort((left, right) => left - right))
  if (queueId === 2300) assert.ok(events.some(event => event.timestamp === 614693))
  const groups = Map.groupBy(expected, event => [event.timestamp, event.type].join('/'))
  return [...groups.values()].filter(group => group.length > 1).length
}

function combatStats(events, players) {
  const results = new Map()
  for (const slot of players.keys()) results.set(slot, { kills: 0, deaths: 0, assists: 0 })
  for (const { type, killerId, victimId, assistingParticipantIds } of events) {
    if (type !== 'CHAMPION_KILL') continue
    if (players.has(killerId) && killerId !== victimId) results.get(killerId).kills++
    if (players.has(victimId)) results.get(victimId).deaths++
    for (const slot of assistingParticipantIds)
      if (players.has(slot)) results.get(slot).assists++
  }
  return results
}

function verifyBuildings(game, events, board) {
  if (board.arena) {
    assert.equal(board.objectives, undefined)
    return
  }
  const buildings = events.filter(event => event.type === 'BUILDING_KILL')
  for (const event of buildings) assert.ok([100, 200].includes(event.teamId))
  assert.deepEqual(game.teams.map(team => team.teamId).sort(), [100, 200])
  for (const team of game.teams) {
    // teamId identifies the destroyed building's owner, including minion kills.
    const destroyed = buildings.filter(event => event.teamId !== team.teamId)
    const towers = destroyed.filter(event => event.buildingType === 'TOWER_BUILDING').length
    const inhibitors = destroyed.filter(event => event.buildingType === 'INHIBITOR_BUILDING').length
    assert.deepEqual([team.towerKills, team.inhibitorKills], [towers, inhibitors])
    assert.partialDeepStrictEqual(board.objectives[team.teamId], { towers, inhibitors })
  }
}

function verifyFrames(raw, timeline, teams) {
  assert.equal(timeline.coverage.finalFrame, 'matched')
  assert.equal(timeline.coverage.eventFrames, 'provided')
  assert.equal(timeline.frames.length, raw.frames.length)
  for (const [index, frame] of raw.frames.entries()) {
    const actual = timeline.frames[index]
    assert.equal(actual.timestamp, frame.timestamp)
    const players = indexBy(actual.players, teams.size)
    const totals = new Map()
    assert.equal(Object.keys(frame.participantFrames).length, teams.size)
    for (const [participantId, teamId] of teams) {
      const source = frame.participantFrames[participantId]
      assert.equal(source.participantId, participantId)
      const { totalGold, currentGold, xp, level } = source
      const cs = source.minionsKilled + source.jungleMinionsKilled
      assert.deepEqual(players.get(participantId), { participantId, totalGold, currentGold, xp, level, cs })
      const team = totals.get(teamId) ?? { teamId, totalGold: 0, currentGold: 0, xp: 0, cs: 0 }
      team.totalGold += totalGold
      team.currentGold += currentGold
      team.xp += xp
      team.cs += cs
      totals.set(teamId, team)
    }
    assert.deepEqual(indexBy(actual.teams, totals.size, team => team.teamId), totals)
  }
}

function verifyMembers(expected, timeline, board, combat, registered, api) {
  const { players, teams, identities, anonymous, arena, self } = expected
  assert.equal(board.arena, arena)
  assert.equal(board.hasVerifiedRoster, !arena && !anonymous.size)
  const members = indexBy(board.members, players.size, member => member.detail.participantId)
  const parsed = indexBy(timeline.players, players.size)
  const final = indexBy(timeline.frames.at(-1).players, players.size)
  assert.equal(registered.size, players.size - anonymous.size)
  for (const [participantId, { championId, stats }] of players) {
    const team = teams.get(participantId)
    const isSelf = participantId === self
    const member = members.get(participantId)
    const identity = identities.get(participantId).player
    assert.deepEqual(parsed.get(participantId), {
      participantId, championId, teamId: team, isSelf, skills: [], items: [],
    })
    const cs = stats.totalMinionsKilled + stats.neutralMinionsKilled
    const level = stats.champLevel
    const gold = stats.goldEarned
    assert.partialDeepStrictEqual(final.get(participantId), { totalGold: gold, level, cs })
    assert.partialDeepStrictEqual(stats, combat.get(participantId))
    assert.partialDeepStrictEqual(member, {
      championId, team, isSelf, level, gold, cs, ...combat.get(participantId),
      placement: arena ? stats.subteamPlacement : null,
    })
    if (anonymous.has(participantId)) {
      assert.equal(api.profile(identity), null)
      assert.equal(api.publicPlayer(identity), null)
      assert.equal(member.name, null)
      for (const key of ['playerKey', 'puuid', 'summonerId', 'accountId', 'summonerName', 'gameName'])
        assert.ok(!Object.hasOwn(member, key))
    } else {
      assert.equal(registered.get(member.playerKey), identity.puuid)
    }
  }
}

async function main(directory) {
  let stage = '参数（需提供 lcu/match-history 目录）'
  let queue = '未确认'
  try {
    assert.ok(directory && process.argv.length === 3)
    stage = '生产模块加载'
    const api = await import('../desktop-build/history.cjs')
    const { parseTimeline } = await import('../desktop-build/timeline.cjs')
    stage = '目录配对'
    const games = join(directory, 'games')
    const timelines = join(directory, 'timelines')
    const names = files(games)
    assert.equal(names.length, queues.length)
    assert.deepEqual(names, files(timelines))
    const remaining = new Set(queues)
    const ids = new Set()
    const totals = { frames: 0, events: 0, groups: 0, anonymous: 0, kills: 0, deaths: 0, assists: 0 }
    for (const name of names) {
      queue = '未确认'
      stage = '样例读取与队列完整性'
      const game = JSON.parse(readFileSync(join(games, name), 'utf8'))
      const raw = JSON.parse(readFileSync(join(timelines, name), 'utf8'))
      assert.ok(remaining.delete(game.queueId))
      queue = game.queueId
      assert.ok(!ids.has(String(game.gameId)))
      ids.add(String(game.gameId))
      stage = '局内阵容'
      const expected = roster(game)
      const rawEvents = raw.frames.flatMap(frame => frame.events)
      const combat = combatStats(rawEvents, expected.players)
      stage = '本人及历史关联'
      const self = api.profile(expected.identities.get(expected.self).player)
      // Break positional correspondence without changing the original expectations.
      const detail = structuredClone(game)
      detail.participantIdentities.reverse()
      const history = api.historyFor({ games: { games: [detail] } }, self)
      assert.equal(history.state, 'ready')
      const selection = { id: history.id, server: history.server, match: history.matches[0] }
      assert.equal(selection.match.gameId, String(game.gameId))
      stage = '时间线解析与请求关联'
      const timeline = parseTimeline(structuredClone(raw), detail, self.puuid, selection.match.gameId)
      assert.equal(timeline.gameId, String(game.gameId))
      assert.equal(timeline.identityEvidence, Object.hasOwn(raw, 'gameId') ? 'response' : 'request')
      stage = '帧时间、个人和团队统计'
      verifyFrames(raw, timeline, expected.teams)
      stage = '毫秒事件多重集'
      totals.groups += verifyEvents(rawEvents, timeline.events, expected.teams, queue)
      stage = '计分板、结算与匿名查询'
      const registered = new Map()
      const board = api.scoreboard(detail, self, selection, player => {
        const key = String(registered.size + 1)
        registered.set(key, player.puuid)
        return key
      })
      verifyMembers(expected, timeline, board, combat, registered, api)
      stage = '建筑归属'
      verifyBuildings(game, rawEvents, board)
      totals.frames += timeline.frames.length
      totals.events += timeline.events.length
      totals.anonymous += expected.anonymous.size
      for (const member of board.members) {
        totals.kills += member.kills
        totals.deaths += member.deaths
        totals.assists += member.assists
      }
    }
    queue = '全部'
    stage = '样本总量'
    assert.deepEqual(totals, {
      frames: 312, events: 1471, groups: 7, anonymous: 25, kills: 1272, deaths: 1301, assists: 2040,
    })
    console.log(`HN10 通过，${ids.size} 局，${totals.frames} 帧，${totals.events} 事件，同毫秒同类 ${totals.groups} 组，匿名 ${totals.anonymous} 人，K/D/A ${totals.kills}/${totals.deaths}/${totals.assists}`)
  } catch {
    // Paths, parsing errors and assertion diffs can all contain private data.
    console.error(`HN10 失败，队列 ${queue}，检查项 ${stage}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv[2])
