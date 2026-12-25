import { readSettings, type Settings, preferencesKey } from './automation.ts'
import { pageFromPreset } from './runePage.ts'

const format = 'riftlens.preferences'
export const backupKey = preferencesKey + '.previous'
export const maximumBytes = 2 * 1024 * 1024

function withinSchema(input: unknown, parsed: unknown): boolean {
  if (input === parsed) return true
  if (
    !input ||
    !parsed ||
    typeof input !== 'object' ||
    typeof parsed !== 'object'
  )
    return false
  if (Array.isArray(input) !== Array.isArray(parsed)) return false
  return Object.keys(input).every(
    (key) =>
      Object.hasOwn(parsed, key) &&
      withinSchema(Reflect.get(input, key), Reflect.get(parsed, key)),
  )
}

// Reuse the editor's allow-list. Reject unknown nested fields rather than
// silently accepting a newer schema and dropping a setting on restore.
export function parsePreferences(text: string): Settings {
  if (new TextEncoder().encode(text).length > maximumBytes)
    throw new RangeError('配置文件超过 2 MB。')
  const raw = JSON.parse(text)
  if (
    raw?.format !== format ||
    raw.version !== 1 ||
    Object.keys(raw).length !== 3 ||
    !raw.preferences
  )
    throw new RangeError('配置格式或版本不兼容。')
  const parsed = readSettings(JSON.stringify(raw.preferences))
  if (!withinSchema(raw.preferences, parsed))
    throw new RangeError('配置包含无法识别的字段。')
  for (const champion of Object.values(parsed.presets)) {
    for (const preset of Object.values(champion)) {
      if (preset?.runePage && pageFromPreset(preset) !== preset.runePage)
        throw new RangeError('符文页与当前版本不匹配。')
    }
  }
  return parsed
}

export function preferenceFile(settings: Settings) {
  const preferences = readSettings(JSON.stringify(settings))
  const text = JSON.stringify({ format, version: 1, preferences })
  parsePreferences(text)
  return text
}

type Store = Pick<Storage, 'getItem' | 'setItem'>

// The previous editor state and the new values share one atomic setItem.
// The v1 settings schema strips this local-only field during export.
export function previousPreferences(store: Store) {
  const raw = store.getItem(preferencesKey)
  if (raw !== null) {
    const saved = JSON.parse(raw)
    if (saved && Object.hasOwn(saved, 'localBackup')) {
      if (typeof saved.localBackup !== 'string')
        throw new RangeError('本机备份格式无效。')
      return saved.localBackup as string
    }
  }
  return store.getItem(backupKey)
}

export function storePreferences(
  store: Store,
  settings: Settings,
  backup = previousPreferences(store),
) {
  const current = readSettings(JSON.stringify(settings))
  store.setItem(
    preferencesKey,
    JSON.stringify(
      backup === null ? current : { ...current, localBackup: backup },
    ),
  )
}

export function restorePreferences(
  store: Store,
  current: Settings,
  incoming: Settings,
) {
  const next = parsePreferences(preferenceFile(incoming))
  const old = store.getItem(preferencesKey)
  if (old !== null) readSettings(old)
  storePreferences(store, next, preferenceFile(current))
  return next
}

export function preferencesSummary(settings: Settings) {
  const presetCount = Object.values(settings.presets).reduce(
    (count, group) => count + Object.keys(group).length,
    0,
  )
  const reminders = Object.values(settings.reminders).filter(Boolean).length
  return (
    Object.keys(settings.choices).length +
    ' 组选禁 · ' +
    presetCount +
    ' 套英雄预设 · ' +
    reminders +
    ' 项提醒'
  )
}
