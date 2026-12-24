import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { useBlockedPlayers } from './PlayerAccess.tsx'
import { summarize } from './analytics.ts'
import { heroes } from './champions.ts'
import { Items, Portrait, Spells } from './MatchIcons.tsx'
import { compact, Kda, percent } from './MatchNumbers.tsx'
import { date, duration, hero, mode } from './matches.ts'
import {
  loadPlayer,
  statusLabel,
  type Recent,
  type Target,
} from './playerHistory.ts'
import type { Match } from './review.ts'
import './player-history.css'

type OpenPlayer = (player: Target, gameId?: string, recent?: Recent) => void
const Inspector = createContext<OpenPlayer | null>(null)

export function PlayerLink({
  player,
  children,
  title,
  className,
  gameId,
  recent,
}: {
  player: Target
  children: ReactNode
  title?: string
  className?: string
  gameId?: string
  recent?: Recent
}) {
  const inspect = useContext(Inspector)
  if (!inspect || (!player.playerKey && !player.isSelf))
    return (
      <span className={className} title="玩家身份未公开">
        {children}
      </span>
    )
  const label = player.name ?? heroes[player.championId ?? 0] ?? '玩家'
  return (
    <button
      type="button"
      className={['player-link', className].join(' ')}
      title={title ?? label + ' · 查看战绩'}
      aria-haspopup="dialog"
      aria-label={
        gameId ? '查看' + label + '的对局 ' + gameId : '查看' + label + '的战绩'
      }
      onClick={() => inspect(player, gameId, recent)}
    >
      {children}
    </button>
  )
}

type Selection = { player: Target; gameId?: string; recent?: Recent }
type Props = {
  isDemo: boolean
  own: Match[]
  onChanged: () => void
  openPage?: (player: Target) => void
}
export function PlayerInspector({
  children,
  ...props
}: Props & { children: ReactNode }) {
  const [selection, select] = useState<Selection | null>(null)
  return (
    <Inspector.Provider
      value={(player, gameId, recent) => select({ player, gameId, recent })}
    >
      {children}
      {selection && (
        <HistoryDialog
          {...props}
          selection={selection}
          close={() => select(null)}
        />
      )}
    </Inspector.Provider>
  )
}

export function RecordList({
  matches,
  initial,
}: {
  matches: Match[]
  initial?: string
}) {
  const [expanded, setExpanded] = useState(initial)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!expanded) return
    const frame = requestAnimationFrame(() => {
      const area = list.current
      const record = area?.querySelector('.record-body')?.parentElement
      if (!area || !record) return
      const bounds = area.getBoundingClientRect()
      const item = record.getBoundingClientRect()
      if (item.top < bounds.top || item.height > bounds.height)
        area.scrollTop += item.top - bounds.top
      else if (item.bottom > bounds.bottom)
        area.scrollTop += Math.ceil(item.bottom - bounds.bottom)
    })
    return () => cancelAnimationFrame(frame)
  }, [expanded])
  return (
    <div className="record-list" ref={list}>
      {matches.map((match) => {
        const id = String(match.gameId)
        const open = expanded === id
        return (
          <div
            key={id}
            className={'record ' + (match.win ? 'record-win' : 'record-loss')}
          >
            <button
              type="button"
              className="record-summary"
              aria-expanded={open}
              onClick={() => setExpanded(open ? undefined : id)}
            >
              <Portrait id={match.championId} />
              <span>
                <strong>{hero(match)}</strong>
                <small>
                  {mode(match)} · {duration(match)}
                </small>
              </span>
              <span>
                <Kda stats={match} />
                <small>{date(match)}</small>
              </span>
              <b>{match.win ? '胜利' : '失败'}</b>
              <span aria-hidden="true">{open ? '⌃' : '⌄'}</span>
            </button>
            {open && (
              <div className="record-body">
                <div className="record-kit">
                  <Spells loadout={match.loadout} />
                  <Items loadout={match.loadout} />
                </div>
                <div className="record-numbers">
                  <span>
                    补刀<b>{match.cs ?? '—'}</b>
                  </span>
                  <span>
                    经济<b>{compact(match.goldEarned)}</b>
                  </span>
                  <span>
                    伤害<b>{compact(match.damageDealt)}</b>
                  </span>
                  <span>
                    承伤<b>{compact(match.damageTaken)}</b>
                  </span>
                  <span>
                    参团<b>{percent(match.killParticipation)}</b>
                  </span>
                  <span>
                    视野<b>{match.visionScore ?? '—'}</b>
                  </span>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function HistoryDialog({
  own,
  isDemo,
  selection,
  close,
  openPage,
  onChanged,
}: Props & { selection: Selection; close: () => void }) {
  const { player, gameId, recent } = selection
  const dialog = useRef<HTMLDialogElement>(null)
  const [remote, setResult] = useState<Recent>(
    recent?.state === 'ready' ? recent : { state: 'loading' },
  )
  const [attempt, retry] = useState(0)
  const [filter, setFilter] = useState(
    player.queueId == null ? '' : String(player.queueId),
  )
  const blocked = useBlockedPlayers().get(player.playerKey ?? '')
  const result: Recent = blocked
    ? { state: blocked }
    : player.isSelf
      ? { state: 'ready', matches: own, name: player.name }
      : remote
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    if (blocked || player.isSelf || (recent?.state === 'ready' && !attempt))
      return
    let stale = false
    setResult({ state: 'loading' })
    void loadPlayer(player, isDemo, own).then((value) => {
      if (stale) return
      if (value.state === 'changed' || value.state === 'login') onChanged()
      setResult(value)
    })
    return () => {
      stale = true
    }
  }, [selection, attempt, blocked])
  const matches = result.state === 'ready' ? result.matches : []
  const modes = new Map(
    matches.map((match) => [String(match.queueId ?? 'unknown'), mode(match)]),
  )
  if (player.queueId != null)
    modes.set(String(player.queueId), mode({ queueId: player.queueId }))
  if (filter && !modes.has(filter))
    modes.set(
      filter,
      mode({ queueId: filter === 'unknown' ? null : Number(filter) }) +
        ' · 0 局',
    )
  const shown = matches.filter(
    (match) => !filter || String(match.queueId ?? 'unknown') === filter,
  )
  const stats = summarize(shown)
  const name =
    player.name ||
    (result.state === 'ready' && result.name) ||
    heroes[player.championId ?? 0] ||
    '玩家'
  return (
    <dialog
      aria-label="玩家近期战绩"
      className="history-dialog"
      ref={dialog}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close()
      }}
      onClose={close}
    >
      <div className="history-content">
        <div className="history-heading">
          <Portrait id={player.championId} />
          <div>
            <h2 title={name}>{name}</h2>
            <small>{isDemo ? '演示数据' : '同区战绩'} · 近期对局</small>
          </div>
          {openPage && result.state === 'ready' && (
            <button
              className="open-player-page"
              onClick={() => {
                dialog.current?.close()
                openPage(player)
              }}
            >
              打开玩家页
            </button>
          )}
          <button
            aria-label="关闭玩家战绩"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        {result.state === 'ready' ? (
          <>
            <div className="history-stats">
              <span>
                <b>
                  {stats.winRate == null
                    ? '—'
                    : Math.round(stats.winRate) + '%'}
                </b>{' '}
                胜率
              </span>
              <span>
                {stats.wins} 胜 {stats.losses} 负
              </span>
              <span>
                <b>{stats.kda?.toFixed(2) ?? '—'}</b> KDA
              </span>
              <select
                aria-label="玩家模式筛选"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              >
                <option value="">全部 {matches.length} 局</option>
                {Array.from(modes, ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {shown.length ? (
              <RecordList
                key={filter}
                matches={shown}
                initial={
                  filter === String(player.queueId ?? '') ? gameId : undefined
                }
              />
            ) : (
              <div className="history-message" role="status">
                近期无同模式战绩
                {filter && (
                  <button onClick={() => setFilter('')}>查看全部战绩</button>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="history-message" role="status">
            {statusLabel(result.state)}
            {!['loading', 'hidden', 'denied', 'region'].includes(
              result.state,
            ) && (
              <button onClick={() => retry((value) => value + 1)}>
                重新读取
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  )
}
