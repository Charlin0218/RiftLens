import { useState, type CSSProperties } from 'react'

import type { MatchTimeline } from '../desktop/timeline.cts'
import { heroes } from './champions.ts'
import { compact } from './MatchNumbers.tsx'
import type { BoardSummary } from './teamStats.ts'
import {
  clockText,
  lineSegments,
  nearest,
  series,
  seriesNames,
  type SeriesKey,
  type Track,
} from './timelineView.ts'

const width = 730
const height = 238
const round = (value: number | null) =>
  value == null
    ? '—'
    : value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })

type GraphProps = {
  points: ReturnType<typeof series>
  active: number
  move: (index: number) => void
  isDiff: boolean
}
function Graph({ points, active, move, isDiff }: GraphProps) {
  const id = 'clip-lead'
  const duration = Math.max(1, points.at(-1)?.timestamp ?? 1)
  const x = (ms: number) => (ms * width) / duration
  const peak = Math.max(
    1,
    ...points.map((row) =>
      isDiff
        ? Math.abs(row.difference ?? 0)
        : Math.max(row.first ?? 0, row.second ?? 0),
    ),
  )
  const zero = isDiff ? height / 2 : height
  const y = (amount: number) => zero - (zero * amount) / peak
  const fields = isDiff
    ? (['difference'] as const)
    : (['first', 'second'] as const)
  const selected = points[active]
  const lineX = x(selected.timestamp)
  const ticks = [0, 0.25, 0.5, 0.75, 1]
  return (
    <svg
      className="timeline-chart"
      role="img"
      aria-label={isDiff ? '双方差值曲线' : '双方数值对比曲线'}
      viewBox="-61 -12 818 286"
      onPointerMove={(event) => {
        const svg = event.currentTarget
        const matrix = svg.getScreenCTM()
        if (!matrix) return
        const cursor = new DOMPoint(
          event.clientX,
          event.clientY,
        ).matrixTransform(matrix.inverse())
        move(nearest(points, (cursor.x / width) * duration))
      }}
    >
      <defs>
        <linearGradient
          id={id}
          x1="0"
          y1="0"
          x2="0"
          y2={height}
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="50%" stopColor="var(--ally)" />
          <stop offset="50%" stopColor="var(--loss)" />
        </linearGradient>
      </defs>
      {ticks.map((ratio) => {
        const value = peak * (1 - ratio * (isDiff ? 2 : 1))
        return (
          <g key={ratio}>
            <text x={-9} y={ratio * height + 4} textAnchor="end">
              {value < 0 ? '−' : ''}
              {compact(Math.round(Math.abs(value) * 10) / 10)}
            </text>
            <line
              x1={0}
              x2={width}
              y1={ratio * height}
              y2={ratio * height}
              stroke={value === 0 ? 'var(--dim)' : 'var(--rule)'}
            />
            <text x={ratio * width} y={height + 25} textAnchor="middle">
              {clockText(duration * ratio)}
            </text>
          </g>
        )
      })}
      {fields.map((field, index) => {
        const color = isDiff
          ? 'url(#' + id + ')'
          : index === 0
            ? 'var(--ally)'
            : 'var(--loss)'
        const segments = lineSegments(points, (i) => points[i][field], x, y)
        return (
          <g key={field}>
            {segments.map((segment, number) => {
              const coords = segment.split(' ')
              const start = coords[0].split(',')[0],
                end = coords.at(-1)!.split(',')[0]
              return (
                <g key={number}>
                  {isDiff && (
                    <polygon
                      points={
                        start +
                        ',' +
                        zero +
                        ' ' +
                        segment +
                        ' ' +
                        end +
                        ',' +
                        zero
                      }
                      fill={color}
                      opacity=".16"
                    />
                  )}
                  <polyline
                    points={segment}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                  />
                </g>
              )
            })}
            {points.map((row, i) => {
              const value = row[field]
              return value === null ? null : (
                <circle
                  key={i}
                  cx={x(row.timestamp)}
                  cy={y(value)}
                  r={active === i ? 5 : 2.4}
                  fill={color}
                  stroke={active === i ? '#fff' : 'none'}
                />
              )
            })}
          </g>
        )
      })}
      <line
        x1={lineX}
        x2={lineX}
        y1={0}
        y2={height}
        stroke="#eef5ff91"
        strokeDasharray="3 4"
      />
    </svg>
  )
}

export function TimelineChart({
  board,
  data,
  time,
  seek,
}: {
  board: BoardSummary
  data: MatchTimeline
  time: number | null
  seek: (value: number) => void
}) {
  const [field, select] = useState<SeriesKey>('totalGold')
  const [individual, setIndividual] = useState(!board.isStandard)
  const [isAverage, average] = useState(false)
  const [diff, toggle] = useState(true)
  const [left, selectLeft] = useState(
    data.players.find((player) => player.isSelf)?.participantId ?? 0,
  )
  const [right, selectRight] = useState(
    (board.groups[1]?.players[0] ?? board.groups[0].players[1])?.detail
      ?.participantId ?? 0,
  )
  const players = board.groups.flatMap((group) => group.players)
  const options = players.map((member, index) => ({
    id: member.detail!.participantId,
    name:
      (heroes[member.championId ?? 0] ?? '英雄 ' + (index + 1)) +
      ' · ' +
      (member.isSelf
        ? (member.viewLabel ?? '我')
        : (member.name ?? '玩家 ' + (index + 1))),
  }))
  const title = (slot: number) =>
    options.find((entry) => entry.id === slot)?.name ?? '未知玩家'
  const firstName = individual ? title(left) : board.groups[0].title
  const secondName = individual ? title(right) : board.groups[1]?.title
  const first: Track = individual
    ? { kind: 'player', id: left }
    : { kind: 'team', id: board.groups[0].team }
  const second: Track = individual
    ? { kind: 'player', id: right }
    : { kind: 'team', id: board.groups[1]?.team }
  const frames = data.frames
  const points = series(
    frames,
    first,
    second,
    field,
    !individual && isAverage ? 5 : 1,
  )
  const active = time === null ? points.length - 1 : nearest(points, time)
  const current = points[active]
  const available = points.some((point) =>
    diff
      ? point.difference != null
      : point.first != null || point.second != null,
  )
  function choose(index: number) {
    seek(points[index].timestamp)
  }
  const delta = current?.difference
  const lead =
    delta == null
      ? '缺少当前采样值'
      : delta === 0
        ? '双方持平'
        : (delta > 0 ? firstName : secondName) +
          ' 领先 ' +
          round(Math.abs(delta))
  return (
    <div className="timeline-trend">
      <div className="report-options">
        {board.isStandard && (
          <select
            aria-label="比较范围"
            value={individual ? 'player' : isAverage ? 'average' : 'team'}
            onChange={(event) => {
              setIndividual(event.target.value === 'player')
              average(event.target.value === 'average')
              if (event.target.value !== 'player' && field === 'level')
                select('totalGold')
            }}
          >
            <option value="team">队伍总量</option>
            <option value="average">队伍人均</option>
            <option value="player">选手对比</option>
          </select>
        )}
        {(Object.keys(seriesNames) as SeriesKey[]).map(
          (key) =>
            (individual || key !== 'level') && (
              <button
                key={key}
                aria-pressed={field === key}
                onClick={() => select(key)}
              >
                {seriesNames[key]}
              </button>
            ),
        )}
        <span className="options-gap" />
        <button aria-pressed={diff} onClick={() => toggle(true)}>
          差值
        </button>
        <button aria-pressed={!diff} onClick={() => toggle(false)}>
          双线
        </button>
      </div>
      {individual && (
        <div className="report-options">
          {[left, right].map((value, index) => (
            <select
              key={index}
              aria-label={index ? '对比选手' : '基准选手'}
              value={value}
              onChange={(event) =>
                (index ? selectRight : selectLeft)(Number(event.target.value))
              }
            >
              {options.map((option) => (
                <option
                  key={option.id}
                  disabled={option.id === (index ? left : right)}
                  value={option.id}
                >
                  {option.name}
                </option>
              ))}
            </select>
          ))}
        </div>
      )}
      {available && current ? (
        <>
          <div className="timeline-summary">
            <div className="is-ally">
              {firstName}
              <b>{round(current.first)}</b>
            </div>
            <div>
              <time>{clockText(current.timestamp)}</time>
              <b>{lead}</b>
            </div>
            <div className="is-enemy">
              {secondName}
              <b>{round(current.second)}</b>
            </div>
          </div>
          <Graph points={points} active={active} move={choose} isDiff={diff} />
          <input
            className="frame-slider"
            type="range"
            style={
              {
                '--slider-progress':
                  (points.length > 1
                    ? (active * 100) / (points.length - 1)
                    : 100) + '%',
              } as CSSProperties
            }
            aria-label="时间线采样点"
            aria-valuetext={clockText(current.timestamp) + ' ' + lead}
            min={0}
            max={points.length - 1}
            value={active}
            onChange={(event) => choose(Number(event.target.value))}
          />
          <small>
            共 {points.length} 个采样点 · 移动指针，或聚焦滑块后按方向键查看。
            {diff ? '正数为左侧领先。' : ''}
          </small>
        </>
      ) : (
        <p>未提供可比较的{seriesNames[field]}采样值。</p>
      )}
    </div>
  )
}
