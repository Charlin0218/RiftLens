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

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function restorePreferences(
  store: Store,
  current: Settings,
  incoming: Settings,
) {
  const next = parsePreferences(preferenceFile(incoming))
  const backup = preferenceFile(current)
  const old = store.getItem(preferencesKey)
  // A broken file must never be replaced on automatic fallback to defaults.
  if (old !== null) readSettings(old)
  const previous = store.getItem(backupKey)
  store.setItem(backupKey, backup)
  try {
    store.setItem(preferencesKey, JSON.stringify(next))
  } catch (error) {
    try {
      if (previous === null) store.removeItem(backupKey)
      else store.setItem(backupKey, previous)
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        '导入失败，当前配置已保留。无法还原上次备份，请检查本机存储。',
      )
    }
    throw error
  }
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
