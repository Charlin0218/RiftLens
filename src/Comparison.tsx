import { useState } from 'react'

import { heroes } from './champions.ts'
import {
  availableMetrics,
  compareMetric,
  labels,
  measured,
  supportsRates,
  type Metric,
} from './comparison.ts'
import { Portrait } from './MatchIcons.tsx'
import { percent } from './MatchNumbers.tsx'
import { PlayerLink } from './PlayerHistory.tsx'
import type { BoardSummary, Member } from './teamStats.ts'
import './comparison.css'

function name(player: Member) {
  return player.name ?? heroes[player.championId ?? 0] ?? '匿名玩家'
}
function format(value: number | null) {
  return value == null
    ? '—'
    : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

export function MetricBars({
  board,
  seconds,
}: {
  board: BoardSummary
  seconds: number
}) {
  const [selected, select] = useState<Metric>('damage')
  const [sorted, sort] = useState(false)
  const [rates, rate] = useState(false)
  const groups = availableMetrics(board)
  const metric = groups.some((group) => group.fields.includes(selected))
    ? selected
    : groups[0]?.fields[0]
  if (!metric)
    return <section role="status">本局没有可对比的结算指标。</section>
  const perMinute = rates && supportsRates(metric)
  const { teams, peak } = compareMetric(
    board,
    metric,
    perMinute ? seconds : null,
    sorted,
  )
  return (
    <div className="data-compare">
      <div className="report-options">
        <select
          aria-label="对比指标"
          value={metric}
          onChange={(event) => select(event.target.value as Metric)}
        >
          {groups.map(({ title, fields }) => (
            <optgroup label={title} key={title}>
              {fields.map((field) => (
                <option key={field} value={field}>
                  {labels[field]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {(['damage', 'damageTaken', 'gold', 'cs', 'vision'] as const).map(
          (field, index) =>
            groups.some((group) => group.fields.includes(field)) && (
              <button
                key={field}
                aria-pressed={field === metric}
                onClick={() => select(field)}
              >
                {['伤害', '承伤', '经济', '补刀', '视野'][index]}
              </button>
            ),
        )}
        <span className="options-gap" />
        {supportsRates(metric) && (
          <label>
            <input
              type="checkbox"
              checked={rates}
              onChange={(event) => rate(event.target.checked)}
            />
            每分钟
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={sorted}
            onChange={(event) => sort(event.target.checked)}
          />
          从高到低
        </label>
      </div>
      {teams.map(({ group, points, total }) => (
        <div
          key={group.team}
          className={'metric-group ' + (group.isOwn ? 'is-ally' : 'is-enemy')}
        >
          <div className="metric-caption">
            <b>
              {group.title} · {group.result}
            </b>
            <span>
              {perMinute ? '每分钟' : ''}
              {labels[metric]}
              {total !== null && ' · 合计 ' + format(total)}
            </span>
            {total !== null && <span>队内占比</span>}
          </div>
          {points.map(({ player, value, share }, index) => (
            <div
              key={index}
              className={'metric-line' + (player.isSelf ? ' self' : '')}
            >
              <PlayerLink player={player} className="metric-name">
                <Portrait id={player.championId} />
                <span>{name(player)}</span>
                {player.isSelf && <strong>{player.viewLabel ?? '我'}</strong>}
              </PlayerLink>
              <div className="metric-track" aria-hidden="true">
                {value !== null && (
                  <i
                    style={{ width: (peak ? (value / peak) * 100 : 0) + '%' }}
                  />
                )}
              </div>
              <b>{format(value)}</b>
              <span>{total !== null && percent(share)}</span>
            </div>
          ))}
        </div>
      ))}
      <small>
        条形长度按全场最高值计算。队内占比仅在五人数据齐全且合计大于零时显示。
      </small>
    </div>
  )
}

export function MetricTable({ board }: { board: BoardSummary }) {
  const groups = availableMetrics(board)
  const [section, filter] = useState('')
  const players = board.groups.flatMap((group) => group.players)
  const shown = groups.filter((group) => !section || group.title === section)
  if (!groups.length)
    return <section role="status">客户端未提供可对比的结算数据。</section>
  return (
    <div className="data-compare">
      <div className="report-options">
        <select
          aria-label="详尽表格分类"
          value={section}
          onChange={(event) => filter(event.target.value)}
        >
          <option value="">
            全部 {groups.reduce((sum, group) => sum + group.fields.length, 0)}{' '}
            项
          </option>
          {groups.map((group) => (
            <option key={group.title}>{group.title}</option>
          ))}
        </select>
        <small>高亮为该行全场最大值，缺失项显示为 —</small>
      </div>
      <div className="measure-frame" key={section}>
      <div
        className="measure-scroll"
        onFocus={(event) => {
          const region = event.currentTarget
          if (region === event.target) return
          const header = region.querySelector('th[rowspan]')
          if (!header) return
          const target = event.target.getBoundingClientRect()
          const left = header.getBoundingClientRect().right + 3
          const right =
            region.getBoundingClientRect().left + region.clientWidth - 3
          if (target.left < left) region.scrollLeft += target.left - left
          else if (target.right > right)
            region.scrollLeft += target.right - right
        }}
        tabIndex={0}
        role="region"
        aria-label="全部玩家统计"
      >
        <table
          className="measure-table"
          style={{ minWidth: 116 + 66 * players.length }}
        >
          <thead>
            <tr>
              <th rowSpan={2} scope="col">
                统计项
              </th>
              {board.groups.map((group) => (
                <th
                  className={group.isOwn ? 'is-ally' : 'is-enemy'}
                  scope="colgroup"
                  colSpan={group.players.length}
                  key={group.team}
                >
                  {group.title} · {group.result}
                </th>
              ))}
            </tr>
            <tr>
              {players.map((player, index) => (
                <th
                  scope="col"
                  key={index}
                  className={player.isSelf ? 'self' : ''}
                >
                  <PlayerLink player={player} className="measure-player">
                    <Portrait id={player.championId} />
                    <span>
                      {player.isSelf
                        ? (player.viewLabel ?? '我')
                        : name(player)}
                    </span>
                  </PlayerLink>
                </th>
              ))}
            </tr>
          </thead>
          {shown.map(({ title, fields }) => (
            <tbody key={title}>
              <tr>
                <th colSpan={players.length + 1} scope="rowgroup">
                  {title}
                </th>
              </tr>
              {fields.map((field) => {
                const values = players.map((player) => measured(player, field))
                const max = Math.max(...values.map((value) => value ?? 0))
                return (
                  <tr key={field}>
                    <th scope="row">{labels[field]}</th>
                    {values.map((value, index) => (
                      <td
                        key={index}
                        className={players[index].isSelf ? 'self' : ''}
                      >
                        {value && value === max ? (
                          <b>{format(value)}</b>
                        ) : (
                          format(value)
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          ))}
        </table>
      </div>
      </div>
    </div>
  )
}
