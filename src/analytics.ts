import type { Match } from './review.ts'

type Summary = {
  wins: number
  losses: number
  winRate: number | null
  kda: number | null
  farm: number | null
  participation: number | null
}

function ratio(total: number, denominator: number): number | null {
  return denominator === 0 ? null : total / denominator
}

export function summarize(matches: Match[]): Summary {
  let wins = 0
  let losses = 0
  let totalTakedowns = 0
  let totalDeaths = 0
  let farmSum = 0
  let farmCount = 0
  let participationSum = 0
  let participationCount = 0

  for (const match of matches) {
    if (match.remake || match.abort) continue

    if (match.win === true) wins++
    if (match.win === false) losses++

    const { kills, assists, deaths, cs, durationSec, killParticipation } = match
    if (kills != null && assists != null && deaths != null) {
      totalTakedowns += kills + assists
      totalDeaths += deaths
    }
    if (cs != null && durationSec > 0) {
      farmSum += (cs * 60) / durationSec
      farmCount++
    }
    if (killParticipation != null) {
      participationSum += killParticipation * 100
      participationCount++
    }
  }

  return {
    wins,
    losses,
    winRate: ratio(wins * 100, wins + losses),
    kda: ratio(totalTakedowns, totalDeaths),
    farm: ratio(farmSum, farmCount),
    participation: ratio(participationSum, participationCount),
  }
}

export function baseline(match: Match, matches: Match[]): Match[] {
  if (match.queueId == null) return []

  const candidates = matches
    .filter(
      (candidate) =>
        !candidate.remake &&
        !candidate.abort &&
        candidate.creation < match.creation &&
        candidate.championId === match.championId &&
        candidate.queueId === match.queueId,
    )
    .sort((left, right) => right.creation - left.creation)

  const seenIds = new Set([String(match.gameId)])
  const history: Match[] = []
  for (const candidate of candidates) {
    const gameId = String(candidate.gameId)
    if (seenIds.has(gameId)) continue
    seenIds.add(gameId)
    history.push(candidate)
    if (history.length === 20) break
  }
  return history
}
