import assert from 'node:assert/strict'
import test from 'node:test'

import { RosterMirror } from '../desktop-build/roster-mirror.cjs'

const match = {
  gameId: 'hidden-game-id',
  creation: 1700000000000,
  championId: 103,
  win: true,
  queueId: 420,
  kills: 8,
  deaths: 0,
  assists: 6,
  note: 'secret',
  accountId: 42,
}
const self = {
  name: '本人',
  playerKey: 'hidden-key-1',
  isSelf: true,
  side: 'own',
  championId: 103,
}
const other = {
  name: '对手',
  playerKey: 'hidden-key-2',
  isSelf: false,
  side: 'other',
  championId: 157,
}
const room = {
  state: 'ready',
  phase: 'InProgress',
  queueId: 420,
  gameId: 'hidden-game-id',
  players: [self, other, { ...other, playerKey: null }],
}
const history = {
  state: 'ready',
  matches: [match],
  name: '不应出现',
  puuid: 'opaque',
}

test('小窗只投影公开名、英雄和统计，不传玩家键、个人备注、时间或局号', () => {
  const mirror = new RosterMirror(() => {})
  mirror.roster(room, [match])
  mirror.history(mirror.revision, other.playerKey, history)
  const snapshot = mirror.snapshot(false)
  assert.deepEqual(
    snapshot.view.players.map((player) => [
      player.name,
      player.status,
      player.recent.length,
    ]),
    [
      ['本人', 'ready', 1],
      ['对手', 'ready', 1],
      [null, 'private', 0],
    ],
  )
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /secret|puuid|opaque|hidden|playerKey|gameId|creation|accountId|不应出现/,
  )
  assert.deepEqual(mirror.snapshot(true).view, { state: 'demo' })
})
test('同局换英雄保留记录，切局或换人拒收旧响应，撤权立即清空昵称和战绩', () => {
  let count = 0
  const mirror = new RosterMirror(() => count++)
  mirror.roster(room, [match])
  const revision = mirror.revision
  mirror.history(revision, other.playerKey, history)
  mirror.roster(
    {
      ...room,
      players: [self, { ...other, championId: 234 }, room.players[2]],
    },
    [match],
  )
  const inspect = () => mirror.snapshot(false).view.players[1]
  assert.equal(inspect().recent.length, 1)
  assert.equal(inspect().championId, 234)
  mirror.revoke(other.playerKey)
  assert.equal(count, 4)
  mirror.history(revision, other.playerKey, history)
  assert.equal(inspect().name, null)
  assert.deepEqual(inspect().recent, [])
  mirror.roster({ ...room, gameId: '2' }, [match])
  mirror.history(revision, other.playerKey, history)
  assert.equal(inspect().status, 'loading')
  const second = mirror.revision
  mirror.roster(
    { ...room, gameId: '2', players: [self, { ...other, playerKey: 'new' }] },
    [match],
  )
  mirror.history(second, 'new', history)
  assert.equal(inspect().status, 'loading')
  mirror.history(mirror.revision, 'new', history)
  assert.equal(inspect().status, 'ready')
  mirror.clear()
  mirror.history(second, other.playerKey, history)
  assert.deepEqual(mirror.snapshot(false).view, { state: 'idle' })
})
test('进入等待和读取失败时不保留上一场，已取消的旧请求不清掉新场', () => {
  const mirror = new RosterMirror(() => {})
  mirror.roster(room, [match])
  mirror.roster({ state: 'cancelled' }, [])
  assert.equal(mirror.snapshot(false).view.state, 'ready')
  for (const state of ['starting', 'idle', 'limited']) {
    mirror.roster(room, [match])
    mirror.roster({ state }, [])
    assert.deepEqual(mirror.snapshot(false).view, {
      state: state === 'limited' ? 'unavailable' : state,
    })
  }
})

test('重开和中止只传布尔值，不能透传中断原因或附加信息', () => {
  const mirror = new RosterMirror(() => {})
  mirror.roster(room, [
    { ...match, remake: true },
    { ...match, abort: true },
    { ...match, abort: 'secret' },
  ])
  const result = mirror.snapshot(false).view.players[0].recent
  assert.equal(result[0].remake, true)
  assert.equal(result[1].abort, true)
  assert.equal(result[2].abort, undefined)
  assert.doesNotMatch(
    JSON.stringify(result),
    /secret|note|accountId|gameId|creation/,
  )
})
