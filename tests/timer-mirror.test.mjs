import assert from 'node:assert/strict'
import test from 'node:test'

import { TimerMirror } from '../desktop-build/timer-mirror.cjs'
import { publicTeams } from '../desktop-build/players.cjs'
import { profile } from '../desktop-build/history.cjs'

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
  const grant = (catalog = [{ id: 4, cooldown: 300 }]) => {
    const room = publicTeams(
      { phase: 'InProgress', gameData: game },
      null,
      profile(owner),
      (row) => 'key-' + row.puuid,
      'HN10',
    )
    mirror.roster(room, game, owner, catalog, (key) => key.slice(4), 'HN10')
    return mirror.snapshot(false)
  }
  return { mirror, game, grant }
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
