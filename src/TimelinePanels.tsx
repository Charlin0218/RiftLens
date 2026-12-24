import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { TimelineReply } from '../desktop/timeline-store.cts'
import type { MatchTimeline, TimelineEvent } from '../desktop/timeline.cts'
import { heroes } from './champions.ts'
import { demoTimeline } from './demoTimeline.ts'
import { Items, Icon, Portrait } from './MatchIcons.tsx'
import { PlayerPair } from './PlayerPair.tsx'
import type { Match } from './review.ts'
import type { BoardSummary, Member } from './teamStats.ts'
import type { PlayerView } from './Teams.tsx'
import { TimelineChart } from './TimelineChart.tsx'
import {
  clockText,
  eventLabels,
  eventName,
  involves,
  sameRoster,
} from './timelineView.ts'
import './timeline.css'

type TimelineTab = 'builds' | 'events' | 'timeline'
type Props = {
  game: Match
  board: BoardSummary
  isDemo: boolean
  viewer?: PlayerView
  tab: TimelineTab
  change: (next: TimelineTab) => void
}
const operations = {
  ITEM_PURCHASED: '买入',
  ITEM_SOLD: '售出',
  ITEM_DESTROYED: '消耗或移除',
  ITEM_UNDO: '撤销',
}
function PlayerBuild({
  player,
  data,
}: {
  player: Member
  data?: MatchTimeline
}) {
  const record = data?.players.find(
    (p) => p.participantId === player.detail?.participantId,
  )
  return (
    <div className="build-detail">
      <h4>最终装备</h4>
      <Items loadout={player.loadout} />
      <h4>技能加点</h4>
      {record?.skills.length ? (
        <div
          className="skill-grid"
          style={{
            gridTemplateColumns:
              'repeat(' + record.skills.length + ', minmax(16px,1fr))',
          }}
        >
          {record.skills.map((entry, index) => (
            <span key={index}>{index + 1}</span>
          ))}
          {['Q', 'W', 'E', 'R'].map((key, index) =>
            record.skills.map((entry, step) => (
              <b
                key={key + step}
                data-key={key}
                title={
                  entry.skillSlot === index + 1
                    ? clockText(entry.timestamp) + ' · ' + key
                    : undefined
                }
              >
                {entry.skillSlot === index + 1 ? key : ''}
              </b>
            )),
          )}
        </div>
      ) : (
        <small>未提供加点顺序</small>
      )}
      <h4>出装顺序</h4>
      {record?.items.length ? (
        <div className="build-purchases">
          {record.items.map((event, index) => (
            <div key={index} className="build-event">
              {event.type === 'ITEM_UNDO' ? (
                <span>
                  <Icon kind="items" id={event.beforeId} /> →{' '}
                  <Icon kind="items" id={event.afterId} />
                </span>
              ) : (
                <Icon kind="items" id={event.itemId} />
              )}
              <time>{clockText(event.timestamp)}</time>
              <small>{operations[event.type]}</small>
            </div>
          ))}
        </div>
      ) : (
        <small>未提供购买、出售与撤销记录</small>
      )}
    </div>
  )
}
function Events({
  data,
  board,
  jump,
}: {
  data: MatchTimeline
  board: BoardSummary
  jump: (time: number) => void
}) {
  const [types, filter] = useState<Set<TimelineEvent['type']>>(
    () => new Set(Object.keys(eventLabels) as TimelineEvent['type'][]),
  )
  const [slot, choose] = useState(0)
  const members = new Map(
    board.groups.flatMap((group) =>
      group.players.map(
        (member) => [member.detail!.participantId, member] as const,
      ),
    ),
  )
  const team = (id: number | null) =>
    board.groups.find((group) => group.team === id)
  const rows = data.events.filter(
    (event) => types.has(event.type) && involves(event, slot),
  )
  function actor(id: number | null) {
    const player = id ? members.get(id) : undefined
    return player ? (
      <span className="event-player" title={player.name ?? '匿名玩家'}>
        <Portrait id={player.championId} />
        {heroes[player.championId ?? 0] ?? '未知英雄'}
        {player.isSelf ? '（' + (player.viewLabel ?? '我') + '）' : ''}
      </span>
    ) : (
      <span>{id === 0 ? '无击杀者' : '未知'}</span>
    )
  }
  if (!data.events.length)
    return <p>本局没有可展示的事件记录。客户端可能未提供这类数据。</p>
  return (
    <div className="event-view">
      <div className="report-options">
        {(Object.keys(eventLabels) as TimelineEvent['type'][]).map((type) => (
          <label key={type}>
            <input
              type="checkbox"
              checked={types.has(type)}
              onChange={() => {
                const next = new Set(types)
                if (next.has(type)) next.delete(type)
                else next.add(type)
                filter(next)
              }}
            />
            {eventLabels[type]}
          </label>
        ))}
        <span className="options-gap" />
        <select
          aria-label="事件相关选手"
          value={slot}
          onChange={(event) => choose(Number(event.target.value))}
        >
          <option value={0}>全部玩家</option>
          {Array.from(members, ([id, member]) => (
            <option value={id} key={id}>
              {member.isSelf ? (member.viewLabel ?? '我') + ' · ' : ''}
              {heroes[member.championId ?? 0]} · {member.name ?? '匿名玩家'}
            </option>
          ))}
        </select>
        <small>{rows.length} 条</small>
      </div>
      <div
        className="event-scroll"
        tabIndex={0}
        role="region"
        aria-label="事件记录"
        key={slot + Array.from(types).join(',')}
      >
        {!rows.length && <p>没有符合筛选条件的事件</p>}
        {rows.map((event, index) => {
          const source = team(event.killerTeamId)
          const owner = team(event.teamId)
          return (
            <div
              key={index}
              className={
                'event-line ' +
                (source ? (source.isOwn ? 'is-ally' : 'is-enemy') : '')
              }
            >
              <button
                disabled={!data.frames.length}
                title="定位到最近采样点"
                onClick={() => jump(event.timestamp)}
              >
                {clockText(event.timestamp)}
              </button>
              {actor(event.killerId)}
              <b>{eventName(event)}</b>
              {event.type === 'CHAMPION_KILL' ? (
                actor(event.victimId)
              ) : owner ? (
                <span>{owner.title}建筑</span>
              ) : null}
              {event.assistingParticipantIds.length > 0 && (
                <span className="event-assists">
                  助攻
                  {event.assistingParticipantIds.map((id, i) => (
                    <span key={i} title={members.get(id)?.name ?? '匿名玩家'}>
                      <Portrait id={members.get(id)?.championId ?? null} />
                    </span>
                  ))}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

const messages = {
  changed: '登录账号已变化',
  missing: '大厅未提供本局时间线',
  cancelled: '读取已取消',
  limited: '请求频繁，请稍后再试',
  timeout: '读取时间线超时',
  denied: '暂无查看权限',
  invalid: '时间线与结算无法核对，已停止展示',
  unavailable: '暂时无法获取时间线',
}
async function queryTimeline(
  gameId: string,
  viewer?: PlayerView,
): Promise<TimelineReply> {
  const bridge = window.riftlens
  if (!bridge) return { state: 'unavailable' }
  if (!viewer) return bridge.timeline(gameId)
  const result = await bridge.playerDetail(
    viewer.key,
    viewer.page,
    gameId,
    true,
  )
  if (result.state === 'ready' && 'timeline' in result && result.timeline)
    return { state: 'ready', timeline: result.timeline }
  switch (result.state) {
    case 'hidden':
    case 'denied':
      return { state: 'denied' }
    case 'missing':
    case 'limited':
    case 'timeout':
    case 'changed':
    case 'invalid':
    case 'cancelled':
      return { state: result.state }
    default:
      return { state: 'unavailable' }
  }
}

export function TimelinePanels({
  game,
  board,
  isDemo,
  tab,
  change,
  viewer,
}: Props) {
  const gameId = String(game.gameId)
  const [request, refresh] = useState(0)
  const [response, setResponse] = useState<TimelineReply | null>(null)
  const [time, seek] = useState<number | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const shouldFocusFrame = useRef(false)
  useLayoutEffect(() => {
    if (tab !== 'timeline' || !shouldFocusFrame.current || !panel.current)
      return
    shouldFocusFrame.current = false
    const control =
      panel.current.querySelector<HTMLInputElement>('.frame-slider') ??
      panel.current
    control.focus({ preventScroll: true })
    control.scrollIntoView({ block: 'nearest' })
  }, [tab])
  useEffect(() => {
    setResponse(null)
    let active = true
    async function update() {
      try {
        const result: TimelineReply = isDemo
          ? { state: 'ready', timeline: demoTimeline(game, board) }
          : await queryTimeline(gameId, viewer)
        if (active) setResponse(result)
      } catch (error) {
        console.warn(
          '对局时间线读取失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (active) setResponse({ state: 'unavailable' })
      }
    }
    void update()
    return () => {
      active = false
    }
  }, [isDemo, gameId, request, viewer?.key, viewer?.page])
  const data =
    response?.state === 'ready' && sameRoster(response.timeline, board, gameId)
      ? response.timeline
      : undefined
  const state = response?.state === 'ready' ? 'invalid' : response?.state
  return (
    <div className="timeline-tab" ref={panel} tabIndex={-1}>
      {!data && (
        <div className="timeline-error" role="status">
          {state ? messages[state] : '正在核对本局时间线…'}
          {state && state !== 'changed' && state !== 'denied' && (
            <button onClick={() => refresh((value) => value + 1)}>
              重试时间线
            </button>
          )}
        </div>
      )}
      {data && (
        <div className="timeline-source">
          <span>
            {isDemo
              ? '演示时间线 · 合成数据'
              : data.identityEvidence === 'response'
                ? '时间线局号已核对'
                : '按请求局号关联 · 响应未附局号'}
          </span>
          <span>
            {data.coverage.finalFrame === 'matched'
              ? '末帧结算已核对'
              : '末帧资料不完整'}{' '}
            · {data.frames.length} 帧
          </span>
        </div>
      )}
      {tab === 'builds' && (
        <PlayerPair board={board}>
          {(player) => <PlayerBuild player={player} data={data} />}
        </PlayerPair>
      )}
      {tab === 'events' && data && (
        <Events
          board={board}
          data={data}
          jump={(ms) => {
            shouldFocusFrame.current = true
            seek(ms)
            change('timeline')
          }}
        />
      )}
      {tab === 'timeline' && data && (
        <TimelineChart board={board} data={data} seek={seek} time={time} />
      )}
    </div>
  )
}
