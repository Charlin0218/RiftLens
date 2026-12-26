import { useEffect, useEffectEvent, useState } from 'react'

import { useBlockedPlayers } from './PlayerAccess.tsx'
import {
  recentResult,
  rosterView,
  type Game,
  type PlayerView,
  type Session,
} from './rosterView.ts'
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
import type { LiveTick } from '../desktop/live-feed.cts'
import type { usePanel } from './usePanel.ts'
import { useRosterMarks, type RosterMark } from './useRosterMarks.ts'
import './ongoing.css'

type Props = {
  active: boolean
  panel: ReturnType<typeof usePanel>
  timer: ReturnType<typeof usePanel>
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
  { isDemo, connected, own, onChanged, timer }: Props,
  refresh: number,
) {
  const [session, setSession] = useState<Session | null>(null)
  const changed = useEffectEvent(onChanged)
  useEffect(() => {
    if (!connected) return
    const bridge = window.riftlens
    return () => {
      void bridge
        ?.managePanel('release')
        .catch((error) =>
          console.warn(
            '未能关闭阵容预览',
            error instanceof Error ? error.name : '未知错误',
          ),
        )
    }
  }, [connected])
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
  }, [connected, refresh, timer.open])
  if (connected) return session
  return isDemo && own[0] ? sample(own[0]) : ({ state: 'offline' } as const)
}

function useLiveData(game: string) {
  const [result, setResult] = useState<{ game: string; data: LiveTick } | null>(
    null,
  )
  useEffect(() => {
    setResult(null)
    if (!game) return
    let disposed = false
    let timer: number | undefined
    async function update() {
      const bridge = window.riftlens
      if (!bridge) return
      try {
        const next = await bridge.respawnTimer()
        if (disposed) return
        setResult({ game, data: next })
        timer = window.setTimeout(update, next.state === 'ready' ? 1000 : 5000)
      } catch (error) {
        console.warn(
          '读取复活倒计时失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (!disposed) {
          setResult({ game, data: { state: 'unavailable' } })
          timer = window.setTimeout(update, 10000)
        }
      }
    }
    void update()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [game])
  return result?.game === game ? result.data : null
}

function clock(time: number) {
  return (
    Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0')
  )
}

type Room = Extract<Session, { room: unknown }>['room']

function RoomStatus({ room }: { room: Room }) {
  const title = {
    None: '等待加入房间',
    Lobby: '房间准备中',
    Matchmaking: '正在匹配',
    ReadyCheck: '等待对局确认',
  }[room.phase]
  const role = room.isLeader == null ? '—' : room.isLeader ? '房主' : '队员'
  return (
    <section
      className="room-status"
      aria-label="房间状态"
      data-phase={room.phase}
    >
      <div className="room-stage">
        <svg
          width="58"
          height="58"
          viewBox="0 0 60 60"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <circle cx="30" cy="30" r="24" opacity=".25" />
          <path d="M30 1v9m0 40v9M1 30h9m40 0h9M8 21A24 24 0 0 1 21 8m18 44a24 24 0 0 0 13-13" />
          <path
            d="M30 13 46 30 30 47 14 30Z"
            fill="currentColor"
            fillOpacity=".09"
          />
          {room.phase === 'ReadyCheck' ? (
            <path d="m22 30 5 5 11-11" strokeWidth="2.5" />
          ) : (
            <path d="m30 20 2 8 6 2-6 2-2 8-2-8-6-2 6-2Z" fill="currentColor" />
          )}
        </svg>
        <div>
          <small>
            {room.queueId == null
              ? '国服大厅'
              : mode({ queueId: room.queueId })}
          </small>
          <h2 role="status">{title}</h2>
        </div>
        {room.phase === 'Matchmaking' && (
          <dl className="room-times">
            <div>
              <dt>已等待</dt>
              <dd>
                {room.timeInQueue == null ? '—' : clock(room.timeInQueue)}
              </dd>
            </div>
            <div>
              <dt>预计总时长</dt>
              <dd>
                {room.estimatedQueueTime == null
                  ? '—'
                  : clock(room.estimatedQueueTime)}
              </dd>
            </div>
          </dl>
        )}
      </div>
      <dl className="room-facts">
        <div>
          <dt>房间人数</dt>
          <dd>{room.memberCount == null ? '—' : room.memberCount + ' 人'}</dd>
        </div>
        <div>
          <dt>我的身份</dt>
          <dd>{role}</dd>
        </div>
        <div>
          <dt>发出的邀请</dt>
          <dd>{room.sentCount ?? '—'}</dd>
        </div>
        <div>
          <dt>收到的邀请</dt>
          <dd>{room.receivedCount ?? '—'}</dd>
        </div>
      </dl>
      <p>仅统计待回应的邀请。约每 5 秒更新，横线表示暂时无法确认。</p>
    </section>
  )
}

function LiveSummary({ tick }: { tick: LiveTick }) {
  if (tick.state !== 'ready')
    return (
      <small className="live-unavailable">
        {
          {
            idle: '等待本机游戏启动',
            missing: '本机对局信息暂不完整',
            timeout: '本机对局读取超时',
            certificate: '本机对局证书校验失败',
            unavailable: '本机对局数据暂不可用',
          }[tick.state]
        }
      </small>
    )
  const { scores, events } = tick
  return (
    <div className="live-summary">
      <strong>本局 {clock(tick.elapsed)}</strong>
      <span>本人 · {scores.level ?? '—'} 级</span>
      <span>
        击杀 / 死亡 / 助攻　
        {[scores.kills, scores.deaths, scores.assists]
          .map((value) => value ?? '—')
          .join(' / ')}
      </span>
      <span>补刀 {scores.cs ?? '—'}</span>
      <details>
        <summary>最近事件 {events?.length ?? '—'}</summary>
        {events?.length ? (
          <ol>
            {events.map((event, index) => (
              <li key={index}>
                <time>{clock(event.time)}</time>
                {event.text}
              </li>
            ))}
          </ol>
        ) : (
          <p>{events ? '暂无可显示事件' : '客户端未提供事件'}</p>
        )}
      </details>
    </div>
  )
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
  queueId,
  count,
  mark,
}: {
  player: PlayerView
  mark?: RosterMark
  queueId?: number
  count: number
}) {
  const { name, recent, stats, champions } = player
  const list = player.matches ?? []
  const target: Target = {
    isSelf: player.isSelf,
    playerKey: player.playerKey,
    championId: player.championId,
    queueId,
    name,
  }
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
            {mark && recent.state === 'ready' && (
              <span
                className="live-mark"
                title={[...mark.tags, '最近相遇 ' + mark.meetings + ' 局'].join(
                  ' · ',
                )}
              >
                {mark.favorite ? '★ ' : '· '}
                {mark.tags[0] ?? '已标记'} · {mark.meetings} 局
              </span>
            )}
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
              <small>近 {stats.wins + stats.losses} 局</small>
            </div>
            <div>
              <b>{stats.kda?.toFixed(2) ?? '—'}</b>
              <small>KDA</small>
            </div>
          </div>
          {champions.length > 0 && (
            <div className="live-mains">
              <small>常用</small>
              {champions.map((hero) => (
                <span
                  key={hero.championId}
                  title={
                    (heroes[hero.championId] ?? '未知英雄') +
                    ' · ' +
                    hero.count +
                    ' 局 · 胜率 ' +
                    Math.round(hero.winRate) +
                    '%'
                  }
                >
                  <Portrait id={hero.championId} />
                  {hero.count}
                </span>
              ))}
            </div>
          )}
          <div className={'live-recent' + (count === 5 ? ' compact' : '')}>
            {list.slice(0, count).map((match) => (
              <PlayerLink
                key={match.gameId}
                className={'live-last ' + recentResult(match).style}
                player={target}
                gameId={String(match.gameId)}
                recent={recent}
                title={date(match) + ' · ' + mode(match) + ' · 查看明细'}
              >
                <Portrait id={match.championId} />
                <b>{recentResult(match).label}</b>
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
  const [count, setCount] = useState(3)
  const marks = useRosterMarks(game, options.active && options.connected)
  if (!options.active) return null
  const queueId = filter ? (game.queueId ?? undefined) : undefined
  const groups = rosterView(game, records, options.own, queueId)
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
        <select
          aria-label="近期展示局数"
          value={count}
          onChange={(event) => setCount(Number(event.target.value))}
        >
          <option value={3}>显示近 3 局</option>
          <option value={5}>显示近 5 局</option>
        </select>
        <button onClick={retry}>重试战绩</button>
      </div>
      <div className="live-teams">
        {groups.map(({ side, members, summary, name, common }) => {
          const team = members[0].team
          return (
            <div className={'live-side side-' + side} key={side}>
              <h2>
                <i />
                {name}
                <small>
                  {team === 100 ? '蓝方 · ' : team === 200 ? '红方 · ' : ''}
                  {members.length} 人
                </small>
                <span
                  className="live-totals"
                  title="按每位玩家的有效战绩合计，不含重开和中止"
                >
                  <small>
                    {summary.available}/{summary.total} 人 · {summary.samples}{' '}
                    条战绩
                  </small>
                  <span>
                    胜率{' '}
                    {summary.winRate == null
                      ? '—'
                      : Math.round(summary.winRate) + '%'}
                  </span>
                  <span>KDA {summary.kda?.toFixed(2) ?? '—'}</span>
                </span>
              </h2>
              {!!common.length && (
                <details className="live-overlap">
                  <summary>共同对局 · {common.length} 对</summary>
                  <small>
                    仅统计共同出现至少两局的玩家，无法由此确定组队关系。
                  </small>
                  <ul>
                    {common.map(({ names, count }, index) => (
                      <li key={index}>
                        <span>{names}</span>
                        <b>{count} 局</b>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="live-grid">
                {members.map((player, index) => (
                  <PlayerCard
                    key={player.playerKey ?? index}
                    player={player}
                    mark={
                      player.playerKey ? marks.get(player.playerKey) : undefined
                    }
                    queueId={queueId}
                    count={count}
                  />
                ))}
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
  const { panel, timer } = props
  const respawn = useLiveData(
    props.connected &&
      (props.active || timer.open) &&
      session?.state === 'ready' &&
      session.phase === 'InProgress'
      ? session.gameId
      : '',
  )
  return (
    <div className="wide ongoing" hidden={!props.active}>
      <div className="ongoing-title">
        <h1>对局</h1>
        <small>
          {props.isDemo
            ? '演示阵容 · 连接大厅后显示真实对局'
            : '只显示大厅提供的公开信息'}
        </small>
        {respawn?.state === 'ready' && respawn.info.isDead && (
          <span className="live-respawn" role="status">
            复活倒计时 {Math.ceil(respawn.info.timeLeft)} 秒
          </span>
        )}
        {panel.supported && (props.isDemo || !offline) && (
          <>
            {panel.failed && <small role="alert">小窗未能打开，请重试</small>}
            <button onClick={() => panel.send(props.isDemo ? 'demo' : 'show')}>
              {panel.open ? '显示小窗' : '打开对局小窗'}
            </button>
            {panel.open && (
              <>
                <button
                  aria-pressed={panel.pinned}
                  onClick={() => panel.send(panel.pinned ? 'unpin' : 'pin')}
                >
                  {panel.pinned ? '取消置顶' : '置顶小窗'}
                </button>
                <button onClick={() => panel.send('close')}>关闭小窗</button>
              </>
            )}
          </>
        )}
        {timer.supported && (props.isDemo || !offline) && (
          <>
            {timer.failed && (
              <small role="alert">计时小窗未能打开，请重试</small>
            )}
            <button
              onClick={() => void timer.send(props.isDemo ? 'demo' : 'show')}
            >
              {timer.open ? '显示计时小窗' : '打开计时小窗'}
            </button>
            {timer.open && (
              <>
                <button
                  aria-pressed={timer.pinned}
                  onClick={() =>
                    void timer.send(timer.pinned ? 'unpin' : 'pin')
                  }
                >
                  {timer.pinned ? '取消计时置顶' : '置顶计时'}
                </button>
                <button onClick={() => void timer.send('close')}>
                  关闭计时
                </button>
              </>
            )}
          </>
        )}
        <button
          onClick={
            offline ? props.connect : () => setRefresh((value) => value + 1)
          }
        >
          {offline ? '前往连接' : '刷新阵容'}
        </button>
      </div>
      {props.active && respawn && <LiveSummary tick={respawn} />}
      {session?.state === 'ready' ? (
        <Teams key={session.gameId} game={session} options={props} />
      ) : session && 'room' in session && session.room ? (
        <RoomStatus room={session.room} />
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
