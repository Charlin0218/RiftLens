import { interruptions, matchIdentity, matchesAccount, profile, publicPlayer, type RegisterPlayer, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'
import type { PlayerDirectory } from './players.cjs'
import type { ProfileResult } from './profile.cjs'

type Player = NonNullable<ReturnType<PlayerDirectory['resolve']>>
type Failure = Exclude<ProfileResult, { state: 'ready' }>
type Row = Record<string, unknown>
type Friend = {
  playerKey: string | null
  name: string | null
  group: string | null
  availability: string | null
}
export type FriendsResult = Failure | { state: 'ready'; friends: Friend[] }
export type FriendLastGameResult = Failure | {
  state: 'ready'
  lastGame: {
    queueId: number | null
    championId: number | null
    creation: number | null
    duration: number | null
    win: boolean | null
    remake?: true
    abort?: true
    kills: number | null
    deaths: number | null
    assists: number | null
  }
}

const current = '/lol-summoner/v1/current-summoner'
const hidden = { state: 'hidden' } as const
const changed = { state: 'changed' } as const
const sentinel = /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner|redacted|placeholder|invalid|private)$/i

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function sameRegion(source: Row, server: string) {
  return [source.platformId, source.currentPlatformId, source.region].every(value =>
    value === undefined || (typeof value === 'string' && value.toUpperCase() === server))
}

function hasRegion(source: Row) {
  return source.platformId !== undefined || source.currentPlatformId !== undefined || source.region !== undefined
}

function identity(source: Row): Player | null {
  const player = profile({
    puuid: source.puuid, accountId: source.accountId ?? source.currentAccountId, summonerId: source.summonerId,
  })
  if (!player || sentinel.test(player.puuid) ||
    (source.summonerId != null && !player.summoner) ||
    ((source.accountId != null || source.currentAccountId != null) && !player.account) ||
    (source.currentAccountId != null &&
      profile({ puuid: player.puuid, accountId: source.currentAccountId })?.account !== player.account))
    return null
  return player
}

function restricted(source: Row, puuid: string): boolean {
  // Do not spread a chat object here. It also contains private notes and presence details.
  return !publicPlayer({
    puuid, nameVisibilityType: source.nameVisibilityType, isAnonymous: source.isAnonymous,
    isBot: source.isBot, bot: source.bot, isHidden: source.isHidden, privacy: source.privacy,
  }) || Boolean(source.unnamed || source.isPrivate || source.isBlocked || source.blocked ||
    source.denied || source.isDenied || source.isRestricted || source.isAnonymousPlayer ||
    source.isPublic === false || (source.privacy != null && source.privacy !== 'PUBLIC'))
}

function overlaps(source: Row, player: Player) {
  return source.puuid === player.puuid ||
    (player.summoner !== null && String(source.summonerId) === player.summoner) ||
    (player.account !== null && [source.accountId, source.currentAccountId].some(value => String(value) === player.account))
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
  console.warn('好友工具读取失败')
  return { state: 'unavailable' }
}

// LeagueAkari FriendTools uses chat.getFriends and getMatchHistory(puuid, 0, 0).
// Finish synchronously after the second account check, including any directory writes.
async function checkedRead<Result extends FriendsResult | FriendLastGameResult>(
  read: Read, selection: Selection, path: string, target: Player | null,
  finish: (raw: unknown, self: Player, server: string) => Result,
): Promise<Result | Failure> {
  const { id, server } = selection
  const hasChanged = () => selection.id !== id || selection.server !== server
  try {
    const initial = row(await read(current))
    const self = identity(initial)
    if (!self || hasChanged() || !matchesAccount(self, selection)) return changed
    if (!sameRegion(initial, server)) return { state: 'region' }
    if (target && overlaps(initial, target)) return hidden
    let raw: unknown
    let error: Failure | undefined
    try {
      raw = await read(path)
    } catch (reason) {
      error = failure(reason)
    }
    const final = row(await read(current))
    if (hasChanged() || !sameProfile(self, identity(final))) return changed
    if (!sameRegion(final, server)) return { state: 'region' }
    return error ?? finish(raw, self, server)
  } catch (reason) {
    if (hasChanged() || (reason instanceof LobbyError && reason.issue === 'missing')) return changed
    return failure(reason)
  }
}

function label(value: unknown, identifiers: Set<string>, limit: number) {
  if (typeof value !== 'string' || value.length > limit || value.trim() !== value ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*$/u.test(value) || !/\p{L}/u.test(value) ||
    /(?:puuid|summonerid|accountid|bearer|token|password|session|[a-z0-9]{24}|\d{8})/i.test(value) ||
    [...value.split(' '), ...value.split(/\D+/)].some(part => part && identifiers.has(part.toLowerCase()))) return null
  const normalized = value.toLowerCase()
  for (const id of identifiers) if (id.length >= 4 && normalized.includes(id)) return null
  return value
}

function friendsFrom(raw: unknown, self: Player, server: string, register: RegisterPlayer): FriendsResult {
  if (!Array.isArray(raw)) return { state: 'format' }
  const entries = Array.from(raw, row)
  const identifiers = new Set<string>()
  for (const value of Object.values(self)) if (value) identifiers.add(value.toLowerCase())
  for (const entry of entries) {
    for (const value of [entry.puuid, entry.accountId, entry.currentAccountId, entry.summonerId, entry.id, entry.pid]) {
      if (typeof value === 'string' || typeof value === 'number') identifiers.add(String(value).toLowerCase())
    }
  }
  const friends: Friend[] = []
  for (const [index, entry] of entries.entries()) {
    const player = identity(entry)
    if (!player || !hasRegion(entry) || !sameRegion(entry, server) || restricted(entry, player.puuid) ||
      overlaps(entry, self) || entries.some((other, position) => position !== index && overlaps(other, player))) {
      friends.push({ playerKey: null, name: null, group: null, availability: null })
      continue
    }
    const playerKey = register(player)
    if (typeof playerKey !== 'string' || !/^[\w-]{1,128}$/.test(playerKey) ||
      identifiers.has(playerKey.toLowerCase())) return { state: 'unavailable' }
    const availability = entry.availability
    friends.push({
      playerKey,
      name: label(entry.gameName || entry.name, identifiers, 16),
      group: label(entry.groupName || entry.displayGroupName, identifiers, 32),
      availability: typeof availability === 'string' && !identifiers.has(availability) &&
        /^(chat|mobile|dnd|away|offline|online|spectating)$/.test(availability) ? availability : null,
    })
  }
  return { state: 'ready', friends }
}

export function loadFriends(read: Read, selection: Selection, register: RegisterPlayer): Promise<FriendsResult> {
  return checkedRead(read, selection, '/lol-chat/v1/friends', null,
    (raw, self, server) => friendsFrom(raw, self, server, register))
}

// Additional identifiers can disprove a match but never substitute for a target PUUID.
function verifyOwner(sources: Row[], target: Player, self: Player, server: string): Player | Failure {
  let owner = target
  for (const source of sources) {
    if (!sameRegion(source, server)) return { state: 'region' }
    if ((source.puuid !== undefined && source.puuid !== owner.puuid) || restricted(source, owner.puuid) ||
      overlaps(source, self)) return hidden
    const evidence = identity({
      puuid: owner.puuid, accountId: source.accountId,
      currentAccountId: source.currentAccountId, summonerId: source.summonerId,
    })
    if (!evidence || (evidence.account && owner.account && evidence.account !== owner.account) ||
      (evidence.summoner && owner.summoner && evidence.summoner !== owner.summoner)) return hidden
    owner = {
      puuid: owner.puuid, account: owner.account ?? evidence.account, summoner: owner.summoner ?? evidence.summoner,
    }
  }
  return owner
}

function lastGameFrom(raw: unknown, target: Player, self: Player, server: string): FriendLastGameResult {
  const page = row(raw)
  const envelope = row(page.games)
  const games = envelope.games
  const owner = verifyOwner([page, envelope], target, self, server)
  if ('state' in owner) return owner
  if (!Array.isArray(games)) return { state: 'format' }
  if (!games.length) return { state: 'missing' }
  if (envelope.gameIndexBegin !== undefined && envelope.gameIndexBegin !== 0) return { state: 'invalid' }
  const game = row(games[0])
  if (!sameRegion(game, server)) return { state: 'region' }
  if (!hasRegion(page) && !hasRegion(game)) return { state: 'region' }
  if (!Array.isArray(game.participantIdentities) || !Array.isArray(game.participants))
    return { state: 'format' }
  const identities = game.participantIdentities.map(row)
  const matches = identities.filter(entry => row(entry.player).puuid === target.puuid)
  if (matches.length !== 1) return hidden
  const match = matches[0]
  const slot = count(match.participantId)
  if (!slot || identities.filter(entry => String(entry.participantId) === String(slot)).length !== 1)
    return { state: 'invalid' }
  const participants = game.participants.map(row)
  const selected = participants.filter(entry => String(entry.participantId) === String(slot))
  if (selected.length !== 1 || selected[0].participantId !== slot) return { state: 'invalid' }
  const participant = selected[0]
  const stats = row(participant.stats)
  const verified = verifyOwner([game, match, matchIdentity(row(match.player), owner), participant, row(participant.player), stats],
    owner, self, server)
  if ('state' in verified) return verified
  if ((stats.participantId !== undefined && stats.participantId !== slot) ||
    identities.some(entry => entry !== match && overlaps(row(entry.player), verified)) ||
    participants.some(entry => entry !== participant &&
      (overlaps(entry, verified) || overlaps(row(entry.player), verified) || row(entry.stats).participantId === slot)))
    return { state: 'invalid' }
  const creation = count(game.gameCreation)
  return {
    state: 'ready',
    lastGame: {
      queueId: count(game.queueId), championId: count(participant.championId) || null,
      creation: creation && creation <= 8640000000000000 ? creation : null,
      duration: count(game.gameDuration) || null,
      win: typeof stats.win === 'boolean' ? stats.win : null,
      ...interruptions(game, stats),
      kills: count(stats.kills), deaths: count(stats.deaths), assists: count(stats.assists),
    },
  }
}

export async function loadFriendLastGame(
  read: Read, selection: Selection, player: Player,
): Promise<FriendLastGameResult> {
  const target = identity({ puuid: player?.puuid, accountId: player?.account, summonerId: player?.summoner })
  if (!target || restricted(player, target.puuid)) return hidden
  if (!sameRegion(player, selection.server)) return { state: 'region' }
  const path = '/lol-match-history/v1/products/lol/' + target.puuid + '/matches?begIndex=0&endIndex=0'
  return checkedRead(read, selection, path, target, (raw, self, server) => lastGameFrom(raw, target, self, server))
}
