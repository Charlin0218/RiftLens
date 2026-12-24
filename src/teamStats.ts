import type { Board } from '../desktop/lobby.cts'
import { summarize } from './analytics.ts'
import { outcome } from './matches.ts'
import { isFiveAside, matchMvp } from './mvp.ts'
import type { Loadout, Match } from './review.ts'

export type Member = Board['members'][number] & { viewLabel?: 'TA' }
type Metric = 'gold' | 'damage' | 'damageTaken' | 'kills' | 'deaths' | 'assists'

export function fraction(value: number | null, total: number | null) {
  return value == null || !total || value > total ? null : value / total
}

function teamTotals(members: Member[], isComplete: boolean) {
  function total(field: Metric) {
    if (!isComplete || members.some((row) => row[field] === null)) return null
    return members.reduce((sum, row) => sum + row[field]!, 0)
  }
  return {
    kills: total('kills'),
    deaths: total('deaths'),
    assists: total('assists'),
    gold: total('gold'),
    damage: total('damage'),
    damageTaken: total('damageTaken'),
  }
}

export function summarizeBoard(
  input: Board,
  win: boolean,
  isOther = false,
  resultFlags?: Pick<Match, 'abort' | 'remake'>,
) {
  const status = outcome({ ...resultFlags, win })
  const board = isOther
    ? {
        ...input,
        members: input.members.map((row) =>
          row.isSelf ? { ...row, viewLabel: 'TA' as const } : row,
        ),
      }
    : input
  const self: Member | undefined = board.members.find((row) => row.isSelf)
  if (!self || board.members.filter((row) => row.isSelf).length !== 1)
    return null
  const teams = new Map<number, Member[]>([[self.team, []]])
  for (const member of board.members) {
    const group = teams.get(member.team) ?? []
    group.push(member)
    teams.set(member.team, group)
  }
  const isStandard = !board.arena && isFiveAside(board.members)
  const groups = Array.from(teams, ([team, players]) => {
    const isOwn = team === self.team
    const placement = players.find((row) => row.placement)?.placement
    const title = board.arena
      ? isOwn
        ? isOther
          ? 'TA 的小队'
          : '我的小队'
        : '对手 · 小队 ' + team
      : isOwn
        ? isOther
          ? 'TA 方'
          : '我方'
        : '敌方'
    const result = !status.counted
      ? status.label
      : board.arena
        ? placement
          ? '第 ' + placement + ' 名'
          : ''
        : isOwn === win
          ? '胜利'
          : '失败'
    return {
      team,
      title,
      result,
      players,
      isOwn,
      objectives: board.objectives?.[team],
      totals: teamTotals(players, isStandard),
    }
  })
  return {
    self,
    groups,
    isStandard,
    mvp: status.counted ? matchMvp(board, win) : null,
  }
}

export type BoardSummary = NonNullable<ReturnType<typeof summarizeBoard>>

function mergeLoadout(
  summary?: Loadout,
  detail?: Loadout,
): Loadout | undefined {
  if (!summary || !detail) return detail ?? summary
  return {
    items: detail.items.map((item, index) => item ?? summary.items[index]),
    spell1Id:
      detail.spell1Id ??
      (summary.spell1Id === detail.spell2Id ? null : summary.spell1Id),
    spell2Id:
      detail.spell2Id ??
      (summary.spell2Id === detail.spell1Id ? null : summary.spell2Id),
    keystoneId: detail.keystoneId ?? summary.keystoneId,
    secondaryStyleId: detail.secondaryStyleId ?? summary.secondaryStyleId,
  }
}

// The result is for display and personal analysis only. Never spread a player
// record here: it also contains the summoner name and team membership.
export function enrichMatch(match: Match, board: BoardSummary | null): Match {
  if (!board) return match
  const { self, groups } = board
  const killParticipation = fraction(
    match.kills + match.assists,
    groups[0].totals.kills,
  )
  return {
    ...match,
    cs: self.cs ?? match.cs,
    damageDealt: self.damage ?? match.damageDealt,
    damageTaken: self.damageTaken ?? match.damageTaken,
    goldEarned: self.gold ?? match.goldEarned,
    visionScore: self.vision ?? match.visionScore,
    level: self.level ?? match.level,
    loadout: mergeLoadout(match.loadout, self.loadout),
    killParticipation: killParticipation ?? match.killParticipation,
  }
}

export function centerGames(
  matches: Match[],
  boards?: Record<string, Board>,
  isOther = false,
) {
  return matches.map((match) => {
    const id = String(match.gameId)
    const snapshot = boards?.[id]
    const board = snapshot
      ? summarizeBoard(snapshot, match.win, isOther, match)
      : null
    return { id, board, match: enrichMatch(match, board) }
  })
}

// Retain only personal statistics for the same verified lobby session.
export function refreshMatches(previous: Match[], incoming: Match[]): Match[] {
  const known = new Map(previous.map((match) => [String(match.gameId), match]))
  return incoming.map((match) => {
    const old = known.get(String(match.gameId))
    if (
      !old ||
      old.creation !== match.creation ||
      old.durationSec !== match.durationSec ||
      old.championId !== match.championId ||
      outcome(old).label !== outcome(match).label ||
      old.win !== match.win ||
      old.kills !== match.kills ||
      old.deaths !== match.deaths ||
      old.assists !== match.assists ||
      old.queueId !== match.queueId
    )
      return match
    return {
      ...match,
      cs: match.cs ?? old.cs,
      level: match.level ?? old.level,
      goldEarned: match.goldEarned ?? old.goldEarned,
      visionScore: match.visionScore ?? old.visionScore,
      damageDealt: match.damageDealt ?? old.damageDealt,
      damageTaken: match.damageTaken ?? old.damageTaken,
      damageToTowers: match.damageToTowers ?? old.damageToTowers,
      killParticipation: match.killParticipation ?? old.killParticipation,
      loadout: mergeLoadout(old.loadout, match.loadout),
    }
  })
}

export function recentSummary(matches: Match[]) {
  const valid = matches.filter((match) => !match.remake && !match.abort)
  const farm = valid.flatMap((row) => (row.cs == null ? [] : [row.cs]))
  return {
    ...summarize(valid),
    averageCs: farm.length
      ? farm.reduce((sum, cs) => sum + cs, 0) / farm.length
      : null,
    participationCount: valid.filter((row) => row.killParticipation != null)
      .length,
  }
}
