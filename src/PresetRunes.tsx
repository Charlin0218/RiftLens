import { Icon } from './MatchIcons.tsx'
import {
  changePath,
  chooseRune,
  chooseSecondary,
  paths,
  runeIcons,
  runeName,
  statRows,
  type RunePage,
} from './runePage.ts'

type Props = {
  page: RunePage
  change: (page: RunePage) => void
}

export function RuneIcon({ id }: { id: number }) {
  const icon = runeIcons[id]
  if (!icon) return <Icon kind="runes" id={id} />
  const column = icon.index % 8
  const row = Math.floor(icon.index / 8)
  return (
    <span
      className="preset-sprite"
      aria-hidden="true"
      style={{
        backgroundImage: 'url(./rune-icons.svg)',
        backgroundPosition:
          'calc(' +
          -column +
          ' * var(--icon-size)) calc(' +
          -row +
          ' * var(--icon-size))',
      }}
    />
  )
}

function RuneRow({
  ids,
  label,
  selected,
  select,
}: {
  ids: number[]
  label: string
  selected: number[]
  select: (id: number) => void
}) {
  return (
    <div className="preset-rune-row" role="group" aria-label={label}>
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          className="preset-rune"
          aria-label={runeName(id)}
          title={runeName(id)}
          aria-pressed={selected.includes(id)}
          onClick={() => select(id)}
        >
          <RuneIcon id={id} />
        </button>
      ))}
    </div>
  )
}

function Paths({
  page,
  change,
  side,
}: Props & { side: 'primary' | 'secondary' }) {
  const label = side === 'primary' ? '主系' : '副系'
  return (
    <div className="preset-paths" role="group" aria-label={label}>
      {paths
        .filter((path) => side === 'primary' || path.id !== page.primary)
        .map((path) => (
          <button
            key={path.id}
            type="button"
            aria-label={label + ' ' + path.name}
            title={label + ' · ' + path.name}
            aria-pressed={page[side] === path.id}
            onClick={() => change(changePath(page, side, path.id))}
          >
            <RuneIcon id={path.id} />
            <span>{path.name}</span>
          </button>
        ))}
    </div>
  )
}

export function PresetRunes({ page, change }: Props) {
  const primary = paths.find((path) => path.id === page.primary)!
  const secondary = paths.find((path) => path.id === page.secondary)!
  const selected = page.slots.slice(4, 6)
  return (
    <div className="preset-rune-trees">
      <div className="preset-primary-tree">
        <Paths page={page} change={change} side="primary" />
        <div className="preset-tree-body">
          {primary.rows.map((ids, index) => (
            <RuneRow
              key={index}
              ids={ids}
              label={index === 0 ? '基石符文' : '主系第 ' + index + ' 行'}
              selected={[page.slots[index]]}
              select={(id) => change(chooseRune(page, index, id))}
            />
          ))}
        </div>
      </div>
      <div className="preset-secondary-tree">
        <Paths page={page} change={change} side="secondary" />
        <div className="preset-tree-body">
          {secondary.rows.slice(1).map((ids, index) => (
            <RuneRow
              key={index}
              ids={ids}
              label={'副系第 ' + (index + 1) + ' 行'}
              selected={selected}
              select={(id) => change(chooseSecondary(page, id))}
            />
          ))}
        </div>
        <div className="preset-shards">
          {statRows.map((ids, index) => (
            <RuneRow
              key={index}
              ids={ids}
              label={'属性碎片第 ' + (index + 1) + ' 行'}
              selected={[page.slots[index + 6]]}
              select={(id) => change(chooseRune(page, index + 6, id))}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
