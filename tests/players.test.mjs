import assert from 'node:assert/strict'
import test from 'node:test'

import {
  historyBoards,
  historyFor,
  profile,
  publicPlayer,
} from '../desktop-build/history.cjs'
import { PlayerWorkspace } from '../desktop-build/player-workspace.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import {
  PlayerDirectory,
  playerHistory,
  publicTeams,
} from '../desktop-build/players.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const target = { puuid: 'sample-other', gameName: '目标玩家', summonerId: 75 }
const path = '/lol-match-history/v1/products/lol/sample-other/matches'
const firstPage = path + '?begIndex=0&endIndex=19'

function selection() {
  const { id, server, matches } = historyFor(history([game()]), profile(user))
  return { id, server, match: matches[0] }
}

function record(id, fields = {}, server = 'HN10') {
  const result = game(id, 157, server)
  result.participantIdentities[0].player = { ...target, ...fields }
  return result
}

function query(page) {
  return playerHistory(
    async (url) => (url === current ? user : page),
    selection(),
    profile(target),
  )
}

test('逐局验明公开身份，乱序时使用目标行，响应不含内部标识', async () => {
  const match = record(30)
  match.participantIdentities.unshift({ participantId: 1, player: user })
  match.participants.push({ ...game().participants[0], participantId: 1 })
  const result = await query(
    history([
      match,
      record(29, { isHidden: true }),
      record(28, { puuid: 'different' }),
      record(27, { puuid: undefined }),
      record(26, { privacy: 'PRIVATE' }),
      record(25),
    ]),
  )
  assert.equal(result.state, 'ready')
  assert.equal(result.name, target.gameName)
  assert.deepEqual(
    result.matches.map((match) => match.gameId),
    ['30', '25'],
  )
  assert.equal(result.matches[0].championId, 157)
  assert.doesNotMatch(
    JSON.stringify(result),
    /puuid|sample-|summonerId|accountId/,
  )
})

test('历史页超过 24 条时仍按有效记录排序，最多返回 20 局', async () => {
  const hidden = Array.from({ length: 24 }, (_, index) =>
    record(index + 1, { isAnonymous: true }),
  )
  assert.equal((await query(history(hidden))).state, 'hidden')
  const visible = Array.from({ length: 26 }, (_, index) => record(index + 25))
  const result = await query(history([...hidden, ...visible]))
  assert.equal(result.matches.length, 20)
  assert.equal(result.matches[0].gameId, '50')
  assert.equal(result.matches.at(-1).gameId, '31')
})

test('跨区、无记录与匿名分开处理，机器人和空身份不可查询', async () => {
  assert.equal(
    (await query(history([record(7, {}, 'HN1')], 'HN1'))).state,
    'region',
  )
  assert.equal((await query(history([]))).state, 'empty')
  for (const fields of [
    { puuid: '0000-0000' },
    { isBot: true },
    { nameVisibilityType: 'HIDDEN' },
  ]) {
    assert.equal(publicPlayer({ ...target, ...fields }), null)
  }
})

test('不支持分页时仅重试同一目标，拒绝与不存在均不改查本人', async () => {
  for (const issue of ['badRequest', 'denied', 'missing']) {
    const calls = []
    const request = playerHistory(
      async (url) => {
        calls.push(url)
        if (url === current) return user
        if (url === firstPage) throw new LobbyError(issue)
        return history([record(6)])
      },
      selection(),
      profile(target),
    )
    if (issue === 'badRequest') {
      assert.equal((await request).state, 'ready')
      assert.deepEqual(calls, [current, firstPage, current, path, current])
    } else {
      await assert.rejects(request, { issue })
      assert.deepEqual(calls, [current, firstPage])
    }
  }
})

test('首次请求及分页回退前后均核验当前账号', async () => {
  for (const shouldRetry of [false, true]) {
    const calls = []
    const result = await playerHistory(
      async (url) => {
        calls.push(url)
        if (url === current)
          return calls.length === 1 ? user : { ...user, accountId: 92 }
        if (shouldRetry) throw new LobbyError('badRequest')
        return history([record(5)])
      },
      selection(),
      profile(target),
    )
    assert.equal(result.state, 'changed')
    assert.deepEqual(calls, [current, firstPage, current])
  }
})

test('摘要缺身份时留给后台补齐，明确隐藏且缺 PUUID 时也不显示昵称', () => {
  const detail = game()
  for (let index = 1; index <= 10; index++) {
    if (index === 5) continue
    detail.participants.push({
      participantId: index,
      teamId: index < 5 ? 100 : 200,
    })
  }
  const raw = history([detail])
  const self = profile(user)
  const recent = historyFor(raw, self)
  const players = new PlayerDirectory()
  assert.deepEqual(historyBoards(raw, self, recent, players.register), {})
  for (const { participantId } of detail.participants.slice(1)) {
    const player =
      participantId === 1
        ? { gameName: '不应显示', nameVisibilityType: 'HIDDEN' }
        : { puuid: 'public-' + participantId }
    detail.participantIdentities.push({ participantId, player })
  }
  const board = historyBoards(raw, self, recent, players.register)['10']
  assert.equal(board.members.length, 10)
  assert.equal(board.members.filter((member) => member.playerKey).length, 9)
  assert.doesNotMatch(JSON.stringify(board), /不应显示|puuid|sample-|public-/)
  players.close()
})

function roster(gameData, draft) {
  const directory = new PlayerDirectory()
  const phase = draft ? 'ChampSelect' : 'InProgress'
  const result = publicTeams(
    { phase, gameData },
    draft,
    profile(user),
    directory.register,
    'HN10',
  )
  directory.close()
  return result
}

test('本人在红方，以当前英雄为准，缺英雄时只采用唯一匹配的选人记录', () => {
  const data = {
    queue: { id: 420 },
    teamOne: [target],
    teamTwo: [{ ...user, championId: 103 }],
    playerChampionSelections: [
      { ...user, championId: 134 },
      { ...target, championId: 64 },
    ],
  }
  const teams = roster(data)
  assert.deepEqual(
    teams.players.map((row) => [row.side, row.team, row.championId]),
    [
      ['other', 100, 64],
      ['own', 200, 103],
    ],
  )
  assert.doesNotMatch(JSON.stringify(teams), /puuid|sample-/)
  data.playerChampionSelections.push({ ...target, championId: 157 })
  assert.equal(roster(data).players[0].championId, null)
  assert.equal(roster({ ...data, queue: { id: 0 } }).queueId, 0)
  assert.equal(roster({ ...data, isCustomGame: true }).queueId, 0)
  assert.ok(
    roster({ ...data, queue: { id: 1750 } }).players.every(
      (row) => row.side === 'all' && row.team === null,
    ),
  )
})

test('选人只显示已公开玩家，局号、本人槽位、分队均需一致', () => {
  const data = { gameId: 86 }
  const draft = {
    gameId: 86,
    localPlayerCellId: 0,
    myTeam: [
      { ...user, cellId: 0 },
      { ...target, nameVisibilityType: 'VISIBLE' },
    ],
    theirTeam: [
      {
        puuid: 'anonymous',
        nameVisibilityType: 'HIDDEN',
        summonerName: '隐藏',
      },
      { puuid: 'unknown', summonerName: '未知' },
    ],
  }
  const result = roster(data, draft)
  assert.equal(result.players[1].name, target.gameName)
  assert.ok(result.players[1].playerKey)
  for (const row of result.players.slice(2)) {
    assert.equal(row.playerKey, null)
    assert.equal(row.name, null)
  }
  for (const change of [
    { gameId: 87 },
    { isSpectating: true },
    { localPlayerCellId: 1 },
    { localPlayerCellId: undefined, myTeam: [user] },
    { myTeam: [], theirTeam: draft.myTeam },
  ]) {
    assert.equal(roster(data, { ...draft, ...change }).state, 'starting')
  }
})

test('并发查询合并，名单撤销后所有等待者均丢弃迟到结果', async () => {
  const directory = new PlayerDirectory()
  const key = directory.register(profile(target))
  const allowed = new Set([key])
  const delayed = Promise.withResolvers()
  const calls = []
  const connection = {
    createSession: () => ({
      connect: async () => {},
      disconnect() {},
      async read(url) {
        calls.push(url)
        return url === current ? user : delayed.promise
      },
    }),
  }
  const source = { ...selection(), connection }
  assert.equal(
    (await directory.history(source, target.puuid, allowed)).state,
    'hidden',
  )
  assert.equal(
    (await directory.history(source, key, new Set())).state,
    'hidden',
  )
  assert.deepEqual(calls, [])
  const first = directory.history(source, key, allowed)
  const second = directory.history(source, key, allowed)
  directory.retain(new Set())
  delayed.resolve(history([record(3)]))
  assert.deepEqual(await Promise.all([first, second]), [
    { state: 'hidden' },
    { state: 'hidden' },
  ])
  assert.deepEqual(calls, [current, firstPage, current])
  assert.notEqual(directory.register(profile(target)), key)
  directory.close()
})

test('受限或异区身份不注册短键，计分板保留匿名占位且禁止整局评选', async () => {
  const { fullGame } = await import('./rosters.mjs')
  for (const fields of [
    { isPrivate: true },
    { isAnonymousPlayer: true },
    { isPublic: false },
    { isDenied: true },
    { isRestricted: true },
    { blocked: true },
    { privacy: 'UNKNOWN' },
    { region: 'NA1' },
    { puuid: 'placeholder' },
    { privacy: 'private' },
    { currentPlatformId: 'HN11' },
    { platformId: 'HN11' },
  ]) {
    const game = fullGame(73, 103)
    const member = game.participantIdentities.find(
      (row) => row.participantId === 6,
    )
    Object.assign(member.player, fields)
    const raw = history([game])
    const self = profile(user)
    const registered = new Set()
    const board = historyBoards(raw, self, historyFor(raw, self), (player) => {
      registered.add(player.puuid)
      return 'key-' + registered.size
    })['73']
    const row = board.members.find(
      (member) => member.detail.participantId === 6,
    )
    assert.equal(row.name, null)
    assert.equal(row.playerKey, undefined)
    assert.equal(registered.has(member.player.puuid), false)
    assert.equal(board.hasVerifiedRoster, false)
    assert.equal((await query(history([record(75, fields)]))).state, 'hidden')
    const currentGame = roster({
      teamOne: [user],
      teamTwo: [{ ...target, ...fields }],
    })
    assert.equal(currentGame.players[1].playerKey, null)
    assert.equal(currentGame.players[1].name, null)
  }
})

test('单局身份编号冲突不写入目录，也不阻断旁人的下一局相遇', async () => {
  const { fullGame } = await import('./rosters.mjs')
  const { TagSession } = await import('../desktop-build/tag-session.cjs')
  const directory = new PlayerDirectory()
  const other = directory.register(profile({ puuid: 'test-ally-7' }))
  const current = new Map()
  const allowed = new Set([other])
  const tags = new TagSession(
    ':memory:',
    (gameId) => current.get(gameId) ?? selection(),
    directory,
    () => allowed,
  )
  tags.save(other, { note: '乙', tags: [], favorite: false })
  try {
    for (const index of [66, 70]) {
      const match = fullGame(index, 103)
      if (index === 66)
        match.participantIdentities.find(
          (row) => row.participantId === 6,
        ).player.accountId = user.accountId
      const raw = history([match])
      const recent = historyFor(raw, profile(user))
      current.set(String(index), {
        id: recent.id,
        server: recent.server,
        match: recent.matches[0],
      })
      const board = historyBoards(raw, profile(user), recent, (player) => {
        const key = directory.register(player)
        allowed.add(key)
        return key
      })[index]
      const suspect = board.members.find(
        (row) => row.detail.participantId === 6,
      )
      if (index === 66) assert.equal(suspect.playerKey, undefined)
      else
        assert.equal(
          directory.resolve(suspect.playerKey, allowed).account,
          null,
        )
      assert.equal(tags.record(board), 1)
    }
    assert.deepEqual(
      tags.get(other).encounters.map((item) => item.gameId),
      ['70', '66'],
    )
  } finally {
    tags.close()
    directory.close()
  }
})

function liveRoom(gameId, summonerId = 75) {
  return {
    phase: 'InProgress',
    gameData: {
      gameId,
      queue: { id: 420 },
      teamOne: [{ ...user, championId: 103 }],
      teamTwo: [{ ...target, summonerId, championId: 157 }],
    },
  }
}
function liveSelection(read) {
  return {
    ...selection(),
    connection: {
      createSession: () => ({
        async connect() {},
        disconnect() {},
        read: async (path) => (path === current ? user : read(path)),
      }),
    },
  }
}
test('同一场明确拒绝后持续轮询不发新键，下一场重新核对', async () => {
  const directory = new PlayerDirectory()
  let gameId = 332
  let requests = 0
  const source = liveSelection((path) => {
    if (path.endsWith('/session')) return liveRoom(gameId)
    requests++
    throw new LobbyError('denied')
  })
  try {
    const first = await directory.roster(source)
    const key = first.players[1].playerKey
    assert.ok(key)
    assert.equal(
      (await directory.history(source, key, new Set())).state,
      'denied',
    )
    for (let i = 0; i < 3; i++) {
      const next = await directory.roster(source)
      assert.equal(next.players[1].playerKey, null)
      assert.equal(next.players[1].name, null)
    }
    assert.equal(requests, 1)
    gameId++
    const fresh = await directory.roster(source)
    assert.ok(fresh.players[1].playerKey)
    assert.notEqual(fresh.players[1].playerKey, key)
  } finally {
    directory.close()
  }
})
test('旧阵容最后返回也不能登记冲突编号或撤掉新局的有效键', async () => {
  const losses = []
  const directory = new PlayerDirectory((key) => losses.push(key))
  const wait = Promise.withResolvers()
  const started = Promise.withResolvers()
  try {
    const slow = directory.roster(
      liveSelection(() => {
        started.resolve()
        return wait.promise
      }),
    )
    await started.promise
    const source = liveSelection((path) =>
      path.endsWith('/session') ? liveRoom(334) : history([record(55)]),
    )
    const fresh = await directory.roster(source)
    const key = fresh.players[1].playerKey
    assert.equal(
      (await directory.history(source, key, new Set())).state,
      'ready',
    )
    wait.resolve(liveRoom(333, 888))
    assert.equal((await slow).state, 'cancelled')
    assert.deepEqual(losses, [])
    assert.equal(
      (await directory.history(source, key, new Set())).state,
      'ready',
    )
  } finally {
    directory.close()
  }
})

test('局号冲突、阶段缺失或离开对局页不解除原选人局拒绝', async () => {
  const directory = new PlayerDirectory()
  const draft = {
    gameId: 9999,
    localPlayerCellId: 0,
    myTeam: [{ ...user, cellId: 0 }],
    theirTeam: [{ ...target, cellId: 5, nameVisibilityType: 'VISIBLE' }],
  }
  const room = { phase: 'ChampSelect', gameData: { gameId: 9999 } }
  const source = liveSelection((path) =>
    path.includes('champ-select') ? draft : room,
  )
  try {
    const first = await directory.roster(source)
    const key = first.players[1].playerKey
    assert.ok(key)
    directory.revoke(key, 'denied')
    for (const [phase, gameId] of [
      ['ChampSelect', 12345],
      [undefined, 9999],
      ['GameStart', 8888],
      ['InProgress', 111],
    ]) {
      Object.assign(room, { phase, gameData: { gameId } })
      assert.notEqual((await directory.roster(source)).state, 'ready')
      directory.releaseRoster(new Set())
      Object.assign(room, { phase: 'ChampSelect', gameData: { gameId: 9999 } })
      const same = await directory.roster(source)
      assert.equal(same.players[1].playerKey, null)
      assert.equal(same.players[1].name, null)
      assert.equal(directory.resolve(key, new Set([key])), null)
    }
    room.gameData.gameId = draft.gameId = 10000
    assert.ok((await directory.roster(source)).players[1].playerKey)
  } finally {
    directory.close()
  }
})

for (const late of ['success', 'denied']) {
  test('同一对手切换对局，旧请求不复用也不撤销新局 ' + late, async () => {
    const lost = []
    const directory = new PlayerDirectory((key) => lost.push(key))
    const gate = Promise.withResolvers()
    const start = Promise.withResolvers()
    let gameId = 9999
    let reads = 0
    const source = liveSelection((path) => {
      if (path.includes('gameflow')) return liveRoom(gameId)
      if (++reads > 1) return history([record(333)])
      start.resolve()
      return gate.promise
    })
    try {
      const original = (await directory.roster(source)).players[1].playerKey
      const old = directory.history(source, original, new Set())
      await start.promise
      gameId++
      const key = (await directory.roster(source)).players[1].playerKey
      const next = directory.history(source, key, new Set())
      if (late === 'success') gate.resolve(history([record(112)]))
      else gate.reject(new LobbyError('denied'))
      const [previous, current] = await Promise.all([old, next])
      assert.equal(reads, 2)
      assert.equal(previous.state, 'hidden')
      assert.equal(current.matches[0].gameId, '333')
      assert.equal((await directory.roster(source)).players[1].playerKey, key)
      assert.deepEqual(lost, [])
      assert.equal(
        (await directory.history(source, key, new Set())).matches[0].gameId,
        '333',
      )
    } finally {
      directory.close()
    }
  })
}

function delayedDraft() {
  const gate = Promise.withResolvers()
  const start = Promise.withResolvers()
  let reads = 0
  const room = { phase: 'ChampSelect', gameData: { gameId: 0 } }
  const draft = {
    gameId: 9999,
    localPlayerCellId: 0,
    myTeam: [{ ...user, cellId: 0 }],
    theirTeam: [{ ...target, cellId: 5, nameVisibilityType: 'VISIBLE' }],
  }
  const source = liveSelection((path) => {
    if (path.includes('gameflow')) return room
    if (path.includes('champ-select')) return draft
    if (++reads > 1) return history([record(39)])
    start.resolve()
    return gate.promise
  })
  return { room, draft, gate, start, source, reads: () => reads }
}
for (const [phase, gameId] of [
  ['GameStart', 9999],
  [undefined, 9999],
  ['ChampSelect', 12345],
]) {
  test(
    '过渡帧期间收到同局拒绝，恢复时不重复查人 ' + String(phase),
    async () => {
      const { room, gate, start, source, reads } = delayedDraft()
      room.gameData.gameId = 9999
      const directory = new PlayerDirectory()
      try {
        const key = (await directory.roster(source)).players[1].playerKey
        const request = directory.history(source, key, new Set())
        await start.promise
        Object.assign(room, { phase, gameData: { gameId } })
        assert.notEqual((await directory.roster(source)).state, 'ready')
        directory.retain(new Set())
        assert.equal(directory.resolve(key, new Set()), null)
        gate.reject(new LobbyError('denied'))
        await request
        Object.assign(room, {
          phase: 'ChampSelect',
          gameData: { gameId: 9999 },
        })
        const peer = (await directory.roster(source)).players[1]
        assert.equal(peer.playerKey, null)
        assert.equal(peer.name, null)
        assert.equal(directory.resolve(key, new Set([key])), null)
        assert.equal(reads(), 1)
      } finally {
        directory.close()
      }
    },
  )
}
for (const endpoint of ['page', 'history']) {
  for (const late of ['success', 'denied']) {
    test(
      '大厅局号零时使用选人局号并隔离旧响应 ' + endpoint + ' ' + late,
      async () => {
        const { draft, gate, start, source, reads } = delayedDraft()
        const losses = []
        const directory = new PlayerDirectory((key) => losses.push(key))
        const workspace = new PlayerWorkspace(directory, () => new Set())
        try {
          const first = await directory.roster(source)
          const key = first.players[1].playerKey
          const old =
            endpoint === 'page'
              ? workspace.page(source, key, 0)
              : directory.history(source, key, new Set())
          await start.promise
          draft.gameId++
          const next = await directory.roster(source)
          const fresh = directory.history(
            source,
            next.players[1].playerKey,
            new Set(),
          )
          if (late === 'success') gate.resolve(history([record(38)]))
          else gate.reject(new LobbyError('denied'))
          const [previous, current] = await Promise.all([old, fresh])
          assert.ok(['cancelled', 'hidden'].includes(previous.state))
          assert.equal(first.gameId, '9999')
          assert.equal(next.gameId, '10000')
          assert.equal(reads(), 2)
          assert.equal(current.matches[0].gameId, '39')
          assert.deepEqual(losses, [])
          assert.ok((await directory.roster(source)).players[1].playerKey)
        } finally {
          workspace.close()
          directory.close()
        }
      },
    )
  }
}
