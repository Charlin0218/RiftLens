import { createHash } from 'node:crypto'

import { objectives, playerDetails } from './boxscore.cjs'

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
export function matchesPlatform(value: unknown, server: string) {
  const source = object(value)
  return [source.platformId, source.currentPlatformId].every(
    (platform) => platform == null || region(platform) === server,
  )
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
export type RegisterPlayer = (player: Self) => string

// HN10 publishes both account numbers as zero on match participants.
// This exception applies only to the exact participant with a verified summoner ID.
export function matchIdentity(source: Row, target: Self): Row {
  if (
    source.accountId === 0 &&
    source.currentAccountId === 0 &&
    source.puuid === target.puuid &&
    target.summoner !== null &&
    id(source.summonerId) === target.summoner
  )
    return { ...source, accountId: undefined, currentAccountId: undefined }
  return source
}

function isHidden(player: Row, server?: string) {
  return Boolean(
    (player.nameVisibilityType != null &&
      player.nameVisibilityType !== 'VISIBLE') ||
    (server &&
      (!matchesPlatform(player, server) ||
        (player.region != null && region(player.region) !== server))) ||
    player.isPrivate ||
    player.isPublic === false ||
    player.isAnonymousPlayer ||
    player.denied ||
    player.isDenied ||
    player.isRestricted ||
    player.blocked ||
    player.isBlocked ||
    player.unnamed ||
    player.isAnonymous ||
    player.isBot ||
    player.bot ||
    player.isHidden ||
    (player.privacy != null &&
      String(player.privacy).toUpperCase() !== 'PUBLIC'),
  )
}

export function publicPlayer(player: Row, server?: string) {
  if (isHidden(player, server)) return null
  const identity = profile(player)
  if (
    !identity ||
    /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner|redacted|placeholder|invalid|private)$/i.test(
      identity.puuid,
    )
  )
    return null
  const current = id(player.currentAccountId)
  if (current && identity.account && current !== identity.account) return null
  return { ...identity, account: identity.account ?? current }
}

// Reject conflicting participant evidence before it can enrich a reusable directory entry.
export function rosterIdentity(
  player: Row,
  roster: Row[],
  self: Self,
  server?: string,
) {
  const identity = publicPlayer(player, server)
  if (
    !identity ||
    roster.filter((other) => other.puuid === identity.puuid).length !== 1
  )
    return null
  if (identity.puuid === self.puuid) {
    if (
      (identity.summoner &&
        self.summoner &&
        identity.summoner !== self.summoner) ||
      (identity.account && self.account && identity.account !== self.account)
    )
      return null
    return identity
  }
  if (
    (identity.summoner && identity.summoner === self.summoner) ||
    (identity.account && identity.account === self.account)
  )
    return null
  const clash = roster.some(
    (other) =>
      other !== player &&
      ((identity.summoner && identity.summoner === id(other.summonerId)) ||
        (identity.account &&
          (identity.account === id(other.accountId) ||
            identity.account === id(other.currentAccountId)))),
  )
  return clash ? null : identity
}

function isSelf(player: Row, self: Self) {
  if (player.puuid) return player.puuid === self.puuid
  const summoner = id(player.summonerId)
  if (summoner && self.summoner) return summoner === self.summoner
  const account = id(player.currentAccountId) ?? id(player.accountId)
  return !!account && account === self.account
}

function participation(players: Row[], player: Row, involvement: number) {
  const team = count(player.teamId)
  if (
    !team ||
    players.length !== 10 ||
    players.filter((row) => row.teamId === 100).length !== 5 ||
    players.filter((row) => row.teamId === 200).length !== 5 ||
    new Set(players.map((row) => count(row.participantId))).size !== 10 ||
    players.some((row) => !count(row.participantId))
  )
    return null
  const teammates = players.filter((row) => row.teamId === team)
  let total = 0
  for (const row of teammates) {
    const kills = count(object(row.stats).kills)
    if (kills === null) return null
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

function loadout(player: Row, stats: Row) {
  const items = Array.from({ length: 7 }, (_, slot) =>
    count(stats['item' + slot]),
  )
  const spell1Id = count(player.spell1Id)
  const spell2Id = count(player.spell2Id)
  const keystoneId = count(stats.perk0)
  const secondaryStyleId = count(stats.perkSubStyle)
  if (
    items.every((item) => item === null) &&
    !spell1Id &&
    !spell2Id &&
    !keystoneId &&
    !secondaryStyleId
  )
    return {}
  return {
    loadout: { items, spell1Id, spell2Id, keystoneId, secondaryStyleId },
  }
}

// An interrupted game still has useful player statistics. The client's win
// flag alone is not a result for these rows, even when it is true.
export function interruptions(
  game: Row,
  stats: Row,
): { abort?: true; remake?: true } {
  const end =
    typeof game.endOfGameResult === 'string' ? game.endOfGameResult : ''
  if (/^abort/i.test(end)) return { abort: true }
  if (/remake/i.test(end) || stats.gameEndedInEarlySurrender === true)
    return { remake: true }
  return {}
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
    (game.platformId && region(game.platformId) !== server)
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
  const flags = interruptions(game, stats)
  const kills = count(stats.kills)
  const deaths = count(stats.deaths)
  const assists = count(stats.assists)
  if (
    !championId ||
    kills === null ||
    deaths === null ||
    assists === null ||
    typeof stats.win !== 'boolean' ||
    (stats.gameEndedInEarlySurrender != null &&
      typeof stats.gameEndedInEarlySurrender !== 'boolean') ||
    (!flags.remake && !flags.abort && stats.teamEarlySurrendered && stats.win)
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
    ...flags,
    kills,
    deaths,
    assists,
    position: position(player),
    cs:
      minions === null || monsters === null ? null : count(minions + monsters),
    killParticipation: isArena(game)
      ? null
      : participation(players, player, kills + assists),
    level: count(stats.champLevel),
    goldEarned: count(stats.goldEarned),
    damageDealt: count(stats.totalDamageDealtToChampions),
    damageTaken: count(stats.totalDamageTaken),
    damageToTowers: count(stats.damageDealtToTurrets),
    visionScore: count(stats.visionScore),
    ...loadout(player, stats),
  }
}

function accountDigest(server: string, puuid: string) {
  return createHash('sha256')
    .update(JSON.stringify([server, puuid]))
    .digest('hex')
}

// Keep the list's slot and mode evidence local to the selected match. It must
// neither enter the personal library nor be reconstructible from renderer data.
type MatchStamp = { gameId: string; creation: number }
type SoloSummary = { slot: number; team: number; mode?: string }
const soloSummaries = new WeakMap<MatchStamp, SoloSummary>()
const lobbyMatches = new WeakSet<MatchStamp>()

function matchesSoloTeam(game: Row, team: number, win: unknown) {
  // A list row can omit the settlement. The detail caller requires it.
  if (game.teams === undefined) return true
  if (!Array.isArray(game.teams) || game.teams.length > 1) return false
  if (!game.teams.length) return true
  const result = object(game.teams[0])
  return (
    result.teamId === team &&
    (result.gameId === undefined || id(result.gameId) === id(game.gameId)) &&
    (result.win === undefined || result.win === (win ? 'Win' : 'Fail'))
  )
}

function soloSummary(
  game: Row,
  self: Self,
  server: string,
): SoloSummary | null {
  if (
    game.queueId !== 0 ||
    (game.gameType !== undefined && game.gameType !== 'CUSTOM_GAME') ||
    (game.isCustomGame !== undefined && game.isCustomGame !== true) ||
    (game.gameMode !== undefined &&
      game.gameMode !== 'CLASSIC' &&
      game.gameMode !== 'ARAM' &&
      game.gameMode !== 'PRACTICETOOL') ||
    region(game.platformId) !== server ||
    !matchesPlatform(game, server) ||
    !Array.isArray(game.participants) ||
    game.participants.length !== 1 ||
    !Array.isArray(game.participantIdentities) ||
    game.participantIdentities.length !== 1
  )
    return null
  const participant = object(game.participants[0])
  const identity = object(game.participantIdentities[0])
  const player = matchIdentity(object(identity.player), self)
  const slot = count(participant.participantId)
  const team = participant.teamId
  const stats = object(participant.stats)
  if (
    !slot ||
    identity.participantId !== slot ||
    (team !== 100 && team !== 200) ||
    !matchesSoloTeam(game, team, stats.win) ||
    (stats.playerSubteamId != null && stats.playerSubteamId !== 0) ||
    rosterIdentity(player, [player], self, server)?.puuid !== self.puuid
  )
    return null
  for (const entry of [
    identity,
    player,
    participant,
    object(participant.player),
    stats,
    object(participant.timeline),
  ]) {
    if (
      isHidden(entry, server) ||
      (entry.gameId !== undefined && id(entry.gameId) !== id(game.gameId)) ||
      (entry.participantId !== undefined && entry.participantId !== slot) ||
      (entry.teamId !== undefined && entry.teamId !== team) ||
      (entry.championId !== undefined &&
        entry.championId !== participant.championId) ||
      (entry.puuid !== undefined && entry.puuid !== self.puuid) ||
      (entry.summonerId !== undefined &&
        (!self.summoner || id(entry.summonerId) !== self.summoner)) ||
      [entry.accountId, entry.currentAccountId].some(
        (value) =>
          value !== undefined && (!self.account || id(value) !== self.account),
      )
    )
      return null
  }
  return { slot, team, mode: game.gameMode }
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
  const seen = new Map<string, MatchStamp | null>()
  const valid = []
  for (const game of games) {
    const entry = object(game)
    const gameId = id(entry.gameId)
    if (!gameId) continue
    const previous = seen.get(gameId)
    if (previous) {
      soloSummaries.delete(previous)
      continue
    }
    const match = matchFrom(entry, self, server)
    seen.set(gameId, match)
    if (!match) continue
    valid.push(match)
    const summary = previous === undefined && soloSummary(entry, self, server)
    if (summary) soloSummaries.set(match, summary)
  }
  if (!valid.length) return { state: 'invalid' } as const
  const matches = valid
    .sort((left, right) => right.creation - left.creation)
    .slice(0, 20)
  const digest = accountDigest(server, self.puuid)
  return {
    state: 'ready' as const,
    server,
    id: digest,
    matches,
    skipped: games.length - valid.length,
  }
}

type History = Extract<ReturnType<typeof historyFor>, { state: 'ready' }>
export type Selection = Pick<History, 'id' | 'server'> & {
  match: History['matches'][number]
}

export function matchesAccount(
  self: Self,
  selection: Pick<Selection, 'id' | 'server'>,
) {
  return accountDigest(selection.server, self.puuid) === selection.id
}

export function sameMatch(left: Selection['match'], right: Selection['match']) {
  // Only compare list evidence on refresh. Replay and timeline readers also
  // call historyFor on a detail, which may legitimately add a second team.
  const before = soloSummaries.get(left)
  const after = soloSummaries.get(right)
  if (
    lobbyMatches.has(left) &&
    lobbyMatches.has(right) &&
    (before?.slot !== after?.slot ||
      before?.team !== after?.team ||
      before?.mode !== after?.mode)
  )
    return false
  return (
    left.gameId === right.gameId &&
    left.creation === right.creation &&
    left.durationSec === right.durationSec &&
    left.championId === right.championId &&
    left.win === right.win &&
    left.remake === right.remake &&
    left.abort === right.abort &&
    left.kills === right.kills &&
    left.deaths === right.deaths &&
    left.assists === right.assists &&
    (left.queueId === null ||
      right.queueId === null ||
      left.queueId === right.queueId)
  )
}

export function displayName(player: Row) {
  for (const value of [
    player.gameName,
    player.riotIdGameName,
    player.summonerName,
  ]) {
    if (
      typeof value === 'string' &&
      value.trim() &&
      value.length <= 80 &&
      value !== player.puuid
    )
      return value.trim()
  }
  return null
}

function isArena(game: Row) {
  return (
    game.gameMode === 'CHERRY' ||
    game.queueId === 1700 ||
    game.queueId === 1710 ||
    game.queueId === 1750
  )
}

// Only keep the game and its restricted participant slots in this connection.
// Missing a field (or the whole participant) on a later page is not permission.
export class MatchRestrictions {
  private readonly hidden = new Map<string, Set<number>>()

  private key(server: string, match: MatchStamp) {
    return server + ':' + match.gameId + ':' + match.creation
  }
  clear() {
    this.hidden.clear()
  }
  observe(game: Row, server: string, match: MatchStamp) {
    const identities = rows(game.participantIdentities)
    const players = rows(game.participants)
    if (identities.length > 24 || players.length > 24) return
    const key = this.key(server, match)
    for (const row of identities) {
      const slot = count(row.participantId)
      if (
        !slot ||
        !isHidden(object(row.player), server) ||
        identities.filter((other) => other.participantId === slot).length !==
          1 ||
        players.filter((other) => other.participantId === slot).length !== 1
      )
        continue
      const blocked = this.hidden.get(key) ?? new Set<number>()
      blocked.add(slot)
      this.hidden.set(key, blocked)
    }
  }
  blocks(server: string, match: MatchStamp, slot: number) {
    return this.hidden.get(this.key(server, match))?.has(slot) ?? false
  }
  visible(server: string, board: NonNullable<ReturnType<typeof scoreboard>>) {
    const hidden = this.hidden.get(this.key(server, board))
    if (!hidden) return board
    return {
      ...board,
      hasVerifiedRoster: false,
      members: board.members.map((member) =>
        !member.detail || hidden.has(member.detail.participantId)
          ? { ...member, name: null, playerKey: undefined }
          : member,
      ),
    }
  }
}

export function scoreboard(
  raw: unknown,
  self: Self,
  selection: Selection,
  register?: RegisterPlayer,
  restrictions?: MatchRestrictions,
  source?: 'getGame',
) {
  const game = object(raw)
  const selected = selection.match
  const owned = matchFrom(game, self, selection.server)
  if (
    !matchesAccount(self, selection) ||
    !owned ||
    region(game.platformId) !== selection.server ||
    !sameMatch(owned, selected)
  )
    return null
  restrictions?.observe(game, selection.server, owned)
  const players = rows(game.participants)
  if (!players.length || players.length > 24) return null
  const isSolo = players.length === 1
  const isCustom =
    game.gameType === 'CUSTOM_GAME' || game.gameMode === 'PRACTICETOOL'
  const hasOneTeam = Array.isArray(game.teams) && game.teams.length === 1
  if (
    source === 'getGame' &&
    isCustom &&
    hasOneTeam &&
    !isSolo &&
    !isArena(game)
  )
    return null
  if (isSolo) {
    // Both endpoints return Game. Only the signed-in owner's getGame caller
    // can establish provenance; fields on a raw list entry never do.
    const summary = soloSummaries.get(selected)
    if (source !== 'getGame' || !summary || !isCustom || !hasOneTeam)
      return null
    const detail = soloSummary(game, self, selection.server)
    if (
      !detail ||
      detail.slot !== summary.slot ||
      detail.team !== summary.team ||
      (summary.mode && detail.mode && summary.mode !== detail.mode)
    )
      return null
  }
  const identities = new Map<number, Row>()
  for (const identity of rows(game.participantIdentities)) {
    const slot = count(identity.participantId)
    if (slot === null || identities.has(slot)) return null
    identities.set(slot, object(identity.player))
  }
  const roster = [...identities.values()]
  const slots = new Set<number>()
  const arena = isArena(game)
  const verifiedPlayers = new Set<string>()
  const winners = new Set<number>()
  const losers = new Set<number>()
  const members = []
  for (const participant of players) {
    const slot = count(participant.participantId)
    const stats = object(participant.stats)
    const team = count(arena ? stats.playerSubteamId : participant.teamId)
    if (slot === null || slots.has(slot) || !team) return null
    slots.add(slot)
    const identity = identities.get(slot) ?? {}
    const restricted = restrictions?.blocks(selection.server, owned, slot)
    const verified = restricted
      ? null
      : rosterIdentity(identity, roster, self, selection.server)
    if (
      slot > 0 &&
      verified &&
      count(participant.championId) &&
      typeof stats.win === 'boolean'
    ) {
      verifiedPlayers.add(verified.puuid)
      if (stats.win) winners.add(team)
      else losers.add(team)
    }
    const minions = count(stats.totalMinionsKilled)
    const monsters = count(stats.neutralMinionsKilled)
    members.push({
      ...playerDetails(slot, position(participant), stats),
      team,
      isSelf: identity.puuid === self.puuid,
      placement: arena ? count(stats.subteamPlacement) || null : null,
      name:
        restricted ||
        isHidden(identity, selection.server) ||
        (identity.puuid && !verified)
          ? null
          : displayName(identity),
      ...(verified && register ? { playerKey: register(verified) } : {}),
      championId: count(participant.championId),
      level: count(stats.champLevel),
      kills: count(stats.kills),
      deaths: count(stats.deaths),
      assists: count(stats.assists),
      cs:
        minions === null || monsters === null
          ? null
          : count(minions + monsters),
      damage: count(stats.totalDamageDealtToChampions),
      damageTaken: count(stats.totalDamageTaken),
      gold: count(stats.goldEarned),
      vision: count(stats.visionScore),
      ...loadout(participant, stats),
    })
  }
  if (members.filter((member) => member.isSelf).length !== 1) return null
  const teams = new Set(members.map((member) => member.team))
  if (!isSolo && (teams.size < 2 || (!arena && teams.size !== 2))) return null
  const hasVerifiedRoster =
    !owned.remake &&
    !owned.abort &&
    !arena &&
    players.length === 10 &&
    identities.size === 10 &&
    verifiedPlayers.size === 10 &&
    winners.size === 1 &&
    losers.size === 1 &&
    members.filter((member) => member.team === 100).length === 5 &&
    members.filter((member) => member.team === 200).length === 5
  return {
    gameId: owned.gameId,
    creation: owned.creation,
    arena,
    members,
    hasVerifiedRoster,
    ...objectives(arena ? [] : rows(game.teams), teams),
  }
}

// A history page sometimes already includes both teams. Keep these snapshots
// separate from personal records so neither names nor rosters reach the library.
export function historyBoards(
  raw: unknown,
  self: Self,
  history: History,
  register?: RegisterPlayer,
  restrictions?: MatchRestrictions,
) {
  const boards: Record<string, NonNullable<ReturnType<typeof scoreboard>>> = {}
  const matches = new Map(history.matches.map((match) => [match.gameId, match]))
  for (const match of history.matches) lobbyMatches.add(match)
  for (const game of rows(object(object(raw).games).games)) {
    const match = matches.get(String(game.gameId))
    if (!match) continue
    if (
      restrictions &&
      matchesAccount(self, history) &&
      matchesPlatform(game, history.server)
    ) {
      const verified = matchFrom(game, self, history.server)
      if (verified && sameMatch(verified, match))
        restrictions.observe(game, history.server, verified)
    }
    // A partial list can contain players on both sides. It must not prevent
    // preloading the complete game. Arena sizes vary.
    if (
      !Array.isArray(game.participants) ||
      game.participants.length !== 10 ||
      isArena(game)
    )
      continue
    const slots = new Set(
      rows(game.participantIdentities).map((row) => count(row.participantId)),
    )
    if (
      slots.size !== 10 ||
      slots.has(null) ||
      rows(game.participants).some(
        (row) => !slots.has(count(row.participantId)),
      )
    )
      continue
    if (boards[match.gameId]) continue
    const board = scoreboard(
      game,
      self,
      {
        match,
        server: history.server,
        id: history.id,
      },
      register,
      restrictions,
    )
    if (
      board &&
      board.members.filter((row) => row.team === 100).length === 5 &&
      board.members.filter((row) => row.team === 200).length === 5
    )
      boards[match.gameId] = board
  }
  return boards
}
