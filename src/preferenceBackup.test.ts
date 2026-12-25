import assert from 'node:assert/strict'
import test from 'node:test'

import { readSettings, preferencesKey } from './automation.ts'
import {
  backupKey,
  previousPreferences,
  storePreferences,
  parsePreferences,
  preferenceFile,
  restorePreferences,
} from './preferenceBackup.ts'

function memory() {
  const data = new Map<string, string>()
  return {
    removeItem: (key: string) => data.delete(key),
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

test('偏好只包含保存的编辑器字段，不包含用户、授权和其他本地数据', () => {
  const settings = readSettings(null)
  const source = {
    ...settings,
    account: 'other',
    armed: true,
    connection: 'local',
    notes: 'private',
  }
  const value = preferenceFile(source)
  assert.doesNotMatch(value, /other|armed|private|connection/)
  assert.deepEqual(parsePreferences(value), settings)
})

test('导入拒绝损坏文件、超限、新版、混入敏感字段或无效符文', () => {
  const value = JSON.parse(preferenceFile(readSettings(null)))
  const base = value.preferences
  for (const bad of [
    '{',
    ' '.repeat(2097153),
    'null',
    JSON.stringify(base),
    JSON.stringify({ ...value, version: 2 }),
    JSON.stringify({ ...value, accountId: 123 }),
    ...[
      { id: 1 },
      { choices: { 'ranked-middle': { pick: [1, 1], ban: [] } } },
      { reminders: { ...base.reminders, armed: true } },
      {
        presets: {
          103: {
            'ranked-default': {
              ...base.presets['103']['ranked-default'],
              runePage: {
                primary: 8100,
                secondary: 8100,
                slots: Array(9).fill(0),
              },
            },
          },
        },
      },
    ].map((patch) =>
      JSON.stringify({ ...value, preferences: { ...base, ...patch } }),
    ),
  ])
    assert.throws(() => parsePreferences(bad))
})

test('确认后保存原配置并可还原，无法备份时不替换原配置', () => {
  const store = memory()
  const before = readSettings(null)
  const after = { ...before, delay: 9 }
  store.setItem(preferencesKey, JSON.stringify(before))
  assert.throws(() =>
    restorePreferences(
      {
        ...store,
        setItem: () => {
          throw new Error('disk full')
        },
      },
      before,
      after,
    ),
  )
  assert.deepEqual(readSettings(store.getItem(preferencesKey)), before)
  assert.deepEqual(restorePreferences(store, before, after), after)
  assert.deepEqual(readSettings(store.getItem(preferencesKey)), after)
  const backup = parsePreferences(previousPreferences(store)!)
  assert.deepEqual(backup, before)
  restorePreferences(store, after, backup)
  assert.deepEqual(readSettings(store.getItem(preferencesKey)), before)
  store.setItem(preferencesKey, 'broken')
  assert.throws(() => restorePreferences(store, before, after))
  assert.equal(store.getItem(preferencesKey), 'broken')
})

test('写主配置超额时保留原配置和上次备份，无原备份时不留新文件', () => {
  for (const existing of [
    null,
    preferenceFile({ ...readSettings(null), delay: 2 }),
  ]) {
    const store = memory()
    const current = { ...readSettings(null), delay: 6 }
    store.setItem(preferencesKey, JSON.stringify(current))
    if (existing) store.setItem(backupKey, existing)
    const quota = {
      ...store,
      setItem(key: string, value: string) {
        if (key === preferencesKey)
          throw new DOMException('已满', 'QuotaExceededError')
        store.setItem(key, value)
      },
    }
    assert.throws(
      () => restorePreferences(quota, current, { ...current, delay: 8 }),
      /已满/,
    )
    assert.equal(store.getItem(backupKey), existing)
    assert.equal(store.getItem(preferencesKey), JSON.stringify(current))
  }
})

test('配置和备份同次写入，持续超额无需回滚，旧备份在修改后仍可还原', () => {
  const current = { ...readSettings(null), delay: 4 }
  const previous = { ...current, delay: 9 }
  const imported = { ...current, delay: 6 }
  const store = memory()
  store.setItem(preferencesKey, JSON.stringify(current))
  store.setItem(backupKey, preferenceFile(previous))
  const read = () => [
    readSettings(store.getItem(preferencesKey)).delay,
    parsePreferences(previousPreferences(store)!).delay,
  ]
  assert.deepEqual(read(), [4, 9])
  for (const next of [imported, previous]) {
    const attempts: string[] = []
    const full = {
      ...store,
      setItem(key: string, value: string) {
        attempts.push(key)
        if (key === preferencesKey || attempts.length > 1)
          throw new DOMException('连续超额', 'QuotaExceededError')
        store.setItem(key, value)
      },
    }
    assert.throws(() => restorePreferences(full, current, next), /连续超额/)
    assert.deepEqual(read(), [4, 9])
    assert.deepEqual(attempts, [preferencesKey])
  }
  restorePreferences(store, current, imported)
  assert.deepEqual(read(), [6, 4])
  storePreferences(store, { ...imported, delay: 8 })
  assert.deepEqual(read(), [8, 4])
  assert.doesNotMatch(
    preferenceFile(readSettings(store.getItem(preferencesKey))),
    /localBackup/,
  )
  restorePreferences(
    store,
    { ...imported, delay: 8 },
    parsePreferences(previousPreferences(store)!),
  )
  assert.deepEqual(read(), [4, 8])
})
