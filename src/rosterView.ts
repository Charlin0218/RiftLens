import type { PlayerDirectory } from '../desktop/players.cts'
import { summarize } from './analytics.ts'
import type { Recent } from './playerHistory.ts'
import type { Match } from './review.ts'
import { rosterSummary, topChampions } from './rosterSummary.ts'

export type Session = Awaited<ReturnType<PlayerDirectory['roster']>>
export type Game = Extract<Session, { state: 'ready' }>
type Player = Game['players'][number]

function playerView(
  player: Player,
  records: Record<string, Recent>,
  own: Match[],
  queueId?: number,
) {
  const recent: Recent = player.isSelf
    ? { state: 'ready', matches: own, name: player.name }
    : player.playerKey
      ? (records[player.playerKey] ?? { state: 'loading' })
      : { state: 'hidden' }
  const matches =
    recent.state === 'ready'
      ? recent.matches.filter(
          (match) => queueId === undefined || match.queueId === queueId,
        )
      : null
  const name =
    player.name ||
    (recent.state === 'ready' && recent.name) ||
    (player.isSelf ? '我' : player.playerKey ? '召唤师' : '匿名玩家')
  return {
    ...player,
    name,
    recent,
    matches,
    stats: summarize(matches ?? []),
    champions: topChampions(matches),
  }
}
export type PlayerView = ReturnType<typeof playerView>

export function rosterView(
  game: Game,
  records: Record<string, Recent>,
  own: Match[],
  queueId?: number,
) {
  const players = game.players.map((player) =>
    playerView(player, records, own, queueId),
  )
  const sides = ['own', 'other', 'all'] as const
  return sides.flatMap((side) => {
    const members = players.filter((player) => player.side === side)
    if (!members.length) return []
    const names = new Map(
      members.map((member) => [member.playerKey, member.name]),
    )
    const summary = rosterSummary(members)
    return [
      {
        side,
        members,
        summary,
        name: side === 'own' ? '我方' : side === 'other' ? '敌方' : '参赛玩家',
        common: summary.overlaps.map((pair) => ({
          names: pair.keys.map((key) => names.get(key)!).join(' 与 '),
          count: pair.count,
        })),
      },
    ]
  })
}

export function recentResult(match: Match) {
  if (match.abort) return { label: '中止', style: 'neutral' }
  if (match.remake) return { label: '重开', style: 'neutral' }
  return match.win
    ? { label: '胜', style: 'won' }
    : { label: '负', style: 'lost' }
}
