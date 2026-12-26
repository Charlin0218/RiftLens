import { useState } from 'react'

import { fixed, hero, outcome } from './matches.ts'
import {
  breakdowns,
  performance,
  periods,
  weekdays,
  type Breakdown,
} from './performance.ts'
import type { Match } from './review.ts'
import './overview.css'

function StartTimes({
  grid,
}: {
  grid: NonNullable<ReturnType<typeof performance>['grid']>
}) {
  return (
    <table className="start-times" aria-label="开局时间分布">
      <caption>按本机时间统计开局，横线表示该时段没有对局。</caption>
      <thead>
        <tr>
          <th scope="col">开局时间</th>
          {weekdays.map((day) => (
            <th key={day} scope="col">
              {day}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {grid.map((cells, index) => (
          <tr key={periods[index]}>
            <th scope="row">{periods[index]}</th>
            {cells.map(({ wins, losses, winRate }, day) => (
              <td
                key={weekdays[day]}
                data-result={
                  winRate == null
                    ? 'empty'
                    : wins > losses
                      ? 'positive'
                      : wins < losses
                        ? 'negative'
                        : 'even'
                }
              >
                {winRate == null ? (
                  '—'
                ) : (
                  <>
                    <b>{fixed(winRate, '%')}</b>
                    <small>
                      {wins} 胜 {losses} 负
                    </small>
                  </>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Overview({
  matches,
  open,
}: {
  matches: Match[]
  open: (id: number) => void
}) {
  const [group, setGroup] = useState<Breakdown>('champion')
  const [limit, setLimit] = useState(0)
  const { rows, items, grid, streaks, total, excluded } = performance(
    matches,
    group,
    limit,
  )
  return (
    <div className="wide overview">
      <div className="line">
        <h1>个人表现</h1>
        <div className="line">
          <small role="status">
            {rows.length} 局有效 · {total.wins} 胜 {total.losses} 负
          </small>
          <select
            aria-label="统计范围"
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
          >
            <option value={0}>全部已载入</option>
            {[10, 20, 50].map((size) => (
              <option key={size} value={size}>
                最近 {size} 局
              </option>
            ))}
          </select>
        </div>
      </div>
      <section className="stats">
        {[
          ['总胜率', fixed(total.winRate, '%')],
          ['整体 KDA', fixed(total.kda)],
          ['每分钟补刀', fixed(total.farm)],
          ['平均参团率', fixed(total.participation, '%')],
        ].map(([name, value]) => (
          <div key={name}>
            {name}
            <strong>{value}</strong>
          </div>
        ))}
      </section>
      {rows.length > 0 && (
        <section>
          <div className="line">
            <h2>近期胜负</h2>
            <div className="line">
              <b className={rows[0].win ? 'run-won' : 'run-lost'}>
                {streaks.current === 1
                  ? '最近一局' + outcome(rows[0]).label
                  : streaks.current + (rows[0].win ? ' 连胜' : ' 连败')}
              </b>
              <small>
                最长连胜 {streaks.wins} 局 · 最长连败 {streaks.losses} 局
              </small>
            </div>
          </div>
          <div className="strip">
            {rows
              .slice(0, 20)
              .reverse()
              .map((match) => (
                <span
                  className={outcome(match).style}
                  key={match.gameId}
                  title={hero(match) + ' · ' + outcome(match).label}
                >
                  {outcome(match).short}
                </span>
              ))}
          </div>
          <small>
            从左到右显示最近 {Math.min(20, rows.length)}{' '}
            局，最新在右。连续胜负按所选范围计算。
          </small>
        </section>
      )}
      <section>
        <div className="line">
          <h2>分组表现</h2>
          <div className="line" role="group" aria-label="统计分组">
            {(Object.keys(breakdowns) as Breakdown[]).map((key) => (
              <button
                key={key}
                aria-pressed={group === key}
                onClick={() => setGroup(key)}
              >
                {breakdowns[key]}
              </button>
            ))}
          </div>
        </div>
        {grid && items.length > 0 && <StartTimes grid={grid} />}
        {items.length ? (
          <table aria-label={breakdowns[group] + '表现'}>
            <thead>
              <tr>
                <th>{breakdowns[group]}</th>
                <th>场次</th>
                <th>胜负</th>
                <th>胜率</th>
                <th>KDA</th>
                <th>补刀/分</th>
                <th>参团率</th>
                {group === 'champion' && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {items.map(({ key, first, label, count, stats }) => (
                <tr key={key}>
                  <td>
                    <b>{label}</b>
                    {group === 'queue' &&
                      first.queueId != null &&
                      !label.startsWith('队列 ') && (
                        <small> #{first.queueId}</small>
                      )}
                  </td>
                  <td>{count}</td>
                  <td>
                    {stats.wins} 胜 {stats.losses} 负
                  </td>
                  <td>
                    <div className="overview-rate">
                      <span aria-hidden="true">
                        <i style={{ width: stats.winRate + '%' }} />
                      </span>
                      {fixed(stats.winRate, '%')}
                    </div>
                  </td>
                  <td>{fixed(stats.kda)}</td>
                  <td>{fixed(stats.farm)}</td>
                  <td>{fixed(stats.participation, '%')}</td>
                  {group === 'champion' && (
                    <td>
                      <button
                        onClick={() => open(first.championId)}
                        title="查看该英雄全部已载入的对局"
                      >
                        查看对局 →
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>当前没有可统计的有效对局。</p>
        )}
        <footer>
          {group === 'flash' &&
            '仅在两个技能均已知时判定未带闪现，缺少依据的对局单列。'}
          {group === 'lane' && '分路以结算记录为准，未提供时不推测。'}
          KDA 按击杀与助攻总和除以死亡总数，分母为零或没有有效样本时显示横线。
          当前来源已载入 {
            matches.length
          } 局，去重并排除重开、中止和无效记录共 {excluded} 局。
        </footer>
      </section>
    </div>
  )
}
