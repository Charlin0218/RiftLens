import { useState, type ReactNode } from 'react'

import { heroes } from './champions.ts'
import { Portrait } from './MatchIcons.tsx'
import { PlayerLink } from './PlayerHistory.tsx'
import { RuneIcon } from './PresetRunes.tsx'
import { runeEffects } from './runeEffects.ts'
import { paths, runeName } from './runePage.ts'
import type { BoardSummary, Member } from './teamStats.ts'
import './player-pair.css'

function PlayerPicker({
  group,
  children,
}: {
  group: BoardSummary['groups'][number]
  children: (player: Member) => ReactNode
}) {
  const [selected, select] = useState(
    Math.max(
      0,
      group.players.findIndex((player) => player.isSelf),
    ),
  )
  const member = group.players[selected] ?? group.players[0]
  return (
    <div className={'pair-card ' + (group.isOwn ? 'is-ally' : 'is-enemy')}>
      <div className="pair-top">
        <b>{group.title}</b>
        <div role="group" aria-label={group.title + '英雄'}>
          {group.players.map((player, index) => (
            <button
              key={index}
              aria-pressed={member === player}
              aria-label={
                (heroes[player.championId ?? 0] ?? '未知英雄') +
                ' · ' +
                (player.name ?? '匿名玩家')
              }
              onClick={() => select(index)}
            >
              <Portrait id={player.championId} />
            </button>
          ))}
        </div>
      </div>
      <div className="pair-name">
        <PlayerLink player={member}>{member.name ?? '匿名玩家'}</PlayerLink>
        <small>
          {heroes[member.championId ?? 0]}
          {member.isSelf ? ' · 我' : ''}
        </small>
      </div>
      {children(member)}
    </div>
  )
}
export function PlayerPair({
  board,
  children,
}: {
  board: BoardSummary
  children: (member: Member) => ReactNode
}) {
  return (
    <div className="pair-grid">
      {board.groups.map((group) => (
        <PlayerPicker key={group.team} group={group}>
          {children}
        </PlayerPicker>
      ))}
    </div>
  )
}
function Path({ id, main }: { id?: number | null; main: boolean }) {
  return (
    <div className="path-name">
      {id ? <RuneIcon id={id} /> : null}
      {main ? '主系' : '副系'} ·{' '}
      {paths.find((path) => path.id === id)?.name ?? '未提供'}
    </div>
  )
}
function RuneStats({ player }: { player: Member }) {
  const detail = player.detail
  const key = player.loadout?.keystoneId
  const primary =
    detail?.primary ?? paths.find((path) => path.rows[0].includes(key ?? 0))?.id
  const slots = detail?.runes.map((entry, index) => ({
    ...entry,
    id: entry.id ?? (index === 0 ? key : null),
  })) ?? [{ id: key, values: [] }]
  const shards = detail?.shards.filter((id): id is number => !!id) ?? []
  if (!slots.some((rune) => rune.id) && !shards.length)
    return <p>未提供符文记录</p>
  return (
    <div className="rune-stats">
      {[true, false].map((main) => (
        <div key={String(main)}>
          <Path
            id={
              main
                ? primary
                : (detail?.secondary ?? player.loadout?.secondaryStyleId)
            }
            main={main}
          />
          {slots
            .slice(main ? 0 : 4, main ? 4 : 6)
            .map(({ id, values }, index) => {
              if (!id) return null
              const effects = runeEffects(id, values)
              return (
                <div className="rune-effect" key={index}>
                  <RuneIcon id={id} />
                  <div>
                    <b>{runeName(id) || '符文 #' + id}</b>
                    <small>{effects.join(' · ') || '未提供可核对的效果'}</small>
                  </div>
                </div>
              )
            })}
        </div>
      ))}
      <div className="rune-shards">
        {shards.length
          ? shards.map((id, index) => (
              <span key={index} title={runeName(id)}>
                <RuneIcon id={id} />
                {runeName(id) || '#' + id}
              </span>
            ))
          : '未提供属性碎片'}
      </div>
    </div>
  )
}
export function RuneComparison({ board }: { board: BoardSummary }) {
  return (
    <PlayerPair board={board}>
      {(player) => <RuneStats player={player} />}
    </PlayerPair>
  )
}
