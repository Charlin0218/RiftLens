import type { Board } from '../desktop/lobby.cts'

export type MvpMember = Pick<
  Board['members'][number],
  | 'team'
  | 'isSelf'
  | 'kills'
  | 'deaths'
  | 'assists'
  | 'cs'
  | 'gold'
  | 'damage'
  | 'vision'
>

export const mvpExplanation =
  'RiftLens 本地评选，非官方结果。比较胜方五人各项数值占本队合计的比例，伤害权重 35%、KDA 25%、经济 20%、视野 10%、补刀 10%。零死亡按 1 计算，整队为零的指标不计分。'

export function isFiveAside(members: readonly MvpMember[]) {
  return (
    members.length === 10 &&
    members.filter((member) => member.team === 100).length === 5 &&
    members.filter((member) => member.team === 200).length === 5 &&
    members.filter((member) => member.isSelf).length === 1
  )
}

function metrics(member: MvpMember) {
  const { damage, kills, deaths, assists, gold, vision, cs } = member
  if (
    damage == null ||
    kills == null ||
    deaths == null ||
    assists == null ||
    gold == null ||
    vision == null ||
    cs == null
  )
    return null
  const counts = [damage, kills, deaths, assists, gold, vision, cs]
  if (!counts.every((value) => Number.isSafeInteger(value) && value >= 0))
    return null
  return [damage, (kills + assists) / Math.max(deaths, 1), gold, vision, cs]
}

export function findMvpMemberIndex(
  members: readonly MvpMember[],
  win: boolean,
): number | null {
  if (!isFiveAside(members) || typeof win !== 'boolean') return null
  const ownTeam = members.find((member) => member.isSelf)?.team
  const winners: { index: number; values: number[] }[] = []
  for (const [index, member] of members.entries()) {
    const values = metrics(member)
    if (!values) return null
    if ((member.team === ownTeam) === win) winners.push({ index, values })
  }
  const weights = [35, 25, 20, 10, 10]
  const totals = weights.map((_, index) =>
    winners.reduce((sum, candidate) => sum + candidate.values[index], 0),
  )
  const scores = winners.map(({ index, values }) => ({
    index,
    score: weights.reduce(
      (sum, weight, column) =>
        totals[column] === 0
          ? sum
          : sum + (weight * values[column]) / totals[column],
      0,
    ),
  }))
  scores.sort((left, right) => right.score - left.score)
  // Compare without rounding. An equal score must never depend on row order.
  if (Math.abs(scores[0].score - scores[1].score) < 1e-9) return null
  return scores[0].index
}

export function matchMvp(board: Board, win: boolean) {
  if (board.arena || !board.hasVerifiedRoster) return null
  const index = findMvpMemberIndex(board.members, win)
  return index === null ? null : board.members[index]
}
