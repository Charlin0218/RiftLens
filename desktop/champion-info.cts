import { matchesAccount, profile, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

type Row = Record<string, unknown>
type Failure = {
  state: 'changed' | 'region' | 'invalid' | 'format' | 'missing'
    | 'unsupported' | 'denied' | 'limited' | 'timeout' | 'unavailable'
}
type Ability = { name: string; description: string | null }
export type ChampionInfoResult = Failure | {
  state: 'ready'
  championId: number
  name: string
  title: string | null
  description: string | null
  roles: string[]
  passive: Ability | null
  spells: (Ability & { slot: string })[]
  skins: { skinId: number; name: string }[]
}

const CURRENT = '/lol-summoner/v1/current-summoner'

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function entries(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(row) : []
}

function identity(source: Row) {
  const player = profile(source)
  if (!player || /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner)$/i.test(player.puuid) ||
    (source.accountId != null && !player.account) ||
    (source.summonerId != null && !player.summoner)) return null
  return player
}

function sameRegion(source: Row, server: string) {
  return [source.platformId, source.currentPlatformId, source.region].every(value =>
    value === undefined || (typeof value === 'string' && value.toUpperCase() === server))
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
  console.warn('英雄资料读取失败')
  return { state: 'unavailable' }
}

function privateValues(source: Row) {
  return [source.puuid, source.accountId, source.currentAccountId, source.summonerId,
    source.gameName, source.displayName, source.internalName, source.token, source.sessionId,
    source.accessToken, source.password, source.authorization, source.playerKey]
    .filter(value => typeof value === 'string' || typeof value === 'number')
    .map(value => String(value).trim().toLowerCase()).filter(Boolean)
}

function plainText(value: unknown, secrets: string[], limit = 100): string | null {
  if (typeof value !== 'string' || value.length > 8192) return null
  const text = value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:br|p|div)\b[^>]*>/gi, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"')
    .replace(/&(?:apos|#39);/gi, "'").replace(/&amp;/gi, '&')
    .replace(/\s+/gu, ' ').trim()
  if (!text || text.length > limit || !/\p{L}/u.test(text) ||
    /[<>\\@#{}\p{Cc}\p{Cf}]|&(?:\w+);/u.test(text) ||
    /(?:https?|ftp|file|data|javascript|mailto):|\/\/|(?:^|\s)\/\S|\/lol-|www\./i.test(text) ||
    /\b[a-z0-9-]+\.[a-z]{2,}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b/i.test(text) ||
    /(?:basic|bearer) |password|authorization|sessionId|token|puuid|accountId|summonerId|[a-z0-9_-]{24}/i.test(text))
    return null
  const lower = text.toLowerCase()
  const numbers = text.split(/\D+/)
  if (secrets.some(secret => /^\d+$/.test(secret) ? numbers.includes(secret) : lower.includes(secret)))
    return null
  return text
}

function parseChampion(raw: unknown, championId: number, server: string, secrets: string[]): ChampionInfoResult {
  if (raw == null) return { state: 'missing' }
  const source = row(raw)
  if (!sameRegion(source, server)) return { state: 'region' }
  if (typeof source.id !== 'number' || !Number.isSafeInteger(source.id)) return { state: 'format' }
  if (source.id !== championId || (source.championId !== undefined && source.championId !== championId))
    return { state: 'invalid' }

  // A malformed directory must not trigger unbounded cross-checks of private values.
  if ([source.spells, source.skins, source.roles].some(value => Array.isArray(value) && value.length > 1000))
    return { state: 'format' }
  const passive = row(source.passive)
  const spells = entries(source.spells)
  const skins = entries(source.skins)
  const blocked = secrets.concat([source, passive, ...spells, ...skins].flatMap(privateValues))
  const name = plainText(source.name, blocked)
  if (!name) return { state: 'format' }
  const belongs = (entry: Row) => sameRegion(entry, server) &&
    (entry.championId === undefined || entry.championId === championId)
  function ability(entry: Row): Ability | null {
    const label = plainText(entry.name, blocked)
    return label && belongs(entry)
      ? { name: label, description: plainText(entry.description, blocked, 4096) } : null
  }

  const roles = Array.isArray(source.roles) ? source.roles.filter((role): role is string =>
    typeof role === 'string' && /^(assassin|fighter|mage|marksman|support|tank)$/i.test(role)) : []
  return {
    state: 'ready', championId, name, roles: [...new Set(roles)],
    title: plainText(source.title, blocked),
    description: plainText(source.shortBio, blocked, 4096),
    passive: ability(passive),
    spells: spells.flatMap(entry => {
      const slot = entry.spellKey
      const spell = ability(entry)
      return spell && typeof slot === 'string' && /^[qwer]$/i.test(slot)
        ? [{ slot: slot.toUpperCase(), ...spell }] : []
    }),
    // Catalog entries carry no entitlement information. Never synthesize a base skin.
    skins: skins.flatMap(entry => {
      const skinId = entry.id
      const label = plainText(entry.name, blocked)
      return label && belongs(entry) && typeof skinId === 'number' &&
        Number.isSafeInteger(skinId) && Math.floor(skinId / 1000) === championId
        ? [{ skinId, name: label }] : []
    }),
  }
}

export async function loadChampionInfo(
  read: Read, selection: Selection, championId: unknown,
): Promise<ChampionInfoResult> {
  if (typeof championId !== 'number' || !Number.isInteger(championId) ||
    championId <= 0 || championId > 100000) return { state: 'invalid' }
  const { server, id } = selection
  const hasChanged = () => selection.id !== id || selection.server !== server
  try {
    const initial = row(await read(CURRENT))
    const before = identity(initial)
    if (!before || hasChanged() || !matchesAccount(before, selection)) return { state: 'changed' }
    if (!sameRegion(initial, server)) return { state: 'region' }

    let result: ChampionInfoResult
    try {
      const raw = await read('/lol-game-data/assets/v1/champions/' + championId + '.json')
      result = parseChampion(raw, championId, server, [id, ...privateValues(initial)])
    } catch (reason) {
      result = failure(reason)
    }
    const final = row(await read(CURRENT))
    if (hasChanged() || !sameProfile(before, identity(final))) return { state: 'changed' }
    return sameRegion(final, server) ? result : { state: 'region' }
  } catch (reason) {
    if (hasChanged() || (reason instanceof LobbyError && reason.issue === 'missing'))
      return { state: 'changed' }
    return failure(reason)
  }
}
