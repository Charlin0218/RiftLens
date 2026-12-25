import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

import { MetricBars, MetricTable } from './Comparison.tsx'
import { MatchSelection, RuneComparison } from './PlayerPair.tsx'
import { TimelinePanels } from './TimelinePanels.tsx'
import type { AwardAnimation } from './MatchIcons.tsx'
import { Report, type PlanProps } from './Report.tsx'
import type { Match } from './review.ts'
import type { BoardSummary } from './teamStats.ts'
import { Teams, type TeamSource } from './Teams.tsx'
import './match-detail.css'

const tabs = {
  scoreboard: '计分板',
  charts: '图表',
  stats: '详尽表格',
  runes: '符文',
  builds: '构建',
  events: '事件',
  timeline: '时间线',
  review: '个人复盘',
}
export type DetailTab = keyof typeof tabs

type DetailProps = PlanProps & {
  match: Match
  matches: Match[]
  source: TeamSource
  board: BoardSummary | null
  tab: DetailTab
  setTab: (tab: DetailTab) => void
  award: AwardAnimation
  close: () => void
}

export function MatchDetail({
  match,
  matches,
  source,
  board,
  tab,
  setTab,
  award,
  close,
  ...plan
}: DetailProps) {
  const [modelRequest, setModelRequest] = useState(0)
  const reviewPanel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!modelRequest) return
    const model =
      reviewPanel.current?.querySelector<HTMLDetailsElement>('.model')
    if (model) {
      model.open = true
      model.querySelector('summary')?.focus({ preventScroll: true })
      model.scrollIntoView({ block: 'nearest' })
    }
  }, [modelRequest])

  const isPersonal = !source.viewer || source.viewer.key === 'self'
  const canReview = isPersonal && !match.remake && !match.abort
  const order = (Object.keys(tabs) as DetailTab[]).filter((key) =>
    key === 'review'
      ? canReview
      : source.kind !== 'offline' || key === 'scoreboard',
  )
  function switchTab(event: KeyboardEvent<HTMLDivElement>) {
    const index = order.indexOf(tab)
    const keys: Record<string, DetailTab> = {
      ArrowRight: order[(index + 1) % order.length],
      ArrowLeft: order[(index - 1 + order.length) % order.length],
      Home: 'scoreboard',
      End: order[order.length - 1],
    }
    const next = keys[event.key]
    if (!next) return
    event.preventDefault()
    setTab(next)
    event.currentTarget
      .querySelector<HTMLButtonElement>('#tab-' + next)
      ?.focus()
  }

  return (
    <div className="match-detail" id={'detail-' + match.gameId} tabIndex={-1}>
      <div className="match-detail-bar">
        <div
          className="match-detail-tabs"
          role="tablist"
          aria-label="对局详情"
          onKeyDown={switchTab}
        >
          {order.map((key) => (
            <button
              key={key}
              id={'tab-' + key}
              role="tab"
              aria-selected={tab === key}
              aria-controls={'panel-' + key}
              tabIndex={tab === key ? 0 : -1}
              onClick={() => setTab(key)}
            >
              {tabs[key]}
            </button>
          ))}
        </div>
        <small title={'对局 #' + match.gameId}>
          {source.kind === 'demo' ? '演示阵容' : '对局 #' + match.gameId}
        </small>
        {canReview && (
          <button
            className="match-detail-ai"
            onClick={() => {
              setTab('review')
              setModelRequest((value) => value + 1)
            }}
          >
            <span aria-hidden="true">✦</span> AI 复盘
          </button>
        )}
      </div>
      <div
        id="panel-scoreboard"
        role="tabpanel"
        aria-labelledby="tab-scoreboard"
        hidden={tab !== 'scoreboard'}
      >
        {tab === 'scoreboard' && (
          <Teams source={source} summary={board} award={award} />
        )}
      </div>
      <MatchSelection>
        {tab !== 'review' && tab !== 'scoreboard' && (
          <div
            id={'panel-' + tab}
            role="tabpanel"
            aria-labelledby={'tab-' + tab}
          >
            {!board ? (
              <Teams source={source} summary={board} award={award} />
            ) : tab === 'charts' ? (
              <MetricBars board={board} seconds={match.durationSec} />
            ) : tab === 'stats' ? (
              <MetricTable board={board} />
            ) : tab === 'runes' ? (
              <RuneComparison board={board} />
            ) : board.groups.length === 1 &&
              board.groups[0].players.length === 1 ? (
              <div className="match-unavailable" role="status">
                单人结算未提供可核对的时间线，请在计分板查看本局数据。
              </div>
            ) : (
              <TimelinePanels
                key={[match.gameId, match.creation, match.durationSec].join(
                  ':',
                )}
                game={match}
                viewer={source.viewer}
                isDemo={source.kind === 'demo'}
                board={board}
                tab={tab}
                change={setTab}
              />
            )}
          </div>
        )}
      </MatchSelection>
      {canReview && (
        <div
          ref={reviewPanel}
          id="panel-review"
          role="tabpanel"
          aria-labelledby="tab-review"
          hidden={tab !== 'review'}
        >
          <Report match={match} matches={matches} {...plan} />
        </div>
      )}
      <div className="detail-actions">
        {source.kind === 'lobby' && isPersonal && source.openReplay && (
          <button
            className="match-replay"
            onClick={() => source.openReplay?.(String(match.gameId))}
          >
            查看本局录像
          </button>
        )}
        <button className="match-close" onClick={close}>
          收起本局 <span aria-hidden="true">⌃</span>
        </button>
      </div>
    </div>
  )
}
