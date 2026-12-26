import { fraction, type Member } from './teamStats.ts'

export function percent(value: number | null | undefined) {
  return value == null ? '—' : Math.round(value * 100) + '%'
}

export function compact(value: number | null | undefined) {
  if (value == null) return '—'
  return value < 1000 ? String(value) : (value / 1000).toFixed(1) + 'k'
}

export function Kda({
  stats,
}: {
  stats: Pick<Member, 'kills' | 'deaths' | 'assists'>
}) {
  return (
    <span className="score-kda">
      <span className="kda-num">{stats.kills ?? '—'}</span>{' '}
      <span>/</span>{' '}
      <em
        className={
          'kda-num' +
          (stats.deaths != null && stats.deaths >= 8 ? ' many-deaths' : '')
        }
      >
        {stats.deaths ?? '—'}
      </em>{' '}
      <span>/</span>{' '}
      <span className="kda-num">{stats.assists ?? '—'}</span>
    </span>
  )
}

export function Contribution({
  label,
  value,
  total,
}: {
  label: string
  value?: number | null
  total?: number | null
}) {
  const share = fraction(value ?? null, total ?? null)
  const number = value?.toLocaleString('zh-CN') ?? '未提供'
  const tooltip =
    label + ' ' + number + (share === null ? '' : ' · 占本队 ' + percent(share))
  return (
    <span className="contribution" title={tooltip}>
      <span>{compact(value)}</span>
      <small>{percent(share)}</small>
    </span>
  )
}
