import { useState } from 'react'

import { buildReview } from './coach.ts'
import { date, duration, hero, kda, lane, mode } from './matches.ts'
import { type Match, priorities, review } from './review.ts'
import { Teams, type TeamSource } from './Teams.tsx'
import { ChampionArt } from './ChampionArt.tsx'

type View = {
  source: TeamSource
  showTeams: boolean
  setShowTeams: (show: boolean) => void
}
export function Report({
  match,
  matches,
  ...view
}: { match: Match; matches: Match[] } & View) {
  const report = buildReview(match, matches)
  // 同一局补录或移除统计时，旧的建议下标和模型结果可能失效。
  return (
    <ReportContent {...view} key={report.facts} match={match} report={report} />
  )
}

function ReportContent({
  match,
  report,
  source,
  showTeams,
  setShowTeams,
}: View & {
  match: Match
  report: ReturnType<typeof buildReview>
}) {
  const { cards, history, facts } = report
  const { farm, participation } = review(match)
  const [selected, setSelected] = useState(0)
  const [order, setOrder] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [remote, setRemote] = useState(false)
  const card = cards[selected]
  async function requestPlan(data: FormData) {
    if (!window.riftlens) return
    setBusy(true)
    setError('')
    try {
      const answer = await window.riftlens.focus([
        String(data.get('url')),
        String(data.get('model')),
        String(data.get('key') ?? ''),
        facts,
      ])
      const plan = priorities(answer, cards.length)
      setSelected(plan[0])
      setOrder(plan)
    } catch (reason) {
      console.warn(
        '模型请求或校验失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setOrder([])
      setError(
        '模型连接失败或结果无效。请检查地址与模型名称，当前仍可使用离线建议。',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <article>
      <section className="hero">
        <ChampionArt key={match.championId} championId={match.championId} />
        <small>
          对局 #{match.gameId}　 /　 {date(match)}
        </small>
        <h1>
          {hero(match)}
          <em className={match.win ? 'win' : 'loss'}>
            {match.win ? '胜利' : '失败'}
          </em>
        </h1>
        <span>
          {[mode(match), lane(match), duration(match)]
            .filter(Boolean)
            .join('　 ·　 ')}
        </span>
      </section>
      <nav className="review-tabs" aria-label="复盘视图">
        <button aria-pressed={!showTeams} onClick={() => setShowTeams(false)}>
          个人复盘
        </button>
        <button aria-pressed={showTeams} onClick={() => setShowTeams(true)}>
          双方战绩
        </button>
        {showTeams && (
          <small>
            {source === 'demo' ? '演示阵容 · 虚构数据' : '赛后结算'}
          </small>
        )}
      </nav>
      {showTeams && <Teams key={source} source={source} match={match} />}
      <div hidden={showTeams}>
        <section className="stats">
          {[
            ['击杀 / 死亡 / 助攻', kda(match)],
            ['每分钟补刀', farm],
            ['参团率', participation],
            ['补刀总数', match.cs],
          ].map(([label, value]) => (
            <div key={label}>
              {label}
              <strong>{value ?? '—'}</strong>
            </div>
          ))}
        </section>
        <details className="result-details">
          <summary>
            个人结算 <small>经济 · 输出 · 视野</small>
          </summary>
          <div className="stats">
            {(
              [
                ['英雄等级', match.level],
                ['获得金币', match.goldEarned],
                ['视野得分', match.visionScore],
                ['对英雄伤害', match.damageDealt],
                ['承受伤害', match.damageTaken],
                ['对塔伤害', match.damageToTowers],
              ] as const
            ).map(([name, value]) => (
              <div key={name}>
                {name}
                <strong>{value?.toLocaleString('zh-CN') ?? '—'}</strong>
              </div>
            ))}
          </div>
          <small>横线表示本局未提供该项数据。</small>
        </details>
        <section className="coach">
          <div className="line">
            <h2>复盘重点</h2>
            <small>
              {history.length
                ? '同英雄 · 同队列 · 此前 ' + history.length + ' 局'
                : '暂无同英雄、同队列历史'}
            </small>
          </div>
          <nav>
            {cards.map((item, index) => (
              <button
                key={item.title}
                aria-pressed={index === selected}
                onClick={() => setSelected(index)}
              >
                {item.title}
              </button>
            ))}
          </nav>
          <div className="fact">
            <b>{card.fact}</b>
            <span>{card.reference}</span>
          </div>
          <p>{card.tip}</p>
          <details>
            <summary>查看依据</summary>
            <p>
              按开局时间取本局之前最多 20
              场同英雄、同队列的对局，缺失值不参与对应均值。参团率按完整队伍数据计算或取自导入记录，每分钟补刀按补刀数除以游戏分钟数计算。仅有结算数据，无法判断具体团战经过或胜负原因。
            </p>
            {history.map((row) => (
              <div className="history" key={row.gameId}>
                <span>{date(row)}</span>
                <span>{kda(row)}</span>
                <span>参团 {review(row).participation ?? '—'}</span>
                <span>补刀/分 {review(row).farm ?? '—'}</span>
              </div>
            ))}
          </details>
        </section>
        <details className="model">
          <summary>
            ✧　AI 教练{' '}
            <small>{order.length ? '已生成训练顺序' : '选择复盘优先级'}</small>
          </summary>
          {order.length > 0 && (
            <div className="plan">
              <b>AI 排序 · 本地训练建议</b>
              {order.map((index, rank) => (
                <p key={index}>
                  {rank + 1}. {cards[index].title} · {cards[index].fact}
                  <br />
                  {cards[index].tip}
                </p>
              ))}
            </div>
          )}
          {!window.riftlens ? (
            <p>请使用桌面版连接模型。</p>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void requestPlan(new FormData(event.currentTarget))
              }}
            >
              <fieldset disabled={busy}>
                <label>
                  <input
                    type="checkbox"
                    checked={remote}
                    onChange={(event) => setRemote(event.target.checked)}
                  />{' '}
                  使用自定义 HTTPS 服务
                </label>
                <input
                  name="url"
                  key={String(remote)}
                  aria-label="完整接口地址"
                  required
                  type="url"
                  pattern={
                    remote ? 'https://.*' : 'http://127[.]0[.]0[.]1:[0-9]+/.*'
                  }
                  defaultValue={
                    remote ? '' : 'http://127.0.0.1:11434/v1/chat/completions'
                  }
                  placeholder="https://…/v1/chat/completions"
                />
                <input
                  name="model"
                  required
                  maxLength={512}
                  placeholder="模型名称"
                />
                {remote && (
                  <input
                    name="key"
                    type="password"
                    maxLength={512}
                    placeholder="API Key（可选，不保存）"
                    autoComplete="off"
                  />
                )}
                <small>
                  发送至{remote ? '自定义服务，可能收费' : '本机模型'}的指标　
                  {facts}
                </small>
                <button className="primary">
                  {busy ? '分析中…' : '发送指标并生成训练顺序'}
                </button>
              </fieldset>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </details>
      </div>
    </article>
  )
}
