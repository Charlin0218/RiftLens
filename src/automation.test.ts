import assert from 'node:assert/strict'
import test from 'node:test'

import {
  expectedChampions,
  getPhaseCalibratedDelayMs,
  resolveChampionPresetKey,
} from './akari.ts'
import {
  matchPreset,
  newResult,
  readSettings,
  rehearsal,
  updatedPreset,
} from './automation.ts'

test('所有操作默认关闭，配置能回读，脏配置无法启动', () => {
  const settings = readSettings(null)
  assert.deepEqual(rehearsal(settings, 0, 0), [])
  assert.ok(Object.values(settings.reminders).every((value) => !value))
  assert.deepEqual(readSettings(JSON.stringify(settings)), settings)
  for (const patch of [
    { delay: 11 },
    { profile: 'other' },
    { pick: 1 },
    { choices: { normal: { pick: [103, 103], ban: [] } } },
    { presets: { '999999': {} } },
  ]) {
    assert.throws(() => readSettings(JSON.stringify({ ...settings, ...patch })))
  }
  assert.throws(() => readSettings('bad'))
})
test('排位位置优先，移除后用默认，跨模式与英雄互不影响', () => {
  const settings = readSettings(null)
  assert.equal(matchPreset(settings, 103)?.key, 'ranked-default')
  const saved = updatedPreset(settings, 103, {
    first: '闪现',
    second: '传送',
    rune: '电刑',
  })
  assert.equal(matchPreset(saved, 103)?.config.second, '传送')
  assert.equal(
    matchPreset(updatedPreset(saved, 103, null), 103)?.config.second,
    '点燃',
  )
  assert.equal(matchPreset({ ...saved, profile: 'normal' }, 103), null)
  assert.equal(matchPreset(saved, 61), null)
  assert.equal(resolveChampionPresetKey({}, 'UNKNOWN', '', ''), null)
  assert.throws(() =>
    updatedPreset(saved, 103, { first: '闪现', second: '闪现', rune: '电刑' }),
  )
})
test('模拟选禁按序，避开已禁、本人禁用与队友预选，没候选时不锁定', () => {
  const settings = readSettings(null)
  settings.choices[settings.profile] = { pick: [103, 61, 134], ban: [103] }
  const active = {
    ...settings,
    accept: true,
    ban: true,
    pick: true,
    playAgain: true,
  }
  const result = rehearsal(active, 61, 134)
  assert.equal(result[0].delayMs, 2000)
  assert.deepEqual(
    result.slice(1).map((step) => step.result),
    [
      '阿狸',
      '跳过阿狸 · 已被禁用',
      '跳过奥莉安娜 · 已被禁用',
      '跳过辛德拉 · 队友预选',
      '无可用候选，保留手动操作',
      '模拟返回房间',
    ],
  )
  assert.equal(
    rehearsal({ ...active, ban: false }, 0, 0)[2].result,
    '电刑 · 闪现 · 点燃',
  )
  assert.equal(
    rehearsal({ ...active, profile: 'aram' }, 0, 0)[1].result,
    '跳过常规选禁',
  )
  assert.equal(expectedChampions('pick', [44], new Map())[0].status, 'unknown')
})
test('阶段延迟受剩余时间约束，过期延迟归零', () => {
  const timer = { elapsedMs: 300, remainingMs: 100 }
  assert.equal(
    getPhaseCalibratedDelayMs({
      configuredDelayMs: 500,
      targetOffsetMs: 450,
      timer,
    }),
    100,
  )
  assert.equal(
    getPhaseCalibratedDelayMs({
      configuredDelayMs: 500,
      targetOffsetMs: 200,
      timer,
    }),
    0,
  )
})
test('首轮、同局更新、历史回退不作为新战绩', () => {
  const latest = { gameId: 3, creation: 100 }
  assert.equal(newResult(undefined, latest), false)
  assert.equal(newResult(latest, { gameId: '3', creation: 101 }), false)
  assert.equal(newResult(latest, { gameId: 2, creation: 90 }), false)
  assert.equal(newResult(latest, { gameId: 4, creation: 120 }), true)
})
