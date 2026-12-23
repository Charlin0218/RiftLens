import { useEffect, useState } from 'react'

import type { Board, readTeams } from '../desktop/lobby.cts'
import type { AwardAnimation } from './MatchIcons.tsx'
import { Scoreboard } from './Scoreboard.tsx'
import type { BoardSummary } from './teamStats.ts'

type Reply = Awaited<ReturnType<typeof readTeams>>
export type TeamSource =
  | { kind: 'offline' }
  | { kind: 'demo'; boards: Record<string, Board> }
  | {
      kind: 'lobby'
      boards: Record<string, Board>
      receiveTeam: (id: string, result: Reply) => void
    }

function LoadTeam({
  gameId,
  source,
}: {
  gameId: string
  source: Extract<TeamSource, { kind: 'lobby' }>
}) {
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const bridge = window.riftlens
    if (!bridge) return
    let cancelled = false
    setError('')
    bridge
      .teams(gameId)
      .then((reply) => {
        if (cancelled) return
        if (reply.state === 'ready' || reply.state === 'changed') {
          source.receiveTeam(gameId, reply)
          return
        }
        setError(
          reply.state === 'incomplete'
            ? '本局结算不完整，无法确认双方阵容。'
            : reply.state === 'timeout'
              ? '读取双方结算超时，请稍后重试。'
              : '暂时无法读取双方结算，请检查大厅连接。',
        )
      })
      .catch((reason) => {
        console.warn(
          '双方结算读取失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        if (!cancelled) setError('暂时无法读取双方结算，请检查大厅连接。')
      })
    return () => {
      cancelled = true
    }
    // A new snapshot invalidates earlier replies even for the same game ID.
  }, [gameId, source.boards, attempt])
  if (!error) return <section role="status">正在读取双方结算…</section>
  return (
    <section className="line">
      <span role="alert">{error}</span>
      <button onClick={() => setAttempt((value) => value + 1)}>重试</button>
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
