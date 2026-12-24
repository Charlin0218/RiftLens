import assert from 'node:assert/strict'
import test from 'node:test'

import {
  matchPreset,
  readSettings,
  runes,
  updatedPreset,
  type Preset,
} from './automation.ts'
import {
  changePath,
  chooseRune,
  chooseSecondary,
  pageFromPreset,
  paths,
  presetFromPage,
  runeName,
  validPage,
} from './runePage.ts'

const original: Preset = { first: '闪现', second: '点燃', rune: '电刑' }

test('旧版基石可进入编辑器，保存不更改原名称', () => {
  for (const rune of runes) {
    const config = { ...original, rune }
    const page = pageFromPreset(config)
    assert.equal(validPage(page), true)
    assert.equal(presetFromPage(config, page).rune, rune)
  }
  for (const path of paths)
    for (const key of path.rows[0])
      assert.ok(runes.some((name) => name === runeName(key)))
})

test('副系只能选两行，第三行替换最早的选择，主副系不重复', () => {
  const start = pageFromPreset(original)
  const first = chooseSecondary(start, 9101)
  const second = chooseSecondary(first, 9104)
  assert.deepEqual(
    chooseSecondary(second, 9111).slots.slice(4, 6),
    [9104, 9111],
  )
  assert.deepEqual(
    chooseSecondary(second, 8014).slots.slice(4, 6),
    [9104, 8014],
  )
  assert.equal(chooseSecondary(second, 8005), second)
  assert.equal(changePath(second, 'secondary', 8100), second)
  const changed = changePath(second, 'primary', 8000)
  assert.equal(changed.secondary, 8100)
  assert.deepEqual(changed.slots, [0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.throws(() => presetFromPage(original, changed), RangeError)
  assert.deepEqual(start.slots, [8112, 0, 0, 0, 0, 0, 0, 0, 0])
})

test('主系、两枚副系和属性碎片按英雄、模式、位置独立保存', () => {
  const start = changePath(pageFromPreset(original), 'primary', 8000)
  const chosen = [8010, 9111, 9103, 8299, 0, 0, 5005, 5008, 5011].reduce(
    (page, id, index) => chooseRune(page, index, id),
    start,
  )
  const page = chooseSecondary(chooseSecondary(chosen, 8139), 8106)
  assert.equal(validPage(page), true)
  assert.equal(chooseRune(page, 6, 5011), page)
  const preset = presetFromPage(original, page)
  assert.equal(preset.rune, '征服者')
  const settings = readSettings(null)
  const saved = readSettings(
    JSON.stringify(updatedPreset(settings, 103, preset)),
  )
  assert.deepEqual(matchPreset(saved, 103)?.config, preset)
  assert.deepEqual(
    matchPreset({ ...saved, profile: 'ranked-top' }, 103)?.config,
    original,
  )
  assert.equal(matchPreset({ ...saved, profile: 'normal' }, 103), null)
  assert.equal(matchPreset(saved, 61), null)
})

test('路径或槽位损坏时回退到原预设的基石', () => {
  const page = pageFromPreset(original)
  for (const patch of [
    { primary: 8000 },
    { secondary: 123456 },
    { slots: [8112, 0, 0, 0, 8005, 0, 0, 0, 0] },
    { slots: [8112, 0, 0, 0, 9101, 9111, 0, 0, 0] },
    { slots: [8112, 0, 0, 0, 0, 0, 0, 0, 5008] },
  ]) {
    const edited = { ...page, ...patch }
    assert.equal(validPage(edited), false)
    assert.deepEqual(pageFromPreset({ ...original, runePage: edited }), page)
  }
})
