import { summarize } from './analytics.ts'
import { fixed, hero, outcome } from './matches.ts'
import type { Match } from './review.ts'

export function Overview({
  matches,
  open,
}: {
  matches: Match[]
  open: (id: number) => void
}) {
  const total = summarize(matches)
  const groups = new Map<number, Match[]>()
  for (const match of matches) {
    if (!outcome(match).counted) continue
    const rows = groups.get(match.championId) ?? []
    rows.push(match)
    groups.set(match.championId, rows)
  }
  return (
    <div className="wide">
      <h1>数据总览</h1>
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
      <section>
        <div className="line">
          <h2>近期胜负</h2>
          <small>
            全部模式 · {total.wins} 胜 {total.losses} 负
          </small>
        </div>
        <div className="strip">
          {matches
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
        <small>最近 {Math.min(20, matches.length)} 局，从左到右由早到晚</small>
      </section>
      <section>
        <h2>英雄表现</h2>
        <table>
          <thead>
            <tr>
              <th>英雄</th>
              <th>场次</th>
              <th>胜率</th>
              <th>KDA</th>
              <th>补刀/分</th>
              <th>参团率</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {[...groups.values()]
              .sort((left, right) => right.length - left.length)
              .map((rows) => {
                const stats = summarize(rows)
                return (
                  <tr key={rows[0].championId}>
                    <td>{hero(rows[0])}</td>
                    <td>{rows.length}</td>
                    <td>{fixed(stats.winRate, '%')}</td>
                    <td>{fixed(stats.kda)}</td>
                    <td>{fixed(stats.farm)}</td>
                    <td>{fixed(stats.participation, '%')}</td>
                    <td>
                      <button onClick={() => open(rows[0].championId)}>
                        查看对局 →
                      </button>
                    </td>
                  </tr>
                )
              })}
          </tbody>
        </table>
        <footer>
          整体 KDA
          为击杀与助攻总和除以死亡总数。分母为零或没有有效样本时显示横线。统计仅限当前载入的对局，重开和中止不计入。
        </footer>
      </section>
    </div>
  )
}
