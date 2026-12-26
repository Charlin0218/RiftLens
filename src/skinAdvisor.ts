import type {
  CollectionChampion,
  CollectionSkin,
  SkinCollectionResult,
  SkinRarity,
} from '../desktop/skin-collection.cts'
import { heroes } from './champions.ts'

export type ReadyCollection = Extract<SkinCollectionResult, { state: 'ready' }>
export type AdvisorSkin = CollectionSkin & { championName: string }
export type AdvisorChampion = CollectionChampion & { displayName: string }

export const rarityLabels: Record<SkinRarity, string> = {
  none: '普通',
  rare: '稀有',
  epic: '史诗',
  legendary: '传说',
  mythic: '神话',
  ultimate: '终极',
  exalted: '尊尚',
  transcendent: '超越',
  unknown: '稀有度未知',
}

export function championName(championId: number, name?: string) {
  return name || heroes[championId] || '英雄 #' + championId
}

export function prepareCollection(result: ReadyCollection) {
  const champions = new Map<number, AdvisorChampion>()
  for (const champion of result.champions)
    champions.set(champion.championId, {
      ...champion,
      displayName: championName(champion.championId, champion.name),
    })
  const skins: AdvisorSkin[] = result.skins.map((skin) => ({
    ...skin,
    championName: championName(
      skin.championId,
      champions.get(skin.championId)?.name,
    ),
  }))
  return { skins, champions }
}

export function isSpecial(skin: CollectionSkin) {
  return (
    skin.prestige ||
    skin.legacy === true ||
    skin.obtainable === false ||
    ['mythic', 'ultimate', 'exalted', 'transcendent'].includes(skin.rarity)
  )
}

export function skinTags(skin: CollectionSkin) {
  const tags: string[] = []
  if (skin.prestige) tags.push('至臻')
  if (skin.rarity !== 'none' && skin.rarity !== 'unknown')
    tags.push(rarityLabels[skin.rarity])
  if (skin.legacy) tags.push('典藏')
  if (skin.obtainable === false && !skin.legacy) tags.push('限定')
  return tags
}

export function collectionSummary(skins: CollectionSkin[]) {
  const known = skins.filter((skin) => skin.owned !== null)
  const owned = skins.filter((skin) => skin.owned === true).length
  const special = skins.filter(isSpecial)
  return {
    total: skins.length,
    owned,
    unowned: skins.filter((skin) => skin.owned === false).length,
    unknown: skins.length - known.length,
    coverage: known.length ? owned / skins.length : null,
    special: special.length,
    specialOwned: special.filter((skin) => skin.owned === true).length,
    mythic: skins.filter((skin) => skin.rarity === 'mythic' && !skin.prestige).length,
    prestige: skins.filter((skin) => skin.prestige).length,
  }
}

// ---------- Activity pool parsing ----------

const TAGS = new Set([
  '限定', '至臻', '神话', '传说', '史诗', '典藏', '终极', '尊尚', '已拥有', '未拥有',
  '新', '新品', '返场', '活动', '推荐', '热门', 'limited', 'prestige', 'new',
])

function foldWidth(text: string) {
  return text
    .replace(/[\uFF01-\uFF5E]/gu, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    )
    .replace(/\u3000/gu, ' ')
}

export function normalizeSkinName(text: string) {
  return foldWidth(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s'"“”‘’()（）\[\]【】<>《》:：,，、;；.。!！?？·・\-—_/／|｜*+~～]/gu, '')
}

function stripTags(text: string) {
  const tags: string[] = []
  const cleaned = text.replace(
    /[（(\[【<《]\s*([^）)\]】>》]{1,8})\s*[）)\]】>》]/gu,
    (whole, inner: string) => {
      if (TAGS.has(inner.trim().toLowerCase())) {
        tags.push(inner.trim())
        return ' '
      }
      return whole
    },
  )
  return { cleaned, tags }
}

function stripBullet(text: string) {
  return text
    .replace(/^\s*(?:[-*•·▪●◆■□►▶※]+|\(?\d{1,3}\)?\s*[.、)\]:：]|[①-⑳]|[一二三四五六七八九十]{1,3}[、.])\s*/u, '')
    .trim()
}

function splitSlash(text: string) {
  // Keep "K/DA" together: only split slashes that touch whitespace or non-latin text.
  return text.split(/(?:\s+[/／]\s*|(?<=[^\sA-Za-z0-9])[/／]|[/／](?=[^\sA-Za-z0-9]))/u)
}

export type PoolItem = { label: string; tags: string[] }

export function splitActivityPool(text: string): PoolItem[] {
  const items: PoolItem[] = []
  for (const rawLine of foldWidth(text).split(/\r\n?|\n/u)) {
    // Strip list numbering before splitting, so '2、名称' is not cut at the顿号.
    const line = stripBullet(rawLine)
    for (const cell of line.split(/\t|\|/u)) {
      for (const piece of cell.split(/[,，、;；]/u)) {
        for (const part of splitSlash(piece)) {
          const bullet = stripBullet(part)
          if (!bullet) continue
          const { cleaned, tags } = stripTags(bullet)
          const label = cleaned.replace(/\s+/gu, ' ').trim()
          if (!label || !/[\p{L}\p{N}]/u.test(label)) continue
          items.push({ label, tags })
        }
      }
    }
  }
  return items
}

export type MatchKind = 'exact' | 'normalized' | 'champion' | 'fuzzy'
export type PoolRow = {
  label: string
  tags: string[]
  status: 'owned' | 'unowned' | 'unknown' | 'ambiguous' | 'unmatched' | 'duplicate'
  match: MatchKind | null
  skin: AdvisorSkin | null
  candidates: AdvisorSkin[]
  duplicateOf?: string
}

type Indexed = { skin: AdvisorSkin; key: string; loose: string; champion: string }

function looseKey(name: string, champion: string) {
  const key = normalizeSkinName(name)
  const champ = normalizeSkinName(champion)
  if (champ && key.length > champ.length) {
    if (key.endsWith(champ)) return key.slice(0, -champ.length)
    if (key.startsWith(champ)) return key.slice(champ.length)
  }
  return key
}

function editDistance(left: string, right: string) {
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i)
  for (let i = 1; i <= left.length; i++) {
    const current = [i]
    for (let j = 1; j <= right.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[right.length]
}

export function similarity(left: string, right: string) {
  if (!left || !right) return 0
  if (left === right) return 1
  return 1 - editDistance(left, right) / Math.max(left.length, right.length)
}

function uniqueSkins(list: Indexed[]) {
  const seen = new Set<number>()
  return list.filter(({ skin }) => !seen.has(skin.skinId) && seen.add(skin.skinId))
}

export function parseActivityPool(text: string, skins: AdvisorSkin[]) {
  if (text.length > 20_000)
    return { error: '清单超过 20,000 字符，请分批粘贴。' } as const
  const items = splitActivityPool(text)
  if (items.length > 300)
    return { error: '每次最多比对 300 个名称，请分批粘贴。' } as const
  const index: Indexed[] = skins.map((skin) => ({
    skin,
    key: normalizeSkinName(skin.name),
    loose: looseKey(skin.name, skin.championName),
    champion: normalizeSkinName(skin.championName),
  }))
  const rows: PoolRow[] = []
  const firstBySkin = new Map<number, string>()
  const firstByLabel = new Map<string, string>()
  for (const item of items) {
    const key = normalizeSkinName(item.label)
    let matches: Indexed[] = []
    let kind: MatchKind | null = null
    const exact = index.filter(({ skin }) => skin.name.trim() === item.label.trim())
    if (exact.length) {
      matches = exact
      kind = 'exact'
    }
    if (!matches.length) {
      matches = index.filter((entry) => entry.key === key)
      if (matches.length) kind = 'normalized'
    }
    if (!matches.length) {
      matches = index.filter(
        (entry) =>
          entry.loose === key ||
          (entry.champion && (key === entry.champion + entry.loose || key === entry.loose + entry.champion)),
      )
      if (!matches.length)
        matches = index.filter((entry) => {
          const loose = looseKey(item.label, entry.skin.championName)
          return loose.length >= 2 && (loose === entry.loose || loose === entry.key)
        })
      if (matches.length) kind = 'champion'
    }
    if (!matches.length && key.length >= 2) {
      const contains = index.filter(
        (entry) =>
          (entry.loose.length >= 2 && key.includes(entry.loose) && key.length - entry.loose.length <= 6) ||
          (key.length >= 3 && entry.key.includes(key)),
      )
      const scored = index
        .map((entry) => ({
          entry,
          score: Math.max(similarity(key, entry.key), similarity(key, entry.loose)),
        }))
        .filter(({ score }) => score >= 0.72)
        .sort((a, b) => b.score - a.score)
      const best = scored[0]?.score ?? 0
      const fuzzy = scored.filter(({ score }) => score >= best - 0.05).map(({ entry }) => entry)
      matches = uniqueSkins([...contains, ...fuzzy])
      if (matches.length) kind = 'fuzzy'
    }
    matches = uniqueSkins(matches)
    const base = { label: item.label, tags: item.tags, candidates: matches.map((m) => m.skin) }
    if (matches.length !== 1) {
      const labelKey = key
      if (labelKey && firstByLabel.has(labelKey)) {
        rows.push({ ...base, status: 'duplicate', match: null, skin: null, duplicateOf: firstByLabel.get(labelKey) })
        continue
      }
      if (labelKey) firstByLabel.set(labelKey, item.label)
      rows.push({
        ...base,
        status: matches.length > 1 ? 'ambiguous' : 'unmatched',
        match: matches.length > 1 ? kind : null,
        skin: null,
      })
      continue
    }
    const skin = matches[0].skin
    if (firstBySkin.has(skin.skinId)) {
      rows.push({ ...base, status: 'duplicate', match: kind, skin, duplicateOf: firstBySkin.get(skin.skinId) })
      continue
    }
    firstBySkin.set(skin.skinId, item.label)
    if (!firstByLabel.has(key)) firstByLabel.set(key, item.label)
    rows.push({
      ...base,
      status: skin.owned === true ? 'owned' : skin.owned === false ? 'unowned' : 'unknown',
      match: kind,
      skin,
    })
  }
  const count = (status: PoolRow['status']) => rows.filter((row) => row.status === status).length
  return {
    rows,
    summary: {
      total: rows.length,
      owned: count('owned'),
      unowned: count('unowned'),
      unknown: count('unknown'),
      fuzzy: rows.filter((row) => row.match === 'fuzzy' && row.status !== 'duplicate').length,
      ambiguous: count('ambiguous'),
      unmatched: count('unmatched'),
      duplicate: count('duplicate'),
    },
  } as const
}

// ---------- Recommendation tiers ----------

export type Tier = 'S' | 'A' | 'C' | 'D'
export type Recommendation = {
  skin: AdvisorSkin
  tier: Tier
  score: number
  reasons: string[]
  champion: AdvisorChampion | null
}

export function rarityScore(skin: CollectionSkin) {
  let score = 0
  if (skin.prestige) score += 3
  else if (['mythic', 'ultimate', 'exalted', 'transcendent'].includes(skin.rarity)) score += 3
  else if (skin.rarity === 'legendary') score += 2
  if (skin.legacy) score += 1
  else if (skin.obtainable === false) score += 1
  return Math.min(score, 4)
}

export function scoreSkin(
  skin: AdvisorSkin,
  champion: AdvisorChampion | undefined,
): Recommendation {
  const reasons: string[] = []
  let score = 0
  const level = champion?.masteryLevel ?? null
  const points = champion?.masteryPoints ?? null
  const games = champion?.recentGames ?? null
  const wins = champion?.recentWins ?? null
  if ((level !== null && level >= 7) || (points !== null && points >= 100_000)) {
    score += 3
    reasons.push('高熟练度')
  } else if ((level !== null && level >= 5) || (points !== null && points >= 30_000)) {
    score += 2
    reasons.push('熟练度较高')
  } else if ((level !== null && level >= 4) || (points !== null && points >= 10_000)) {
    score += 1
  }
  if (games !== null && games >= 5) {
    score += 3
    reasons.push('近期高频')
  } else if (games !== null && games >= 2) {
    score += 2
    reasons.push('近期常玩')
  } else if (games === 1) {
    score += 1
  }
  if (games !== null && wins !== null && games >= 3 && wins / games >= 0.6) {
    score += 1
    reasons.push('近期胜率高')
  }
  const rarity = rarityScore(skin)
  score += rarity
  if (rarity >= 2) reasons.push('稀有度高')
  if (skin.prestige) reasons.push('至臻')
  if (skin.legacy) reasons.push('典藏')
  else if (skin.obtainable === false) reasons.push('限定')
  const lowMastery = level !== null && level <= 3 && (points === null || points < 10_000)
  const lowRecent = games !== null && games === 0
  if ((lowMastery && (lowRecent || games === null)) || (lowRecent && level === null)) {
    reasons.push('低频英雄')
  } else if ((games !== null && games >= 3) || (level !== null && level >= 5)) {
    reasons.unshift('常用英雄')
  }
  const tier: Tier = score >= 7 ? 'S' : score >= 4 ? 'A' : score >= 2 ? 'C' : 'D'
  return { skin, tier, score, reasons: [...new Set(reasons)], champion: champion ?? null }
}

const tierOrder: Record<Tier, number> = { S: 0, A: 1, C: 2, D: 3 }

export function recommendSkins(
  skins: AdvisorSkin[],
  champions: Map<number, AdvisorChampion>,
) {
  return skins
    .filter((skin) => skin.owned === false)
    .map((skin) => scoreSkin(skin, champions.get(skin.championId)))
    .sort(
      (a, b) =>
        tierOrder[a.tier] - tierOrder[b.tier] ||
        b.score - a.score ||
        a.skin.name.localeCompare(b.skin.name, 'zh-CN'),
    )
}

export type CollectionSort = 'mastery' | 'recent' | 'rarity' | 'name'
export type CollectionFilter = 'all' | 'owned' | 'unowned' | 'special'

export function filterCollection(
  skins: AdvisorSkin[],
  champions: Map<number, AdvisorChampion>,
  options: { search: string; filter: CollectionFilter; rarity: string; sort: CollectionSort },
) {
  const query = normalizeSkinName(options.search)
  return skins
    .filter((skin) => {
      if (options.filter === 'owned' && skin.owned !== true) return false
      if (options.filter === 'unowned' && skin.owned !== false) return false
      if (options.filter === 'special' && !isSpecial(skin)) return false
      if (options.rarity === 'prestige' && !skin.prestige) return false
      if (options.rarity === 'legacy' && !skin.legacy) return false
      if (
        options.rarity &&
        !['prestige', 'legacy'].includes(options.rarity) &&
        skin.rarity !== options.rarity
      )
        return false
      if (!query) return true
      return (
        normalizeSkinName(skin.name).includes(query) ||
        normalizeSkinName(skin.championName).includes(query)
      )
    })
    .sort((a, b) => {
      const left = champions.get(a.championId)
      const right = champions.get(b.championId)
      if (options.sort === 'mastery') {
        const diff = (right?.masteryPoints ?? -1) - (left?.masteryPoints ?? -1)
        if (diff) return diff
      } else if (options.sort === 'recent') {
        const diff = (right?.recentGames ?? -1) - (left?.recentGames ?? -1)
        if (diff) return diff
      } else if (options.sort === 'rarity') {
        const diff = rarityScore(b) - rarityScore(a)
        if (diff) return diff
      }
      return (
        a.championName.localeCompare(b.championName, 'zh-CN') ||
        a.name.localeCompare(b.name, 'zh-CN')
      )
    })
}
