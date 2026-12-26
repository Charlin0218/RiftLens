import { historyFor, matchesAccount, matchesPlatform, profile, sameMatch, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

// LCU match-history shapes follow LeagueAkari (MIT, Hanxven). See UPSTREAM.md.
type Row = Record<string, unknown>
type Metric = number | null
type Totals = { totalGold: Metric; currentGold: Metric; xp: Metric; cs: Metric }
type ItemType = 'ITEM_PURCHASED' | 'ITEM_SOLD' | 'ITEM_UNDO' | 'ITEM_DESTROYED'
export type TimelinePlayer = {
  participantId: number
  championId: Metric
  teamId: Metric
  isSelf: boolean
  skills: { timestamp: number; skillSlot: Metric }[]
  items: { timestamp: number; type: ItemType; itemId: Metric; beforeId: Metric; afterId: Metric }[]
}
export type TimelineFrame = {
  timestamp: number
  players: (Totals & { participantId: number; level: Metric })[]
  teams: (Totals & { teamId: number })[]
}
export type TimelineEvent = {
  timestamp: number
  type: 'CHAMPION_KILL' | 'BUILDING_KILL' | 'ELITE_MONSTER_KILL' | 'TURRET_PLATE_DESTROYED'
  killerId: Metric
  victimId: Metric
  assistingParticipantIds: number[]
  teamId: Metric
  killerTeamId: Metric
  buildingType: string | null
  towerType: string | null
  laneType: string | null
  monsterType: string | null
  monsterSubType: string | null
}
export type MatchTimeline = {
  gameId: string
  identityEvidence: 'response' | 'request'
  coverage: {
    finalFrame: 'matched' | 'partial' | 'missing'
    eventFrames: 'provided' | 'partial' | 'missing'
    skills: boolean
    items: boolean
  }
  players: TimelinePlayer[]
  events: TimelineEvent[]
  frames: TimelineFrame[]
}

export class TimelineAccountChanged extends Error {
  constructor() {
    super('当前登录账号已变化，请重新读取战绩')
  }
}

function verify(condition: unknown, message = '对局参与者或本人身份不匹配'): asserts condition {
  if (!condition) throw new Error(message)
}
function row(raw: unknown): Row {
  verify(raw && typeof raw === 'object' && !Array.isArray(raw), '对局数据格式无效')
  return raw as Row
}
function rows(raw: unknown): Row[] {
  verify(Array.isArray(raw), '对局列表格式无效')
  return raw.map(row)
}
function count(raw: unknown): Metric {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : null
}
function gameNumber(raw: unknown) {
  const value = typeof raw === 'string' ? raw : String(count(raw))
  verify(/^[1-9]\d{0,19}$/.test(value), '对局编号无效')
  return value
}
function timestampOf(raw: unknown, duration: number) {
  const timestamp = count(raw)
  // LCU truncates gameDuration to whole seconds, including for the final frame.
  verify(timestamp !== null && Math.floor(timestamp / 1000) <= duration, '时间线超出对局时长')
  return timestamp
}
function indexed(raw: unknown) {
  const byId = new Map<number, Row>()
  for (const entry of rows(raw)) {
    const slot = count(entry.participantId)
    verify(slot && slot <= 24 && !byId.has(slot))
    byId.set(slot, entry)
  }
  return byId
}

function identityIndex() {
  const owners = new Map<number, string>()
  const slots = new Map<string, number>()
  function bind(slot: number, owner: string | null) {
    if (!owner) return
    verify(!slots.has(owner) || slots.get(owner) === slot)
    verify(!owners.has(slot) || owners.get(slot) === owner)
    owners.set(slot, owner)
    slots.set(owner, slot)
  }
  return { bind, slots }
}

function roster(game: Row, selfPuuid: string) {
  const participants = indexed(game.participants)
  const identities = indexed(game.participantIdentities)
  verify(participants.size >= 2 && profile({ puuid: selfPuuid }))
  const isArena = game.gameMode === 'CHERRY' || game.queueId === 1700 || game.queueId === 1710 || game.queueId === 1750
  const players = new Map<number, TimelinePlayer>()
  const groups = new Map<number, number[]>()
  const puuids = identityIndex()
  const summoners = identityIndex()
  const accounts = identityIndex()

  function checkMapping(slot: number, entry: Row, isEvent = false) {
    const participant = participants.get(slot)
    verify(participant && (entry.participantId === undefined || entry.participantId === slot))
    if (!isEvent && entry.teamId != null && participant.teamId != null) {
      verify(entry.teamId === participant.teamId)
    }
    if (entry.championId != null && participant.championId != null) {
      verify(entry.championId === participant.championId)
    }
    if (isArena && entry.playerSubteamId != null) {
      verify(entry.playerSubteamId === row(participant.stats ?? {}).playerSubteamId)
    }
    for (const source of entry.player == null ? [entry] : [entry, row(entry.player)]) {
      const value = source.puuid
      if (value == null || value === '' || (typeof value === 'string' && /^[-0]+$/.test(value))) continue
      const owner = profile(source)
      verify(owner)
      puuids.bind(slot, owner.puuid)
      summoners.bind(slot, owner.summoner)
      accounts.bind(slot, owner.account)
    }
  }

  for (const [slot, identity] of identities) checkMapping(slot, identity)
  const ownSlot = puuids.slots.get(selfPuuid)
  verify(ownSlot, '无法确认本局唯一的本人身份')
  for (const [participantId, participant] of participants) {
    checkMapping(participantId, participant)
    const stats = row(participant.stats ?? {})
    checkMapping(participantId, stats)
    checkMapping(participantId, row(participant.timeline ?? {}))
    const teamId = count(isArena ? stats.playerSubteamId : participant.teamId) || null
    if (teamId) {
      const members = groups.get(teamId) ?? []
      members.push(participantId)
      groups.set(teamId, members)
    }
    players.set(participantId, {
      participantId, championId: count(participant.championId) || null, teamId,
      isSelf: participantId === ownSlot, skills: [], items: [],
    })
  }
  return { players, groups, checkMapping, isArena, participants }
}
type Roster = ReturnType<typeof roster>

function sum(values: Metric[]): Metric {
  let total = 0
  for (const value of values) {
    if (value === null) return null
    total += value
  }
  return count(total)
}

function frameOf(
  frame: Row, timestamp: number, roster: Roster, checkGame: (source: Row) => void,
): TimelineFrame {
  const players = Object.entries(row(frame.participantFrames ?? {})).map(([key, raw]) => {
    const value = row(raw)
    checkGame(value)
    const participantId = Number(key)
    verify(key === String(participantId))
    roster.checkMapping(participantId, value)
    return {
      participantId, totalGold: count(value.totalGold), currentGold: count(value.currentGold),
      xp: count(value.xp), level: count(value.level),
      cs: sum([count(value.minionsKilled), count(value.jungleMinionsKilled)]),
    }
  })
  const byId = new Map(players.map(player => [player.participantId, player]))
  const teams = [...roster.groups].map(([teamId, members]) => {
    const total = (field: keyof Totals) => sum(members.map(slot => byId.get(slot)?.[field] ?? null))
    return {
      teamId, totalGold: total('totalGold'), currentGold: total('currentGold'),
      xp: total('xp'), cs: total('cs'),
    }
  })
  return { timestamp, players, teams }
}

function allowed(value: unknown, choices: string[]) {
  return typeof value === 'string' && choices.includes(value) ? value : null
}
function knownTeam(raw: unknown, roster: Roster) {
  const team = count(raw)
  return team && roster.groups.has(team) ? team : null
}
function participantRef(raw: unknown, roster: Roster) {
  if (raw == null || raw === 0) return null
  const slot = count(raw)
  verify(slot && roster.players.has(slot))
  return slot
}

function collectEvent(event: Row, timestamp: number, roster: Roster, events: TimelineEvent[]) {
  const type = event.type
  const slot = participantRef(event.participantId, roster)
  if (slot) roster.checkMapping(slot, event, true)
  if (type === 'SKILL_LEVEL_UP' || type === 'ITEM_PURCHASED' || type === 'ITEM_SOLD' ||
      type === 'ITEM_UNDO' || type === 'ITEM_DESTROYED') {
    const player = slot && roster.players.get(slot)
    verify(player)
    if (type === 'SKILL_LEVEL_UP') {
      const skill = count(event.skillSlot)
      player.skills.push({ timestamp, skillSlot: skill && skill <= 4 ? skill : null })
    } else {
      player.items.push({
        timestamp, type, itemId: count(event.itemId),
        beforeId: count(event.beforeId), afterId: count(event.afterId),
      })
    }
    return
  }
  if (type !== 'CHAMPION_KILL' && type !== 'BUILDING_KILL' &&
      type !== 'ELITE_MONSTER_KILL' && type !== 'TURRET_PLATE_DESTROYED') return
  const killerId = event.killerId === 0 ? 0 : participantRef(event.killerId, roster)
  const victimId = participantRef(event.victimId, roster)
  const assists: unknown[] = Array.isArray(event.assistingParticipantIds) ? event.assistingParticipantIds : []
  const assistingParticipantIds = assists.map(value => participantRef(value, roster)).filter(value => value !== null)
  const isBuilding = type === 'BUILDING_KILL' || type === 'TURRET_PLATE_DESTROYED'
  const isMonster = type === 'ELITE_MONSTER_KILL'
  // teamId on a building is the owner, never a fallback for the attacker.
  const teamId = isBuilding ? knownTeam(event.teamId, roster) : null
  const killerTeam = killerId ? roster.players.get(killerId)?.teamId : null
  const explicitTeam = roster.isArena || killerId === 0 ? null : knownTeam(event.killerTeamId, roster)
  verify(!killerTeam || !explicitTeam || killerTeam === explicitTeam)
  events.push({
    timestamp, type, killerId, victimId, assistingParticipantIds, teamId,
    killerTeamId: killerTeam ?? explicitTeam,
    buildingType: isBuilding ? allowed(event.buildingType, ['TOWER_BUILDING', 'INHIBITOR_BUILDING']) : null,
    towerType: isBuilding ? allowed(event.towerType, ['OUTER_TURRET', 'INNER_TURRET', 'BASE_TURRET', 'NEXUS_TURRET']) : null,
    laneType: isBuilding ? allowed(event.laneType, ['TOP_LANE', 'MID_LANE', 'BOT_LANE']) : null,
    monsterType: isMonster ? allowed(event.monsterType, ['DRAGON', 'HORDE', 'RIFTHERALD', 'BARON_NASHOR', 'ATAKHAN']) : null,
    monsterSubType: isMonster ? allowed(event.monsterSubType, [
      'FIRE_DRAGON', 'AIR_DRAGON', 'EARTH_DRAGON', 'WATER_DRAGON',
      'HEXTECH_DRAGON', 'CHEMTECH_DRAGON', 'ELDER_DRAGON',
    ]) : null,
  })
}

function byTime(left: { timestamp: number }, right: { timestamp: number }) {
  return left.timestamp - right.timestamp
}

function compareFinal(
  frame: TimelineFrame | undefined, roster: Roster, duration: number,
): MatchTimeline['coverage']['finalFrame'] {
  if (!frame || Math.floor(frame.timestamp / 1000) !== duration || !frame.players.length) return 'missing'
  // Missing slots lower coverage but cannot excuse a conflict in a known slot.
  let isComplete = frame.players.length === roster.players.size
  for (const player of frame.players) {
    const stats = row(roster.participants.get(player.participantId)?.stats ?? {})
    const checks = [
      [player.totalGold, count(stats.goldEarned)],
      [player.level, count(stats.champLevel)],
      [player.cs, sum([count(stats.totalMinionsKilled), count(stats.neutralMinionsKilled)])],
    ]
    for (const [actual, expected] of checks) {
      if (actual === null || expected === null) isComplete = false
      else verify(actual === expected, '时间线末帧与本局结算不匹配')
    }
  }
  return isComplete ? 'matched' : 'partial'
}

export function parseTimeline(
  rawTimeline: unknown, game: unknown, selfPuuid: string, expectedGameId: string | number,
): MatchTimeline {
  const detail = row(game)
  const timeline = row(rawTimeline)
  const gameId = gameNumber(expectedGameId)
  verify(gameNumber(detail.gameId) === gameId, '结算与所选对局不匹配')
  verify(typeof detail.platformId === 'string', '无法核对结算大区')
  const server = detail.platformId.toUpperCase()
  verify(matchesPlatform(detail, server), '结算与所选大区不匹配')
  const duration = count(detail.gameDuration)
  verify(duration, '无法核对对局时长')
  const members = roster(detail, selfPuuid)
  let hasGameId = false
  function checkGame(source: Row) {
    verify(matchesPlatform(source, server) && matchesPlatform(source.player, server),
      '时间线与所选大区不匹配')
    if (Object.hasOwn(source, 'gameId')) {
      verify(gameNumber(source.gameId) === gameId, '时间线与所选对局不匹配')
      hasGameId = true
    }
  }
  for (const source of [timeline, row(timeline.info ?? {}), row(timeline.metadata ?? {})]) {
    checkGame(source)
    for (const field of ['participantIdentities', 'participants']) {
      if (!Object.hasOwn(source, field)) continue
      for (const [slot, value] of indexed(source[field])) {
        checkGame(value)
        members.checkMapping(slot, value)
      }
    }
  }
  const events: TimelineEvent[] = []
  let reported = 0
  const frames = rows(timeline.frames).map(frame => {
    if (Array.isArray(frame.events)) reported++
    checkGame(frame)
    const timestamp = timestampOf(frame.timestamp, duration)
    for (const event of rows(frame.events ?? [])) {
      checkGame(event)
      collectEvent(event, timestampOf(event.timestamp, duration), members, events)
    }
    return frameOf(frame, timestamp, members, checkGame)
  })
  const players = [...members.players.values()]
  // Stable sorts preserve the source order of transactions within a millisecond.
  for (const player of players) {
    player.skills.sort(byTime)
    player.items.sort(byTime)
  }
  verify(hasGameId || frames.some(frame => frame.players.length) ||
    events.some(event => event.killerId || event.victimId || event.assistingParticipantIds.length) ||
    players.some(player => player.skills.length || player.items.length), '时间线缺少局内参与者')
  frames.sort(byTime)
  return {
    coverage: {
      finalFrame: compareFinal(frames.at(-1), members, duration),
      eventFrames: reported === 0 ? 'missing' : reported === frames.length ? 'provided' : 'partial',
      skills: players.some(player => player.skills.length > 0),
      items: players.some(player => player.items.length > 0),
    },
    gameId, identityEvidence: hasGameId ? 'response' : 'request',
    players, events: events.sort(byTime), frames,
  }
}

const current = '/lol-summoner/v1/current-summoner'

async function safeRead(read: Read, path: string) {
  try {
    return await read(path)
  } catch (reason) {
    if (reason instanceof TimelineAccountChanged) throw new TimelineAccountChanged()
    if (reason instanceof LobbyError) throw new LobbyError(reason.issue)
    // Transport errors can contain client URLs, identifiers or response bodies.
    throw new Error('客户端未能返回本局时间线所需的数据')
  }
}

export async function loadTimeline(read: Read, selection: Selection): Promise<MatchTimeline> {
  const selected = { ...selection.match }
  const gameId = gameNumber(selected.gameId)
  const before = profile(await safeRead(read, current))
  if (!before || !matchesAccount(before, selection)) throw new TimelineAccountChanged()
  try {
    const game = await safeRead(read, '/lol-match-history/v1/games/' + gameId)
    const history = historyFor({ games: { games: [game] } }, before)
    verify(history.state === 'ready' && history.server === selection.server &&
      matchesPlatform(game, selection.server) &&
      sameMatch(history.matches[0], selected) &&
      history.matches[0].durationSec === selected.durationSec, '结算与所选对局不匹配')
    const self = rows(row(game).participantIdentities)
      .map(identity => profile(identity.player))
      .find(owner => owner?.puuid === before.puuid)
    verify(self && (!self.summoner || !before.summoner || self.summoner === before.summoner) &&
      (!self.account || !before.account || self.account === before.account))
    const timeline = await safeRead(read, '/lol-match-history/v1/game-timelines/' + gameId)
    return parseTimeline(timeline, game, before.puuid, gameId)
  } finally {
    const after = profile(await safeRead(read, current))
    if (!after || !sameProfile(before, after) || !matchesAccount(after, selection)) throw new TimelineAccountChanged()
    verify(sameMatch(selected, selection.match) && selected.durationSec === selection.match.durationSec,
      '所选对局已变化')
  }
}
