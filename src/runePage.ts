import type { Preset } from './automation.ts'
import icons from './loadout.json' with { type: 'json' }
import data from './runeData.json' with { type: 'json' }

export type RunePage = NonNullable<Preset['runePage']>
export const paths = data.paths
export const statRows = data.statRows
export const runeIcons: Record<number, { name: string; index: number }> =
  data.icons
const keystones: Record<number, (string | number)[]> = icons.runes

export function runeName(id: number) {
  return runeIcons[id]?.name ?? String(keystones[id]?.[0] ?? '')
}

function keystoneId(name: Preset['rune']) {
  // Old preset names are preserved until the player selects a different rune.
  if (name === '相位猛冲') return 8230
  return Number(
    Object.keys(keystones).find((key) => runeName(Number(key)) === name),
  )
}

function pathById(id: number) {
  const path = paths.find((path) => path.id === id)
  if (!path) throw new RangeError('未知符文系 ' + id)
  return path
}

export function validPage(page: RunePage) {
  const primary = paths.find((path) => path.id === page.primary)
  const secondary = paths.find((path) => path.id === page.secondary)
  if (
    !primary ||
    !secondary ||
    primary === secondary ||
    page.slots.length !== 9
  )
    return false
  const fits = (row: number[], index: number) =>
    page.slots[index] === 0 || row.includes(page.slots[index])
  if (
    !primary.rows.every(fits) ||
    !statRows.every((row, index) => fits(row, index + 6))
  )
    return false
  const rows = page.slots
    .slice(4, 6)
    .filter(Boolean)
    .map((id) => secondary.rows.findIndex((row) => row.includes(id)))
  return rows.every((row) => row > 0) && new Set(rows).size === rows.length
}

export function pageFromPreset(preset: Preset): RunePage {
  const key = keystoneId(preset.rune)
  const page = preset.runePage
  if (page && validPage(page) && page.slots[0] === key) return page
  const primary = paths.find((path) => path.rows[0].includes(key))
  if (!primary) throw new RangeError('未支持的基石符文 ' + preset.rune)
  return {
    primary: primary.id,
    secondary: primary.id === 8000 ? 8100 : 8000,
    slots: [key, 0, 0, 0, 0, 0, 0, 0, 0],
  }
}

// The 4 + 2 + 3 layout follows LeagueAkari's RuneV2Edit (see UPSTREAM.md).
export function changePath(
  page: RunePage,
  side: 'primary' | 'secondary',
  id: number,
): RunePage {
  if (page[side] === id || !paths.some((path) => path.id === id)) return page
  if (side === 'secondary' && page.primary === id) return page
  const slots = page.slots.slice()
  if (side === 'primary') slots.fill(0, 0, 4)
  const swap = side === 'primary' && page.secondary === id
  if (side === 'secondary' || swap) slots.fill(0, 4, 6)
  return {
    primary: side === 'primary' ? id : page.primary,
    secondary: side === 'secondary' ? id : swap ? page.primary : page.secondary,
    slots,
  }
}

export function chooseRune(
  page: RunePage,
  index: number,
  id: number,
): RunePage {
  const row =
    index >= 6 ? statRows[index - 6] : pathById(page.primary).rows[index]
  if (!row?.includes(id) || page.slots[index] === id) return page
  const slots = page.slots.slice()
  slots[index] = id
  return { ...page, slots }
}

export function chooseSecondary(page: RunePage, id: number): RunePage {
  const rows = pathById(page.secondary).rows.slice(1)
  const row = rows.find((group) => group.includes(id))
  const previous = page.slots.slice(4, 6)
  if (!row || previous.includes(id)) return page
  // Keep the newest choice last so a third row replaces the oldest one.
  const retained = previous
    .filter((choice) => choice !== 0 && !row.includes(choice))
    .at(-1)
  const slots = page.slots.slice()
  slots.splice(4, 2, ...(retained ? [retained, id] : [id, 0]))
  return { ...page, slots }
}

export function presetFromPage(value: Preset, page: RunePage): Preset {
  if (!validPage(page) || !page.slots[0])
    throw new RangeError('请先选择有效的基石符文')
  const rune =
    keystoneId(value.rune) === page.slots[0]
      ? value.rune
      : (runeName(page.slots[0]) as Preset['rune'])
  return { ...value, rune, runePage: page }
}
