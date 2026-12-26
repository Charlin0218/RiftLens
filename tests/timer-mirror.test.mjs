import assert from 'node:assert/strict'
import test from 'node:test'

import { TimerMirror } from '../desktop-build/timer-mirror.cjs'
import { PlayerDirectory, publicTeams } from '../desktop-build/players.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { game as match, history, profile as user } from './lobby.fixture.mjs'

function setup() {
  const mirror = new TimerMirror(() => {})
  const owner = { puuid: 'sample-self', gameName: 'self', tagLine: 'HN10' }
  const teamOne = ['TOP', 'JUNGLE', 'BOT']
    .map((selectedPosition, index) => ({
      selectedPosition,
      puuid: 'other-' + index,
      championId: index === 2 ? 99 : 24,
    }))
    .reverse()
  const game = {
    gameId: 9123,
    queue: { id: 450, gameMode: 'ARAM' },
    teamOne,
    teamTwo: [owner],
    playerChampionSelections: teamOne.map((item) => ({
      ...item,
      spell1Id: 4,
      spell2Id: 32,
    })),
  }
  const makeRoom = () => publicTeams(
    { phase: 'InProgress', gameData: game },
    null,
    profile(owner),
    (row) => 'key-' + row.puuid,
    'HN10',
  )
  const grant = (catalog = [{ id: 4, cooldown: 300 }]) => {
    const room = makeRoom()
    mirror.roster(room, game, owner, catalog, (key) => key.slice(4), 'HN10')
    return mirror.snapshot(false)
  }
  return { mirror, game, owner, makeRoom, grant }
}
test('同英雄按公开对手分路投影，模式决定基础冷却，缺值保留正计时', () => {
  const { grant, mirror, game } = setup()
  const data = grant()
  assert.deepEqual(
    data.players.map((item) => item.position),
    [0, 1, 3],
  )
  assert.equal(data.players[0].spells[0].seconds, 30000 / 170)
  assert.equal(data.players[0].spells[1].seconds, null)
  assert.doesNotMatch(JSON.stringify(data), /puuid|key-|other|self|9123|HN10/)
  assert.equal(grant().round, data.round)
  assert.deepEqual(mirror.snapshot(true).players, [])
  game.queue.gameMode = 'UNKNOWN'
  assert.equal(grant().players[0].spells[0].seconds, null)
  mirror.revoke('key-other-1')
  assert.equal(mirror.snapshot(false).players.length, 2)
})
test('隐藏、跨区、重复和英雄冲突不提供技能，拒绝旧局快照', async () => {
  const { grant, game, mirror } = setup()
  const picks = game.playerChampionSelections
  game.teamOne[0].isPrivate = true
  picks[1].platformId = 'HN11'
  picks.push(picks[2])
  assert.equal(grant().players.length, 0)
  picks.pop()
  picks[2].championId = 2
  assert.equal(grant().players.length, 0)
  const pending = mirror.tick(async () => ({
    activePlayer: { riotId: 'self#HN10' },
    gameData: { gameTime: 72 },
    allPlayers: [{ riotId: 'self#HN10', isDead: true, respawnTimer: 8 }],
  }))
  game.gameId++
  grant()
  assert.equal((await pending).state, 'idle')
  assert.equal(mirror.snapshot(false).respawn, null)
  mirror.clear()
  assert.equal(mirror.snapshot(false).state, 'waiting')
})
test('目录按局复用，关闭后失效，未识别字段不缓存', async () => {
  const { mirror, grant } = setup()
  let calls = 0
  const read = async (path) => {
    assert.equal(path, '/lol-game-data/assets/v1/summoner-spells.json')
    calls++
    return [{ id: 4, cooldown: 300, name: 'private' }]
  }
  grant(await mirror.catalog(read, '9123'))
  assert.deepEqual(await mirror.catalog(read, '9123'), [
    { id: 4, cooldown: 300 },
  ])
  assert.equal(calls, 1)
  mirror.clear()
  await mirror.catalog(read, '9123')
  assert.equal(calls, 2)
})

test('目录读取失败不写入同局缓存，下一次轮询会重试', async () => {
  const { mirror, game, owner, makeRoom } = setup()
  let calls = 0
  const read = async (path) => {
    assert.equal(path, '/lol-game-data/assets/v1/summoner-spells.json')
    calls++
    if (calls === 1) throw new Error('transient catalog failure')
    return [{ id: 4, cooldown: 300 }]
  }
  const failed = await mirror.catalog(read, '9123')
  assert.equal(failed, undefined)
  mirror.roster(makeRoom(), game, owner, failed, (key) => key.slice(4), 'HN10')
  const recovered = await mirror.catalog(read, '9123')
  assert.deepEqual(recovered, [{ id: 4, cooldown: 300 }])
  assert.equal(calls, 2)
})

test('重开前发现局号变化会先清掉旧局快照', () => {
  const { mirror, grant } = setup()
  grant()
  assert.equal(mirror.snapshot(false).state, 'playing')
  mirror.clearIfDifferent('10001')
  assert.deepEqual(mirror.snapshot(false), {
    sequence: 2,
    round: 3,
    state: 'waiting',
    players: [],
    respawn: null,
  })
  mirror.clearIfDifferent('10001')
  assert.equal(mirror.snapshot(false).sequence, 2)
})

function death(gameId, respawnTimer, deaths = 1) {
  const activePlayer = { riotId: 'self#HN10' }
  return {
    activePlayer,
    gameData: { gameId, gameTime: 75, gameMode: 'ARAM' },
    allPlayers: [
      { ...activePlayer, isDead: true, respawnTimer, scores: { deaths } },
    ],
    events: { Events: [] },
  }
}

test('重开作废在途计时，等新阵容和新读数，保留同一次死亡首个总时长', async () => {
  const { grant, mirror, game } = setup()
  grant()
  await mirror.tick(async () => death(9123, 13))
  const late = Promise.withResolvers()
  const pending = mirror.tick(() => late.promise)
  mirror.awaitFreshRoster()
  const empty = mirror.snapshot(false)
  assert.equal(empty.state, 'waiting')
  assert.deepEqual(empty.players, [])
  assert.equal(empty.respawn, null)
  assert.equal((await mirror.tick(async () => death(9123, 9))).state, 'idle')
  assert.equal(grant().respawn, null)
  const fresh = await mirror.tick(async () => death(9123, 6))
  assert.deepEqual(fresh.info, { isDead: true, timeLeft: 6, totalTime: 13 })
  late.resolve(death(9123, 18, 2))
  assert.equal((await pending).state, 'idle')
  assert.deepEqual(mirror.snapshot(false).respawn, fresh.info)
  mirror.awaitFreshRoster()
  game.gameId++
  assert.equal(grant().respawn, null)
  assert.equal((await mirror.tick(async () => death(9123, 4))).state, 'missing')
  assert.equal((await mirror.tick(async () => death(9124, 8))).info.totalTime, 8)
  mirror.awaitFreshRoster()
  mirror.clear()
  grant()
  assert.equal((await mirror.tick(async () => death(9124, 3))).info.totalTime, 3)
})

test('漏过存活帧时，死亡次数增加按新一次死亡计时', async () => {
  const { grant, mirror } = setup()
  grant()
  await mirror.tick(async () => death(9123, 13))
  const tick = await mirror.tick(async () => death(9123, 18, 2))
  assert.equal(tick.info.totalTime, 18)
})

test('小窗打开只撤销旧轮询，主窗阵容键持续有效', async () => {
  const { mirror, game } = setup()
  const directory = new PlayerDirectory()
  const { id, server } = historyFor(history([match()]), profile(user))
  const session = { phase: 'InProgress', gameData: game }
  let room = session
  const selection = {
    id,
    server,
    connection: {
      createSession: () => ({
        async connect() {},
        disconnect() {},
        async read(path) {
          if (path.endsWith('/current-summoner')) return user
          if (path.endsWith('/session')) return room
          throw new Error('意外读取 ' + path)
        },
      }),
    },
  }
  try {
    const first = await directory.roster(selection, mirror)
    const key = first.players.find((player) => player.side === 'other').playerKey
    const expected = directory.resolve(key, new Set())
    assert.ok(expected)
    const late = Promise.withResolvers()
    room = late.promise
    const pending = directory.roster(selection, mirror)
    directory.invalidateRosterPoll()
    mirror.awaitFreshRoster()
    late.resolve({ phase: 'Lobby' })
    assert.equal((await pending).state, 'cancelled')
    directory.retain(new Set())
    assert.deepEqual(directory.resolve(key, new Set()), expected)
    assert.equal(mirror.snapshot(false).state, 'waiting')
    room = session
    const fresh = await directory.roster(selection, mirror)
    assert.ok(fresh.players.some((player) => player.playerKey === key))
    assert.equal(mirror.snapshot(false).state, 'playing')
  } finally {
    directory.close()
  }
})
