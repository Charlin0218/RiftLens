import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

import type { AwardAnimation } from './MatchIcons.tsx'
import { Report, type PlanProps } from './Report.tsx'
import type { Match } from './review.ts'
import type { BoardSummary } from './teamStats.ts'
import { Teams, type TeamSource } from './Teams.tsx'
import './match-detail.css'

const tabs = { scoreboard: '计分板', review: '个人复盘' }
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

  function switchTab(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, DetailTab> = {
      ArrowRight: tab === 'review' ? 'scoreboard' : 'review',
      ArrowLeft: tab === 'review' ? 'scoreboard' : 'review',
      Home: 'scoreboard',
      End: 'review',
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
          {(['scoreboard', 'review'] as const).map((key) => (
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
        <button
          className="match-detail-ai"
          onClick={() => {
            setTab('review')
            setModelRequest((value) => value + 1)
          }}
        >
          <span aria-hidden="true">✦</span> AI 复盘
        </button>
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
      <div
        ref={reviewPanel}
        id="panel-review"
        role="tabpanel"
        aria-labelledby="tab-review"
        hidden={tab !== 'review'}
      >
        <Report match={match} matches={matches} {...plan} />
      </div>
      <button className="match-close" onClick={close}>
        收起本局 <span aria-hidden="true">⌃</span>
      </button>
    </div>
  )
}
