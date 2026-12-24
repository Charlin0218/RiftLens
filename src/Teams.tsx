import { useEffect } from 'react'

import type { rosterLoader } from './rosterLoader.ts'
import type { AwardAnimation } from './MatchIcons.tsx'
import { Scoreboard } from './Scoreboard.tsx'
import type { BoardSummary } from './teamStats.ts'

export type PlayerView = { key: string; page: number }
export type TeamSource = { viewer?: PlayerView } & (
  | { kind: 'offline' }
  | { kind: 'demo' }
  | {
      kind: 'lobby'
      openReplay?: (gameId: string) => void
      loader: ReturnType<typeof rosterLoader>
      errors: Record<string, string>
    }
)

function LoadTeam({
  gameId,
  source,
}: {
  gameId: string
  source: Extract<TeamSource, { kind: 'lobby' }>
}) {
  const error = source.errors[gameId]
  useEffect(() => {
    if (!error) source.loader.prioritize(gameId)
  }, [source.loader, gameId, error])
  if (!error) return <section role="status">正在读取双方结算…</section>
  return (
    <section className="line">
      <span role="alert">{error}</span>
      <button onClick={() => source.loader.prioritize(gameId)}>重试</button>
    </section>
  )
}

export function Teams({
  source,
  summary,
  award,
}: {
  source: TeamSource
  summary: BoardSummary | null
  award: AwardAnimation
}) {
  if (summary) return <Scoreboard summary={summary} award={award} />
  if (source.kind === 'lobby' && window.riftlens)
    return <LoadTeam gameId={award.gameId} source={source} />
  return (
    <section className="match-unavailable">
      当前仅有个人结算。可切换到「个人复盘」，或在「连接与同步」连接国服大厅查看近期对局。
    </section>
  )
}
