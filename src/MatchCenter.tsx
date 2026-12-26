import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import { AdvancedFilters } from './AdvancedFilters.tsx'
import { matchesFilter, type HistoryFilter } from './historyFilters.ts'
import { ChampionArt } from './ChampionArt.tsx'
import { MatchDetail, type DetailTab } from './MatchDetail.tsx'
import { Portrait, type AwardAnimation } from './MatchIcons.tsx'
import { percent } from './MatchNumbers.tsx'
import { MatchRow } from './MatchRow.tsx'
import { hero, mode, outcome } from './matches.ts'
import type { ReviewPlan } from './Report.tsx'
import type { Match } from './review.ts'
import { type centerGames, recentSummary } from './teamStats.ts'
import type { TeamSource } from './Teams.tsx'
import './match-center.css'

function Overview({ matches }: { matches: Match[] }) {
  const summary = recentSummary(matches)
  return (
    <section className="match-overview" aria-label="近期战绩概览">
      <div className="match-rate">
        <span
          className="overview-ring"
          style={{ '--rate': (summary.winRate ?? 0) + '%' } as CSSProperties}
        >
          <b>
            {summary.winRate === null ? '—' : Math.round(summary.winRate) + '%'}
          </b>
        </span>
        <div>
          <small>近期胜率</small>
          <b>
            <span className="won">{summary.wins} 胜</span>{' '}
            <span className="lost">{summary.losses} 负</span>
          </b>
        </div>
      </div>
      <div>
        <small>整体 KDA</small>
        <b>{summary.kda?.toFixed(2) ?? '—'}</b>
      </div>
      <div>
        <small>平均参团 · {summary.participationCount} 局</small>
        <b>
          {summary.participation == null
            ? '—'
            : Math.round(summary.participation) + '%'}
        </b>
      </div>
      <div>
        <small>场均补刀</small>
        <b>{summary.averageCs?.toFixed(0) ?? '—'}</b>
      </div>
      <div className="overview-recent">
        <small>最近五局</small>
        <b>
          {matches.length
            ? matches.slice(0, 5).map((match) => (
                <span
                  key={match.gameId}
                  title={outcome(match).label}
                  className={
                    !outcome(match).counted ? '' : match.win ? 'won' : 'lost'
                  }
                >
                  {outcome(match).short}
                </span>
              ))
            : '—'}
        </b>
      </div>
    </section>
  )
}

function championStats(matches: Match[]) {
  const heroes = new Map<
    number,
    { name: string; id: number; count: number; wins: number }
  >()
  for (const match of matches) {
    const id = match.championId
    const stats = heroes.get(id) ?? { id, name: hero(match), count: 0, wins: 0 }
    if (outcome(match).counted) {
      stats.count++
      if (match.win) stats.wins++
    }
    heroes.set(id, stats)
  }
  return Array.from(heroes.values()).sort(
    (left, right) => right.count - left.count,
  )
}

type CenterProps = {
  games: ReturnType<typeof centerGames>
  awards: Omit<AwardAnimation, 'gameId'>
  source: TeamSource
  initial: number
  sourceLabel: string
  reviewLatest: boolean
}

function useDisclosure(initial: string | null) {
  const [expandedId, setExpandedId] = useState(initial)
  const anchor = useRef<{ row: HTMLButtonElement; top: number } | null>(null)
  const currentRow = useRef<HTMLButtonElement>(null)
  function toggle(row: HTMLButtonElement, id: string | null) {
    anchor.current = { row, top: row.getBoundingClientRect().top }
    setExpandedId(id === expandedId ? null : id)
  }
  function close() {
    if (currentRow.current) toggle(currentRow.current, null)
  }
  useLayoutEffect(() => {
    const clicked = anchor.current
    anchor.current = null
    if (!clicked?.row.isConnected) return
    const { row, top } = clicked
    const bounds = row.getBoundingClientRect()
    const target = Math.max(
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 8,
      Math.min(top, window.innerHeight - bounds.height - (expandedId ? 82 : 8)),
    )
    window.scrollBy(0, bounds.top - target)
    if (!expandedId) row.focus({ preventScroll: true })
  }, [expandedId])
  return {
    expandedId,
    currentRow,
    close,
    toggle,
    clear: () => setExpandedId(null),
  }
}

export function MatchCenter({
  games,
  awards,
  initial,
  source,
  sourceLabel,
  reviewLatest,
}: CenterProps) {
  const matches = games.map((game) => game.match)
  const reviewable = reviewLatest
    ? matches.find((row) => outcome(row).counted)
    : null
  const latest = reviewable ? String(reviewable.gameId) : null
  const { expandedId, currentRow, close, toggle, clear } = useDisclosure(latest)
  const [champion, setChampion] = useState(initial)
  const championSelect = useRef<HTMLSelectElement>(null)
  const [advanced, setAdvanced] = useState<HistoryFilter>({
    combine: 'all',
    rules: [],
  })
  const [queue, setQueue] = useState('')
  const [result, setResult] = useState('全部')
  const [tabs, setTabs] = useState<Record<string, DetailTab>>(() =>
    latest ? { [latest]: 'review' } : {},
  )
  const [plans, setPlans] = useState<Record<string, ReviewPlan>>({})
  const heroes = championStats(matches)
  const modes = [...new Set(matches.map(mode))]
  if (champion && !heroes.some((item) => item.id === champion)) setChampion(0)
  if (queue && !modes.includes(queue)) setQueue('')
  const basic = games.filter(
    ({ match }) =>
      (!queue || mode(match) === queue) &&
      (!champion || match.championId === champion) &&
      (result === '全部' || outcome(match).label === result),
  )
  const rows = basic.filter(({ match }) => matchesFilter(match, advanced))
  const active = rows.find((row) => row.id === expandedId)
  if (expandedId && !active) clear()
  const featured = active ?? rows[0] ?? games[0]
  if (!featured)
    return (
      <main className="match-center">
        <section className="empty" role="status">
          <h1>暂无对局</h1>
          <p>导入战绩，或前往「连接与同步」读取最近对局。</p>
        </section>
      </main>
    )
  const championId = featured.match.championId
  const isFiltered =
    !!champion || !!queue || result !== '全部' || !!advanced.rules.length
  function resetFilters() {
    setChampion(0)
    setQueue('')
    setResult('全部')
    setAdvanced({ combine: 'all', rules: [] })
    championSelect.current?.focus()
  }
  return (
    <main className="match-center">
      <aside className="match-profile" aria-label="账号摘要">
        <div className="match-profile-art">
          <ChampionArt key={championId} championId={championId} />
          <b title={featured.board?.self.name ?? undefined}>
            {featured.board?.self.name ?? '本人战绩'}
          </b>
          <small title={sourceLabel}>{sourceLabel}</small>
        </div>
        <section className="match-common">
          <h2>常用英雄</h2>
          {heroes
            .filter((row) => row.count)
            .slice(0, 3)
            .map(({ id, name, count, wins }) => (
              <button
                key={id}
                title={name + ' · ' + wins + ' 胜 ' + (count - wins) + ' 负'}
                aria-pressed={champion === id}
                onClick={() => setChampion(champion === id ? 0 : id)}
              >
                <Portrait id={id} />
                <b>{name}</b>
                <small>
                  {count} 局 · {percent(wins / count)}
                </small>
              </button>
            ))}
        </section>
        <p className="match-profile-tip">
          点击展开，按 <kbd>Esc</kbd> 收起。
        </p>
      </aside>
      <div className="match-center-content">
        <Overview matches={rows.map((row) => row.match)} />
        <div className="match-list-heading">
          <h1>
            最近对局
            <small role="status" aria-atomic="true">
              {isFiltered ? rows.length + ' / ' + games.length : rows.length} 局
            </small>
          </h1>
          <div className="match-filters">
            <select
              ref={championSelect}
              aria-label="英雄筛选"
              data-active={!!champion}
              value={champion}
              onChange={(event) => setChampion(Number(event.target.value))}
            >
              <option value={0}>全部英雄</option>
              {heroes.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="模式筛选"
              data-active={!!queue}
              value={queue}
              onChange={(event) => setQueue(event.target.value)}
            >
              <option value="">全部模式</option>
              {modes.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <select
              aria-label="胜负筛选"
              data-active={result !== '全部'}
              value={result}
              onChange={(event) => setResult(event.target.value)}
            >
              <option value="全部">全部胜负</option>
              <option>胜利</option>
              <option>失败</option>
              <option>重开</option>
              <option>中止</option>
            </select>
            <AdvancedFilters
              matches={basic.map((row) => row.match)}
              filter={advanced}
              apply={setAdvanced}
            />
            {isFiltered && rows.length > 0 && (
              <button className="reset-filters" onClick={resetFilters}>
                重置筛选
              </button>
            )}
          </div>
        </div>
        <div className="match-list">
          {rows.map(({ id, board, match }) => {
            const isExpanded = expandedId === id
            const tab =
              tabs[id] === 'review' && !outcome(match).counted
                ? 'scoreboard'
                : (tabs[id] ?? 'scoreboard')
            return (
              <article
                key={id}
                className="match-item"
                data-game-id={id}
                onKeyDown={(event) => {
                  if (
                    isExpanded &&
                    event.key === 'Escape' &&
                    !event.defaultPrevented &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    close()
                  }
                }}
              >
                <MatchRow
                  match={match}
                  board={board}
                  isOffline={source.kind === 'offline'}
                  hasError={source.kind === 'lobby' && !!source.errors[id]}
                  isExpanded={isExpanded}
                  isBoardVisible={isExpanded && tab === 'scoreboard'}
                  rowRef={isExpanded ? currentRow : null}
                  onToggle={(row) => toggle(row, id)}
                />
                {isExpanded && (
                  <MatchDetail
                    key={[
                      id,
                      match.creation,
                      match.durationSec,
                      match.championId,
                      match.queueId,
                      outcome(match).label,
                      match.kills,
                      match.deaths,
                      match.assists,
                    ].join(':')}
                    match={match}
                    matches={matches}
                    source={source}
                    board={board}
                    tab={tab}
                    setTab={(next) =>
                      setTabs((current) => ({ ...current, [id]: next }))
                    }
                    plan={plans[id]}
                    onPlan={(plan) =>
                      setPlans((current) => ({ ...current, [id]: plan }))
                    }
                    award={{ gameId: id, ...awards }}
                    close={close}
                  />
                )}
              </article>
            )
          })}
        </div>
        {!rows.length && (
          <section className="empty">
            <h2>没有符合条件的对局。</h2>
            <p>试试放宽条件，或重置筛选查看全部 {games.length} 局。</p>
            <button className="primary" onClick={resetFilters}>
              重置筛选
            </button>
          </section>
        )}
      </div>
    </main>
  )
}
