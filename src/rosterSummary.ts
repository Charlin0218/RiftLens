import { summarize } from './analytics.ts'
import type { Match } from './review.ts'

type RosterRow = {
  playerKey: string | null
  isSelf: boolean
  matches: Match[] | null
}

type Overlap = { keys: string[]; count: number }
type Usage = { count: number; wins: number; latest: number }

function isCount(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

function isSample(match: Match) {
  return (
    match != null &&
    !match.remake &&
    !match.abort &&
    (typeof match.gameId === 'string'
      ? /^[1-9]\d{0,19}$/.test(match.gameId)
      : isCount(match.gameId) && match.gameId > 0) &&
    isCount(match.creation) &&
    match.creation > 0 &&
    match.creation <= 8640000000000000 &&
    (match.queueId == null || isCount(match.queueId)) &&
    isCount(match.durationSec) &&
    match.durationSec > 0 &&
    isCount(match.championId) &&
    match.championId > 0 &&
    typeof match.win === 'boolean' &&
    (match.result === undefined ||
      match.result === (match.win ? 'win' : 'loss')) &&
    isCount(match.kills) &&
    isCount(match.deaths) &&
    isCount(match.assists)
  )
}

function sameSample(left: Match, right: Match) {
  return (
    left.creation === right.creation &&
    (left.queueId ?? null) === (right.queueId ?? null) &&
    left.durationSec === right.durationSec &&
    left.championId === right.championId &&
    left.win === right.win &&
    left.kills === right.kills &&
    left.deaths === right.deaths &&
    left.assists === right.assists
  )
}

// 同一玩家的冲突副本全部排除，后续重复也不能恢复。
function uniqueGames(matches: Match[]) {
  const games = new Map<string, Match>()
  const conflicts = new Set<string>()
  for (const match of matches) {
    const id = String(match.gameId)
    const previous = games.get(id)
    if (previous && !sameSample(previous, match)) conflicts.add(id)
    else games.set(id, match)
  }
  for (const id of conflicts) games.delete(id)
  return games
}

// 先检查全部有效记录，避免个人去重时丢失第三人提供的冲突证据。
function conflictingGames(players: Map<string | null, Match[]>) {
  const times = new Map<string, number>()
  const queues = new Map<string, number>()
  const conflicts = new Set<string>()
  for (const [key, games] of players) {
    if (!key) continue
    const starts = new Map<number, string>()
    for (const match of games) {
      const id = String(match.gameId)
      const otherId = starts.get(match.creation)
      if (otherId !== undefined && otherId !== id) {
        conflicts.add(id)
        conflicts.add(otherId)
      }
      starts.set(match.creation, id)
      if (times.has(id) && times.get(id) !== match.creation) conflicts.add(id)
      times.set(id, match.creation)
      if (match.queueId == null) continue
      if (queues.has(id) && queues.get(id) !== match.queueId) conflicts.add(id)
      queues.set(id, match.queueId)
    }
  }
  return conflicts
}

// 只报告两两同局次数，不使用胜负推断阵营，也不合并成组队关系。
function findOverlaps(
  histories: Map<string, Map<string, Match>>,
  conflicts: Set<string>,
) {
  const pairs: Overlap[] = []
  const keys = [...histories.keys()].sort()
  for (const [index, first] of keys.entries()) {
    const left = histories.get(first)!
    for (const second of keys.slice(index + 1)) {
      const right = histories.get(second)!
      let count = 0
      for (const [id, match] of left) {
        if (conflicts.has(id) || match.queueId == null) continue
        if (right.get(id)?.queueId != null) count++
      }
      if (count >= 2) pairs.push({ keys: [first, second], count })
    }
  }
  return pairs.sort((left, right) => right.count - left.count)
}

// Match 不携带大区或来源。调用方仅传入本次同区、同源、已核验的公开战绩和本人战绩。
export function rosterSummary(rows: RosterRow[]) {
  const players = new Map<string | null, Match[]>()
  for (const { playerKey, isSelf, matches } of rows) {
    const key = playerKey && playerKey.trim() === playerKey ? playerKey : null
    if (!matches?.length || (!key && !isSelf)) continue
    const history = players.get(key) ?? []
    history.push(...matches.filter(isSample))
    players.set(key, history)
  }

  const conflicts = conflictingGames(players)
  const histories = new Map<string, Map<string, Match>>()
  const samples: Match[] = []
  let available = 0
  for (const [key, matches] of players) {
    const games = uniqueGames(matches)
    if (!games.size) continue
    available++
    samples.push(...games.values())
    if (key) histories.set(key, games)
  }

  const { wins, winRate, kda } = summarize(samples)
  return {
    available,
    total: rows.length,
    wins,
    samples: samples.length,
    winRate,
    kda,
    overlaps: findOverlaps(histories, conflicts),
  }
}

export function personalSamples(matches: Match[]) {
  return [...uniqueGames(matches.filter(isSample)).values()].sort(
    (left, right) => right.creation - left.creation,
  )
}

export function topChampions(matches: Match[] | null) {
  const usage = new Map<number, Usage>()
  const games = uniqueGames((matches ?? []).filter(isSample))
  for (const match of games.values()) {
    const stats = usage.get(match.championId) ?? {
      count: 0,
      wins: 0,
      latest: 0,
    }
    stats.count++
    if (match.win) stats.wins++
    stats.latest = Math.max(stats.latest, match.creation)
    usage.set(match.championId, stats)
  }
  return [...usage]
    .sort(
      ([leftId, left], [rightId, right]) =>
        right.count - left.count ||
        right.latest - left.latest ||
        leftId - rightId,
    )
    .slice(0, 3)
    .map(([championId, { count, wins }]) => ({
      championId,
      count,
      wins,
      winRate: (wins * 100) / count,
    }))
}
