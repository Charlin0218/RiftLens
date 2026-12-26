import type { BackgroundsResult } from '../desktop/toolkit.cts'

export type OwnedSkin = Extract<
  BackgroundsResult,
  { state: 'ready' }
>['skins'][number]

function normalizeName(name: string) {
  return name.trim().replace(/\s+/gu, ' ').toLowerCase()
}

// A missing entry is inconclusive. The client only supplies eligible backgrounds.
export function compareSkins(text: string, skins: OwnedSkin[]) {
  if (text.length > 10_000)
    return { error: '清单超过 10,000 字符，请分批对照。' } as const
  const names = new Map<string, string>()
  for (const line of text.split(/\r\n?|\n/u)) {
    const key = normalizeName(line)
    if (key && !names.has(key)) names.set(key, line.trim())
    if (names.size > 100)
      return { error: '每次可对照 100 个不同名称，请分批粘贴。' } as const
  }
  const index = new Map<string, OwnedSkin[]>()
  for (const skin of skins) {
    const key = normalizeName(skin.name)
    const entries = index.get(key) ?? []
    entries.push(skin)
    index.set(key, entries)
  }
  const rows = Array.from(names, ([key, label]) => {
    const matches = index.get(key) ?? []
    return {
      label,
      skin: matches.length === 1 ? matches[0] : null,
      isAmbiguous: matches.length > 1,
    }
  })
  return { rows, confirmed: rows.filter((row) => row.skin).length } as const
}
