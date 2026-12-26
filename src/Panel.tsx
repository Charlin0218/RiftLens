import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import type {
  PreviewPlayer,
  PreviewMatch,
  RosterSnapshot,
  RosterView,
} from '../desktop/roster-mirror.cts'
import { heroes } from './champions.ts'
import { demoBoard } from './demoBoard.ts'
import { Portrait } from './MatchIcons.tsx'
import { demo, mode, outcome } from './matches.ts'
import { exampleHistory } from './playerHistory.ts'
import './panel.css'

type PinnedSnapshot = { pinned?: boolean }

function PinState({ pinned }: { pinned: boolean }) {
  return (
    <span
      className={'pin-state' + (pinned ? ' is-pinned' : '')}
      title={
        pinned
          ? '已置顶：小窗保持在其他窗口上方'
          : '未置顶：可在主窗「对局」页切换置顶'
      }
    >
      <svg
        aria-hidden="true"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill={pinned ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 3h6l-1 7 4 3v2H6v-2l4-3-1-7Z" />
        <path d="M12 15v6" />
      </svg>
      {pinned ? '已置顶' : '未置顶'}
    </span>
  )
}

declare global {
  interface Window {
    rosterView?: {
      read: () => Promise<RosterSnapshot>
      onSnapshot: (receive: (data: RosterSnapshot) => void) => () => void
    }
  }
}

function sample(): RosterView {
  const matches = demo()
  return {
    state: 'ready',
    phase: 'InProgress',
    queueId: matches[0].queueId ?? null,
    players: demoBoard(matches[0]).members.map((member) => ({
      isSelf: member.isSelf,
      name: member.name,
      championId: member.championId,
      side: member.team === 100 ? 'own' : 'other',
      status: 'ready',
      recent: (member.isSelf ? matches : exampleHistory(member)).map(
        (match) => ({
          championId: match.championId,
          win: match.win,
          kills: match.kills,
          assists: match.assists,
          deaths: match.deaths,
          queueId: match.queueId ?? null,
        }),
      ),
    })),
  }
}

function numbers(recent: PreviewMatch[]) {
  const matches = recent.filter((row) => outcome(row).counted)
  const total = matches.reduce(
    (sum, row) => ({
      wins: sum.wins + Number(row.win),
      points: sum.points + row.kills + row.assists,
      deaths: sum.deaths + row.deaths,
    }),
    { wins: 0, points: 0, deaths: 0 },
  )
  return {
    count: matches.length,
    winRate: matches.length
      ? Math.round((100 * total.wins) / matches.length) + '%'
      : '—',
    kda: total.deaths ? (total.points / total.deaths).toFixed(2) : '—',
  }
}
function Row({ player }: { player: PreviewPlayer }) {
  const { winRate, kda, count } = numbers(player.recent)
  const name =
    player.name ||
    (player.isSelf
      ? '本人'
      : player.status === 'private'
        ? '匿名玩家'
        : '召唤师')
  return (
    <article className={player.isSelf ? 'mine' : ''}>
      <Portrait id={player.championId} />
      <div className="who">
        <b title={name}>{name}</b>
        <small>
          {player.isSelf ? '我 · ' : ''}
          {heroes[player.championId ?? 0] || '待选英雄'}
        </small>
      </div>
      {player.recent.length ? (
        <>
          <div
            className={
              'rate' + (count > 0 && count < 5 ? ' low-sample' : '')
            }
            title={
              count > 0 && count < 5
                ? '样本不足 5 局，胜率仅供参考'
                : undefined
            }
          >
            {winRate}
            <small>{count} 局</small>
          </div>
          <div>
            {kda}
            <small>KDA</small>
          </div>
          <div
            className="streak"
            aria-label={
              '近期胜负 ' +
              player.recent
                .slice(0, 3)
                .map((match) => outcome(match).short)
                .join(' ')
            }
          >
            {player.recent.slice(0, 3).map((match, index) => (
              <span
                key={index}
                className={'streak-block ' + outcome(match).style}
                title={
                  (outcome(match).counted ? '' : outcome(match).label + ' · ') +
                  (heroes[match.championId] ?? '英雄') +
                  ' · ' +
                  [match.kills, match.deaths, match.assists].join(' / ')
                }
              >
                {outcome(match).short}
              </span>
            ))}
          </div>
        </>
      ) : (
        <small className="pending">
          {
            {
              loading: '正在读取…',
              private: '资料未公开',
              unavailable: '暂时不可用',
              ready: '暂无战绩',
            }[player.status]
          }
        </small>
      )}
    </article>
  )
}

function Panel() {
  const [state, setState] =
    useState<RosterSnapshot & PinnedSnapshot & { demo: boolean }>()
  const [sameQueue, filter] = useState(false)

  useEffect(() => {
    const bridge = window.rosterView
    if (!bridge) return
    let active = true
    function apply(frame: RosterSnapshot) {
      if (!active) return
      const incoming = frame as RosterSnapshot & PinnedSnapshot
      const view = incoming.view.state === 'demo' ? sample() : incoming.view
      setState((previous) =>
        !previous ||
        previous.sequence < incoming.sequence ||
        // Pin changes reuse the current sequence.
        (previous.sequence === incoming.sequence &&
          previous.pinned !== incoming.pinned)
          ? { ...incoming, view, demo: incoming.view.state === 'demo' }
          : previous,
      )
    }
    const unsubscribe = bridge.onSnapshot(apply)
    void bridge
      .read()
      .then(apply)
      .catch((error) => {
        console.warn(
          '未能读取对局快照',
          error instanceof Error ? error.name : '未知错误',
        )
        apply({ sequence: -1, view: { state: 'unavailable' } })
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  const isDemo = state?.demo
  const game = state?.view
  const pin = <PinState pinned={state?.pinned === true} />
  const dragBar = <div className="window-drag">{pin}</div>
  if (!game || game.state !== 'ready')
    return (
      <>
      {dragBar}
      <div className="empty" role="status">
        <img src="./lens.svg" alt="" width="40" />
        <h1>对局小窗</h1>
        <span>
          {!game
            ? '正在读取阵容…'
            : game.state === 'starting'
              ? '正在等待阵容公布'
              : game.state === 'unavailable'
                ? '暂时无法获取对局'
                : '等待选人或游戏开始'}
        </span>
      </div>
      </>
    )
  const sides = ['own', 'other', 'all'] as const
  return (
    <>
      {dragBar}
      <header>
        <img src="./lens.svg" alt="" width="23" />
        <strong>
          {isDemo
            ? '演示阵容'
            : game.phase === 'ChampSelect'
              ? '选择英雄'
              : game.phase === 'Reconnect'
                ? '等待重连'
                : '对局中'}
        </strong>
        <span>{mode(game)}</span>
        <label>
          <input
            type="checkbox"
            disabled={game.queueId == null}
            checked={sameQueue}
            onChange={(event) => filter(event.target.checked)}
          />
          仅同模式
        </label>
      </header>
      <main>
        {sides.map((side) => {
          const players = game.players
            .filter((player) => player.side === side)
            .map((player) => ({
              ...player,
              recent: player.recent.filter(
                (row) =>
                  !sameQueue ||
                  game.queueId == null ||
                  row.queueId === game.queueId,
              ),
            }))
          if (!players.length) return null
          const stats = numbers(players.flatMap((player) => player.recent))
          return (
            <section key={side} className={side}>
              <h2>
                <i />
                {side === 'own'
                  ? '我方'
                  : side === 'other'
                    ? '敌方'
                    : '参赛玩家'}{' '}
                · {players.length} 人{' '}
                <span>
                  胜率 {stats.winRate}　KDA {stats.kda}
                </span>
              </h2>
              {players.map((player, index) => (
                <Row key={index} player={player} />
              ))}
            </section>
          )
        })}
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Panel />)
