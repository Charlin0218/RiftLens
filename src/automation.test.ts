import assert from 'node:assert/strict'
import test from 'node:test'

import {
  expectedChampions,
  getPhaseCalibratedDelayMs,
  resolveChampionPresetKey,
} from './akari.ts'
import {
  draftMode,
  liveSelection,
  matchPreset,
  newResult,
  readSettings,
  rehearsal,
  strategyFor,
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
test('旧版单路优先级可回读，选禁类型分别回退，关闭时清空对应分路候选', () => {
  const settings = readSettings(null)
  assert.equal(draftMode(settings.profile), 'ranked-default')
  assert.equal(strategyFor(settings).lockMode, 'instant')
  const flags = { ...settings, pick: true, ban: true }
  const original = liveSelection(settings, flags)
  assert.deepEqual(original.request.lanes, {
    middle: { pick: [103, 61, 134], ban: [238, 7] },
  })
  assert.equal(original.error, '')
  settings.choices['ranked-default'] = { pick: [103], ban: [7] }
  settings.choices['ranked-top'] = { pick: [7], ban: [] }
  assert.match(liveSelection(settings, flags).error, /上路.*乐芙兰/)
  const onlyPick = liveSelection(settings, { ...flags, ban: false })
  assert.equal(onlyPick.error, '')
  assert.deepEqual(onlyPick.request.lanes?.middle?.ban, [])
  assert.deepEqual(onlyPick.request.ban, [])
  assert.deepEqual(onlyPick.request.lanes?.top?.pick, [7])
  const normal = liveSelection({ ...settings, profile: 'normal-top' }, flags)
  assert.match(normal.error, /选用英雄/)
  assert.equal(normal.request.lanes, undefined)
  assert.equal(normal.request.profile, 'normal')
  const random = liveSelection({ ...settings, profile: 'aram' }, settings)
  assert.equal(random.error, '')
  assert.deepEqual(random.request.pick, [])
  assert.deepEqual(random.request.ban, [])
})
test('选禁策略在各模式独立保存，演练只亮出或按指定秒数锁定，不禁队友预选', () => {
  const settings = readSettings(null)
  const strategy = {
    ...strategyFor(settings),
    preselect: true,
    ignoreAllyIntent: true,
    lockMode: 'hover',
    banDelay: 3,
  }
  const config = (patch: Record<string, unknown>) =>
    readSettings(
      JSON.stringify({
        ...settings,
        pick: true,
        ban: true,
        strategies: { 'ranked-default': { ...strategy, ...patch } },
      }),
    )
  const loaded = config({})
  const plan = liveSelection(loaded, loaded)
  assert.equal(plan.request.lockMode, 'hover')
  assert.equal(plan.request.preselect, true)
  assert.equal(strategyFor({ ...loaded, profile: 'normal' }).preselect, false)
  assert.equal(strategyFor({ ...loaded, profile: 'ranked-top' }).banDelay, 3)
  const shown = rehearsal(loaded, 0, 103)
  assert.equal(shown.filter((step) => step.label === '选用').length, 0)
  assert.equal(shown.find((step) => step.label === '亮出')?.result, '阿狸')
  const delayed = rehearsal(config({ lockMode: 'delay', lockDelay: 4 }), 0, 238)
  assert.match(delayed[0].result, /队友预选/)
  assert.equal(delayed[1].delayMs, 3000)
  assert.equal(delayed.find((step) => step.label === '选用')?.delayMs, 4000)
  for (const patch of [
    { lockDelay: 11 },
    { banDelay: -1 },
    { preselect: 'yes' },
    { lockMode: 'fast' },
  ])
    assert.throws(() => config(patch))
})
test('普通模式分路预设优先于默认，新模式的英雄预设互相隔离', () => {
  const base = readSettings(null)
  const preset = matchPreset(base, 103)!.config
  for (const profile of [
    'normal',
    'arena',
    'one-for-all',
    'ultimate',
    'bot',
  ] as const) {
    const next = updatedPreset({ ...base, profile }, 103, preset)
    assert.equal(matchPreset(next, 103)?.key, profile)
    assert.equal(
      matchPreset({ ...next, profile: 'normal-top' }, 103)?.key,
      profile === 'normal' ? 'normal' : undefined,
    )
    if (profile === 'normal') {
      const top = updatedPreset({ ...next, profile: 'normal-top' }, 103, {
        ...preset,
        second: '传送',
      })
      assert.equal(matchPreset(top, 103)?.config.second, '传送')
      assert.equal(
        matchPreset(updatedPreset(top, 103, null), 103)?.config.second,
        '点燃',
      )
    }
  }
})
test('首轮、同局更新、历史回退不作为新战绩', () => {
  const latest = { gameId: 3, creation: 100 }
  assert.equal(newResult(undefined, latest), false)
  assert.equal(newResult(latest, { gameId: '3', creation: 101 }), false)
  assert.equal(newResult(latest, { gameId: 2, creation: 90 }), false)
  assert.equal(newResult(latest, { gameId: 4, creation: 120 }), true)
})

test('大乱斗方案只在本次主动开启时发送备选席参数，和普通选禁隔离', () => {
  const settings = readSettings(null)
  settings.profile = 'aram'
  const flags = { ...settings, pick: true }
  assert.match(liveSelection(settings, flags).error, /备选席/)
  settings.choices.aram = { pick: [22, 103], ban: [61] }
  assert.equal(liveSelection(settings, settings).request.bench, undefined)
  const first = liveSelection(settings, flags)
  assert.deepEqual(first.request.bench, {
    champions: [22, 103],
    delaySeconds: 3,
    upgrade: false,
  })
  assert.deepEqual(first.request.pick, [])
  assert.deepEqual(first.request.ban, [])
  settings.strategies = {
    aram: { ...strategyFor(settings), benchUpgrade: true, benchDelay: 7 },
  }
  const saved = readSettings(JSON.stringify(settings))
  assert.deepEqual(liveSelection(saved, flags).request.bench, {
    champions: [22, 103],
    delaySeconds: 7,
    upgrade: true,
  })
  saved.profile = 'normal'
  assert.equal(liveSelection(saved, flags).request.bench, undefined)
})

test('自定义候选与禁用策略独立，禁止无依据的自定义英雄写入方案', () => {
  const saved = readSettings(null)
  saved.profile = 'custom'
  saved.choices.custom = { pick: [61], ban: [238] }
  saved.ban = true
  saved.strategies = {
    custom: { ...strategyFor(saved), banDelay: 3, banLockMode: 'hover' },
  }
  const settings = readSettings(JSON.stringify(saved))
  const plan = liveSelection(settings, settings).request
  assert.deepEqual(plan.ban, [238])
  assert.equal(plan.lanes, undefined)
  assert.equal(plan.banLockMode, 'hover')
  assert.deepEqual(
    rehearsal(settings, 0, 0).map((step) => step.label),
    ['亮出禁用'],
  )
  saved.strategies.custom!.banLockMode = 'delay'
  assert.deepEqual(
    rehearsal(saved, 0, 0).map((step) => step.delayMs),
    [450, 3000],
  )
  assert.equal(
    strategyFor({ ...saved, profile: 'normal' }).banLockMode,
    undefined,
  )
  assert.throws(() =>
    updatedPreset(saved, 103, saved.presets['103']['ranked-default']!),
  )
})
