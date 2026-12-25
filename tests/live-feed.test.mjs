import assert from 'node:assert/strict'
import test from 'node:test'

import {
  LiveFeed,
  parseLive,
  recentEvents,
} from '../desktop-build/live-feed.cjs'
import { gameReader } from '../desktop-build/live.cjs'

const scope = { game: '92', owner: '本人#HN1', mode: 'CLASSIC' }
function game(timer = 8, elapsed = 123) {
  return {
    gameData: { gameTime: elapsed, gameMode: 'CLASSIC', gameId: 92 },
    activePlayer: { riotId: scope.owner },
    allPlayers: [
      {
        riotId: scope.owner,
        puuid: 'secret',
        level: 8,
        isDead: timer > 0,
        respawnTimer: timer,
        scores: { kills: 0, assists: 2, creepScore: 33 },
      },
    ],
    events: {
      Events: [
        { EventTime: 120, EventName: 'DragonKill', KillerName: 'secret' },
      ],
    },
  }
}
test('完整快照只保留本人局内数字和已知事件，不返回原始身份', () => {
  const tick = parseLive(game(), scope)
  assert.equal(tick.state, 'ready')
  assert.deepEqual(tick.events, [{ time: 120, text: '巨龙被击杀' }])
  assert.deepEqual(tick.scores, {
    kills: 0,
    deaths: null,
    assists: 2,
    cs: 33,
    level: 8,
  })
  assert.doesNotMatch(JSON.stringify(tick), /secret|本人|puuid|riotId|gameId/i)
  for (const change of [{ owner: '另一个' }, { game: '99' }, { mode: 'ARAM' }])
    assert.equal(parseLive(game(), { ...scope, ...change }).state, 'missing')
  const duplicate = game()
  duplicate.allPlayers.push(duplicate.allPlayers[0])
  assert.equal(parseLive(duplicate, scope).state, 'missing')
  const conflict = game()
  Object.assign(conflict.allPlayers[0], {
    riotId: '另外#123',
    summonerName: scope.owner,
  })
  assert.equal(parseLive(conflict, scope).state, 'missing')
})
test('事件白名单过滤异常时间和未知字段，同秒多条不丢失，区分无数据', () => {
  const events = [10, 100, 10, 11, -1, NaN, '0'].map((EventTime) => ({
    EventTime,
    EventName: 'ChampionKill',
  }))
  assert.deepEqual(
    recentEvents(
      { Events: [...events, { EventName: 'constructor', EventTime: 0 }] },
      11,
    ).map((item) => item.time),
    [11, 10, 10],
  )
  assert.deepEqual(recentEvents({ Events: [] }, 11), [])
  assert.equal(recentEvents({}, 11), null)
  assert.equal(
    recentEvents({ Events: Array(100).fill(events[0]) }, 11).length,
    12,
  )
  assert.equal(
    recentEvents(
      {
        Events: [
          { EventID: 0, EventTime: 10, EventName: 'ChampionKill' },
          { EventID: 0, EventTime: 10, EventName: 'ChampionKill' },
          { EventID: 1, EventTime: 10, EventName: 'ChampionKill' },
          { EventID: 2, EventTime: 10, EventName: 'ChampionKill' },
        ],
      },
      11,
    )?.length,
    3,
  )
})
test('同局合并双窗读取，保留本次死亡首次读数，存活和切局时清理', async () => {
  const feed = new LiveFeed()
  let calls = 0
  const read = async () => {
    calls++
    return game()
  }
  assert.equal((await feed.read(read)).state, 'idle')
  feed.setScope(scope)
  const pending = feed.read(read)
  feed.setScope({ ...scope })
  assert.equal(pending, feed.read(read))
  await pending
  assert.equal(calls, 1)
  assert.deepEqual((await feed.read(async () => game(6))).info, {
    isDead: true,
    totalTime: 8,
    timeLeft: 6,
  })
  assert.equal((await feed.read(async () => game(14))).info.totalTime, 8)
  assert.equal((await feed.read(async () => game(0))).info.totalTime, 0)
  const late = feed.read(read)
  feed.setScope({ game: '12' })
  assert.equal((await late).state, 'idle')
  assert.equal((await feed.read(read)).state, 'missing')
})
test('缺事件时仅补查事件，404 时回退小接口，时钟倒退丢弃混合帧', async () => {
  const feed = new LiveFeed()
  feed.setScope(scope)
  const { events, ...base } = game()
  const calls = []
  const tick = await feed.read(async (name) => {
    calls.push(name)
    return name === 'eventdata' ? events : base
  })
  assert.deepEqual(calls, ['allgamedata', 'eventdata'])
  assert.equal(tick.events.length, 1)
  for (const expected of ['ready', 'missing']) {
    let checks = 0
    const result = await feed.read(async (name) => {
      if (name === 'allgamedata')
        throw Object.assign(new Error(), { code: 'NOT_FOUND' })
      if (name === 'gamestats' && ++checks === 2 && expected === 'missing')
        return { ...base.gameData, gameTime: 0 }
      return {
        gamestats: base.gameData,
        activeplayer: base.activePlayer,
        playerlist: base.allPlayers,
        eventdata: events,
      }[name]
    })
    assert.equal(result.state, expected)
  }
})
test('未授权路径、证书失败和离线均不改用其他接口', async () => {
  await assert.rejects(gameReader('')('../private'), /不支持/)
  const feed = new LiveFeed()
  feed.setScope(scope)
  for (const [code, state] of [
    ['ECONNREFUSED', 'idle'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'certificate'],
  ]) {
    let calls = 0
    assert.deepEqual(
      await feed.read(async () => {
        calls++
        throw Object.assign(new Error('private'), { code })
      }),
      { state },
    )
    assert.equal(calls, 1)
  }
})
