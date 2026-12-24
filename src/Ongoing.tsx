import { useEffect, useEffectEvent, useState } from 'react'

import type { PlayerDirectory } from '../desktop/players.cts'
import { useBlockedPlayers } from './PlayerAccess.tsx'
import { summarize } from './analytics.ts'
import { heroes } from './champions.ts'
import { demoBoard } from './demoBoard.ts'
import { Portrait } from './MatchIcons.tsx'
import { Kda } from './MatchNumbers.tsx'
import { date, mode } from './matches.ts'
import { PlayerLink } from './PlayerHistory.tsx'
import {
  loadPlayer,
  statusLabel,
  type Recent,
  type Target,
} from './playerHistory.ts'
import type { Match } from './review.ts'
import './ongoing.css'

type Session = Awaited<ReturnType<PlayerDirectory['roster']>>
type Game = Extract<Session, { state: 'ready' }>
type Player = Game['players'][number]
type Props = {
  isDemo: boolean
  connected: boolean
  own: Match[]
  onChanged: () => void
  connect: () => void
}

function sample(match: Match): Game {
  return {
    state: 'ready',
    phase: 'InProgress',
    gameId: 'sample',
    queueId: match.queueId ?? null,
    players: demoBoard(match).members.map((member) => ({
      side: member.team === 100 ? 'own' : 'other',
      team: member.team,
      name: member.name,
      championId: member.championId,
      isSelf: member.isSelf,
      playerKey: member.playerKey ?? null,
    })),
  }
}
function useSession(
  { isDemo, connected, own, onChanged }: Props,
  refresh: number,
) {
  const [session, setSession] = useState<Session | null>(null)
  const changed = useEffectEvent(onChanged)
  useEffect(() => {
    if (!connected) return
    let disposed = false
    let timer: number | undefined
    async function update() {
      const bridge = window.riftlens
      if (!bridge) return
      try {
        const next = await bridge.ongoing()
        if (disposed) return
        if (
          next.state === 'login' ||
          next.state === 'changed' ||
          next.state === 'offline'
        )
          return changed()
        if (next.state !== 'cancelled') setSession(next)
        timer = window.setTimeout(
          update,
          next.state === 'limited' ? 60000 : 5000,
        )
      } catch (reason) {
        console.warn(
          '读取对局失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        if (!disposed) {
          setSession({ state: 'unavailable' })
          timer = window.setTimeout(update, 10000)
        }
      }
    }
    void update()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [connected, refresh])
  if (connected) return session
  return isDemo && own[0] ? sample(own[0]) : ({ state: 'offline' } as const)
}

function useRecords(game: Game, { isDemo, own, onChanged }: Props) {
  const [records, setRecords] = useState<Record<string, Recent>>({})
  const [attempt, retry] = useState(0)
  const keys = game.players.map((member) => member.playerKey).join(':')
  const changed = useEffectEvent(onChanged)
  useEffect(() => {
    let disposed = false
    const players = game.players.filter(
      (member) => !member.isSelf && member.playerKey,
    )
    const queue = [...players]
    setRecords({})
    async function worker() {
      while (!disposed && queue.length) {
        const member = queue.shift()!
        const result = await loadPlayer(member, isDemo, own)
        if (disposed) return
        if (
          result.state === 'changed' ||
          result.state === 'login' ||
          result.state === 'offline'
        )
          return changed()
        setRecords((previous) => ({ ...previous, [member.playerKey!]: result }))
        if (result.state === 'limited') {
          const rest = queue.splice(0)
          setRecords((previous) => ({
            ...previous,
            ...Object.fromEntries(
              rest.map((player) => [player.playerKey, result]),
            ),
          }))
        }
      }
    }
    void worker()
    void worker()
    return () => {
      disposed = true
    }
  }, [keys, attempt, isDemo, game.gameId])
  const blocked = useBlockedPlayers()
  const visible = { ...records }
  for (const member of game.players) {
    const key = member.playerKey
    const reason = key && blocked.get(key)
    if (key && reason) visible[key] = { state: reason }
  }
  return { records: visible, retry: () => retry((value) => value + 1) }
}

function PlayerCard({
  player,
  recent,
  queueId,
}: {
  player: Player
  recent: Recent
  queueId?: number
}) {
  const name =
    player.name ||
    (recent.state === 'ready' && recent.name) ||
    (player.isSelf ? '我' : player.playerKey ? '召唤师' : '匿名玩家')
  const target: Target = {
    ...player,
    queueId,
    name: player.name || (recent.state === 'ready' ? recent.name : null),
  }
  const list =
    recent.state === 'ready'
      ? recent.matches.filter(
          (match) => queueId === undefined || match.queueId === queueId,
        )
      : []
  const stats = summarize(list)
  return (
    <article className={'live-card' + (player.isSelf ? ' is-self' : '')}>
      <PlayerLink
        player={target}
        recent={recent}
        className="live-player"
        title={name + ' · 查看近期战绩'}
      >
        <Portrait id={player.championId} />
        <span>
          <b>{name}</b>
          <small>
            {player.isSelf ? '我 · ' : ''}
            {heroes[player.championId ?? 0] ?? '待选英雄'}
          </small>
        </span>
      </PlayerLink>
      {recent.state === 'ready' && list.length ? (
        <>
          <div className="live-numbers">
            <div>
              <b>
                {stats.winRate === null ? '—' : Math.round(stats.winRate) + '%'}
              </b>
              <small>近 {list.length} 局</small>
            </div>
            <div>
              <b>{stats.kda?.toFixed(2) ?? '—'}</b>
              <small>KDA</small>
            </div>
          </div>
          <div className="live-recent">
            {list.slice(0, 3).map((match) => (
              <PlayerLink
                key={match.gameId}
                className={'live-last ' + (match.win ? 'won' : 'lost')}
                player={target}
                gameId={String(match.gameId)}
                recent={recent}
                title={date(match) + ' · ' + mode(match) + ' · 查看明细'}
              >
                <Portrait id={match.championId} />
                <b>{match.win ? '胜' : '负'}</b>
                <span>{mode(match)}</span>
                <Kda stats={match} />
              </PlayerLink>
            ))}
          </div>
        </>
      ) : (
        <small className="live-state">
          {recent.state === 'ready'
            ? queueId !== undefined
              ? '近期无同模式战绩'
              : '暂无战绩'
            : statusLabel(recent.state)}
        </small>
      )}
    </article>
  )
}

function Teams({ game, options }: { game: Game; options: Props }) {
  const [filter, setFilter] = useState(false)
  const { records, retry } = useRecords(game, options)
  const groups = ['own', 'other', 'all'] as const
  return (
    <>
      <div className="live-options">
        <strong>
          {game.phase === 'ChampSelect'
            ? '选择英雄'
            : game.phase === 'Reconnect'
              ? '等待重连'
              : '对局进行中'}
        </strong>
        <span>{mode({ queueId: game.queueId })}</span>
        <label>
          <input
            type="checkbox"
            checked={filter}
            disabled={game.queueId === null}
            onChange={(event) => setFilter(event.target.checked)}
          />{' '}
          仅看同模式
        </label>
        <button onClick={retry}>重试战绩</button>
      </div>
      <div className="live-teams">
        {groups.map((side) => {
          const players = game.players.filter((player) => player.side === side)
          if (!players.length) return null
          const team = players[0].team
          return (
            <div className={'live-side side-' + side} key={side}>
              <h2>
                <i />
                {side === 'own'
                  ? '我方'
                  : side === 'other'
                    ? '敌方'
                    : '参赛玩家'}
                <small>
                  {team === 100 ? '蓝方 · ' : team === 200 ? '红方 · ' : ''}
                  {players.length} 人
                </small>
              </h2>
              <div className="live-grid">
                {players.map((player, index) => {
                  const recent: Recent = player.isSelf
                    ? {
                        state: 'ready',
                        matches: options.own,
                        name: player.name,
                      }
                    : player.playerKey
                      ? (records[player.playerKey] ?? { state: 'loading' })
                      : ({ state: 'hidden' } as const)
                  return (
                    <PlayerCard
                      key={player.playerKey ?? index}
                      player={player}
                      recent={recent}
                      queueId={filter ? (game.queueId ?? undefined) : undefined}
                    />
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

export function Ongoing(props: Props) {
  const [refresh, setRefresh] = useState(0)
  const session = useSession(props, refresh)
  const offline = !props.connected
  return (
    <div className="wide ongoing">
      <div className="ongoing-title">
        <h1>对局</h1>
        <small>
          {props.isDemo
            ? '演示阵容 · 连接大厅后显示真实对局'
            : '只显示大厅提供的公开信息'}
        </small>
        <button
          onClick={
            offline ? props.connect : () => setRefresh((value) => value + 1)
          }
        >
          {offline ? '前往连接' : '刷新阵容'}
        </button>
      </div>
      {session?.state === 'ready' ? (
        <Teams key={session.gameId} game={session} options={props} />
      ) : (
        <section className="live-empty" role="status">
          <h2>
            {offline
              ? '尚未连接大厅'
              : !session
                ? '正在读取当前对局…'
                : session.state === 'idle' || session.state === 'missing'
                  ? '等待进入对局'
                  : session.state === 'starting'
                    ? '正在等待阵容公布'
                    : '暂时无法读取对局'}
          </h2>
          <p>
            {offline
              ? '连接国服大厅后，可以查看当前对局的玩家近况。'
              : '选人或游戏开始后自动更新，无需切换页面。'}
          </p>
        </section>
      )}
    </div>
  )
}
