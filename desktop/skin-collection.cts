import { matchesAccount, profile, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

// Read-only skin collection for the skin advisor. Only whitelisted display
// fields leave this module: no PUUID, summoner/account IDs, loot IDs,
// content IDs, asset paths or raw client payloads.
type Row = Record<string, unknown>
type Player = NonNullable<ReturnType<typeof profile>>
type Failure = {
  state: 'changed' | 'region' | 'invalid' | 'missing' | 'unsupported'
    | 'denied' | 'limited' | 'timeout' | 'unavailable' | 'cancelled'
}
export type SkinRarity = 'none' | 'rare' | 'epic' | 'legendary' | 'mythic'
  | 'ultimate' | 'exalted' | 'transcendent' | 'unknown'
export type CollectionSkin = {
  skinId: number
  championId: number
  name: string
  owned: boolean | null
  rarity: SkinRarity
  legacy: boolean | null
  prestige: boolean
  obtainable: boolean | null
}
export type CollectionChampion = {
  championId: number
  name: string
  masteryLevel: number | null
  masteryPoints: number | null
  lastPlayTime: number | null
  recentGames: number | null
  recentWins: number | null
}
export type SkinCollectionResult = Failure | {
  state: 'ready'
  skins: CollectionSkin[]
  champions: CollectionChampion[]
  mastery: 'ready' | 'unavailable'
  catalog: 'ready' | 'unavailable'
  recent: { state: 'ready'; games: number } | { state: 'unavailable' }
}

export type StoredGame = { championId: number; win: boolean; remake?: boolean; abort?: boolean }
type RecentLoader = (account: string) => StoredGame[]

const current = '/lol-summoner/v1/current-summoner'
const SKINS = '/lol-game-data/assets/v1/skins.json'
const CHAMPIONS = '/lol-game-data/assets/v1/champion-summary.json'
const MASTERY = '/lol-champion-mastery/v1/local-player/champion-mastery'
const lifetimeMs = 5 * 60_000
const MAX_SKINS = 20_000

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
  console.warn('皮肤藏品读取失败')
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
      value !== undefined && (!self.account || identifier(value) !== self.account))) return { state: 'changed' }
  return null
}

function collectionId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647
}

function count(value: unknown, limit: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= limit ? value : null
}

// Same rule as the background candidates: only a permanent purchase counts.
function permanent(entry: Row): boolean | null {
  const ownership = row(entry.ownership)
  const rental = row(ownership.rental)
  if (ownership.owned === false || rental.rented === true || ownership.loyaltyReward === true ||
    ownership.xboxGPReward === true || entry.freeToPlay === true) return false
  if (ownership.owned !== true || rental.rented !== false ||
    [ownership.loyaltyReward, ownership.xboxGPReward, entry.freeToPlay]
      .some(flag => flag !== undefined && flag !== false) ||
    [rental.endDate, rental.winCountRemaining].some(value => value !== undefined && value !== 0))
    return null
  return true
}

function label(value: unknown, hidden: string[]) {
  if (typeof value !== 'string') return null
  const text = value.replace(/\u00a0/g, ' ').replace(/\s+/gu, ' ').trim()
  if (!text || text.length > 80 || !/\p{L}/u.test(text) ||
    /[<>\\@#{}\p{Cc}\p{Cf}]/u.test(text) ||
    /(?:https?|ftp|file|data|javascript):|\/\/|\/lol-|www\./i.test(text) ||
    /[a-z0-9]{24}|[a-f0-9]{8}-[a-f0-9]{4}-/i.test(text) ||
    /bearer|password|session|token|puuid|accountid|summonerid|lootid/i.test(text)) return null
  const lower = text.toLowerCase()
  const numbers = text.split(/\D+/)
  if (hidden.some(secret => secret && (/^\d+$/.test(secret) ? numbers.includes(secret) : lower.includes(secret))))
    return null
  return text
}

const rarities: Record<string, SkinRarity> = {
  kNoRarity: 'none', kRare: 'rare', kEpic: 'epic', kLegendary: 'legendary', kMythic: 'mythic',
  kUltimate: 'ultimate', kExalted: 'exalted', kTranscendent: 'transcendent',
}

type CatalogSkin = { name: string | null; rarity: SkinRarity; legacy: boolean | null; base: boolean }

function catalogSkins(raw: unknown, hidden: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const entries = Object.values(raw as Row)
  if (!entries.length || entries.length > MAX_SKINS) return null
  const catalog = new Map<number, CatalogSkin>()
  for (const value of entries) {
    const entry = row(value)
    if (!collectionId(entry.id)) continue
    catalog.set(entry.id, {
      name: label(entry.name, hidden),
      rarity: typeof entry.rarity === 'string' ? rarities[entry.rarity] ?? 'unknown' : 'unknown',
      legacy: typeof entry.isLegacy === 'boolean' ? entry.isLegacy : null,
      base: entry.isBase === true,
    })
  }
  return catalog.size ? catalog : null
}

function catalogChampions(raw: unknown, hidden: string[]) {
  if (!Array.isArray(raw)) return null
  const names = new Map<number, string>()
  for (const value of raw) {
    const entry = row(value)
    if (!collectionId(entry.id) || entry.id >= 10_000) continue
    // zh_CN champion summaries carry the title in name and the champion in description.
    const name = label(entry.description, hidden) ?? label(entry.name, hidden)
    if (name) names.set(entry.id, name)
  }
  return names.size ? names : null
}

type MasteryRecord = { level: number | null; points: number | null; lastPlayTime: number | null }

function masteryRecords(raw: unknown, self: Player, server: string) {
  if (!Array.isArray(raw)) return null
  const records = new Map<number, MasteryRecord>()
  for (const value of raw) {
    const entry = row(value)
    if (conflict(entry, self, server)) return null
    if (!collectionId(entry.championId)) continue
    const last = count(entry.lastPlayTime, 8_640_000_000_000_000)
    records.set(entry.championId, {
      level: count(entry.championLevel, 1000),
      points: count(entry.championPoints, 100_000_000),
      lastPlayTime: last ? last : null,
    })
  }
  return records
}

function recentUsage(games: StoredGame[] | null) {
  if (!games) return null
  const usage = new Map<number, { games: number; wins: number }>()
  let total = 0
  for (const game of games) {
    if (!game || typeof game !== 'object' || !collectionId(game.championId) ||
      typeof game.win !== 'boolean' || game.remake || game.abort) continue
    total++
    const entry = usage.get(game.championId) ?? { games: 0, wins: 0 }
    entry.games++
    if (game.win) entry.wins++
    usage.set(game.championId, entry)
  }
  return { usage, total }
}

function connection(selection: Selection) {
  return 'connection' in selection ? (selection as Selection & { connection?: unknown }).connection : undefined
}

type Ready = Extract<SkinCollectionResult, { state: 'ready' }>

// Cache lives for one connected tool session. Keys bind account, server and
// the connection object; failures are never cached so the next read retries.
export class SkinCollectionSession {
  #generation = 0
  #ticket = 0
  #cache?: { key: string; lobby: unknown; until: number; result: Ready }
  #pending?: { key: string; lobby: unknown; promise: Promise<SkinCollectionResult> }

  constructor(private readonly recent?: RecentLoader) {}

  clear() {
    this.#generation++
    this.#cache = undefined
    this.#pending = undefined
  }

  async load(read: Read, selection: Selection, refresh = false): Promise<SkinCollectionResult> {
    const { id, server } = selection
    const lobby = connection(selection)
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) ||
      typeof server !== 'string' || !/^[A-Z0-9_-]{1,32}$/.test(server)) return { state: 'changed' }
    const key = id + '|' + server
    const now = Date.now()
    const cached = this.#cache
    if (cached && (cached.key !== key || cached.lobby !== lobby)) this.#cache = undefined
    if (!refresh && this.#cache && now < this.#cache.until && now >= this.#cache.until - lifetimeMs) {
      const generation = this.#generation
      const checked = await this.verify(read, selection)
      if (generation !== this.#generation) return { state: 'cancelled' }
      if (checked) {
        this.#cache = undefined
        return checked
      }
      return this.#cache?.result ?? { state: 'cancelled' }
    }
    const pending = this.#pending
    if (!refresh && pending && pending.key === key && pending.lobby === lobby) return pending.promise
    const generation = this.#generation
    const ticket = ++this.#ticket
    const promise = this.fetch(read, selection, generation).then(result => {
      if (result.state === 'ready' && generation === this.#generation && ticket === this.#ticket &&
        selection.id === id && selection.server === server && connection(selection) === lobby)
        this.#cache = { key, lobby, until: Date.now() + lifetimeMs, result }
      return result
    }).finally(() => {
      if (this.#pending?.promise === promise) this.#pending = undefined
    })
    this.#pending = { key, lobby, promise }
    return promise
  }

  // Returns a failure when the logged-in account no longer matches, else null.
  private async verify(read: Read, selection: Selection): Promise<Failure | null> {
    try {
      const latest = row(await read(current))
      const self = profile(latest)
      if (!self || !matchesAccount(self, selection)) return { state: 'changed' }
      if (!sameRegion(latest, selection.server)) return { state: 'region' }
      return null
    } catch (reason) {
      if (reason instanceof LobbyError && reason.issue === 'missing') return { state: 'changed' }
      return failure(reason)
    }
  }

  private async fetch(read: Read, selection: Selection, generation: number): Promise<SkinCollectionResult> {
    const { id, server } = selection
    const lobby = connection(selection)
    const stale = () => generation !== this.#generation || selection.id !== id ||
      selection.server !== server || connection(selection) !== lobby
    try {
      const initial = row(await read(current))
      const self = profile(initial)
      if (!self || stale() || !matchesAccount(self, selection) ||
        /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner)$/i.test(self.puuid))
        return { state: 'changed' }
      if (!sameRegion(initial, server)) return { state: 'region' }
      if (conflict(initial, self, server)) return { state: 'changed' }
      if (!self.summoner || BigInt(self.summoner) > 18446744073709551615n) return { state: 'unsupported' }
      const hidden = [self.puuid, self.account ?? '', self.summoner, id].map(value => value.toLowerCase())

      let result: SkinCollectionResult
      try {
        result = await this.collect(read, selection, self, hidden, stale)
      } catch (reason) {
        result = failure(reason)
      }
      if (stale()) return { state: 'cancelled' }
      const final = row(await read(current))
      if (stale() || !sameProfile(self, profile(final))) return { state: 'changed' }
      return conflict(final, self, server) ?? result
    } catch (reason) {
      if (stale()) return { state: 'cancelled' }
      if (reason instanceof LobbyError && reason.issue === 'missing') return { state: 'changed' }
      return failure(reason)
    }
  }

  private async collect(
    read: Read, selection: Selection, self: Player, hidden: string[], stale: () => boolean,
  ): Promise<SkinCollectionResult> {
    const { server } = selection
    const raw = await optional(read, '/lol-champions/v1/inventories/' + self.summoner + '/skins-minimal')
    if (stale()) return { state: 'cancelled' }
    if (raw == null) return { state: 'unsupported' }
    if (!Array.isArray(raw)) return conflict(row(raw), self, server) ?? { state: 'invalid' }
    if (raw.length > MAX_SKINS) return { state: 'invalid' }

    const catalog = catalogSkins(await optional(read, SKINS).catch(() => null), hidden)
    if (stale()) return { state: 'cancelled' }
    const championNames = catalogChampions(await optional(read, CHAMPIONS).catch(() => null), hidden)
    if (stale()) return { state: 'cancelled' }
    let mastery: Map<number, MasteryRecord> | null = null
    try {
      mastery = masteryRecords(await optional(read, MASTERY), self, server)
    } catch {
      mastery = null
    }
    if (stale()) return { state: 'cancelled' }

    const skins: CollectionSkin[] = []
    const seen = new Set<number>()
    let evidence = false
    for (const value of raw) {
      const entry = row(value)
      const blocked = conflict(entry, self, server) ?? conflict(row(entry.ownership), self, server)
      if (blocked) return blocked
      const skinId = entry.id
      if (!collectionId(skinId)) continue
      if (seen.has(skinId)) return { state: 'invalid' }
      seen.add(skinId)
      const championId = entry.championId
      // Alternate-mode copies (IDs above the champion range) and chromas are not collection skins.
      if (!collectionId(championId) || championId >= 10_000 || Math.floor(skinId / 1000) !== championId) continue
      if (entry.isBase === true || entry.disabled === true || skinId % 1000 === 0) continue
      if (entry.isChroma === true || entry.chroma === true) continue
      const meta = catalog?.get(skinId)
      if (meta?.base) continue
      evidence = true
      const name = label(entry.name, hidden) ?? meta?.name ?? null
      if (!name) continue
      skins.push({
        skinId,
        championId,
        name,
        owned: permanent(entry),
        rarity: meta?.rarity ?? 'unknown',
        legacy: meta?.legacy ?? null,
        prestige: /^(?:至臻|prestige)(?:\s|$)/iu.test(name),
        obtainable: typeof entry.stillObtainable === 'boolean' ? entry.stillObtainable : null,
      })
    }
    if (raw.length && !evidence) return { state: 'invalid' }

    let stored: StoredGame[] | null = null
    try {
      stored = this.recent ? this.recent(selection.id) : null
    } catch {
      stored = null
    }
    const recent = recentUsage(Array.isArray(stored) ? stored : null)
    const championIds = new Set(skins.map(skin => skin.championId))
    for (const championId of mastery?.keys() ?? []) if (championId < 10_000) championIds.add(championId)
    for (const championId of recent?.usage.keys() ?? []) if (championId < 10_000) championIds.add(championId)
    const champions: CollectionChampion[] = [...championIds].sort((a, b) => a - b).map(championId => {
      const record = mastery?.get(championId)
      const usage = recent?.usage.get(championId)
      return {
        championId,
        name: championNames?.get(championId) ?? '',
        masteryLevel: mastery ? (record ? record.level : 0) : null,
        masteryPoints: mastery ? (record ? record.points : 0) : null,
        lastPlayTime: record?.lastPlayTime ?? null,
        recentGames: recent ? usage?.games ?? 0 : null,
        recentWins: recent ? usage?.wins ?? 0 : null,
      }
    })
    skins.sort((a, b) => a.skinId - b.skinId)
    return {
      state: 'ready',
      skins,
      champions,
      mastery: mastery ? 'ready' : 'unavailable',
      catalog: catalog ? 'ready' : 'unavailable',
      recent: recent ? { state: 'ready', games: recent.total } : { state: 'unavailable' },
    }
  }
}
