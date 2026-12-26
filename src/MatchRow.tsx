import type { Ref } from 'react'

import { heroes } from './champions.ts'
import { Items, Portrait, Spells } from './MatchIcons.tsx'
import { Contribution, Kda, percent } from './MatchNumbers.tsx'
import { date, duration, hero, kda, lane, mode, outcome } from './matches.ts'
import { mvpExplanation } from './mvp.ts'
import { PlayerLink } from './PlayerHistory.tsx'
import type { Match } from './review.ts'
import type { BoardSummary } from './teamStats.ts'
import './match-row.css'

function Player({ match }: { match: Match }) {
  const position = lane(match)
  const ratio = (match.kills + match.assists) / Math.max(1, match.deaths)
  return (
    <span className="match-player">
      <span className="match-player-info">
        <span className="player-icon">
          <Portrait id={match.championId} />
          {match.level != null && <span>{match.level}</span>}
        </span>
        <Spells loadout={match.loadout} />
        <span className="match-player-copy">
          <Kda stats={match} />
          <small>
            <b>{hero(match)}</b> · {ratio.toFixed(2)} KDA
          </small>
        </span>
      </span>
      <span className="player-loadout">
        <Items loadout={match.loadout} />
        {position && <span className="player-position">{position}</span>}
      </span>
    </span>
  )
}

function Metrics({
  match,
  board,
}: {
  match: Match
  board: BoardSummary | null
}) {
  const totals = board?.groups[0].totals
  return (
    <span className="match-metrics">
      <span>参团</span>
      <strong className="participation">
        {percent(match.killParticipation)}
      </strong>
      <span>经济</span>
      <Contribution
        label="获得金币"
        value={match.goldEarned}
        total={totals?.gold}
      />
      <span>伤害</span>
      <Contribution
        label="对英雄伤害"
        value={match.damageDealt}
        total={totals?.damage}
      />
      <span>承伤</span>
      <Contribution
        label="承受伤害"
        value={match.damageTaken}
        total={totals?.damageTaken}
      />
    </span>
  )
}

function Roster({
  board,
  isOffline,
  showAward,
  hasError,
}: {
  hasError: boolean
  board: BoardSummary | null
  isOffline: boolean
  showAward: boolean
}) {
  if (!board || !board.isStandard)
    return (
      <span className="roster-hint">
        {board
          ? board.groups.length === 1 && board.groups[0].players.length === 1
            ? '单人结算'
            : '展开查看 ' + board.groups.length + ' 支队伍'
          : isOffline
            ? '仅个人战绩'
            : hasError
              ? '阵容未加载 · 展开重试'
              : '正在同步双方阵容…'}
      </span>
    )
  return (
    <span className="match-roster">
      {board.groups.map(({ team, title, players }) => (
        <span key={team} className="roster-team">
          <span className="roster-label">{title}</span>
          {players.map((player, index) => {
            const name = player.name ?? '匿名玩家'
            const champion = heroes[player.championId ?? 0] ?? '未知英雄'
            const isMvp = showAward && player === board.mvp
            return (
              <PlayerLink
                player={player}
                className={'roster-player' + (player.isSelf ? ' is-self' : '')}
                key={index}
                title={[
                  title,
                  name,
                  champion,
                  player.isSelf && (player.viewLabel ?? '我'),
                  isMvp && mvpExplanation,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                <Portrait id={player.championId} />
                <span className="roster-name">{name}</span>
                {isMvp && <span className="mvp-mini">MVP</span>}
              </PlayerLink>
            )
          })}
        </span>
      ))}
    </span>
  )
}

type Props = {
  match: Match
  board: BoardSummary | null
  isOffline: boolean
  hasError: boolean
  isExpanded: boolean
  isBoardVisible: boolean
  onToggle: (row: HTMLButtonElement) => void
  rowRef: Ref<HTMLButtonElement>
}

export function MatchRow({
  match,
  board,
  isOffline,
  isExpanded,
  hasError,
  isBoardVisible,
  rowRef,
  onToggle,
}: Props) {
  const result = outcome(match)
  return (
    <div className="match-summary">
      <button
        type="button"
        ref={rowRef}
        className={'match-row match-' + result.style}
        aria-label={[
          mode(match),
          result.label,
          date(match),
          duration(match),
          hero(match),
          kda(match),
          isExpanded ? '收起详情' : '展开详情',
        ].join('，')}
        aria-expanded={isExpanded}
        aria-controls={isExpanded ? 'detail-' + match.gameId : undefined}
        onClick={(event) => onToggle(event.currentTarget)}
      >
        <span className="match-result">
          <b title={mode(match)}>{mode(match)}</b>
          <strong title={result.counted ? undefined : '不计入胜负与复盘'}>
            {result.label}
          </strong>
          <small>{date(match)}</small>
          <small>{duration(match)}</small>
        </span>
        <Player match={match} />
        <Metrics match={match} board={board} />
        <span className="match-chevron" aria-hidden="true" />
      </button>
      <Roster
        board={board}
        isOffline={isOffline}
        showAward={!isBoardVisible}
        hasError={hasError}
      />
    </div>
  )
}
