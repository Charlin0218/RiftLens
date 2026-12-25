import { historyFor, matchIdentity, matchesAccount, profile, sameMatch, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

// Read-only League Client shapes from LeagueAkari (MIT, Hanxven). See UPSTREAM.md.
type Row = Record<string, unknown>
type Player = NonNullable<ReturnType<typeof profile>>
type Failure = {
  state: 'changed' | 'region' | 'invalid' | 'missing' | 'unsupported'
    | 'denied' | 'limited' | 'timeout' | 'unavailable'
}
type ReplayStatus = 'checking' | 'found' | 'download' | 'downloading' | 'watch' | 'incompatible'
export type ReplayResult = Failure | {
  state: 'ready'
  status: ReplayStatus | 'playing'
  gameVersion: string | null
  clientVersion: string | null
  downloadProgress: number | null
  watchProgress: number | null
  canDownload: boolean
  canWatch: boolean
}
type Item = { name: string; category: string; count: number; actionable: boolean | null }
export type InventoryResult = Failure | {
  state: 'ready'
  items: Item[]
  rewards: { grants: number | null; missions: number | null }
}
export type BackgroundsResult = Failure | {
  state: 'ready'
  skins: { skinId: number; championId: number; name: string }[]
}

const current = '/lol-summoner/v1/current-summoner'

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function failure(reason: unknown): Failure {
  if (reason instanceof LobbyError) {
    switch (reason.issue) {
      case 'badRequest': return { state: 'unsupported' }
      case 'denied':
      case 'limited':
      case 'timeout':
      case 'missing': return { state: reason.issue }
    }
  }
  // Transport errors may contain credentials and response bodies.
  console.warn('客户端工具数据读取失败')
  return { state: 'unavailable' }
}

async function optional(read: Read, path: string) {
  try {
    return await read(path)
  } catch (reason) {
    if (reason instanceof LobbyError &&
      (reason.issue === 'badRequest' || reason.issue === 'missing')) return null
    throw reason
  }
}

function sameRegion(source: Row, server: string) {
  return [source.platformId, source.currentPlatformId, source.region].every(value =>
    value === undefined || (typeof value === 'string' && value.toUpperCase() === server))
}

function identifier(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) ? value : null
}

function conflict(source: Row, self: Player, server: string): Failure | null {
  if (!sameRegion(source, server)) return { state: 'region' }
  if ((source.puuid !== undefined && source.puuid !== self.puuid) ||
    (source.summonerId !== undefined && (!self.summoner || identifier(source.summonerId) !== self.summoner)) ||
    [source.accountId, source.currentAccountId].some(value =>
      value !== undefined && (!self.account || identifier(value) !== self.account))) return { state: 'invalid' }
  return null
}

async function withAccount<Result>(
  read: Read, selection: Selection, query: (self: Player) => Promise<Result>,
): Promise<Result | Failure> {
  const { id, server } = selection
  const selected = { ...selection.match }
  function hasChanged() {
    return selection.id !== id || selection.server !== server ||
      !sameMatch(selected, selection.match) || selected.durationSec !== selection.match.durationSec
  }
  try {
    const initial = row(await read(current))
    const self = profile(initial)
    if (!self || !matchesAccount(self, selection) || hasChanged() ||
      /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner)$/i.test(self.puuid))
      return { state: 'changed' }
    if (!sameRegion(initial, server)) return { state: 'region' }
    if (conflict(initial, self, server)) return { state: 'changed' }
    const result = await query(self).catch(failure)
    const final = row(await read(current))
    if (hasChanged() || !sameProfile(self, profile(final))) return { state: 'changed' }
    return conflict(final, self, server) ?? result
  } catch (reason) {
    if (reason instanceof LobbyError && reason.issue === 'missing') return { state: 'changed' }
    return failure(reason)
  }
}

type BackgroundState = Failure | { state: 'ready'; skinId: number }
async function readSkin(read: Read, selection: Selection, self: Player): Promise<BackgroundState> {
  const currentProfile = row(await read(current + '/summoner-profile'))
  const blocked = conflict(currentProfile, self, selection.server)
  if (blocked) return blocked
  const skinId = currentProfile.backgroundSkinId
  return typeof skinId === 'number' && Number.isSafeInteger(skinId) && skinId >= 0
    ? { state: 'ready', skinId } : { state: 'unsupported' }
}

export async function currentBackground(read: Read, selection: Selection) {
  return withAccount(read, selection, self => readSkin(read, selection, self))
}

// Resolve the background again after the final account check. The caller must
// also respect profile events, since the client offers no conditional update.
export async function confirmBackground(read: Read, selection: Selection) {
  const checked = await withAccount(read, selection, async self => {
    const snapshot = await readSkin(read, selection, self)
    return snapshot.state === 'ready' ? { ...snapshot, self } : snapshot
  })
  if (checked.state !== 'ready') return checked
  try {
    const latest = await readSkin(read, selection, checked.self)
    if (latest.state === 'ready' && latest.skinId !== checked.skinId)
      return { state: 'stale' } as const
    return latest
  } catch (reason) {
    return failure(reason)
  }
}

type IndexPlan = {
  state: 'ready'
  command: Extract<import('./client-commands.cjs').ToolCommand, { kind: 'prepareReplay' }>
}

// Prepare metadata only on an explicit request, for a known compatible game with no index.
export async function replayIndexPlan(read: Read, selection: Selection) {
  const { match, server } = selection
  const gameId = identifier(match.gameId)
  if (!gameId || gameId !== match.gameId || BigInt(gameId) > 18446744073709551615n)
    return { state: 'invalid' } as const
  return withAccount<IndexPlan | Failure>(read, selection, async self => {
    const game = row(await read('/lol-match-history/v1/games/' + gameId))
    const blocked = verifyGame(game, self, match, server)
    if (blocked) return blocked
    const config = row(await read('/lol-replays/v1/configuration'))
    const unavailable = conflict(config, self, server)
    if (unavailable) return unavailable
    const summary = replaySummary('download', game, config, null)
    const { queueId, gameType } = game
    const gameEnd = match.creation + match.durationSec * 1000
    if (summary.state !== 'ready' || !summary.canDownload || !summary.gameVersion ||
      typeof queueId !== 'number' || !Number.isSafeInteger(queueId) || queueId < 0 || queueId > 2147483647 ||
      typeof gameType !== 'string' || !/^[A-Z_]{1,40}$/.test(gameType) ||
      !Number.isSafeInteger(gameEnd) || gameEnd <= 0) return { state: 'unsupported' }
    const path = '/lol-replays/v1/metadata/' + gameId
    try {
      if (await read(path) != null) return { state: 'invalid' }
    } catch (reason) {
      if (!(reason instanceof LobbyError && reason.issue === 'missing')) throw reason
    }
    return { state: 'ready', command: { kind: 'prepareReplay', gameId,
      gameVersion: summary.gameVersion, gameType, queueId, gameEnd } }
  })
}

function verifyGame(game: Row, self: Player, match: Selection['match'], server: string): Failure | null {
  const blocked = conflict(game, self, server)
  if (blocked) return blocked
  const history = historyFor({ games: { games: [game] } }, self)
  if (history.state !== 'ready' || history.server !== server ||
    !sameMatch(history.matches[0], match) || history.matches[0].durationSec !== match.durationSec ||
    !Array.isArray(game.participantIdentities)) return { state: 'invalid' }
  const owners = game.participantIdentities.map(row).filter(identity => {
    const player = row(identity.player)
    return player.puuid === self.puuid ||
      (self.summoner && identifier(player.summonerId) === self.summoner) ||
      (self.account && [player.accountId, player.currentAccountId].some(value => identifier(value) === self.account))
  })
  const owner = row(owners[0]?.player)
  if (owners.length !== 1 || owner.puuid !== self.puuid || !Array.isArray(game.participants))
    return { state: 'invalid' }
  const participant = game.participants.map(row).find(entry => entry.participantId === owners[0].participantId)
  return conflict(matchIdentity(owner, self), self, server) ?? conflict(row(participant), self, server)
}

// LCU documents version fields only as strings. Compare canonical dotted
// numbers, never infer a build or a minimum from a client release label.
function version(value: unknown) {
  return typeof value === 'string' &&
    /^[1-9]\d{0,2}\.(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,6})){0,2}$/.test(value)
    ? value : null
}

function meetsMinimum(gameVersion: string, minimum: unknown) {
  const floor = version(minimum)
  if (!floor) return false
  const parts = gameVersion.split('.').map(Number)
  const required = floor.split('.').map(Number)
  for (let i = 0; i < required.length; i++) {
    if (parts[i] !== required[i]) return parts[i] > required[i]
  }
  return true
}

function supportsReplay(gameVersion: string | null, clientVersion: string | null, config: Row) {
  return gameVersion !== null && gameVersion === clientVersion &&
    meetsMinimum(gameVersion, config.minServerVersion) &&
    config.isLoggedIn === true && config.isReplaysEnabled === true &&
    config.isReplaysForMatchHistoryEnabled === true && config.isPatching === false &&
    config.isPlayingGame === false && config.isInTournament === false
}

function replaySummary(status: ReplayStatus, game: Row, config: Row, progress: unknown): Extract<ReplayResult, { state: 'ready' }> {
  const gameVersion = version(game.gameVersion)
  const clientVersion = version(config.gameVersion)
  const hasMismatch = gameVersion && clientVersion &&
    gameVersion.split('.').slice(0, 2).join('.') !== clientVersion.split('.').slice(0, 2).join('.')
  const isEnabled = config.isPlayingReplay === false && supportsReplay(gameVersion, clientVersion, config)
  if (hasMismatch) status = 'incompatible'
  return {
    state: 'ready', status, gameVersion, clientVersion,
    downloadProgress: status === 'downloading' && typeof progress === 'number' &&
      progress >= 0 && progress <= 100 ? progress : null,
    // isPlayingReplay is global. Metadata supplies no per-game playback position.
    watchProgress: null,
    canDownload: isEnabled && status === 'download',
    canWatch: isEnabled && status === 'watch',
  }
}

type Playback = 'idle' | 'playing' | 'busy' | 'unknown'
type ReplaySnapshot = Failure | {
  state: 'ready'
  replay: Extract<ReplayResult, { state: 'ready' }>
  playback: Playback
}

// Akari's GameflowSession can carry WatchInProgress together with gameData.
// The SDK's standalone /watch phase has no game ID and cannot bind a replay.
async function playbackState(
  read: Read, self: Player, server: string, gameId: string, config: Row,
): Promise<Playback | Failure> {
  const session = row(await optional(read, '/lol-gameflow/v1/session'))
  const data = row(session.gameData)
  const blocked = conflict(session, self, server) ?? conflict(data, self, server)
  if (blocked) return blocked
  const running = row(session.gameClient).running
  if (session.phase === 'WatchInProgress') {
    if (identifier(data.gameId) !== gameId) return { state: 'invalid' }
    return running === true && config.isPlayingReplay === true && config.isPlayingGame === false
      ? 'playing' : 'busy'
  }
  if (running === true || session.phase === 'WatchStarted') return 'busy'
  return (session.phase === 'None' || session.phase === 'Lobby') && running === false &&
    config.isPlayingReplay === false ? 'idle' : 'unknown'
}

export async function replaySnapshot(
  read: Read, selection: Selection, action?: 'prepare' | 'download' | 'watch',
): Promise<ReplaySnapshot> {
  const { server } = selection
  const match = { ...selection.match }
  const gameId = identifier(match.gameId)
  if (!gameId || gameId !== match.gameId || BigInt(gameId) > 18446744073709551615n)
    return { state: 'invalid' }
  return withAccount<ReplaySnapshot>(read, selection, async self => {
    // Only a missing metadata resource means the prepared index is still pending.
    const detailPath = '/lol-match-history/v1/games/' + gameId
    const detail = action === 'prepare' ? await optional(read, detailPath) : await read(detailPath)
    if (detail == null) return { state: action === 'prepare' ? 'invalid' : 'missing' }
    const game = row(detail)
    const blocked = verifyGame(game, self, match, server)
    if (blocked) return blocked
    const raw = await read('/lol-replays/v1/metadata/' + gameId)
    if (raw == null) return { state: 'missing' }
    const metadata = row(raw)
    const denied = conflict(metadata, self, server)
    if (denied) return denied
    const status = metadata.state
    if (identifier(metadata.gameId) !== gameId ||
      (status !== 'checking' && status !== 'found' && status !== 'download' &&
        status !== 'downloading' && status !== 'watch' && status !== 'incompatible'))
      return { state: 'invalid' }
    const config = row(await optional(read, '/lol-replays/v1/configuration'))
    if (config.isLoggedIn === false) return { state: 'changed' }
    const unavailable = conflict(config, self, server)
    if (unavailable) return unavailable
    if (action && config.isLoggedIn !== true) return { state: 'invalid' }
    const replay = replaySummary(status, game, config, metadata.downloadProgress)
    const shouldCheckPlayback = action === 'watch' || (action === undefined &&
      config.isPlayingReplay === true && supportsReplay(replay.gameVersion, replay.clientVersion, config))
    const playback = shouldCheckPlayback && status === 'watch'
      ? await playbackState(read, self, server, gameId, config) : 'unknown'
    if (typeof playback !== 'string') return playback
    return { state: 'ready', replay, playback }
  })
}

export async function loadReplay(read: Read, selection: Selection): Promise<ReplayResult> {
  const result = await replaySnapshot(read, selection)
  if (result.state !== 'ready') return result
  return result.playback === 'playing' ? { ...result.replay, status: 'playing' } : result.replay
}

function safeLabel(value: unknown, entry: Row, self: Player) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '_()（）·&-]{0,79}$/u.test(text) ||
    !/\p{L}/u.test(text) || /[a-z0-9]{24}|[a-f0-9]{8}-[a-f0-9]{4}-/i.test(text) ||
    /(?:bearer|password|session|token|puuid|accountId|summonerId)[ _-]+[\p{L}\p{N}]/iu.test(text) ||
    text.split(/\D+/).some(part => part === self.account || part === self.summoner) ||
    [self.puuid, entry.lootId, entry.refId, entry.sessionId, entry.token, entry.relatedPrimeContentId]
      .some(secret => typeof secret === 'string' && secret && text.includes(secret))) return null
  return text
}

function itemSummary(entry: Row, self: Player): Item | null {
  const { count, redeemableStatus } = entry
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) return null
  const label = (value: unknown) => safeLabel(value, entry, self)
  return {
    name: label(entry.localizedName) ?? label(entry.lootName) ?? '未命名战利品',
    category: label(entry.type) ?? label(entry.displayCategories) ?? '未分类',
    count,
    actionable: redeemableStatus === 'REDEEMABLE' ? true :
      redeemableStatus === 'NOT_REDEEMABLE' ? false : null,
  }
}

function pending(raw: unknown, kind: 'grants' | 'missions', self: Player, server: string) {
  if (!Array.isArray(raw)) return conflict(row(raw), self, server)
  const target = kind === 'grants' ? 'PENDING_SELECTION' : 'SELECT_REWARDS'
  let total = 0
  let isComplete = true
  for (const value of raw) {
    const entry = row(value)
    const source = kind === 'grants' ? row(entry.info) : entry
    const blocked = conflict(entry, self, server) ?? conflict(source, self, server)
    if (blocked) return blocked
    if (source.granteeId !== undefined &&
      ![self.puuid, self.account, self.summoner].some(owner => owner && owner === source.granteeId))
      return { state: 'invalid' } as const
    if (typeof source.status !== 'string' || !source.status) isComplete = false
    if (source.status === target) total++
  }
  return isComplete ? total : null
}

export async function loadInventory(read: Read, selection: Selection): Promise<InventoryResult> {
  const { server } = selection
  return withAccount<InventoryResult>(read, selection, async self => {
    const raw = await read('/lol-loot/v1/player-loot-map')
    if (raw == null) return { state: 'missing' }
    if (typeof raw !== 'object' || Array.isArray(raw)) return { state: 'invalid' }
    const map = row(raw)
    const denied = conflict(map, self, server)
    if (denied) return denied
    const items: Item[] = []
    for (const value of Object.values(map)) {
      const entry = row(value)
      const blocked = conflict(entry, self, server)
      if (blocked) return blocked
      const item = itemSummary(entry, self)
      if (item) items.push(item)
    }
    const grants = pending(await optional(read, '/lol-rewards/v1/grants?status=PENDING_SELECTION'),
      'grants', self, server)
    if (grants !== null && typeof grants !== 'number') return grants
    const missions = pending(await optional(read, '/lol-missions/v1/missions'), 'missions', self, server)
    if (missions !== null && typeof missions !== 'number') return missions
    return { state: 'ready', items, rewards: { grants, missions } }
  })
}

function collectionId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647
}

// LolChampionsCollectionsOwnership distinguishes a permanent purchase from
// a rental or a temporary grant. A missing rental flag cannot confirm this.
function permanent(entry: Row): boolean | null {
  const ownership = row(entry.ownership)
  const rental = row(ownership.rental)
  if (ownership.owned === false || rental.rented === true || ownership.loyaltyReward === true ||
    ownership.xboxGPReward === true || entry.freeToPlay === true || entry.disabled === true) return false
  if (ownership.owned !== true || rental.rented !== false ||
    [ownership.loyaltyReward, ownership.xboxGPReward, entry.freeToPlay, entry.disabled]
      .some(flag => flag !== undefined && flag !== false) ||
    [rental.endDate, rental.winCountRemaining].some(value => value !== undefined && value !== 0))
    return null
  return true
}

function ownedEntries(raw: unknown, self: Player, server: string, kind: 'skins' | 'champions'):
  Map<number, Row> | Failure {
  if (raw == null) return { state: 'unsupported' }
  if (!Array.isArray(raw)) return conflict(row(raw), self, server) ?? { state: 'invalid' }
  const owned = new Map<number, Row>()
  const seen = new Set<number>()
  let hasEvidence = false
  for (const value of raw) {
    const entry = row(value)
    const blocked = conflict(entry, self, server) ?? conflict(row(entry.ownership), self, server)
    if (blocked) return blocked
    if (!collectionId(entry.id)) continue
    if (seen.has(entry.id)) return { state: 'invalid' }
    seen.add(entry.id)
    const isOwned = permanent(entry)
    if (isOwned === null) continue
    if (kind === 'skins') {
      if (!collectionId(entry.championId) || typeof entry.isBase !== 'boolean' ||
        typeof entry.disabled !== 'boolean') continue
      if (entry.chromaPath || entry.isChroma || entry.chroma) {
        hasEvidence = true
        continue
      }
    } else if (typeof entry.active !== 'boolean') continue
    hasEvidence = true
    if (isOwned && entry.active !== false && entry.isVisibleInClient !== false) owned.set(entry.id, entry)
  }
  return raw.length && !hasEvidence ? { state: 'invalid' } : owned
}

export async function loadBackgrounds(read: Read, selection: Selection): Promise<BackgroundsResult> {
  const { server } = selection
  return withAccount<BackgroundsResult>(read, selection, async self => {
    if (!self.summoner) return { state: 'unsupported' }
    // profile() already validates canonical decimal digits. LCU uses uint64.
    if (BigInt(self.summoner) > 18446744073709551615n) return { state: 'invalid' }
    const raw = await optional(read, '/lol-champions/v1/inventories/' + self.summoner + '/skins-minimal')
    const inventory = ownedEntries(raw, self, server, 'skins')
    if (!(inventory instanceof Map)) return inventory
    // A base splash additionally requires owning its champion. Never derive
    // skin IDs from champion IDs or use the champ-select carousel as proof.
    const needsChampions = [...inventory.values()].some(skin => skin.isBase)
    const champions = needsChampions
      ? ownedEntries(await optional(read, '/lol-champions/v1/owned-champions-minimal'), self, server, 'champions')
      : new Map<number, Row>()
    if (!(champions instanceof Map)) return champions
    const skins = []
    for (const [skinId, entry] of inventory) {
      const { championId } = entry
      if (!collectionId(championId)) continue
      const source = entry.isBase ? champions.get(championId) : entry
      if (!source) continue
      const name = safeLabel(source.name, source, self)
      if (name) skins.push({ skinId, championId, name })
    }
    return { state: 'ready', skins }
  })
}
