import { identity, uniquePlayer } from './respawn-timer.cjs'

export const MODE_HASTE: Record<string, number> = {
  CLASSIC: 0,
  PRACTICETOOL: 0,
  ARAM: 70,
  KIWI: 70,
  URF: 300,
  ONEFORALL: 0,
  NEXUSBLITZ: 0,
  ULTBOOK: 0,
}

export const COSMIC_INSIGHT_HASTE = 18
export const INSPIRATION_TREE_ID = 8300
export const UNSEALED_SPELLBOOK_ID = 8360

export const SUMMONER_HASTE_ITEMS: Record<
  number,
  { haste: number; label: string }
> = {
  3158: { haste: 10, label: '明朗鞋' },
  3171: { haste: 20, label: '猩红明朗鞋' },
}

export type AbilityKey = 'Q' | 'W' | 'E' | 'R'

export type ChampionAbilitySpec = {
  key: AbilityKey
  name: string
  cooldowns: number[]
}

export type ChampionCatalogEntry = {
  id: number
  alias: string
  name: string
  spells: ChampionAbilitySpec[]
}

export type AbilityCatalog = {
  items: Record<number, number>
  champions: Record<number, ChampionCatalogEntry>
}

export type LiveEnemy = {
  identity: string | null
  championId: number | null
  championName: string | null
  rawChampionName: string | null
  position: string | null
  level: number | null
  itemIds: number[]
  hasInspiration: boolean
  hasSpellbook: boolean
  liveSpellIds: [number | null, number | null]
}

export type AbilityCooldown = {
  key: AbilityKey
  name: string
  base: number[]
  effective: number[]
  rank?: number
  seconds?: number | null
}

export type SpellCooldown = {
  id: number
  seconds: number | null
  baseSeconds?: number | null
  secondsNoInsight?: number | null
}

type Row = Record<string, unknown>

const LIVE_SPELL_PATTERNS: ReadonlyArray<[RegExp, number]> = [
  [/SummonerFlash/i, 4],
  [/SummonerTeleport/i, 12],
  [/SummonerDot/i, 14],
  [/SummonerHeal/i, 7],
  [/SummonerExhaust/i, 3],
  [/SummonerBarrier/i, 21],
  [/SummonerBoost/i, 1],
  [/SummonerHaste/i, 6],
  [/SummonerSmite/i, 11],
  [/SummonerMana/i, 13],
  [/SummonerSnowball/i, 32],
]

const LIVE_SPELL_NAMES: Record<string, number> = {
  flash: 4,
  闪现: 4,
  teleport: 12,
  'unleashed teleport': 12,
  传送: 12,
  解封的传送: 12,
  ignite: 14,
  引燃: 14,
  heal: 7,
  治疗术: 7,
  exhaust: 3,
  虚弱: 3,
  barrier: 21,
  屏障: 21,
  cleanse: 1,
  净化: 1,
  ghost: 6,
  幽灵疾步: 6,
  smite: 11,
  惩戒: 11,
  clarity: 13,
  清晰术: 13,
  mark: 32,
  标记: 32,
}

function asRow(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : null
}

function safeInt(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : null
}

function cleanText(value: unknown, max = 120): string | null {
  return typeof value === 'string' && value.trim() && value.length <= max
    ? value.trim()
    : null
}

function finiteCooldown(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 3600
    ? value
    : null
}

export function parseItemAbilityHaste(item: Row): number {
  const direct = item.abilityHaste
  if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0 && direct <= 300)
    return direct
  const stats = asRow(item.stats)
  if (
    stats &&
    typeof stats.abilityHaste === 'number' &&
    Number.isFinite(stats.abilityHaste) &&
    stats.abilityHaste >= 0 &&
    stats.abilityHaste <= 300
  )
    return stats.abilityHaste
  const description = typeof item.description === 'string' ? item.description : ''
  if (!description) return 0
  const statsBlock = description.match(/<stats>([\s\S]*?)<\/stats>/i)?.[1] ?? description
  const match = statsBlock.match(
    /<attention>\s*(\d+(?:\.\d+)?)\s*<\/attention>\s*(?:技能急速|Ability Haste)/i,
  )
  if (!match) return 0
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 300 ? parsed : 0
}

export function parseItemsCatalog(raw: unknown): Record<number, number> {
  if (!Array.isArray(raw)) return {}
  const result: Record<number, number> = {}
  for (const entry of raw) {
    const item = asRow(entry)
    if (!item) continue
    const id = safeInt(item.id, 1, 1000000)
    if (id === null) continue
    const haste = parseItemAbilityHaste(item)
    if (haste > 0) result[id] = haste
  }
  return result
}

function extractCooldownList(spell: Row, isUltimate: boolean): number[] {
  const maxLevel = safeInt(spell.maxLevel, 1, 6)
  const limit = maxLevel ?? (isUltimate ? 3 : 5)
  const coefficients = spell.cooldownCoefficients
  if (Array.isArray(coefficients) && coefficients.length > 0) {
    const values = coefficients
      .slice(0, limit)
      .map(finiteCooldown)
      .filter((value): value is number => value !== null)
    if (values.length > 0) return values
  }
  const text = typeof spell.cooldown === 'string' ? spell.cooldown : ''
  if (text) {
    const values = text
      .split('/')
      .slice(0, limit)
      .map((part) => finiteCooldown(Number(part.trim())))
      .filter((value): value is number => value !== null)
    if (values.length > 0) return values
  }
  return []
}

export function parseChampionCatalog(raw: unknown): ChampionCatalogEntry | null {
  const entry = asRow(raw)
  if (!entry) return null
  const id = safeInt(entry.id, 1, 100000)
  if (id === null) return null
  const alias = cleanText(entry.alias, 64) ?? ''
  const name = cleanText(entry.name, 64) ?? ''
  const rawSpells = Array.isArray(entry.spells) ? entry.spells : []
  const keyMap: Record<string, AbilityKey> = {
    q: 'Q',
    w: 'W',
    e: 'E',
    r: 'R',
  }
  const spells: ChampionAbilitySpec[] = []
  for (const item of rawSpells) {
    const spell = asRow(item)
    if (!spell) continue
    const rawKey = typeof spell.spellKey === 'string' ? spell.spellKey.toLowerCase() : ''
    const key = keyMap[rawKey]
    if (!key) continue
    const cooldowns = extractCooldownList(spell, key === 'R')
    if (cooldowns.length === 0) continue
    spells.push({
      key,
      name: cleanText(spell.name, 64) ?? key,
      cooldowns,
    })
  }
  if (!alias && !name && spells.length === 0) return null
  return { id, alias, name, spells }
}

export function resolveLiveSpellId(raw: unknown): number | null {
  const spell = asRow(raw)
  if (!spell) return null
  const direct = safeInt(spell.id, 1, 100000)
  if (direct !== null) return direct
  const rawDisplay = cleanText(spell.rawDisplayName, 160) ?? ''
  const rawDesc = cleanText(spell.rawDescription, 160) ?? ''
  const combined = rawDisplay + ' ' + rawDesc
  for (const [pattern, id] of LIVE_SPELL_PATTERNS) {
    if (pattern.test(combined)) return id
  }
  const display = cleanText(spell.displayName, 64)?.toLowerCase()
  if (display && Object.hasOwn(LIVE_SPELL_NAMES, display)) {
    return LIVE_SPELL_NAMES[display]
  }
  return null
}

function runeMatches(rune: unknown, id: number, token: string): boolean {
  const entry = asRow(rune)
  if (!entry) return false
  if (entry.id === id) return true
  const raw = cleanText(entry.rawDisplayName, 160) ?? ''
  return raw.includes(String(id)) || raw.toLowerCase().includes(token)
}

export function parseLiveEnemies(
  allPlayers: unknown,
  owner: string | null,
): LiveEnemy[] {
  if (!owner || !Array.isArray(allPlayers) || allPlayers.length > 24) return []
  const self = uniquePlayer(allPlayers, owner)
  if (!self) return []
  const selfTeam = cleanText(self.team, 32)
  const enemies: LiveEnemy[] = []
  for (const entry of allPlayers) {
    const row = asRow(entry)
    if (!row || row === self) continue
    const team = cleanText(row.team, 32)
    if (selfTeam) {
      if (!team || team === selfTeam) continue
    }
    const itemsRaw = Array.isArray(row.items) ? row.items : []
    const itemIds: number[] = []
    for (const itemEntry of itemsRaw) {
      const item = asRow(itemEntry)
      if (!item) continue
      const id = safeInt(item.itemID ?? item.id, 1, 1000000)
      if (id !== null) itemIds.push(id)
    }
    const runes = asRow(row.runes)
    const hasInspiration = Boolean(
      runes &&
        (runeMatches(runes.primaryRuneTree, INSPIRATION_TREE_ID, 'inspiration') ||
          runeMatches(
            runes.secondaryRuneTree,
            INSPIRATION_TREE_ID,
            'inspiration',
          )),
    )
    const hasSpellbook = Boolean(
      runes &&
        runeMatches(runes.keystone, UNSEALED_SPELLBOOK_ID, 'spellbook'),
    )
    const spells = asRow(row.summonerSpells)
    const liveSpellIds: [number | null, number | null] = [
      resolveLiveSpellId(spells?.summonerSpellOne),
      resolveLiveSpellId(spells?.summonerSpellTwo),
    ]
    enemies.push({
      identity: identity(row),
      championId: safeInt(row.championId, 1, 100000),
      championName: cleanText(row.championName, 64),
      rawChampionName: cleanText(row.rawChampionName, 128),
      position: cleanText(row.position, 32)?.toUpperCase() ?? null,
      level: safeInt(row.level, 1, 30),
      itemIds,
      hasInspiration,
      hasSpellbook,
      liveSpellIds,
    })
  }
  return enemies
}

function normalizeChampionToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '')
}

function matchesChampion(
  enemy: LiveEnemy,
  championId: number,
  spec: ChampionCatalogEntry | undefined,
): boolean {
  if (enemy.championId !== null) return enemy.championId === championId
  if (!spec) return false
  const aliasNorm = spec.alias ? normalizeChampionToken(spec.alias) : ''
  const nameNorm = spec.name ? normalizeChampionToken(spec.name) : ''
  if (enemy.rawChampionName && aliasNorm) {
    const suffix = enemy.rawChampionName.split('_').pop() ?? ''
    if (normalizeChampionToken(suffix) === aliasNorm) return true
  }
  if (enemy.championName) {
    const enemyNorm = normalizeChampionToken(enemy.championName)
    if ((nameNorm && enemyNorm === nameNorm) || (aliasNorm && enemyNorm === aliasNorm))
      return true
  }
  return false
}

export function matchEnemy(
  slot: { identity: string | null; championId: number; position: number },
  enemies: readonly LiveEnemy[],
  champions: Record<number, ChampionCatalogEntry>,
): LiveEnemy | null {
  if (enemies.length === 0) return null
  const spec = champions[slot.championId]
  if (slot.identity) {
    const byId = enemies.filter((enemy) => enemy.identity === slot.identity)
    if (byId.length === 1) {
      const candidate = byId[0]
      const hasNamedChampion = Boolean(
        candidate.championName || candidate.rawChampionName,
      )
      if (
        (candidate.championId !== null &&
          candidate.championId !== slot.championId) ||
        (candidate.championId === null &&
          hasNamedChampion &&
          !matchesChampion(candidate, slot.championId, spec))
      )
        return null
      return candidate
    }
    if (byId.length > 1) return null
  }
  // Champion fallback only when identities cannot conflict: either the slot has
  // no identity, or the candidate exposes none. An enemy with a different
  // identity already failed the identity match and must not be guessed.
  const byChamp = enemies.filter(
    (enemy) =>
      (!slot.identity || !enemy.identity) &&
      matchesChampion(enemy, slot.championId, spec),
  )
  return byChamp.length === 1 ? byChamp[0] : null
}

export function itemSummonerHaste(itemIds: readonly number[]): {
  haste: number
  itemId: number | null
} {
  let bestHaste = 0
  let bestItem: number | null = null
  for (const id of itemIds) {
    const entry = SUMMONER_HASTE_ITEMS[id]
    if (entry && entry.haste > bestHaste) {
      bestHaste = entry.haste
      bestItem = id
    }
  }
  return { haste: bestHaste, itemId: bestItem }
}

export function itemAbilityHaste(
  itemIds: readonly number[],
  itemsCatalog: Record<number, number>,
): number {
  let total = 0
  for (const id of itemIds) {
    const value = itemsCatalog[id]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      total += value
    }
  }
  return total
}

export function dynamicBaseSpellCooldown(
  id: number,
  catalogBase: number | null,
  mode: string,
  gameTime: number | null,
  level: number | null,
): number | null {
  if (
    id === 12 &&
    (mode === 'CLASSIC' || mode === 'PRACTICETOOL') &&
    gameTime !== null
  ) {
    if (gameTime < 600) return 360
    if (level !== null) {
      return Math.max(240, Math.min(330, 330 - Math.max(0, level - 9) * 10))
    }
    return 330
  }
  return catalogBase
}

export function computeSpellCooldown(
  id: number,
  catalogBase: number | null,
  mode: string,
  opts: {
    gameTime: number | null
    level: number | null
    itemHaste: number
    hasInspiration: boolean
  },
): SpellCooldown {
  if (!Object.hasOwn(MODE_HASTE, mode)) return { id, seconds: null }
  const base = dynamicBaseSpellCooldown(
    id,
    catalogBase,
    mode,
    opts.gameTime,
    opts.level,
  )
  if (base === null) return { id, seconds: null }
  const modeHaste = MODE_HASTE[mode]
  const itemHaste = Math.max(0, opts.itemHaste)
  const noInsight = (base * 100) / (100 + modeHaste + itemHaste)
  if (opts.hasInspiration) {
    const withInsight =
      (base * 100) / (100 + modeHaste + itemHaste + COSMIC_INSIGHT_HASTE)
    return {
      id,
      seconds: withInsight,
      baseSeconds: base,
      secondsNoInsight: noInsight,
    }
  }
  return {
    id,
    seconds: noInsight,
    baseSeconds: base,
  }
}

export function ultimateRankForLevel(
  level: number | null,
  maxRanks: number,
): number {
  if (maxRanks <= 0) return 0
  if (level === null) return 1
  if (level < 6) return 0
  if (level < 11) return Math.min(1, maxRanks)
  if (level < 16) return Math.min(2, maxRanks)
  return Math.min(3, maxRanks)
}

export function computeChampionAbilities(
  spec: ChampionCatalogEntry | undefined,
  level: number | null,
  abilityHaste: number,
): { ultimate: AbilityCooldown | null; abilities: AbilityCooldown[] } {
  if (!spec || spec.spells.length === 0) {
    return { ultimate: null, abilities: [] }
  }
  const haste = Math.max(0, abilityHaste)
  const factor = 100 / (100 + haste)
  let ultimate: AbilityCooldown | null = null
  const abilities: AbilityCooldown[] = []
  for (const key of ['Q', 'W', 'E', 'R'] as const) {
    const found = spec.spells.find((spell) => spell.key === key)
    if (!found || found.cooldowns.length === 0) continue
    const effective = found.cooldowns.map((cd) => cd * factor)
    if (key === 'R') {
      const rank = ultimateRankForLevel(level, found.cooldowns.length)
      ultimate = {
        key: 'R',
        name: found.name,
        base: found.cooldowns,
        effective,
        rank,
        seconds: rank > 0 ? effective[rank - 1] : null,
      }
    } else {
      abilities.push({
        key,
        name: found.name,
        base: found.cooldowns,
        effective,
      })
    }
  }
  return { ultimate, abilities }
}
