import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { historyFor, profile, scoreboard } from '../desktop-build/history.cjs'
import { PlayerDirectory } from '../desktop-build/players.cjs'
import { TagSession } from '../desktop-build/tag-session.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

function fixture() {
  const owner = profile(self)
  const target = profile({
    puuid: 'tag-target',
    summonerId: 991,
    accountId: 992,
  })
  const source = game(9911, 103)
  source.participantIdentities.push({
    participantId: 1,
    player: { ...target, gameName: 'target' },
  })
  source.participants.push({
    participantId: 1,
    teamId: 200,
    championId: 64,
    stats: { kills: 1, deaths: 2, assists: 3, win: false },
  })
  const found = historyFor(history([source]), owner)
  const selection = {
    id: found.id,
    server: found.server,
    match: found.matches[0],
  }
  const directory = new PlayerDirectory()
  const board = scoreboard(source, owner, selection, directory.register)
  assert.ok(board)
  const key = board.members.find(
    (member) => member.name === 'target',
  )?.playerKey
  assert.ok(key)
  const root = mkdtempSync(join(tmpdir(), 'riftlens-tag-session-'))
  const path = join(root, 'player-tags.sqlite')
  const allowed = () =>
    new Set(
      board.members.flatMap((member) =>
        member.playerKey ? [member.playerKey] : [],
      ),
    )
  const session = new TagSession(
    path,
    () => selection,
    directory,
    allowed,
    () => [board],
  )
  return { directory, key, root, session, selection, board, allowed }
}

const all = { query: '', favoritesOnly: false, sort: 'recent', page: 0 }
const empty = { total: 0, items: [] }
const draft = { note: '配合好', tags: ['可靠'], favorite: true }

function listFixture(context) {
  const { root, selection, directory, key, session, allowed } = fixture()
  session.close()
  const path = join(root, 'player-tags.sqlite')
  const failures = []
  const state = { current: () => selection }
  const tags = new TagSession(
    path, () => state.current(), directory, allowed, undefined,
    (reason) => failures.push(String(reason)),
  )
  context.after(() => {
    tags.close()
    directory.close()
    rmSync(root, { recursive: true })
  })
  return { tags, state, path, selection, key, failures }
}

test('目录只接受四个指定字段，校验页码、文本长度及隐私限制，查询不建库', (context) => {
  const { tags, path, selection, key, failures } = listFixture(context)
  for (const input of [
    null, undefined, [], 'query', {}, Object.create(all),
    { query: '', sort: 'recent', page: 0 },
    { ...all, query: null }, { ...all, favoritesOnly: 1 }, { ...all, sort: 'latest' },
    { ...all, id: selection.id }, { ...all, server: selection.server },
    { ...all, playerKey: key }, { ...all, [Symbol('scope')]: 'extra' },
    Object.defineProperty({ ...all }, 'scope', { value: selection }),
    ...[-1, 1.5, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map((page) => ({ ...all, page })),
    ...['字'.repeat(241), '🌱'.repeat(241), '空\0字符', '\ud800', 'https://example.invalid',
      'localhost:1234', 'token=fixture', 'Bearer test', 'puuid:fixture', selection.id, key]
      .map((query) => ({ ...all, query })),
  ]) assert.equal(tags.list(input), null)
  assert.deepEqual(tags.list({ ...all, query: '🌱'.repeat(240) }), empty)
  assert.deepEqual(tags.list({ ...all, page: Number.MAX_SAFE_INTEGER }), empty)
  assert.equal(existsSync(path), false)
  assert.doesNotMatch(failures.join(' '), /fixture|example|localhost|Bearer|[a-f0-9]{64}/)
})

test('目录只用当前账号和区服，失联、换号或连接变化时丢弃读取结果', (context) => {
  const { tags, key, state, selection } = listFixture(context)
  const saved = tags.save(key, draft)
  const other = { ...selection, id: 'b'.repeat(64) }
  const region = { ...selection, server: 'HN1' }
  for (const scope of [other, region]) {
    state.current = () => scope
    assert.deepEqual(tags.list(all), empty)
    const entry = tags.save(key, { ...draft, note: '其他作用域' })
    assert.deepEqual(tags.list(all), { total: 1, items: [entry] })
  }
  state.current = () => undefined
  assert.equal(tags.list(all), null)
  for (const next of [undefined, other, region, { ...selection, connection: {} }]) {
    const snapshots = [selection, next]
    state.current = () => snapshots.shift()
    assert.equal(tags.list(all), null)
  }
  state.current = () => selection
  assert.deepEqual(tags.list(all), { total: 1, items: [saved] })
  assert.deepEqual(tags.list({ ...all, page: Number.MAX_SAFE_INTEGER }), { total: 1, items: [] })
  tags.close()
  assert.equal(tags.list(all), null)
})

test('目录只读展示原有标记，不依赖或补发短键，也不能用于反查或写入', (context) => {
  const { session, directory, key, root } = fixture()
  context.after(() => {
    session.close()
    directory.close()
    rmSync(root, { recursive: true })
  })
  const saved = session.save(key, draft)
  directory.revoke(key)
  const register = context.mock.method(directory, 'register')
  const resolve = context.mock.method(directory, 'resolve')
  const result = session.list({ ...all, query: '可靠', sort: 'encounters', favoritesOnly: true })
  assert.deepEqual(result, { total: 1, items: [saved] })
  assert.equal(register.mock.callCount(), 0)
  assert.equal(resolve.mock.callCount(), 0)
  const [item] = result.items
  assert.equal(session.get(key), null)
  assert.equal(session.get(item), null)
  assert.equal(session.save(item, draft), null)
  assert.equal(session.remove(item), false)
  item.tags.push('修改')
  item.encounters.length = 0
  assert.deepEqual(session.list(all), { total: 1, items: [saved] })
})

test('损坏或版本过新的目录只报告脱敏错误，文件保持不变', (context) => {
  const { tags, key, path, failures } = listFixture(context)
  tags.save(key, draft)
  const database = new DatabaseSync(path)
  try {
    for (const sql of [
      "UPDATE player_tags SET note = 'https://private.invalid'",
      "UPDATE player_tags SET note = '', tags = 'private-broken'",
      "UPDATE player_tags SET tags = '[]', encounters = '[{}]'",
      "UPDATE player_tags SET encounters = '[]', target_hash = 'private-hash'",
      'PRAGMA user_version = 2',
    ]) {
      database.exec(sql)
      const before = readFileSync(path)
      assert.equal(tags.list(all), null)
      assert.deepEqual(readFileSync(path), before)
    }
  } finally {
    database.close()
  }
  assert.equal(failures.length, 5)
  assert.doesNotMatch(failures.join(' '), /private|https|sqlite|player_tags|[a-f0-9]{64}/)
})

test('TagSession 只接受短键并按当前计分板记录', () => {
  const value = fixture()
  try {
    assert.equal(value.session.get(value.key), null)
    assert.equal(
      value.session.save('tag-target', { note: '', tags: [], favorite: false }),
      null,
    )
    const saved = value.session.save(value.key, {
      note: '配合好',
      tags: ['可靠'],
      favorite: true,
    })
    assert.equal(saved.encounters.length, 1)
    assert.equal(value.session.recordRecent(), 0)
    assert.equal(value.session.get(value.key)?.encounters.length, 1)
    assert.equal(value.session.lookup([value.key, 'missing']).length, 2)
    assert.equal(value.session.remove(value.key), true)
    assert.equal(value.session.get(value.key), null)
  } finally {
    value.session.close()
    value.directory.close()
    rmSync(value.root, { recursive: true, force: true })
  }
})

test('切换账号后不读取旧账号标记', () => {
  const value = fixture()
  try {
    value.session.save(value.key, { note: '', tags: [], favorite: true })
    const other = { ...value.selection, id: 'b'.repeat(64) }
    const switched = new TagSession(
      value.root + '/player-tags.sqlite',
      () => other,
      value.directory,
      () => new Set([value.key]),
    )
    try {
      assert.equal(switched.get(value.key), null)
    } finally {
      switched.close()
    }
  } finally {
    value.session.close()
    value.directory.close()
    rmSync(value.root, { recursive: true, force: true })
  }
})

test('按计分板局号补记所有已加载的本人场次，无效局不阻断其他局，已撤销目标不可写', (context) => {
  const { directory, key, root, session, selection, board, allowed } = fixture()
  session.close()
  const second = { ...board, gameId: '9912', creation: board.creation + 60000 }
  const other = {
    ...selection,
    match: {
      ...selection.match,
      gameId: second.gameId,
      creation: second.creation,
    },
  }
  const recent = new Map([
    [selection.match.gameId, selection],
    [second.gameId, other],
  ])
  const failures = []
  const current = (gameId = second.gameId) => recent.get(gameId)
  const tags = new TagSession(
    join(root, 'player-tags.sqlite'),
    current,
    directory,
    allowed,
    () => [
      board,
      { ...board, creation: 1 },
      { ...board, gameId: '9999' },
      second,
    ],
    (reason) => failures.push(reason.name),
  )
  context.after(() => {
    tags.close()
    directory.close()
    rmSync(root, { recursive: true, force: true })
  })
  const input = { note: '战绩', tags: ['打野'], favorite: false }
  const saved = tags.save(key, input)
  assert.deepEqual(
    saved.encounters.map((item) => item.gameId),
    ['9912', '9911'],
  )
  assert.deepEqual(failures, ['TypeError'])
  assert.equal(tags.record(board), 0)
  assert.equal(tags.save(key, { ...input, encounters: [] }), null)
  directory.revoke(key)
  assert.equal(tags.get(key), null)
  assert.equal(tags.save(key, input), null)
  recent.clear()
  assert.equal(tags.clear(), 0)
})
