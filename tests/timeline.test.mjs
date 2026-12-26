import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { TimelineStore } from '../desktop-build/timeline-store.cjs'
import { loadTimeline, parseTimeline, TimelineAccountChanged } from '../desktop-build/timeline.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const gamePath = '/lol-match-history/v1/games/10'
const timelinePath = '/lol-match-history/v1/game-timelines/10'

function fixture() {
  const detail = game()
  const { id, server, matches } = historyFor(history([detail]), profile(user))
  detail.participants.unshift({ participantId: 1, teamId: 200, championId: 64 })
  detail.participants.push({ participantId: 7, teamId: 100 })
  detail.participantIdentities.push({ participantId: 1, player: { puuid: 'sample-other' } })
  const participantFrames = {
    1: { participantId: 1, totalGold: 500 },
    5: { participantId: 5, totalGold: 550, currentGold: 0, xp: 10, level: 1, minionsKilled: 1, jungleMinionsKilled: 2 },
    7: { participantId: 7, totalGold: 500, currentGold: 0, minionsKilled: 0, jungleMinionsKilled: 0 },
  }
  const frame = { timestamp: 60001, participantFrames }
  const raw = { frames: [frame] }
  const selection = { id, server, match: matches[0] }
  const parse = () => parseTimeline(raw, detail, user.puuid, selection.match.gameId)
  return { detail, selection, frame, raw, parse }
}

test('原生 LCU 无局号按请求关联，保留真实帧、匿名成员、零值和逐项缺失', () => {
  const { frame, raw, parse } = fixture()
  raw.frames.unshift({ timestamp: 1250999, participantFrames: { 5: { totalGold: 8000 } } })
  const result = parse()
  assert.equal(result.identityEvidence, 'request')
  assert.equal(result.gameId, '10')
  assert.equal(result.coverage.finalFrame, 'partial')
  assert.deepEqual(result.events, [])
  assert.deepEqual(result.players.map(player => player.isSelf), [false, true, false])
  assert.deepEqual(result.players[2], {
    participantId: 7, championId: null, teamId: 100, isSelf: false, items: [], skills: [],
  })
  assert.deepEqual(result.frames.map(entry => entry.timestamp), [60001, 1250999])
  assert.deepEqual(result.frames[0].players[1], {
    participantId: 5, totalGold: 550, currentGold: 0, xp: 10, level: 1, cs: 3,
  })
  assert.deepEqual(result.frames[0].teams.find(team => team.teamId === 100), {
    teamId: 100, totalGold: 1050, currentGold: 0, xp: null, cs: 3,
  })
  assert.equal(result.frames[0].players[0].cs, null)
  assert.deepEqual(result.frames[1].teams.find(team => team.teamId === 100), {
    teamId: 100, totalGold: null, currentGold: null, xp: null, cs: null,
  })
})

test('终局仅返回部分成员时，缺项保持未知，已有金币、等级和补刀仍须与结算一致', () => {
  const { frame, detail, raw, parse } = fixture()
  detail.participants[1].stats.champLevel = 13
  raw.gameId = detail.gameId
  frame.timestamp = 1250999
  frame.participantFrames = {}
  assert.equal(parse().coverage.finalFrame, 'missing')
  frame.participantFrames[5] = { minionsKilled: 170 }
  assert.equal(parse().frames[0].players[0].cs, null)
  assert.equal(parse().coverage.finalFrame, 'partial')
  const player = { totalGold: 8000, level: 13, minionsKilled: 170, jungleMinionsKilled: 10 }
  frame.participantFrames[5] = player
  assert.equal(parse().coverage.finalFrame, 'partial')
  for (const conflict of [{ totalGold: 0 }, { level: 12 }, { jungleMinionsKilled: 9 }]) {
    frame.participantFrames[5] = { ...player, ...conflict }
    assert.throws(parse, /末帧/)
  }
})

test('同局号也拒绝结算、时间线头部、参与者、帧及事件中的异区证据', () => {
  for (const mutate of [
    ({ detail }) => { delete detail.platformId },
    ({ detail }) => { detail.currentPlatformId = 'HN1' },
    ({ raw }) => { raw.currentPlatformId = 'HN1' },
    ({ raw }) => { raw.metadata = { currentPlatformId: 'HN1' } },
    ({ raw }) => { raw.info = { platformId: 'HN1' } },
    ({ raw }) => { raw.participants = [{ participantId: 5, platformId: 'HN1' }] },
    ({ raw }) => {
      raw.participantIdentities = [{ participantId: 5, player: { ...user, currentPlatformId: 'HN1' } }]
    },
    ({ frame }) => { frame.platformId = 'HN1' },
    ({ frame }) => { frame.participantFrames[5].currentPlatformId = 'HN1' },
    ({ frame }) => { frame.events = [{ type: 'GAME_END', timestamp: 1, platformId: 'HN1' }] },
  ]) {
    const data = fixture()
    data.raw.gameId = data.detail.gameId
    mutate(data)
    assert.throws(data.parse, /大区/, String(mutate))
  }
})

test('完整末帧按参与者编号核对全部成员，区服标识不区分大小写', () => {
  const { detail, raw, frame, parse } = fixture()
  raw.platformId = 'hn10'
  frame.timestamp = 1250000
  for (const member of detail.participants) {
    const slot = member.participantId
    member.stats ??= { goldEarned: 500, totalMinionsKilled: 0, neutralMinionsKilled: 0 }
    const stats = member.stats
    stats.champLevel = 10
    frame.participantFrames[slot] = {
      totalGold: stats.goldEarned, level: stats.champLevel,
      minionsKilled: stats.totalMinionsKilled, jungleMinionsKilled: stats.neutralMinionsKilled,
    }
  }
  assert.equal(parse().coverage.finalFrame, 'matched')
  delete frame.participantFrames[1].level
  assert.equal(parse().coverage.finalFrame, 'partial')
  frame.participantFrames[7].totalGold = 501
  assert.throws(parse, /末帧/)
})

test('时间线读取拒绝证据冲突且不缓存失败，修正后同区缺项可重读并缓存', async () => {
  const { detail, selection, raw, frame } = fixture()
  const calls = []
  const connection = {
    createSession: () => ({
      async connect() {},
      disconnect() {},
      async read(path) {
        calls.push(path)
        if (path === current) return user
        if (path === gamePath) return detail
        if (path === timelinePath) return raw
        assert.fail('意外请求')
      },
    }),
  }
  const store = new TimelineStore()
  const get = () => store.get({ ...selection, connection })
  frame.currentPlatformId = 'HN1'
  assert.deepEqual(await get(), { state: 'invalid' })
  frame.currentPlatformId = detail.platformId
  frame.timestamp = 1250000
  frame.participantFrames = { 5: { totalGold: 7999 } }
  assert.deepEqual(await get(), { state: 'invalid' })
  frame.participantFrames[5].totalGold = 8000
  const result = await get()
  assert.equal(result.state, 'ready')
  assert.equal(result.timeline.identityEvidence, 'request')
  assert.equal(result.timeline.coverage.finalFrame, 'partial')
  assert.equal(await get(), result)
  assert.deepEqual(calls, Array(3).fill([current, gamePath, timelinePath, current]).flat())
})

test('仅响应自带局号可提升依据，拒绝精度损失、局号冲突或非法路径', async () => {
  const { raw, detail, selection, frame } = fixture()
  const expected = '9007199254740993'
  detail.gameId = expected
  raw.gameId = expected
  const parse = () => parseTimeline(raw, detail, user.puuid, expected)
  assert.equal(parse().identityEvidence, 'response')
  for (const invalid of [null, undefined, '', '010', '9007199254740992', Number(expected), -1, 0, 1.5, '1/2']) {
    raw.gameId = invalid
    assert.throws(parse, /对局/)
  }
  delete raw.gameId
  frame.events = [{ timestamp: 1000, type: 'GAME_END', gameId: 21 }]
  assert.throws(parse, /对局/)
  selection.match.gameId = '../10'
  let calls = 0
  await assert.rejects(loadTimeline(async () => ++calls, selection), /编号/)
  assert.equal(calls, 0)
})

test('拒绝跨局、身份冲突、重复、越界和无关参与者', () => {
  for (const mutate of [
    ({ detail }) => detail.gameId++,
    ({ detail }) => detail.participantIdentities.shift(),
    ({ detail }) => detail.participantIdentities.push(detail.participantIdentities[0]),
    ({ detail }) => detail.participants.push(detail.participants[0]),
    ({ detail }) => { detail.participantIdentities[1].player = user },
    ({ detail }) => { detail.participantIdentities[1].player.summonerId = user.summonerId },
    ({ detail }) => { detail.participantIdentities[1].player.accountId = user.accountId },
    ({ detail }) => { detail.participantIdentities[1].participantId = 9 },
    ({ raw }) => { raw.info = { gameId: 11 } },
    ({ raw }) => { raw.metadata = { gameId: null } },
    ({ frame }) => { frame.participantFrames[1].gameId = 11 },
    ({ raw }) => { raw.participantIdentities = [{ participantId: 7, player: user }] },
    ({ raw }) => { raw.participants = [{ participantId: 5, puuid: 'sample-other' }] },
    ({ raw }) => { raw.participants = [{ participantId: 5, championId: 64 }] },
    ({ frame }) => { frame.participantFrames[9] = { participantId: 9 } },
    ({ frame }) => { frame.participantFrames[1].participantId = 5 },
    ({ frame }) => { frame.participantFrames[7].puuid = 'sample-other' },
    ({ frame }) => { frame.timestamp = 1251000 },
    ({ frame }) => { frame.timestamp = -1 },
    ({ frame }) => { frame.events = [{ type: 'CHAMPION_KILL', timestamp: 1251000 }] },
    ({ frame }) => { frame.events = [{ type: 'CHAMPION_KILL', timestamp: 5, killerId: 9 }] },
    ({ frame }) => { frame.events = [{ type: 'CHAMPION_KILL', timestamp: 5, assistingParticipantIds: [9] }] },
    ({ frame }) => { frame.events = [{ type: 'ITEM_SOLD', timestamp: 1, participantId: 9 }] },
  ]) {
    const data = fixture()
    mutate(data)
    assert.throws(data.parse, /对局|身份|参与者/, String(mutate))
  }
})

test('击杀、镀层、建筑和野怪按毫秒排序，所属队不代替击杀方，严格筛选枚举', () => {
  const { frame, parse } = fixture()
  frame.events = [
    { type: 'ELITE_MONSTER_KILL', timestamp: 40, killerTeamId: 100, monsterType: 'DRAGON', monsterSubType: 'FIRE_DRAGON' },
    { type: 'BUILDING_KILL', timestamp: 20, killerId: 1, teamId: 100, buildingType: 'TOWER_BUILDING', towerType: 'OUTER_TURRET', laneType: 'TOP_LANE' },
    { type: 'CHAMPION_KILL', timestamp: 10, killerId: 0, victimId: 5, assistingParticipantIds: [1], name: 'private' },
    { type: 'TURRET_PLATE_DESTROYED', timestamp: 30, killerId: 0, teamId: 200, laneType: 'private', towerType: 'PRIVATE' },
    { type: 'ELITE_MONSTER_KILL', timestamp: 50, killerId: 5, monsterType: 'PRIVATE', monsterSubType: 'private' },
    { type: 'PRIVATE', timestamp: 11 },
  ]
  const result = parse()
  assert.deepEqual(result.events.map(event => [event.type, event.teamId, event.killerTeamId]), [
    ['CHAMPION_KILL', null, null], ['BUILDING_KILL', 100, 200],
    ['TURRET_PLATE_DESTROYED', 200, null], ['ELITE_MONSTER_KILL', null, 100],
    ['ELITE_MONSTER_KILL', null, 100],
  ])
  const [kill, building, plate, monster] = result.events
  assert.deepEqual(kill, {
    timestamp: 10, type: 'CHAMPION_KILL', killerId: 0, victimId: 5, assistingParticipantIds: [1],
    teamId: null, killerTeamId: null, buildingType: null, towerType: null, laneType: null,
    monsterType: null, monsterSubType: null,
  })
  assert.equal(building.towerType, 'OUTER_TURRET')
  assert.equal(plate.laneType, null)
  assert.equal(monster.monsterSubType, 'FIRE_DRAGON')
  assert.doesNotMatch(JSON.stringify(result), /private|sample-|puuid|summonerId|accountId|never-persist/i)
})

test('购物、撤销、摧毁、出售和加点不打乱同一毫秒内的顺序', () => {
  const { frame, parse } = fixture()
  frame.events = [
    { type: 'SKILL_LEVEL_UP', skillSlot: 3 },
    { type: 'ITEM_PURCHASED', itemId: 1001 },
    { type: 'ITEM_UNDO', beforeId: 1001, afterId: 0 },
    { type: 'ITEM_DESTROYED', itemId: 2003 },
    { type: 'SKILL_LEVEL_UP', skillSlot: 1 },
    { type: 'ITEM_SOLD', itemId: 1056 },
    { type: 'ITEM_PURCHASED', itemId: 1056, timestamp: 0 },
  ].map(event => ({ participantId: 5, teamId: 0, timestamp: 5, ...event }))
  const result = parse()
  const self = result.players.find(player => player.isSelf)
  assert.deepEqual(self.skills, [{ timestamp: 5, skillSlot: 3 }, { timestamp: 5, skillSlot: 1 }])
  assert.deepEqual(self.items.map(item => item.type), ['ITEM_PURCHASED', 'ITEM_PURCHASED', 'ITEM_UNDO', 'ITEM_DESTROYED', 'ITEM_SOLD'])
  assert.deepEqual(self.items[2], { timestamp: 5, type: 'ITEM_UNDO', itemId: null, beforeId: 1001, afterId: 0 })
  assert.equal(self.items[0].timestamp, 0)
  assert.deepEqual(result.events, [])
})

test('斗魂只按结算小队分组，缺失时不回退红蓝方', () => {
  const { detail, frame, parse } = fixture()
  detail.gameMode = 'CHERRY'
  detail.participants[0].stats = { playerSubteamId: 3 }
  detail.participants[1].stats.playerSubteamId = 3
  frame.events = [{ type: 'CHAMPION_KILL', timestamp: 10, killerId: 5, victimId: 7, killerTeamId: 100 }]
  const result = parse()
  assert.deepEqual(result.players.map(player => player.teamId), [3, 3, null])
  assert.equal(result.events[0].killerTeamId, 3)
  assert.deepEqual(result.frames[0].teams.map(team => [team.teamId, team.totalGold]), [[3, 1050]])
})

test('仅请求选定对局并前后核对账号，跨区、错人或战绩不匹配即停止', async () => {
  const { detail, selection, raw, parse } = fixture()
  const calls = []
  const read = async path => {
    calls.push(path)
    if (path === current) return user
    if (path === gamePath) return detail
    if (path === timelinePath) return raw
    assert.fail('意外请求')
  }
  raw.gameId = 10
  assert.deepEqual(await loadTimeline(read, selection), parse())
  assert.deepEqual(calls, [current, gamePath, timelinePath, current])
  for (const changed of [
    { platformId: 'HN1' }, { currentPlatformId: 'HN1' }, { gameId: 11 }, { gameCreation: 1 }, { gameDuration: 3 },
  ]) {
    calls.length = 0
    await assert.rejects(loadTimeline(async path => ({ ...await read(path), ...(path === gamePath ? changed : {}) }), selection), /结算/)
    assert.deepEqual(calls, [current, gamePath, current])
  }
  detail.participants[1].stats.kills++
  await assert.rejects(loadTimeline(read, selection), /结算/)
})

test('开始已切号时不读对局，加载中账号或召唤师变化时抛出专用异常', async () => {
  const { detail, selection, raw } = fixture()
  for (const changed of [{}, { ...user, puuid: 'sample-different' }, { ...user, accountId: 44 }, { ...user, summonerId: 11 }]) {
    let reads = 0
    await assert.rejects(loadTimeline(async path => {
      if (path === current) return ++reads === 1 ? user : changed
      return path === gamePath ? detail : raw
    }, selection), error => error instanceof TimelineAccountChanged)
    assert.equal(reads, 2)
  }
  const calls = []
  await assert.rejects(loadTimeline(async path => {
    calls.push(path)
    return { ...user, puuid: 'sample-different' }
  }, selection), TimelineAccountChanged)
  assert.deepEqual(calls, [current])
  await assert.rejects(loadTimeline(async path => {
    if (path === current) return user
    throw new TimelineAccountChanged()
  }, selection), TimelineAccountChanged)
})

test('本人映射异常或请求期间所选对局改变时丢弃结果', async () => {
  const { detail, selection, raw } = fixture()
  const read = async path => {
    if (path === current) return user
    if (path === gamePath) return detail
    selection.match.gameId = '11'
    return raw
  }
  detail.participantIdentities[0].player.summonerId++
  await assert.rejects(loadTimeline(read, selection), /身份/)
  assert.equal(selection.match.gameId, '10')
  detail.participantIdentities[0].player.summonerId--
  await assert.rejects(loadTimeline(read, selection), /对局已变化/)
})

test('普通解析失败与请求错误均脱敏，不能误报为切号', async () => {
  const { detail, selection, raw } = fixture()
  for (const failure of [current, gamePath, timelinePath, 'parse']) {
    await assert.rejects(loadTimeline(async path => {
      if (path === failure) throw new Error('private-token')
      if (path === current) return user
      if (path === gamePath) return detail
      return { ...raw, gameId: 'private-id' }
    }, selection), error => {
      assert.ok(!(error instanceof TimelineAccountChanged))
      assert.match(error.message, /客户端|对局/)
      assert.doesNotMatch(error.stack, /private-|sample-self/)
      assert.equal(error.cause, undefined)
      return true
    })
  }
})

// Optional local checkout of LeagueAkari's public HN10 LCU match-history fixtures.
const sampleRoot = process.env.RIFTLENS_HN10_DIR
if (sampleRoot) {
  test('HN10 公开样例按局核对全部实际帧、事件及结算分组', async () => {
    const queues = [420, 430, 440, 450, 480, 900, 1700, 1750, 2300, 2400, 4210, 4220, 4240, 4250, 4260]
    let frameCount = 0
    let eventCount = 0
    for (const queue of queues) {
      const sample = folder => JSON.parse(readFileSync(join(sampleRoot, folder, 'q_' + queue + '.json'), 'utf8'))
      const detail = sample('games')
      const raw = sample('timelines')
      const owner = detail.participantIdentities.map(entry => entry.player).find(profile)
      const { id, server, matches } = historyFor(history([detail]), profile(owner))
      const result = await loadTimeline(async path => {
        if (path === current) return owner
        return path.includes('/game-timelines/') ? raw : detail
      }, { id, server, match: matches[0] })
      assert.equal(result.identityEvidence, 'request')
      assert.equal(result.coverage.finalFrame,'matched')
      assert.equal(result.coverage.skills,false)
      assert.equal(result.coverage.items,false)
      assert.equal(result.players.filter(player => player.isSelf).length, 1)
      assert.ok(result.players.every(player => !player.skills.length && !player.items.length))
      assert.ok(!JSON.stringify(result).includes(owner.puuid))
      assert.deepEqual(result.frames.map(frame => frame.timestamp), raw.frames.map(frame => frame.timestamp))
      assert.equal(result.events.length, raw.frames.flatMap(frame => frame.events).length)
      const groups = Map.groupBy(detail.participants, player =>
        detail.gameMode === 'CHERRY' ? player.stats.playerSubteamId : player.teamId)
      for (const [index, frame] of result.frames.entries()) {
        assert.equal(frame.teams.length, groups.size)
        for (const team of frame.teams) {
          const members = groups.get(team.teamId).map(player => raw.frames[index].participantFrames[player.participantId])
          for (const field of ['totalGold', 'currentGold', 'xp', 'cs']) {
            const values = members.map(entry => field === 'cs' ? entry.minionsKilled + entry.jungleMinionsKilled : entry[field])
            assert.equal(team[field], values.reduce((total, value) => total + value, 0))
          }
        }
      }
      frameCount += result.frames.length
      eventCount += result.events.length
    }
    assert.deepEqual([frameCount, eventCount], [312, 1471])
  })
}

test('同阵容串入另一局末帧时拒绝，帧未到终局与缺事件区别标注',()=>{
  const {frame,parse} = fixture()
  assert.equal(parse().coverage.finalFrame,'missing')
  assert.equal(parse().coverage.eventFrames,'missing')
  frame.timestamp=1250901
  frame.events=[]
  assert.throws(parse,/末帧/)
  frame.participantFrames[5].totalGold=8000
  frame.participantFrames[5].minionsKilled=170
  frame.participantFrames[5].jungleMinionsKilled=10
  assert.equal(parse().coverage.finalFrame,'partial')
  assert.equal(parse().coverage.eventFrames,'provided')
})
