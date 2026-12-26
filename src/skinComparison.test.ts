import assert from 'node:assert/strict'
import test from 'node:test'

import { compareSkins } from './skinComparison.ts'

const skin = { name: 'K/DA 阿狸', skinId: 103001, championId: 103 }

test('清单逐行匹配完整名称，忽略大小写、重复空格、空行和重复名称', () => {
  const result = compareSkins('  k/da   阿狸 \r\nK/DA 阿狸\n\n阿狸\r其他', [
    skin,
  ])
  assert.deepEqual(result, {
    confirmed: 1,
    rows: [
      { label: 'k/da   阿狸', skin, isAmbiguous: false },
      { label: '阿狸', skin: null, isAmbiguous: false },
      { label: '其他', skin: null, isAmbiguous: false },
    ],
  })
})

test('重名不默认选中首项，空库存没有已确认项', () => {
  const result = compareSkins(skin.name, [skin, { ...skin, skinId: 103002 }])
  assert.equal(result.confirmed, 0)
  assert.equal(result.rows?.[0].skin, null)
  assert.equal(result.rows?.[0].isAmbiguous, true)
  assert.equal(compareSkins(skin.name, []).confirmed, 0)
  assert.deepEqual(compareSkins('  \n', [skin]).rows, [])
})

test('超限时明确拒绝整份清单，避免截断后误判', () => {
  const lines = Array.from({ length: 100 }, (_, index) => '名称' + index)
  assert.equal(compareSkins(lines.join('\n'), []).rows?.length, 100)
  assert.ok(compareSkins([...lines, '其他'].join('\n'), []).error)
  assert.ok(compareSkins('长'.repeat(10_001), []).error)
})
