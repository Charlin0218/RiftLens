import { summarize } from './analytics.ts'
import { hero, lane, mode } from './matches.ts'
import type { Match } from './review.ts'
import { personalSamples } from './rosterSummary.ts'

export const breakdowns = {
  champion: '英雄',
  queue: '模式',
  lane: '分路',
  flash: '闪现位置',
  period: '开局时段',
  weekday: '星期',
}
export type Breakdown = keyof typeof breakdowns

export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
export const periods = [
  '00:00–06:00',
  '06:00–12:00',
  '12:00–18:00',
  '18:00–24:00',
]

// Keep the chart in the same local time as the match rows.
function slot(match: Match) {
  const start = new Date(match.creation)
  return {
    day: (start.getDay() + 6) % 7,
    period: Math.floor(start.getHours() / 6),
  }
}

function timeGrid(rows: Match[]) {
  const grid = periods.map(() => weekdays.map((): Match[] => []))
  for (const match of rows) {
    const { day, period } = slot(match)
    grid[period][day].push(match)
  }
  return grid.map((cells) => cells.map(summarize))
}

function flash(match: Match) {
  const first = match.loadout?.spell1Id
  const second = match.loadout?.spell2Id
  if (first === second) return null
  if (first === 4) return 'D 闪现'
  if (second === 4) return 'F 闪现'
  return first && second ? '未带闪现' : null
}

function describe(match: Match, group: Breakdown) {
  if (group === 'champion') return hero(match)
  if (group === 'queue') return match.queueId == null ? null : mode(match)
  if (group === 'lane') return lane(match)
  if (group === 'period') return periods[slot(match).period]
  if (group === 'weekday') return weekdays[slot(match).day]
  return flash(match)
}

function streaks(rows: Match[]) {
  let run = 0
  let wins = 0
  let losses = 0
  let current = 0
  let previous: boolean | undefined
  for (const row of rows) {
    if (previous !== undefined && previous !== row.win && current === 0)
      current = run
    run = row.win === previous ? run + 1 : 1
    previous = row.win
    if (row.win) wins = Math.max(wins, run)
    else losses = Math.max(losses, run)
  }
  return { current: current || run, wins, losses }
}

// The caller supplies a single player and source. Never bridge profiles or history pages here.
export function performance(matches: Match[], group: Breakdown, limit: number) {
  const all = personalSamples(matches)
  const rows = limit > 0 ? all.slice(0, limit) : all
  const groups = new Map<string, Match[]>()
  for (const match of rows) {
    const name = describe(match, group)
    const key =
      group === 'champion'
        ? 'champion-' + match.championId
        : group === 'queue'
          ? 'queue-' + (match.queueId ?? 'unknown')
          : (name ?? 'unknown')
    const existing = groups.get(key)
    if (existing) existing.push(match)
    else groups.set(key, [match])
  }
  const items = [...groups.entries()]
    .map(([key, games]) => {
      const first = games[0]
      return {
        key,
        first,
        label: describe(first, group) ?? '未提供',
        count: games.length,
        stats: summarize(games),
      }
    })
    .sort((left, right) => {
      if (group === 'period')
        return slot(left.first).period - slot(right.first).period
      if (group === 'weekday')
        return slot(left.first).day - slot(right.first).day
      return right.count - left.count
    })
  return {
    rows,
    items,
    grid: group === 'period' || group === 'weekday' ? timeGrid(rows) : null,
    excluded: matches.length - all.length,
    total: summarize(rows),
    streaks: streaks(rows),
  }
}
