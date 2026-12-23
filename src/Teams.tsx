import { useEffect, useState } from 'react'

import type { Board, readTeams } from '../desktop/lobby.cts'
import { heroes } from './champions.ts'
import portraits from './portraits.json'
import type { Match } from './review.ts'
import './teams.css'

type Member = Board['members'][number]
type Reply = Awaited<ReturnType<typeof readTeams>>
export type TeamSource = 'demo' | 'lobby' | 'offline'

function distribute(total: number, weights: number[]) {
  const sum = weights.reduce((left, right) => left + right, 0)
  let remainder = total
  return weights.map((weight, index) => {
    const value =
      index === weights.length - 1
        ? remainder
        : Math.floor((total * weight) / sum)
    remainder -= value
    return value
  })
}

function demoBoard(match: Match): Board {
  const seed = Number(match.gameId) % 3
  const ownKills = Math.round(
    (match.kills + match.assists) / (match.killParticipation || 1),
  )
  const enemyKills = ownKills + (match.win ? -6 : 5)
  const allies = distribute(ownKills - match.kills, [5, 6, 8, 1])
  const kills = [...allies, ...distribute(enemyKills, [5, 4, 7, 6, 1])]
  const deaths = [
    ...distribute(enemyKills - match.deaths, [4, 5, 3, 2]),
    ...distribute(ownKills, [5, 5, 3, 6, 4]),
  ]
  const roster = [
    [86, 254, 145, 89, 122, 121, 84, 51, 117],
    [58, 234, 498, 497, 24, 5, 134, 202, 99],
    [114, 76, 236, 201, 54, 11, 7, 67, 16],
  ][seed]
  if (match.position === 'JUNGLE') roster[1] = 61
  if (match.position === 'BOTTOM') roster[2] = 61
  const names = [
    '听风过峡谷',
    '蓝区漫游者',
    '月下弦',
    '星河入梦',
    '雾里看花',
    '逆流而上',
    '零点以后',
    '长街落雨',
    '小熊软糖',
  ]
  const members: Member[] = roster.map((championId, index) => ({
    championId,
    team: index < 4 ? 100 : 200,
    placement: null,
    isSelf: false,
    name: names[index],
    level: 13 + ((index + seed) % 5),
    kills: kills[index],
    deaths: deaths[index],
    assists: Math.min(
      (index < 4 ? ownKills : enemyKills) - kills[index],
      4 + (((index + seed) * 7) % 14),
    ),
    cs: [198, 159, 231, 32, 186, 172, 208, 218, 27][index] + seed * 3,
    gold: 8450 + kills[index] * 587 + index * 67,
    vision: 14 + index * 3 + seed,
    damage: 6720 + kills[index] * 2140 + index * 317,
  }))
  members.splice(
    match.position === 'JUNGLE' ? 1 : match.position === 'BOTTOM' ? 3 : 2,
    0,
    {
      team: 100,
      placement: null,
      isSelf: true,
      name: '峡谷旅人',
      championId: match.championId,
      level: match.level ?? null,
      kills: match.kills,
      deaths: match.deaths,
      assists: match.assists,
      cs: match.cs ?? null,
      gold: match.goldEarned ?? null,
      vision: match.visionScore ?? null,
      damage: match.damageDealt ?? null,
    },
  )
  return { arena: false, members }
}

function Portrait({ id }: { id: number }) {
  const sprite = portraits[String(id) as keyof typeof portraits]
  if (!sprite) return <span className="portrait">?</span>
  const [page, left, top] = sprite
  return (
    <span
      className="portrait"
      aria-hidden="true"
      style={{
        backgroundImage: 'url(./splashes/champion' + page + '.png)',
        backgroundPosition: -left * 0.75 + 'px ' + -top * 0.75 + 'px',
      }}
    />
  )
}

function number(value: number | null) {
  return value?.toLocaleString('zh-CN') ?? '—'
}

function Scoreboard({ board, win }: { board: Board; win: boolean }) {
  const ownTeam = board.members.find((row) => row.isSelf)!.team
  const teams = [
    ownTeam,
    ...new Set(
      board.members.map((row) => row.team).filter((team) => team !== ownTeam),
    ),
  ]
  const peak = Math.max(1, ...board.members.map((row) => row.damage ?? 0))
  return (
    <div className="scoreboard">
      {teams.map((team) => {
        const players = board.members.filter((row) => row.team === team)
        const own = team === ownTeam
        const title = board.arena
          ? own
            ? '我的小队'
            : '对手 · 小队 ' + team
          : own
            ? '我方'
            : '敌方'
        const placement = players.find((row) => row.placement)?.placement
        const result = board.arena
          ? placement
            ? '第 ' + placement + ' 名'
            : ''
          : own === win
            ? '胜利'
            : '失败'
        const total = players.every((row) => row.kills !== null)
          ? players.reduce((sum, row) => sum + row.kills!, 0)
          : null
        return (
          <section key={team} className={own ? 'allies' : 'opponents'}>
            <table aria-label={title}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="side">{title}</span>
                    <span className="outcome">{result}</span>
                    {total !== null && <small>{total} 击杀</small>}
                  </th>
                  <th scope="col">K / D / A</th>
                  <th scope="col">补刀</th>
                  <th scope="col">金币</th>
                  <th scope="col">对英雄伤害</th>
                  <th scope="col">视野</th>
                </tr>
              </thead>
              <tbody>
                {players.map((member, index) => {
                  const champion = heroes[member.championId ?? 0] ?? '未知英雄'
                  return (
                    <tr key={index} className={member.isSelf ? 'self' : ''}>
                      <td>
                        <div className="summoner">
                          <Portrait id={member.championId ?? 0} />
                          <div>
                            <b title={member.name ?? ''}>
                              {member.name ?? '匿名玩家'}
                            </b>
                            <small>
                              {champion}
                              {member.level !== null
                                ? ' · Lv.' + member.level
                                : ''}
                            </small>
                          </div>
                          {member.isSelf && <span>我</span>}
                        </div>
                      </td>
                      <td>
                        {[member.kills, member.deaths, member.assists]
                          .map(number)
                          .join(' / ')}
                      </td>
                      <td>{number(member.cs)}</td>
                      <td>{number(member.gold)}</td>
                      <td>
                        {number(member.damage)}
                        {member.damage !== null && (
                          <div className="damage">
                            <i
                              style={{
                                width: (100 * member.damage) / peak + '%',
                              }}
                            />
                          </div>
                        )}
                      </td>
                      <td>{number(member.vision)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        )
      })}
    </div>
  )
}

export function Teams({ source, match }: { source: TeamSource; match: Match }) {
  const [result, setResult] = useState<Reply | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (source !== 'lobby' || !window.riftlens) return
    let canceled = false
    window.riftlens
      .teams(String(match.gameId))
      .then((reply) => {
        if (!canceled) setResult(reply)
      })
      .catch((reason) => {
        console.warn(
          '双方结算读取失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        if (!canceled) setResult({ state: 'unavailable' })
      })
    return () => {
      canceled = true
    }
  }, [source, match.gameId, attempt])
  if (source === 'demo')
    return <Scoreboard board={demoBoard(match)} win={match.win} />
  if (source === 'offline' || !window.riftlens)
    return (
      <section>
        当前仅有个人结算。请在「连接与同步」连接国服大厅，从近期对局查看双方战绩。
      </section>
    )
  if (!result) return <section role="status">正在读取双方结算…</section>
  if (result.state === 'ready')
    return <Scoreboard board={result.board} win={match.win} />
  return (
    <section className="line">
      <span role="alert">
        {result.state === 'changed'
          ? '登录账号已变更，请重新连接大厅。'
          : result.state === 'incomplete'
            ? '本局结算不完整，无法确认双方阵容。'
            : '暂时无法读取双方结算，请检查大厅连接。'}
      </span>
      <button
        onClick={() => {
          setResult(null)
          setAttempt((value) => value + 1)
        }}
      >
        重试
      </button>
    </section>
  )
}
