import {
  matchesAccount,
  profile,
  publicPlayer,
  type RegisterPlayer,
  type Selection,
} from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

type Player = NonNullable<ReturnType<typeof profile>>
type Row = Record<string, unknown>
type Failure = {
  state: 'changed' | 'region' | 'hidden' | 'invalid' | 'format' | 'missing'
    | 'unsupported' | 'denied' | 'limited' | 'timeout' | 'unavailable'
}
type Rank = {
  tier: string | null
  division: string | null
  lp: number | null
  wins: number | null
  losses: number | null
}
type Mastery = { championId: number; level: number | null; points: number }
export type ProfileResult = Failure | {
  state: 'ready'
  name: string | null
  level: number | null
  iconId: number | null
  solo: Rank | null
  flex: Rank | null
  mastery: Mastery[] | null
}
export type FindPlayerResult = Failure | {
  state: 'ready'
  playerKey: string
  name: string
}

const current = '/lol-summoner/v1/current-summoner'

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Row
    : {}
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}

function failure(reason: unknown): Failure {
  if (reason instanceof LobbyError) {
    switch (reason.issue) {
      case 'badRequest': return { state: 'unsupported' }
      case 'denied':
      case 'limited':
      case 'missing':
      case 'timeout': return { state: reason.issue }
    }
  }
  // Client errors can include the request URL, credentials and full response.
  console.warn('玩家资料请求失败')
  return { state: 'unavailable' }
}

// SummonerInfo normally has no platform field. Use only the selected local
// connection and reject conflicting platform evidence whenever supplied.
function sameRegion(source: Row, server: string) {
  return [source.platformId, source.currentPlatformId, source.region].every(
    value => value === undefined ||
      (typeof value === 'string' && value.toUpperCase() === server),
  )
}

function identity(source: Row) {
  const player = profile(source)
  const sentinel = /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner)$/i
  if (!player || sentinel.test(player.puuid) ||
    (source.accountId != null && !player.account) ||
    (source.summonerId != null && !player.summoner)) return null
  return player
}

async function withAccount<Result>(
  read: Read,
  selection: Selection,
  query: (self: Player) => Promise<Result>,
): Promise<Result | Failure> {
  const { server, id } = selection
  try {
    const initial = row(await read(current))
    const before = identity(initial)
    if (!before || !matchesAccount(before, selection) ||
      selection.id !== id || selection.server !== server) return { state: 'changed' }
    if (!sameRegion(initial, server)) return { state: 'region' }
    const result = await query(before).catch(failure)
    const final = row(await read(current))
    if (selection.id !== id || selection.server !== server ||
      !sameProfile(before, identity(final))) return { state: 'changed' }
    return sameRegion(final, server) ? result : { state: 'region' }
  } catch (reason) {
    if (reason instanceof LobbyError && reason.issue === 'missing') return { state: 'changed' }
    return failure(reason)
  }
}

function conflict(left: Player, right: Player) {
  for (const key of ['account', 'summoner'] as const) {
    if (left[key] && right[key] &&
      (left[key] === right[key]) !== (left.puuid === right.puuid)) return true
  }
  return false
}

function access(source: Row, player: Player, server: string): Failure | null {
  if (!sameRegion(source, server)) return { state: 'region' }
  const bound = { puuid: player.puuid, ...source }
  const owner = identity(bound)
  if (!owner || owner.puuid !== player.puuid || conflict(owner, player) ||
    !publicPlayer(bound) || source.unnamed ||
    (source.privacy != null && source.privacy !== 'PUBLIC')) return { state: 'hidden' }
  return null
}

function publicName(source: Row, player: Player, self: Player) {
  const name = source.gameName
  if (typeof name !== 'string' || !/^[\p{L}\p{M}\p{N} ]{1,16}$/u.test(name) ||
    !name.trim() || name.trim() !== name ||
    [player, self].some(owner => Object.values(owner).includes(name))) return null
  return name
}

function rankedAccess(stats: Row, player: Player, server: string) {
  const queues = Array.isArray(stats.queues) ? stats.queues : []
  for (const entry of [stats, ...queues, ...Object.values(row(stats.queueMap))]) {
    const blocked = access(row(entry), player, server)
    if (blocked) return blocked
  }
  return null
}

function rank(stats: Row, queue: string): Rank | null {
  const mapped = row(row(stats.queueMap)[queue])
  const matches = Array.isArray(stats.queues)
    ? stats.queues.map(row).filter(entry => entry.queueType === queue)
    : []
  if (matches.length > 1) return null
  const entry = matches[0] ?? mapped
  if (entry.queueType != null && entry.queueType !== queue) return null
  const { tier, division } = entry
  const result = {
    tier: typeof tier === 'string' &&
      /^(IRON|BRONZE|SILVER|GOLD|PLATINUM|EMERALD|DIAMOND|MASTER|GRANDMASTER|CHALLENGER|UNRANKED)$/.test(tier)
      ? tier : null,
    division: typeof division === 'string' && /^(I|II|III|IV)$/.test(division) ? division : null,
    lp: count(entry.leaguePoints),
    wins: count(entry.wins),
    losses: count(entry.losses),
  }
  return Object.values(result).some(value => value !== null) ? result : null
}

function topMastery(entries: Row[]) {
  const records: Mastery[] = []
  for (const entry of entries) {
    const championId = count(entry.championId)
    const points = count(entry.championPoints)
    if (championId && points !== null)
      records.push({ championId, level: count(entry.championLevel), points })
  }
  if (entries.length && !records.length) return null
  return records.sort((left, right) => right.points - left.points).slice(0, 3)
}

async function optional(read: Read, path: string) {
  try {
    return await read(path)
  } catch (reason) {
    if (reason instanceof LobbyError &&
      (reason.issue === 'missing' || reason.issue === 'badRequest')) return null
    throw reason
  }
}

export async function loadProfile(
  read: Read,
  selection: Selection,
  player: Player,
): Promise<ProfileResult> {
  const { server } = selection
  const target = identity({ puuid: player?.puuid, accountId: player?.account, summonerId: player?.summoner })
  if (!target) return { state: 'hidden' }
  const restricted = access(player, target, server)
  if (restricted) return restricted
  const { puuid } = target
  return withAccount<ProfileResult>(read, selection, async self => {
    if (conflict(target, self)) return { state: 'hidden' }
    const raw = await read('/lol-summoner/v2/summoners/puuid/' + puuid)
    if (raw == null) return { state: 'missing' }
    const source = row(raw)
    const detail = identity(source)
    if (!detail) return { state: 'hidden' }
    const blocked = access(source, target, server)
    if (blocked) return blocked
    // Keep the directory's evidence when a partial response omits numeric IDs.
    const owner = {
      puuid,
      account: detail.account ?? target.account,
      summoner: detail.summoner ?? target.summoner,
    }
    if (conflict(owner, self)) return { state: 'hidden' }

    const stats = row(await optional(read, '/lol-ranked/v1/ranked-stats/' + puuid))
    const rankedFailure = rankedAccess(stats, owner, server)
    if (rankedFailure) return rankedFailure
    const records = await optional(read, '/lol-champion-mastery/v1/' + puuid + '/champion-mastery')
    const entries = Array.isArray(records) ? records.map(row) : null
    for (const entry of entries ?? [row(records)]) {
      const masteryFailure = access(entry, owner, server)
      if (masteryFailure) return masteryFailure
    }
    return {
      state: 'ready',
      name: publicName(source, owner, self),
      level: count(source.summonerLevel),
      iconId: count(source.profileIconId),
      solo: rank(stats, 'RANKED_SOLO_5x5'),
      flex: rank(stats, 'RANKED_FLEX_SR'),
      mastery: entries ? topMastery(entries) : null,
    }
  })
}

export async function findPlayer(
  read: Read,
  selection: Selection,
  riotId: string,
  register: RegisterPlayer,
  lookup?: (gameName: string, tagLine: string) => Promise<unknown>,
): Promise<FindPlayerResult> {
  if (typeof lookup !== 'function') return { state: 'unsupported' }
  const parts = typeof riotId === 'string'
    ? /^([\p{L}\p{M}\p{N} ]{1,16})#([\p{L}\p{N}]{1,5})$/u.exec(riotId)
    : null
  if (!parts || parts[1].trim() !== parts[1]) return { state: 'invalid' }
  const [, gameName, tagLine] = parts
  const { server } = selection
  const result = await withAccount(read, selection, async self => {
    const raw = await lookup(gameName, tagLine)
    if (!Array.isArray(raw)) return { state: 'format' } as const
    const aliases = raw.map(row)
    const matches = aliases.filter(entry => entry.gameName === gameName && entry.tagLine === tagLine)
    if (!matches.length) return { state: 'missing' } as const
    if (matches.length !== 1) return { state: 'invalid' } as const
    const source = matches[0]
    const player = identity(source)
    if (!player || conflict(player, self) || !publicName(source, player, self))
      return { state: 'hidden' } as const
    if (aliases.some(entry => entry !== source && entry.puuid === player.puuid))
      return { state: 'invalid' } as const
    return access(source, player, server) ?? { state: 'ready' as const, player, self }
  })
  if (result.state !== 'ready') return result
  try {
    const playerKey = register(result.player)
    if (!playerKey || [result.player, result.self].some(owner => Object.values(owner).includes(playerKey)))
      return { state: 'unavailable' }
    return { state: 'ready', playerKey, name: gameName }
  } catch (reason) {
    return failure(reason)
  }
}
