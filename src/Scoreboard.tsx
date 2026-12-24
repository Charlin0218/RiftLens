import { heroes } from './champions.ts'
import {
  Items,
  MvpBadge,
  Portrait,
  Spells,
  type AwardAnimation,
} from './MatchIcons.tsx'
import { compact, Contribution, Kda } from './MatchNumbers.tsx'
import { PlayerLink } from './PlayerHistory.tsx'
import { mvpExplanation } from './mvp.ts'
import type { BoardSummary, Member } from './teamStats.ts'
import './teams.css'

function Summoner({
  member,
  award,
}: {
  member: Member
  award?: AwardAnimation
}) {
  const name = member.name ?? '匿名玩家'
  const champion = heroes[member.championId ?? 0] ?? '未知英雄'
  return (
    <div className="summoner">
      <Portrait id={member.championId} />
      <Spells loadout={member.loadout} />
      <div className="summoner-copy">
        <div className="summoner-name">
          <PlayerLink player={member}>
            <b title={name}>{name}</b>
          </PlayerLink>
          {award && <MvpBadge {...award} />}
        </div>
        <small title={champion}>
          {champion}
          {member.level != null && ' · Lv.' + member.level}
          {member.isSelf && <span> · {member.viewLabel ?? '我'}</span>}
          {member.detail?.firstBlood && (
            <span className="score-first"> · 一血</span>
          )}
          {member.detail?.firstTower && (
            <span className="score-first"> · 一塔</span>
          )}
        </small>
      </div>
    </div>
  )
}

type Team = BoardSummary['groups'][number]

function TeamHeading({ group }: { group: Team }) {
  const { title, result, totals, objectives } = group
  const names = {
    towers: '塔',
    inhibitors: '水晶',
    dragons: '小龙',
    heralds: '先锋',
    barons: '男爵',
    grubs: '巢虫',
  } as const
  return (
    <div className="team-heading">
      <b>{title}</b>
      <span>{result}</span>
      {totals.kills !== null && <span>{totals.kills} 击杀</span>}
      {totals.gold !== null && (
        <span title={totals.gold.toLocaleString('zh-CN') + ' 金币'}>
          {compact(totals.gold)} 金币
        </span>
      )}
      {objectives && (
        <div className="score-objectives">
          {(Object.keys(names) as (keyof typeof names)[]).map(
            (key) =>
              objectives[key] != null && (
                <span key={key}>
                  {names[key]} <b>{objectives[key]}</b>
                </span>
              ),
          )}
          {!!objectives.bans.length && (
            <span className="score-bans">
              禁用{' '}
              {objectives.bans.map((id, index) => (
                <Portrait key={index} id={id} />
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

function PlayerScore({
  member,
  totals,
  award,
}: {
  member: Member
  totals: Team['totals']
  award?: AwardAnimation
}) {
  return (
    <tr className={member.isSelf ? 'self' : undefined}>
      <td>
        <Summoner member={member} award={award} />
      </td>
      <td>
        <Items loadout={member.loadout} />
      </td>
      <td>
        <Kda stats={member} />
      </td>
      <td>{member.cs ?? '—'}</td>
      <td>
        <Contribution
          label="获得金币"
          value={member.gold}
          total={totals.gold}
        />
      </td>
      <td>
        <Contribution
          label="对英雄伤害"
          value={member.damage}
          total={totals.damage}
        />
      </td>
      <td>
        <Contribution
          label="承受伤害"
          value={member.damageTaken}
          total={totals.damageTaken}
        />
      </td>
      <td>{member.vision ?? '—'}</td>
    </tr>
  )
}

export function Scoreboard({
  summary,
  award,
}: {
  summary: BoardSummary
  award: AwardAnimation
}) {
  return (
    <div className="scoreboard">
      {summary.groups.map((group) => (
        <section
          key={group.team}
          className={group.isOwn ? 'allies' : 'opponents'}
        >
          <TeamHeading group={group} />
          <table aria-label={group.title}>
            <thead>
              <tr>
                <th scope="col">召唤师</th>
                <th scope="col">最终装备</th>
                <th scope="col">K / D / A</th>
                <th scope="col">补刀</th>
                <th scope="col">经济</th>
                <th scope="col" title="对英雄造成的伤害">
                  伤害
                </th>
                <th scope="col">承伤</th>
                <th scope="col">视野</th>
              </tr>
            </thead>
            <tbody>
              {group.players.map((member, index) => (
                <PlayerScore
                  key={index}
                  member={member}
                  totals={group.totals}
                  award={member === summary.mvp ? award : undefined}
                />
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {summary.isStandard && (
        <details className="award-rules">
          <summary>{summary.mvp ? 'MVP 评选规则' : '本局未评选 MVP'}</summary>
          <p>
            {mvpExplanation}{' '}
            仅在十人身份、分队、胜负和评分数据完整且第一名唯一时显示。
          </p>
        </details>
      )}
    </div>
  )
}
