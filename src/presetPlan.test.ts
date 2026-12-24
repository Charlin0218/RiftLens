import assert from 'node:assert/strict'
import test from 'node:test'
import { readSettings } from './automation.ts'
import { buildPresetPlan, operationText } from './presetPlan.ts'

test('只提交用户开启的分项，空符文页和重复 D/F 不提交', () => {
  const settings = readSettings(null)
  const account = 'owner'
  assert.equal(buildPresetPlan(settings, account, false, false), null)
  assert.equal(buildPresetPlan(settings, account, true, true), null)
  const spells = { spell1Id: 4, spell2Id: 14 }
  const record = settings.presets['103']['ranked-default']!
  const entry = { championId: 103, profile: 'ranked-default' }
  assert.deepEqual(buildPresetPlan(settings, account, false, true)?.entries, [
    { ...entry, spells },
  ])
  record.runePage = {
    primary: 8000,
    secondary: 8100,
    slots: [8010, 9111, 9103, 8299, 8139, 8106, 5005, 5008, 5011],
  }
  assert.equal(buildPresetPlan(settings, account, true, true), null)
  record.rune = '征服者'
  const runes = {
    primaryStyleId: 8000,
    subStyleId: 8100,
    selectedPerkIds: record.runePage.slots,
  }
  assert.deepEqual(buildPresetPlan(settings, account, true, true)?.entries, [
    { ...entry, runes, spells },
  ])
  assert.deepEqual(buildPresetPlan(settings, account, true, false)?.entries, [
    { ...entry, runes },
  ])
  record.second = '闪现'
  assert.equal(buildPresetPlan(settings, account, true, true), null)
  record.runePage.slots[1] = 0
  assert.equal(buildPresetPlan(settings, account, true, false), null)
})
test('提交和回读状态分别显示，部分完成不误报成功', () => {
  const render = (state: 'partial' | 'unverified' | 'ready') =>
    operationText(
      {
        kind: 'preset',
        active: false,
        state: 'finished',
        championId: 103,
        result: {
          runes: { state, applied: true, verification: 'unverified' },
          spells: { state: 'stopped', applied: false, verification: 'none' },
        },
      },
      10,
    )
  for (const state of ['partial', 'unverified', 'ready'] as const)
    assert.doesNotMatch(render(state), /已应用并核实/)
  assert.match(
    operationText(
      { kind: 'queue', active: false, state: 'submitted', action: 'reconnect' },
      0,
    ),
    /重连请求已提交/,
  )
  assert.match(
    operationText(
      { kind: 'queue', active: true, state: 'countdown', deadline: 2200 },
      1100,
    ),
    /2 秒后/,
  )
})
