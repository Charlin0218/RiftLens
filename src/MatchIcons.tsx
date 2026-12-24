import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type RefObject,
} from 'react'

import { heroes } from './champions.ts'
import icons from './loadout.json' with { type: 'json' }
import { mvpExplanation } from './mvp.ts'
import portraits from './portraits.json'
import type { Loadout } from './review.ts'
import './match-icons.css'

function sprite(
  file: string,
  column: number,
  row: number,
  columns: number,
): CSSProperties {
  return {
    backgroundImage: 'url(./splashes/' + file + ')',
    backgroundSize: columns * 100 + '% auto',
    backgroundPosition:
      'calc(' +
      -column +
      ' * var(--icon-size)) calc(' +
      -row +
      ' * var(--icon-size))',
  }
}

export function Portrait({ id }: { id: number | null }) {
  const entry = portraits[String(id) as keyof typeof portraits]
  if (!entry)
    return (
      <span className="portrait" title="未知英雄">
        ?
      </span>
    )
  const [page, left, top] = entry
  return (
    <span
      className="portrait"
      aria-hidden="true"
      title={heroes[id ?? 0]}
      style={sprite('champion' + page + '.png', left / 48, top / 48, 10)}
    />
  )
}

const labels = { items: '装备', spells: '召唤师技能', runes: '符文' }

export function Icon({
  kind,
  id,
}: {
  kind: keyof typeof icons
  id: number | null
}) {
  const group: Record<string, (string | number)[]> = icons[kind]
  const entry = id ? group[id] : null
  if (!entry) {
    const isEmpty = id === 0 && kind === 'items'
    const label = isEmpty
      ? '空装备槽'
      : labels[kind] + (id ? ' #' + id : '未提供')
    return (
      <span
        role="img"
        title={label}
        aria-label={label}
        className="game-icon unavailable"
      >
        {isEmpty ? '' : id ? '?' : '—'}
      </span>
    )
  }
  const [name, file, column, row, columns] = entry
  return (
    <span
      className="game-icon"
      role="img"
      title={String(name)}
      aria-label={String(name)}
      style={sprite(String(file), Number(column), Number(row), Number(columns))}
    />
  )
}

export function Items({ loadout }: { loadout?: Loadout }) {
  if (!loadout?.items.some((item) => item !== null))
    return <span className="items-missing">未记录装备</span>
  return (
    <span className="match-items">
      {loadout.items.map((id, slot) => (
        <Icon key={slot} kind="items" id={id} />
      ))}
    </span>
  )
}

export function Spells({ loadout }: { loadout?: Loadout }) {
  if (
    !loadout ||
    !(
      loadout.spell1Id ||
      loadout.spell2Id ||
      loadout.keystoneId ||
      loadout.secondaryStyleId
    )
  )
    return null
  return (
    <span className="match-spells">
      <Icon kind="spells" id={loadout.spell1Id} />
      <Icon kind="runes" id={loadout.keystoneId} />
      <Icon kind="spells" id={loadout.spell2Id} />
      <Icon kind="runes" id={loadout.secondaryStyleId} />
    </span>
  )
}

export type AwardAnimation = {
  gameId: string
  scope: string
  played: RefObject<Set<string>>
}

export function MvpBadge({ gameId, scope, played }: AwardAnimation) {
  const badge = useRef<HTMLSpanElement>(null)
  const awardKey = scope + ':' + gameId
  useLayoutEffect(() => {
    const element = badge.current
    if (!element || played.current.has(awardKey)) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      played.current.add(awardKey)
      return
    }
    // Opponents can start below the fold. Save the one-shot reveal until
    // the award is actually visible, even after switching tabs.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio < 0.5 || !element.isConnected) return
        observer.disconnect()
        played.current.add(awardKey)
        element.classList.add('is-new')
      },
      { threshold: 0.5 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [awardKey, played])
  return (
    <span
      ref={badge}
      className="mvp-badge"
      title={mvpExplanation}
      aria-label={'MVP · ' + mvpExplanation}
    >
      ★ MVP
    </span>
  )
}
