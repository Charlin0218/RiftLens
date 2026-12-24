import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { MatchLibrary } from '../desktop-build/library.cjs'

function database(context) {
  const dir = mkdtempSync(join(tmpdir(), 'riftlens-test-'))
  context.after(() => rmSync(dir, { recursive: true }))
  return join(dir, 'test.sqlite')
}
const first = 'a'.repeat(64),
  second = 'b'.repeat(64)
const sample = {
  creation: 1,
  gameId: 1,
  durationSec: 1200,
  kills: 8,
  deaths: 2,
  assists: 7,
  win: true,
  championId: 103,
}

test('跨进程重开数据、白名单、按账号覆盖及删除', (context) => {
  const path = database(context)
  const initial = new MatchLibrary(path)
  initial.save(first, [{ ...sample, puuid: 'secret' }])
  initial.save(second, [{ ...sample, kills: 9 }])
  initial.close()
  const reopened = new MatchLibrary(path)
  try {
    assert.deepEqual(reopened.load(first), [sample])
    reopened.save(first, [{ ...sample, gameId: '1', kills: 3 }])
    assert.equal(reopened.load(first).length, 1)
    assert.equal(reopened.load(first)[0].kills, 3)
    assert.equal(reopened.load(second)[0].kills, 9)
    reopened.remove(first)
    assert.deepEqual(reopened.list(), [{ id: second, count: 1 }])
  } finally {
    reopened.close()
  }
})
test('批量失败原子回滚，限额保留最新100条', () => {
  const library = new MatchLibrary(':memory:')
  try {
    library.save(
      first,
      Array.from({ length: 103 }, (_, i) => ({
        ...sample,
        gameId: i,
        creation: i,
      })),
    )
    assert.throws(() =>
      library.save(first, [{ ...sample, gameId: 400, creation: 404 }, {}]),
    )
    assert.throws(() => library.load('invalid'))
    assert.equal(library.load(first).length, 100)
    assert.equal(library.load(first)[0].gameId, 102)
    assert.equal(library.load(first).at(-1).gameId, 3)
  } finally {
    library.close()
  }
})
test('个人档案保留装备顺序和缺值，过滤额外身份信息，非法槽位整批回滚', () => {
  const library = new MatchLibrary(':memory:')
  const loadout = {
    items: [3020, 3089, 0, null, null, null, 3340],
    spell1Id: 4,
    spell2Id: 14,
    keystoneId: 8112,
    secondaryStyleId: 8200,
  }
  try {
    library.save(first, [
      {
        ...sample,
        loadout: { ...loadout, puuid: 'hidden' },
        members: ['hidden'],
      },
    ])
    for (const items of [
      [1],
      [...loadout.items, 0],
      Array(7).fill('invalid'),
      Array(7),
    ]) {
      assert.throws(() =>
        library.save(first, [
          sample,
          { ...sample, loadout: { ...loadout, items } },
        ]),
      )
    }
    assert.deepEqual(library.load(first), [{ ...sample, loadout }])
  } finally {
    library.close()
  }
})

test('拒绝数据库降级', (context) => {
  const path = database(context)
  const databaseFile = new DatabaseSync(path)
  databaseFile.exec('PRAGMA user_version=9')
  databaseFile.close()
  assert.throws(() => new MatchLibrary(path), /版本过新/)
})

test('同局摘要不会清空已保存的详情，保留真实零值，账号与不同局次严格隔离', () => {
  const library = new MatchLibrary(':memory:')
  const loadout = {
    items: [3020, null, 0, null, 0, 0, 3340],
    spell1Id: 4,
    spell2Id: 14,
    keystoneId: 8112,
    secondaryStyleId: 8200,
  }
  try {
    library.save(first, [
      {
        ...sample,
        queueId: 420,
        killParticipation: 0.62,
        loadout,
        visionScore: 21,
      },
    ])
    const sparse = {
      ...sample,
      gameId: '1',
      killParticipation: null,
      loadout: {
        ...loadout,
        items: [null, 3040, 0, null, 0, 0, 3340],
        spell1Id: null,
      },
      visionScore: 0,
    }
    library.save(first, [sparse])
    const saved = library.load(first)[0]
    assert.equal(saved.killParticipation, 0.62)
    assert.deepEqual(saved.loadout.items, [3020, 3040, 0, null, 0, 0, 3340])
    assert.equal(saved.loadout.spell1Id, 4)
    assert.equal(saved.visionScore, 0)
    library.save(second, [sparse])
    assert.equal(library.load(second)[0].killParticipation, null)
    library.save(first, [{ ...sparse, queueId: 450 }])
    assert.equal(library.load(first)[0].killParticipation, null)
    library.save(first, [
      { ...sample, killParticipation: 0.9 },
      { ...sample, killParticipation: 0 },
    ])
    assert.equal(library.load(first)[0].killParticipation, 0)
    library.save(first, [{ ...sparse, creation: 99 }])
    assert.equal(library.load(first)[0].killParticipation, null)
  } finally {
    library.close()
  }
})

test('稀疏技能槽发生互换时不拼出相同的两个技能', () => {
  const library = new MatchLibrary(':memory:')
  const record = (spell1Id, spell2Id) => ({
    ...sample,
    loadout: {
      items: Array(7).fill(null),
      keystoneId: null,
      secondaryStyleId: null,
      spell1Id,
      spell2Id,
    },
  })
  try {
    for (const swapped of [record(14, null), record(null, 4)]) {
      library.save(first, [record(4, 14), swapped])
      assert.deepEqual(library.load(first)[0], swapped)
    }
  } finally {
    library.close()
  }
})

test('同局从中止更正为有效结算时不沿用旧状态和统计', () => {
  const library = new MatchLibrary(':memory:')
  try {
    assert.throws(
      () => library.save(first, [{ ...sample, abort: true, remake: true }]),
      /同时/,
    )
    assert.throws(
      () => library.save(first, [{ ...sample, abort: 'false' }]),
      /布尔值/,
    )
    library.save(first, [{ ...sample, abort: true, goldEarned: 130 }])
    assert.equal(library.load(first)[0].abort, true)
    library.save(first, [{ ...sample, remake: true }])
    assert.deepEqual(library.load(first), [{ ...sample, remake: true }])
    library.save(first, [sample])
    assert.deepEqual(library.load(first), [sample])
  } finally {
    library.close()
  }
})
