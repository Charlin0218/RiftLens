import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
