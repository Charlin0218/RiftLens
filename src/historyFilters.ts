import type { Match } from './review.ts'

export type HistoryFilter = {
  combine: 'all' | 'any'
  rules: HistoryRule[]
}

export type HistoryRule = {
  field:
    | 'position'
    | 'duration'
    | 'kills'
    | 'deaths'
    | 'assists'
    | 'kda'
    | 'cs'
    | 'gold'
    | 'damage'
    | 'taken'
    | 'vision'
    | 'participation'
    | 'level'
    | 'champion'
    | 'queue'
    | 'win'
  op: 'eq' | 'ne' | 'gte' | 'lte'
  value: number | string
}

const positions = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']

function canonicalPosition(position: Match['position']) {
  if (position === 'MID') return 'MIDDLE'
  if (position === 'ADC') return 'BOTTOM'
  if (position === 'SUPPORT') return 'UTILITY'
  return position != null && positions.includes(position) ? position : null
}

function kda({ kills, assists, deaths }: Match) {
  if (kills == null || assists == null || deaths == null || deaths === 0)
    return null
  return (kills + assists) / deaths
}

type ReadStat = (match: Match) => number | string | null | undefined

const readers: Record<HistoryRule['field'], ReadStat> = {
  position: (match) => canonicalPosition(match.position),
  duration: (match) =>
    match.durationSec == null ? null : match.durationSec / 60,
  kills: (match) => match.kills,
  deaths: (match) => match.deaths,
  assists: (match) => match.assists,
  kda,
  cs: (match) => match.cs,
  gold: (match) => match.goldEarned,
  damage: (match) => match.damageDealt,
  taken: (match) => match.damageTaken,
  vision: (match) => match.visionScore,
  participation: (match) => match.killParticipation,
  level: (match) => match.level,
  champion: (match) => match.championId,
  queue: (match) => match.queueId,
  win: (match) => {
    if (match.remake || match.abort || typeof match.win !== 'boolean')
      return null
    return match.win ? 1 : 0
  },
}

function matchesRule(match: Match, { field, op, value }: HistoryRule): boolean {
  const actual = readers[field](match)
  if (actual == null) return false
  // 保留战绩中的原始比例，避免 0.29 * 100 低于 29。
  const target =
    field === 'participation' && typeof value === 'number' ? value / 100 : value
  if (op === 'eq') return actual === target
  if (op === 'ne') return actual !== target
  if (typeof actual !== 'number' || typeof target !== 'number') return false
  return op === 'gte' ? actual >= target : actual <= target
}

export function matchesFilter(match: Match, filter: HistoryFilter): boolean {
  const { combine, rules } = filter
  if (rules.length === 0) return true
  return combine === 'all'
    ? rules.every((rule) => matchesRule(match, rule))
    : rules.some((rule) => matchesRule(match, rule))
}

function hasExactKeys(
  input: unknown,
  keys: string[],
): input is Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    return false
  const prototype = Object.getPrototypeOf(input)
  if (prototype !== Object.prototype && prototype !== null) return false
  if (Reflect.ownKeys(input).length !== keys.length) return false
  return keys.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)
    return descriptor != null && Object.hasOwn(descriptor, 'value')
  })
}

function isField(field: unknown): field is HistoryRule['field'] {
  return typeof field === 'string' && Object.hasOwn(readers, field)
}

function parseRule(input: unknown): HistoryRule | null {
  if (!hasExactKeys(input, ['field', 'op', 'value'])) return null
  const { field, op, value } = input
  if (!isField(field)) return null
  if (op !== 'eq' && op !== 'ne' && op !== 'gte' && op !== 'lte') return null
  const isCategory = ['position', 'champion', 'queue', 'win'].includes(field)
  if (isCategory && op !== 'eq' && op !== 'ne') return null
  if (field === 'position') {
    return typeof value === 'string' && positions.includes(value)
      ? { field, op, value }
      : null
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    return null
  if (field === 'participation' && value > 100) return null
  if (field === 'champion' && value === 0) return null
  if (field === 'win' && value !== 0 && value !== 1) return null
  const isContinuous = ['duration', 'kda', 'participation'].includes(field)
  if (!isContinuous && !Number.isSafeInteger(value)) return null
  return { field, op, value }
}

export function parseFilter(input: unknown): HistoryFilter | null {
  if (!hasExactKeys(input, ['combine', 'rules'])) return null
  const { combine, rules } = input
  if (combine !== 'all' && combine !== 'any') return null
  if (!Array.isArray(rules) || rules.length > 8) return null
  if (Object.getPrototypeOf(rules) !== Array.prototype) return null
  // 数组只能包含 length 和连续的自有数据项，不能跳过空洞或读取存取器。
  if (Reflect.ownKeys(rules).length !== rules.length + 1) return null
  const parsed: HistoryRule[] = []
  for (let i = 0; i < rules.length; i++) {
    const item = Object.getOwnPropertyDescriptor(rules, i)
    if (!item || !Object.hasOwn(item, 'value')) return null
    const rule = parseRule(item.value)
    if (!rule) return null
    parsed.push(rule)
  }
  return { combine, rules: parsed }
}
