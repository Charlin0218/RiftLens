import { createHash } from 'node:crypto'

type Row = Record<string, unknown>
function object(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : {}
}
function rows(value: unknown) {
  return Array.isArray(value) ? value.map(object) : []
}
function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}
function id(value: unknown) {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)
    ? value
    : count(value)
      ? String(value)
      : null
}
function region(value: unknown) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(value)
    ? value.toUpperCase()
    : null
}
export function profile(value: unknown) {
  const { puuid, summonerId, accountId } = object(value)
  if (
    typeof puuid !== 'string' ||
    !/^[\w-]{1,128}$/.test(puuid) ||
    /^[-0]+$/.test(puuid)
  )
    return null
  return { puuid, summoner: id(summonerId), account: id(accountId) }
}
type Self = NonNullable<ReturnType<typeof profile>>

function isSelf(player: Row, self: Self) {
  if (player.puuid) return player.puuid === self.puuid
  const summoner = id(player.summonerId)
  if (summoner && self.summoner) return summoner === self.summoner
  const account = id(player.currentAccountId) ?? id(player.accountId)
  return !!account && account === self.account
}

function participation(players: Row[], player: Row, involvement: number) {
  const team = count(player.teamId)
  if (!team || players.length !== 10) return null
  const teammates = players.filter((row) => row.teamId === team)
  if (
    teammates.length !== 5 ||
    new Set(teammates.map((row) => count(row.participantId))).size !== 5
  )
    return null
  let total = 0
  for (const row of teammates) {
    const kills = count(object(row.stats).kills)
    if (kills === null || count(row.participantId) === null) return null
    total += kills
  }
  return total && involvement <= total ? involvement / total : null
}

function position(player: Row) {
  const { lane, role } = object(player.timeline)
  if (role === 'DUO_SUPPORT' || role === 'SUPPORT') return 'UTILITY'
  if (role === 'DUO_CARRY' || role === 'CARRY') return 'BOTTOM'
  return lane === 'TOP' ||
    lane === 'MIDDLE' ||
    lane === 'MID' ||
    lane === 'JUNGLE' ||
    lane === 'BOTTOM'
    ? lane
    : null
}

function matchFrom(game: Row, self: Self, server: string) {
  const gameId = id(game.gameId)
  const creation = count(game.gameCreation)
  const durationSec = count(game.gameDuration)
  if (
    !gameId ||
    !creation ||
    creation > 8640000000000000 ||
    !durationSec ||
    (game.platformId && region(game.platformId) !== server) ||
    /^abort|remake/i.test(String(game.endOfGameResult))
  )
    return null
  const identities = rows(game.participantIdentities)
  const own = identities.filter((row) => isSelf(object(row.player), self))
  if (
    own.length !== 1 ||
    count(own[0].participantId) === null ||
    identities.filter((row) => row.participantId === own[0].participantId)
      .length !== 1
  )
    return null
  const players = rows(game.participants)
  const matches = players.filter(
    (row) => row.participantId === own[0].participantId,
  )
  if (matches.length !== 1) return null
  const player = matches[0]
  const championId = count(player.championId)
  const stats = object(player.stats)
  const kills = count(stats.kills)
  const deaths = count(stats.deaths)
  const assists = count(stats.assists)
  if (
    !championId ||
    kills === null ||
    deaths === null ||
    assists === null ||
    typeof stats.win !== 'boolean' ||
    stats.gameEndedInEarlySurrender ||
    (stats.teamEarlySurrendered && stats.win)
  )
    return null
  const minions = count(stats.totalMinionsKilled)
  const monsters = count(stats.neutralMinionsKilled)
  return {
    gameId,
    creation,
    durationSec,
    queueId: count(game.queueId),
    championId,
    win: stats.win,
    kills,
    deaths,
    assists,
    position: position(player),
    cs:
      minions === null || monsters === null ? null : count(minions + monsters),
    killParticipation: participation(players, player, kills + assists),
    level: count(stats.champLevel),
    goldEarned: count(stats.goldEarned),
    damageDealt: count(stats.totalDamageDealtToChampions),
    damageTaken: count(stats.totalDamageTaken),
    damageToTowers: count(stats.damageDealtToTurrets),
    visionScore: count(stats.visionScore),
  }
}

export function historyFor(raw: unknown, self: Self) {
  const history = object(raw)
  const games = object(history.games).games
  if (!Array.isArray(games)) return { state: 'format' } as const
  if (!games.length) return { state: 'empty' } as const
  const servers = new Set(
    rows(games)
      .map((row) => region(row.platformId))
      .filter(Boolean),
  )
  const server =
    region(history.platformId) ?? (servers.size === 1 ? [...servers][0] : null)
  if (!server) return { state: 'region' } as const
  const seen = new Set<string>()
  const valid = []
  for (const game of games) {
    const match = matchFrom(object(game), self, server)
    if (match && !seen.has(match.gameId)) {
      valid.push(match)
      seen.add(match.gameId)
    }
  }
  if (!valid.length) return { state: 'invalid' } as const
  const matches = valid
    .sort((left, right) => right.creation - left.creation)
    .slice(0, 20)
  const digest = createHash('sha256')
    .update(JSON.stringify([server, self.puuid]))
    .digest('hex')
  return {
    state: 'ready' as const,
    server,
    id: digest,
    matches,
    skipped: games.length - valid.length,
  }
}

export function addParticipation(
  result: Extract<ReturnType<typeof historyFor>, { state: 'ready' }>,
  raw: unknown,
  self: Self,
) {
  const latest = result.matches[0]
  const detail = matchFrom(object(raw), self, result.server)
  if (
    detail &&
    detail.gameId === latest.gameId &&
    detail.championId === latest.championId &&
    detail.kills === latest.kills &&
    detail.assists === latest.assists &&
    detail.deaths === latest.deaths &&
    detail.win === latest.win &&
    detail.killParticipation !== null
  ) {
    latest.killParticipation = detail.killParticipation
  }
}
