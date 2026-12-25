import {
  parseFilter,
  type HistoryFilter,
  type HistoryRule,
} from './historyFilters.ts'

export const maxPresets = 50
export const maxNameLength = 40
export const filtersKey = 'riftlens.match-filters.v1'
export type Preset = { name: string; filter: HistoryFilter }
export const fields: Record<HistoryRule['field'], string> = {
  position: '分路',
  duration: '时长（分钟）',
  kills: '击杀',
  deaths: '死亡',
  assists: '助攻',
  kda: 'KDA',
  cs: '补刀',
  gold: '经济',
  damage: '对英雄伤害',
  taken: '承伤',
  vision: '视野得分',
  participation: '参团率（%）',
  level: '等级',
  champion: '英雄',
  queue: '队列',
  win: '胜负',
}
export const operations: Record<HistoryRule['op'], string> = {
  eq: '等于',
  ne: '不等于',
  gte: '至少',
  lte: '至多',
}
export const positions = {
  TOP: '上路',
  JUNGLE: '打野',
  MIDDLE: '中路',
  BOTTOM: '下路',
  UTILITY: '辅助',
}
export function initialRule(
  field: HistoryRule['field'],
  champion: number,
  queue: number,
): HistoryRule {
  if (field === 'position') return { field, op: 'eq', value: 'MIDDLE' }
  if (field === 'champion') return { field, op: 'eq', value: champion }
  if (field === 'queue') return { field, op: 'eq', value: queue }
  if (field === 'win') return { field, op: 'eq', value: 1 }
  const value =
    field === 'participation'
      ? 50
      : field === 'duration'
        ? 20
        : field === 'kda'
          ? 3
          : field === 'deaths'
            ? 5
            : 1
  return { field, op: field === 'deaths' ? 'lte' : 'gte', value }
}

export function presetName(name: string) {
  return name.trim().replace(/\s+/gu, ' ')
}

function validName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.trim() === name &&
    name.length > 0 &&
    name.length <= maxNameLength &&
    !/[\u0000-\u001f\u007f]/.test(name)
  )
}
export function parsePresets(raw: string | null): Preset[] {
  if (raw === null) return []
  if (raw.length > 65536) throw new RangeError('筛选预设文件过大。')
  const entries = JSON.parse(raw)
  if (!Array.isArray(entries) || entries.length > maxPresets)
    throw new RangeError('筛选预设格式不兼容。')
  const names = new Set<string>()
  return entries.map((entry) => {
    const filter = parseFilter(entry?.filter)
    const name = entry?.name
    if (
      !filter?.rules.length ||
      !validName(name) ||
      names.has(name) ||
      Object.keys(entry).length !== 2
    )
      throw new RangeError('筛选预设格式不兼容。')
    names.add(name)
    return { name, filter }
  })
}

export function savePresets(
  storage: Pick<Storage, 'setItem' | 'getItem'>,
  previous: Preset[],
  next: Preset[],
) {
  const current = parsePresets(storage.getItem(filtersKey))
  if (JSON.stringify(previous) !== JSON.stringify(current))
    throw new RangeError('筛选预设已更改，请重新打开筛选窗口。')
  const validated = parsePresets(JSON.stringify(next))
  const saved = new Set(current.map((item) => item.name))
  const seen = new Set(current.map((item) => presetName(item.name)))
  for (const item of validated) {
    if (saved.has(item.name)) continue
    const canonical = presetName(item.name)
    if (seen.has(canonical)) throw new RangeError('已存在同名预设。')
    seen.add(canonical)
  }
  storage.setItem(filtersKey, JSON.stringify(validated))
  return validated
}
