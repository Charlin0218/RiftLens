import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { historyFor, profile, scoreboard } from '../desktop-build/history.cjs'
import { PlayerTags } from '../desktop-build/player-tags.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const alice = profile({ puuid: 'synthetic-target-alice', summonerId: 92818474, accountId: 86619923 })
const bob = profile({ puuid: 'synthetic-target-bob', summonerId: 83441516, accountId: 16166006 })
const note = { note: '转线及时，沟通顺畅', tags: ['配合好', '打野'], favorite: true }
const marked = { ...note, encounters: [] }
const changed = { note: '下次再组', tags: [], favorite: false }
const second = { id: 'b'.repeat(64), server: 'HN10' }
const all = { query: '', favoritesOnly: false, sort: 'recent', page: 0 }
const empty = { total: 0, items: [] }

function fixture(context) {
  const directory = new PlayerDirectory()
  context.after(() => directory.close())
  const source = game()
  for (const [slot, target, teamId, championId] of [[1, alice, 100, 64], [2, bob, 200, 157]]) {
    source.participantIdentities.push({
      participantId: slot,
      player: { puuid: target.puuid, summonerId: target.summoner, accountId: target.account,
        gameName: '同名测试玩家' },
    })
    source.participants.unshift({
      participantId: slot, teamId, championId, stats: { kills: 1, deaths: 2, assists: 3, win: teamId === 100 },
    })
  }
  const { id, server, matches } = historyFor(history([source]), profile(self))
  const selection = { id, server, match: matches[0] }
  const board = scoreboard(source, profile(self), selection, directory.register)
  assert.ok(board)
  const keys = new Set(board.members.map((row) => row.playerKey))
  const resolve = (key) => directory.resolve(key, keys)
  const member = (player) => board.members.find((row) => resolve(row.playerKey)?.puuid === player.puuid)
  const record = (store, override = {}) => store.record(
    { ...selection, match: { ...selection.match, ...override } },
    { ...board, gameId: override.gameId ?? board.gameId, creation: override.creation ?? board.creation }, resolve,
  )
  return { selection, board, resolve, keys, directory, member, record, source }
}

function open(context, path = ':memory:') {
  const store = new PlayerTags(path)
  context.after(() => store.close())
  return store
}

function temporary(context) {
  const directory = mkdtempSync(join(tmpdir(), 'riftlens-tags-synthetic-'))
  context.after(() => rmSync(directory, { recursive: true }))
  return join(directory, 'player-tags.sqlite')
}

function inspect(path, verify) {
  const database = new DatabaseSync(path)
  try {
    verify(database)
  } finally {
    database.close()
  }
}

test('构造、空查、删除、清除及仅遇到未标记者均不创建磁盘文件', (context) => {
  const path = temporary(context)
  const store = open(context, path)
  const { selection, record } = fixture(context)
  assert.equal(existsSync(path), false)
  assert.deepEqual(store.list(selection, all), empty)
  assert.equal(store.get(selection, alice), null)
  assert.deepEqual(store.lookup(selection, [bob, null, alice]), [null, null, null])
  assert.equal(store.remove(selection, alice), false)
  assert.equal(store.clear(selection.id), 0)
  assert.equal(record(store), 0)
  assert.equal(existsSync(path), false)
  assert.throws(() => store.save(selection, alice, { ...note, favorite: 1 }))
  assert.equal(existsSync(path), false)
  store.close()
  store.close()
  assert.throws(() => store.save(selection, alice, note), /已关闭/)
  assert.throws(() => store.list(selection, all), /已关闭/)
  assert.equal(existsSync(path), false)
})

test('目录按规范化后的备注或单个标签做字面匹配，收藏与文字取交集，同名同备注仍分人', (context) => {
  const store = open(context)
  const { selection, record } = fixture(context)
  const list = (query, favoritesOnly = false) => store.list(selection, { ...all, query, favoritesOnly })
  assert.deepEqual(list(''), empty)
  const shared = '转线及时 Café'
  store.save(selection, alice, { ...note, note: shared, tags: ['转线', '转线好', '100%'] })
  store.save(selection, bob, { ...changed, note: shared, tags: ['走位_好', "O'Neil"] })
  assert.equal(record(store), 2)
  assert.equal(record(store, { gameId: '1234' }), 2)
  const [first, last] = store.lookup(selection, [alice, bob])
  assert.equal(list('转线').total, 2)
  assert.deepEqual(list('  CAFE\u0301 '), list('转线'))
  assert.deepEqual(list('   '), list(''))
  assert.deepEqual(list('转线', true), { total: 1, items: [first] })
  assert.deepEqual(list('%'), { total: 1, items: [first] })
  assert.deepEqual(list('_'), { total: 1, items: [last] })
  assert.deepEqual(list("o'neil"), list('_'))
  assert.deepEqual(list('_', true), empty)
  for (const query of ['好100', '同名测试玩家', '1234', "' OR 1=1", alice.puuid, selection.server])
    assert.deepEqual(list(query), empty)
  store.save(selection, bob, { ...note, note: shared, tags: first.tags })
  assert.equal(list('').total, 2)
  assert.deepEqual(list('').items.map((item) => item.encounters.length), [2, 2])
})

test('最近相遇与保留次数分别降序，无相遇排尾，次数相同先看相遇时间', (context) => {
  const store = open(context)
  const { selection, record, keys, member } = fixture(context)
  const names = (sort) => store.list(selection, { ...all, sort }).items.map((item) => item.note)
  store.save(selection, alice, { ...note, note: '甲' })
  store.save(selection, bob, { ...note, note: '乙' })
  const aliceKey = member(alice).playerKey
  const bobKey = member(bob).playerKey
  keys.delete(bobKey)
  assert.equal(record(store, { gameId: '1', creation: 100 }), 1)
  assert.equal(record(store, { gameId: '2', creation: 200 }), 1)
  keys.delete(aliceKey)
  keys.add(bobKey)
  assert.equal(record(store, { gameId: '3', creation: 300 }), 1)
  store.save(selection, { ...alice, puuid: 'unseen' }, { ...note, note: '丙' })
  assert.deepEqual(names('recent'), ['乙', '甲', '丙'])
  assert.deepEqual(names('encounters'), ['甲', '乙', '丙'])
  assert.equal(record(store, { gameId: '4', creation: 150 }), 1)
  assert.deepEqual(names('encounters'), ['乙', '甲', '丙'])
})

test('跨页并列顺序在只读重开后稳定，筛选后计数，越界页保留总数且不回绕', (context) => {
  const path = temporary(context)
  const store = open(context, path)
  const { selection } = fixture(context)
  const notes = Array.from({ length: 45 }, (_, index) => '标记' + index)
  for (const [index, text] of notes.entries()) {
    const player = { ...alice, puuid: 'synthetic-player-' + index }
    store.save(selection, player, { ...note, note: text, favorite: index % 2 === 0 })
  }
  const pages = [0, 1, 2].map((page) => store.list(selection, { ...all, page }))
  assert.deepEqual(pages.map(({ total, items }) => [total, items.length]), [[45, 20], [45, 20], [45, 5]])
  assert.deepEqual(pages.flatMap(({ items }) => items.map((item) => item.note)).sort(), notes.sort())
  const filtered = store.list(selection, { ...all, favoritesOnly: true, page: 1 })
  assert.equal(filtered.total, 23)
  assert.equal(filtered.items.length, 3)
  assert.ok(filtered.items.every((item) => item.favorite))
  for (const page of [3, Number.MAX_SAFE_INTEGER])
    assert.deepEqual(store.list(selection, { ...all, page }), { total: 45, items: [] })
  store.close()
  const before = readFileSync(path)
  const next = open(context, path)
  for (const sort of ['recent', 'encounters']) {
    for (const [page, expected] of pages.entries())
      assert.deepEqual(next.list(selection, { ...all, page, sort }), expected)
  }
  assert.deepEqual(readFileSync(path), before)
  next.save(selection, alice, note)
  assert.equal(next.list(selection, all).total, 46)
})

test('已存在的空 SQLite 文件在目录读取时不初始化，手动保存后才能建表', (context) => {
  const path = temporary(context)
  inspect(path, (database) => database.exec('VACUUM'))
  const before = readFileSync(path)
  assert.ok(before.length > 0)
  const store = open(context, path)
  const { selection } = fixture(context)
  assert.deepEqual(store.list(selection, all), empty)
  assert.deepEqual(readFileSync(path), before)
  assert.deepEqual(store.save(selection, alice, note), marked)
  assert.deepEqual(store.list(selection, all), { total: 1, items: [marked] })
})

test('内存标记按输入顺序批查，标签规范化，重复结果独立，关闭后新实例为空', (context) => {
  const store = open(context)
  const { selection } = fixture(context)
  const saved = store.save(selection, alice, {
    note: '  转线及时，沟通顺畅 ', tags: [' 配合好 ', '打野', '配合好'], favorite: true,
  })
  assert.deepEqual(saved, marked)
  const rows = store.lookup(selection, [bob, alice, null, alice])
  assert.deepEqual(rows, [null, marked, null, marked])
  rows[1].tags.push('临时修改')
  assert.deepEqual(rows[3], marked)
  assert.deepEqual(store.get(selection, alice), marked)
  assert.deepEqual(store.lookup(selection, []), [])
  assert.throws(() => store.lookup(selection, Array(101).fill(alice)))
  store.close()
  assert.equal(open(context).get(selection, alice), null)
})

test('账号、区服和同名玩家相互隔离，按账号清除不影响其他账号', (context) => {
  const store = open(context)
  const { selection } = fixture(context)
  const other = { id: selection.id, server: 'HN1' }
  store.save(selection, alice, note)
  assert.equal(store.get(other, alice), null)
  assert.equal(store.get(second, alice), null)
  assert.equal(store.get(selection, bob), null)
  store.save(other, alice, changed)
  store.save(second, alice, note)
  store.save(selection, bob, changed)
  assert.deepEqual(store.get({ ...other, server: 'hn1' }, alice), { ...changed, encounters: [] })
  assert.deepEqual(store.get(selection, alice), marked)
  assert.equal(store.clear(selection.id), 3)
  assert.equal(store.clear(selection.id), 0)
  assert.equal(store.get(other, alice), null)
  assert.deepEqual(store.get(second, alice), marked)
})

test('只为手动保存过的玩家追加，相同局号去重，修改标记保留相遇，移除后一并清理', (context) => {
  const store = open(context)
  const { selection, record } = fixture(context)
  store.save(selection, alice, note)
  assert.equal(record(store), 1)
  assert.equal(record(store), 0)
  assert.equal(store.get(selection, bob), null)
  store.save(selection, bob, note)
  assert.equal(record(store), 1)
  const common = { gameId: selection.match.gameId, creation: selection.match.creation, selfChampionId: 103 }
  const ally = { ...common, side: 'ally', championId: 64 }
  const enemy = { ...common, side: 'enemy', championId: 157 }
  assert.deepEqual(store.get(selection, alice), { ...note, encounters: [ally] })
  assert.deepEqual(store.get(selection, bob), { ...note, encounters: [enemy] })
  assert.deepEqual(store.save(selection, alice, changed), { ...changed, encounters: [ally] })
  assert.equal(store.remove(selection, alice), true)
  assert.equal(store.remove(selection, alice), false)
  assert.equal(record(store), 0)
  assert.equal(store.get(selection, alice), null)
  assert.deepEqual(store.save(selection, alice, note), marked)
  assert.deepEqual(store.get(selection, bob).encounters, [enemy])
})

test('乱序写入仅保留最近二十局，同时间使用精确大局号排序，过旧对局不挤占限额', (context) => {
  const store = open(context)
  const { selection, record } = fixture(context)
  store.save(selection, alice, note)
  for (let index = 30; index >= 1; index--) {
    const added = record(store, { gameId: String(index), creation: 1700000000000 + index })
    assert.equal(added, index > 10 ? 1 : 0)
  }
  const creation = 1700001000000
  for (const gameId of ['9007199254740992', '9007199254740993']) {
    assert.equal(record(store, { gameId, creation }), 1)
    assert.equal(record(store, { gameId, creation }), 0)
  }
  const recent = store.get(selection, alice).encounters
  assert.equal(recent.length, 20)
  assert.deepEqual(recent.slice(0, 3).map((row) => row.gameId), ['9007199254740993', '9007199254740992', '30'])
  assert.equal(recent.at(-1).gameId, '13')
})

test('斗魂只按计分板小队判断关系，忽略昵称、阵容顺序与常规队伍编号', (context) => {
  const store = open(context)
  const { selection, source, directory, resolve } = fixture(context)
  source.queueId = 1700
  source.participants.forEach((player) => {
    player.stats.playerSubteamId = player.participantId === 1 ? 3 : 7
  })
  const arena = { ...selection, match: { ...selection.match, queueId: 1700 } }
  const board = scoreboard(source, profile(self), arena, directory.register)
  assert.equal(board.arena, true)
  store.save(arena, alice, note)
  store.save(arena, bob, changed)
  assert.equal(store.record(arena, board, resolve), 2)
  assert.equal(store.get(arena, alice).encounters[0].side, 'enemy')
  assert.equal(store.get(arena, bob).encounters[0].side, 'ally')
})

test('匿名、拒绝、占位、跨区、目录失效和本人不允许保存，不用昵称推断相遇', (context) => {
  const store = open(context)
  const { selection, record, member, keys } = fixture(context)
  store.save(selection, alice, note)
  for (const target of [
    null, profile(self), { gameName: '同名测试玩家' },
    ...['', 'unknown', 'anonymous', 'PRIVATE', '0-0', 'current-summoner', '../player', ''].map((puuid) => ({ puuid })),
    ...[{ isAnonymous: true }, { privacy: 'PRIVATE' }, { isBot: true }, { isHidden: true },
      { denied: true }, { platformId: 'HN1' }, { nameVisibilityType: 'HIDDEN' }].map((field) => ({ ...alice, ...field })),
  ]) {
    assert.equal(store.get(selection, target), null)
    assert.throws(() => store.save(selection, target, changed))
    assert.throws(() => store.remove(selection, target))
  }
  const row = member(alice)
  const transient = row.playerKey
  row.isAnonymous = true
  assert.equal(record(store), 0)
  delete row.isAnonymous
  delete row.playerKey
  assert.equal(record(store), 0)
  row.playerKey = transient
  keys.delete(transient)
  assert.equal(record(store), 0)
  assert.deepEqual(store.get(selection, alice), marked)
})

test('错误账号、计分板冲突和非法输入一律拒绝，已存内容不受影响', (context) => {
  const store = open(context)
  const { selection, board, resolve, member, record } = fixture(context)
  store.save(selection, alice, note)
  for (const input of [
    null, { ...note, note: '字'.repeat(241) }, { ...note, tags: ['长'.repeat(17)] },
    { ...note, tags: [' '] }, { ...note, tags: Array(7).fill('重复') },
    { ...note, tags: [12] }, { ...note, tags: Array(2) }, { ...note, favorite: 'true' },
    { ...note, note: '空\0字符' }, { ...note, tags: ['换\n行'] }, { ...note, note: alice.puuid },
    { ...note, note: 'https://example.invalid' }, { ...note, note: 'Bearer test' },
  ]) assert.throws(() => store.save(selection, alice, input))
  for (const invalid of [{ ...selection, server: '../' }, { ...selection, id: 'X'.repeat(64) }])
    assert.throws(() => store.save(invalid, alice, changed))
  assert.throws(() => store.clear(''))
  for (const match of [{ gameId: '0' }, { gameId: '10a' }, { creation: -1 }, { championId: 64 }, { kills: 4 }])
    assert.throws(() => record(store, match))
  assert.throws(() => store.record({ ...selection, id: second.id }, board, resolve))
  assert.throws(() => store.record({ ...selection, server: 'HN1' }, board, resolve))
  assert.throws(() => store.record(selection, { ...board, members: [...board.members, member(alice)] }, resolve))
  member(alice).championId = null
  assert.throws(() => record(store))
  assert.deepEqual(store.get(selection, alice), marked)
})

test('临时磁盘重开后恢复标记和相遇，目录短键变更不影响读取，删除与清除均持久化', (context) => {
  const path = temporary(context)
  const first = fixture(context)
  const original = open(context, path)
  original.save(first.selection, alice, note)
  original.save(first.selection, bob, changed)
  original.save(second, alice, note)
  assert.equal(first.record(original), 2)
  const records = original.lookup(first.selection, [alice, bob])
  original.close()
  first.directory.close()
  const next = fixture(context)
  assert.notDeepEqual([...first.keys], [...next.keys])
  const reopened = open(context, path)
  assert.deepEqual(reopened.lookup(next.selection, [alice, bob]), records)
  assert.equal(next.record(reopened), 0)
  assert.equal(reopened.remove(next.selection, bob), true)
  reopened.close()
  const afterRemoval = open(context, path)
  assert.deepEqual(afterRemoval.lookup(next.selection, [alice, bob]), [records[0], null])
  assert.equal(afterRemoval.clear(next.selection.id), 1)
  afterRemoval.close()
  const afterClear = open(context, path)
  assert.equal(afterClear.get(next.selection, alice), null)
  assert.deepEqual(afterClear.get(second, alice), marked)
})

test('不持久化昵称、原始身份、短键或连接字段，索引在账号和大区之间也不能关联', (context) => {
  const path = temporary(context)
  const store = open(context, path)
  const { selection, record, keys } = fixture(context)
  const extra = {
    gameName: '同名测试玩家', playerKey: 'short-lived-key', connection: 'private-connection',
    sessionId: 'fixture-session', accountId: alice.account, url: 'https://example.invalid',
  }
  for (const scope of [selection, second, { ...selection, server: 'HN1' }]) {
    const saved = store.save({ ...scope, ...extra }, { ...alice, ...extra }, {
      ...note, ...extra, puuid: alice.puuid, encounters: [{ gameId: '999' }],
    })
    assert.deepEqual(saved, marked)
  }
  assert.equal(record(store), 1)
  const answer = store.get(selection, alice)
  assert.deepEqual(store.list(selection, all), { total: 1, items: [answer] })
  assert.deepEqual(Object.keys(answer).sort(), ['encounters', 'favorite', 'note', 'tags'])
  assert.deepEqual(Object.keys(answer.encounters[0]).sort(),
    ['championId', 'creation', 'gameId', 'selfChampionId', 'side'])
  store.close()
  inspect(path, (database) => {
    const rows = database.prepare('SELECT * FROM player_tags').all()
    assert.equal(rows.length, 3)
    assert.deepEqual(Object.keys(rows[0]).sort(),
      ['encounters', 'favorite', 'note', 'owner_id', 'server', 'tags', 'target_hash'])
    assert.equal(new Set(rows.map((row) => row.target_hash)).size, 3)
    for (const row of rows) {
      assert.match(row.target_hash, /^[a-f0-9]{64}$/)
      assert.ok(!JSON.stringify(answer).includes(row.target_hash))
      assert.ok(!JSON.stringify(answer).includes(row.owner_id))
    }
  })
  const bytes = readFileSync(path)
  for (const text of [
    self.puuid, alice.puuid, alice.account, alice.summoner, bob.puuid,
    'never-persist', ...Object.values(extra), ...keys,
  ]) {
    assert.equal(bytes.includes(Buffer.from(text)), false)
    assert.equal(JSON.stringify(answer).includes(text), false)
  }
})

test('同局冲突发生在第二条更新时整批回滚，之后仍能正常提交', (context) => {
  const path = temporary(context)
  const store = open(context, path)
  const { selection, board, member, record } = fixture(context)
  assert.equal(board.members[0], member(bob))
  store.save(selection, alice, note)
  assert.equal(record(store), 1)
  const before = store.get(selection, alice)
  store.save(selection, bob, changed)
  member(alice).championId = 99
  assert.throws(() => record(store), /同一局号/)
  assert.deepEqual(store.get(selection, bob), { ...changed, encounters: [] })
  assert.deepEqual(store.get(selection, alice), before)
  member(alice).championId = 64
  assert.equal(record(store), 1)
  store.close()
  const after = open(context, path)
  assert.equal(after.get(selection, bob).encounters.length, 1)
  assert.deepEqual(after.get(selection, alice), before)
})

test('拒绝过新版本、混用旧库和错误用途的数据库，失败不修改原文件', (context) => {
  const { selection } = fixture(context)
  for (const [sql, error] of [
    ['PRAGMA user_version = 2', /版本过新/],
    ['PRAGMA user_version = 1', /不是玩家标记库/],
    ['CREATE TABLE unrelated (value TEXT)', /已有数据库/],
    ['PRAGMA application_id = 55', /已有数据库/],
  ]) {
    const path = temporary(context)
    inspect(path, (database) => database.exec(sql))
    const before = readFileSync(path)
    const store = open(context, path)
    assert.throws(() => store.list(selection, all), error)
    assert.throws(() => store.get(selection, alice), error)
    assert.throws(() => store.save(selection, alice, note), error)
    store.close()
    assert.deepEqual(readFileSync(path), before)
  }
  assert.throws(() => new PlayerTags('history.sqlite'), /独立/)
  assert.throws(() => new PlayerTags('file:history.sqlite'), /独立/)
})

test('损坏的相遇数据不回传原文，更新标记时读回失败要回滚', (context) => {
  const path = temporary(context)
  const { selection } = fixture(context)
  const original = open(context, path)
  original.save(selection, alice, note)
  original.close()
  inspect(path, (database) => {
    database.prepare('UPDATE player_tags SET encounters = ?').run('fixture-invalid-private-data')
  })
  const reopened = open(context, path)
  for (const operation of [
    () => reopened.list(selection, { ...all, query: '没有命中' }),
    () => reopened.get(selection, alice),
    () => reopened.save(selection, alice, changed),
  ]) assert.throws(operation, { message: '玩家标记数据损坏' })
  reopened.close()
  inspect(path, (database) => {
    assert.equal(database.prepare('SELECT note FROM player_tags').get().note, note.note)
  })
})

test('本人目录失效跳过整局，非目标玩家的英雄缺失不阻断已保存的相遇', (context) => {
  const store = open(context)
  const { selection, record, keys, member } = fixture(context)
  store.save(selection, alice, note)
  member(bob).championId = null
  assert.equal(record(store), 1)
  keys.delete(member(self).playerKey)
  assert.equal(record(store, { gameId: '111' }), 0)
  assert.equal(store.get(selection, alice).encounters.length, 1)
})

test('不同短键解析为本人或相同账号时拒绝关联，不能借昵称或伪造的目录对象保存', (context) => {
  const store = open(context)
  const { selection, board, resolve, member } = fixture(context)
  store.save(selection, alice, note)
  const key = member(bob).playerKey
  for (const collision of [
    profile(self), alice, { ...bob, account: alice.account }, { ...bob, summoner: alice.summoner },
  ]) {
    assert.throws(() => store.record(selection, board,
      (input) => input === key ? collision : resolve(input)), /身份冲突/)
  }
  for (const target of [
    { puuid: 'name-only' }, { ...alice, account: '0' }, { ...alice, summoner: 'unknown' },
    { ...alice, isDenied: true }, { ...alice, blocked: true }, { ...alice, unnamed: true },
    { ...alice, privacy: 'UNKNOWN' }, { ...alice, currentPlatformId: 'NA1' },
  ]) {
    assert.equal(store.get(selection, target), null)
    assert.throws(() => store.save(selection, target, changed))
  }
  assert.deepEqual(store.get(selection, alice), marked)
})

test('多字节文本按字符限制，拦截目标标识和常见会话信息，拒绝输入不能破坏已有内容', (context) => {
  const store = open(context)
  const { selection } = fixture(context)
  const full = { note: '🌱'.repeat(240), tags: ['安'.repeat(16)], favorite: false }
  assert.deepEqual(store.save(selection, alice, full), { ...full, encounters: [] })
  for (const text of [
    '🌱'.repeat(241), '会话 sessionId=test', 'token:invalid', 'C:\\fixture\\lockfile',
    '/lol-example/v1/example', 'localhost:12345', '标识' + alice.puuid.toUpperCase(),
  ]) assert.throws(() => store.save(selection, alice, { ...note, note: text }))
  assert.deepEqual(store.get(selection, alice), { ...full, encounters: [] })
})

test('同英雄同 KDA 的不同局号或时间不能产生相遇记录', (context) => {
  const store = open(context)
  const { selection, board, resolve } = fixture(context)
  store.save(selection, alice, note)
  for (const patch of [{ gameId: '99999' }, { creation: selection.match.creation + 1 }])
    assert.throws(() => store.record({ ...selection, match: { ...selection.match, ...patch } }, board, resolve), /局号或时间/)
  assert.deepEqual(store.get(selection, alice).encounters, [])
})
