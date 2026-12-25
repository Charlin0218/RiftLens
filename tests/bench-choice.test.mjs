import assert from 'node:assert/strict'
import test from 'node:test'

import { chooseBench } from '../desktop-build/bench-choice.cjs'

function fixture(queueId = 450, gameMode = 'ARAM') {
  const self = { puuid: 'synthetic-player', summoner: '81762', account: '93517' }
  const own = {
    cellId: 0, puuid: self.puuid, summonerId: 81762, championId: 22, championPickIntent: 0,
  }
  const draft = {
    gameId: 42, queueId, isSpectating: false, isCustomGame: false, skipChampionSelect: false,
    localPlayerCellId: 0, myTeam: [{ cellId: 1, championId: 7 }, own], theirTeam: [],
    timer: { phase: 'FINALIZATION' }, benchEnabled: true,
    benchChampions: [{ championId: 61, isPriority: true }, { championId: 103 }],
    actions: [], trades: [{ cellId: 1, id: 0, state: 'AVAILABLE' }],
    positionSwaps: [], pickOrderSwaps: [],
  }
  const flow = {
    phase: 'ChampSelect', map: { gameMode, id: 12 },
    gameData: { gameId: '42', isCustomGame: false, queue: { id: queueId, gameMode, isCustom: false } },
  }
  return { draft, flow, self, available: [61, 103, 134], plan: { champions: [134, 103, 61], upgrade: false } }
}

function decide({ draft, flow, self, available, plan }) {
  return chooseBench(draft, flow, self, available, plan)
}

function expectSkip(input) {
  const result = decide(input)
  assert.deepEqual(Object.keys(result), ['skip'])
  assert.equal(typeof result.skip, 'string')
  assert.ok(result.skip.length)
  assert.doesNotMatch(result.skip, /synthetic-player|81762|93517|private-error/)
}

function expectMove(input, championId) {
  assert.deepEqual(decide(input), {
    move: { kind: 'bench', gameId: String(input.draft.gameId), cellId: 0, championId, previousId: 22 },
  })
}

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    Object.values(value).forEach(freeze)
  }
}

const pick = {
  actorCellId: 0, type: 'pick', championId: 22, completed: true, isInProgress: false, isAllyAction: true,
}

for (const [queueId, mode] of [[450, 'ARAM'], [2400, 'KIWI']]) {
  test(queueId + ' ' + mode + ' 按方案取交集，忽略席位顺序与优先标记，不改变输入', () => {
    const input = fixture(queueId, mode)
    input.draft.allowSubsetChampionPicks = true
    input.draft.actions = [[pick]]
    input.flow.gameData.playerChampionSelections = [{ puuid: input.self.puuid, championId: 22 }]
    const before = structuredClone(input)
    freeze(input)
    expectMove(input, 103)
    assert.deepEqual(input, before)
  })

  test(queueId + ' 只给出一种有效模式来源也可判断，拒绝交叉与缺失模式', () => {
    for (const location of ['queue', 'map']) {
      const input = fixture(queueId, mode)
      const { map, gameData: { queue } } = input.flow
      delete (location === 'queue' ? queue : map).gameMode
      expectMove(input, 103)
      const remaining = location === 'queue' ? map : queue
      remaining.gameMode = mode === 'ARAM' ? 'KIWI' : 'ARAM'
      expectSkip(input)
      delete remaining.gameMode
      expectSkip(input)
    }
  })
}

test('局号保留十进制文本精度，支持单一已核实的本人标识和空闲互换记录', () => {
  for (const field of ['puuid', 'summonerId']) {
    const input = fixture()
    delete input.draft.myTeam[1][field]
    input.draft.gameId = input.flow.gameData.gameId = '10000000000000000001'
    input.draft.trades[0].state = 'INVALID'
    expectMove(input, 103)
  }
})

test('默认保留已命中英雄，升级只在当前位置之前寻找可用交集', () => {
  for (const [champions, upgrade, available, target] of [
    [[134, 103, 61], false, [61, 134], 61],
    [[103, 22, 61], false, [103, 61], null],
    [[134, 103, 22, 61], true, [103, 61], 103],
    [[103, 22, 61], true, [61], null],
    [[22, 103], true, [22, 103], null],
    [[22], true, [22], null],
    [[134], false, [134], null],
    [[61], true, [103], null],
  ]) {
    const input = { ...fixture(), plan: { champions, upgrade }, available }
    if (target === null) expectSkip(input)
    else expectMove(input, target)
  }
})

const invalidFields = {
  draft: {
    queueId: [0, 420, 2400, '450'], gameId: [43, 0], gameMode: ['KIWI'],
    isCustomGame: [true], isSpectating: [true], skipChampionSelect: [true],
    benchEnabled: [false, 1], timer: [null, {}, ...['PLANNING', 'BAN_PICK', 'GAME_STARTING'].map(phase => ({ phase }))],
    localPlayerCellId: [-1, 1, 2], myTeam: [[], null], theirTeam: [[{ cellId: 0, championId: 0 }]],
    benchChampions: [[], [103], [{ championId: '103' }], [{ championId: 103 }, {}],
      [{ championId: 103 }, { championId: 103 }], [{ championId: 22 }, { championId: 103 }]],
    isPickIntenting: [true], ongoingChampionSwap: [{ state: 'SENT' }], ongoingTrade: [{ state: 'RECEIVED' }],
    bans: [{ myTeamBans: [103], theirTeamBans: [] }],
  },
  own: {
    championId: [0, -1, '22', 100001], championPickIntent: [103, 22, null],
    puuid: ['another', '', null], summonerId: [0, '55', null], accountId: [48],
    isSelf: [false], isSpectator: [true], isPickIntenting: [true],
  },
  other: { cellId: [0], puuid: ['synthetic-player'], summonerId: [81762],
    accountId: ['93517'], isSelf: [true], championId: [103] },
  flow: { phase: ['Lobby', 'InProgress', 'WatchInProgress'], isSpectating: [true] },
  gameData: {
    gameId: [0, '43'], isCustomGame: [true], gameType: ['CUSTOM_GAME'], queueId: [2400],
    playerChampionSelections: [[{ puuid: 'synthetic-player', championId: 61 }],
      Array(2).fill({ puuid: 'synthetic-player', championId: 22 })],
  },
  queue: { id: [2400, 0, '450'], gameMode: ['KIWI', '', 'aram'], isCustom: [true], mapId: [11] },
  map: { id: [11], gameMode: ['KIWI', 'CLASSIC'] },
  self: { puuid: ['', 'hidden', 'another'], summoner: ['0', null, 81762] },
  plan: { champions: [[], [103, 103], [103, '61']], upgrade: ['true', 1, null], extra: [true] },
}

function fields(input) {
  const { draft, flow, self, plan } = input
  return { draft, flow, self, plan, gameData: flow.gameData, queue: flow.gameData.queue,
    map: flow.map, own: draft.myTeam[1], other: draft.myTeam[0] }
}

for (const [section, cases] of Object.entries(invalidFields)) {
  test(section + ' 拒绝不可信或矛盾字段', () => {
    for (const [field, values] of Object.entries(cases)) {
      for (const value of values) {
        const input = fixture()
        fields(input)[section][field] = value
        expectSkip(input)
      }
    }
  })
}

test('必要信号缺失时拒绝', () => {
  for (const [section, keys] of Object.entries({
    draft: ['gameId', 'queueId', 'benchChampions', 'benchEnabled', 'actions', 'trades', 'timer',
      'localPlayerCellId', 'myTeam', 'isSpectating', 'isCustomGame'],
    flow: ['phase', 'gameData'], gameData: ['gameId', 'isCustomGame', 'queue'], queue: ['id'],
    own: ['championPickIntent', 'championId', 'cellId'], self: ['puuid'], plan: ['champions', 'upgrade'],
  })) {
    for (const key of keys) {
      const input = fixture()
      delete fields(input)[section][key]
      expectSkip(input)
    }
  }
  const input = fixture()
  delete input.draft.myTeam[1].puuid
  delete input.draft.myTeam[1].summonerId
  expectSkip(input)
})

test('拒绝活动或未知互换以及冲突的选人动作', () => {
  for (const key of ['trades', 'pickOrderSwaps', 'positionSwaps', 'swaps']) {
    for (const state of ['SENT', 'RECEIVED', 'PENDING', 'UNKNOWN', undefined]) {
      const input = fixture()
      input.draft[key] = [{ id: 0, cellId: 1, state }]
      expectSkip(input)
    }
  }
  for (const actions of [null, [{}], [[{}]], [[pick, pick]], ...[
    { completed: false }, { isInProgress: true }, { championId: 61 }, { isAllyAction: false },
    { type: 'swap' }, { isInProgress: undefined },
  ].map(patch => [[{ ...pick, ...patch }]])]) {
    const input = fixture()
    input.draft.actions = actions
    expectSkip(input)
  }
})

test('拒绝两端相同的非法局号、错误队列、畸形参数和非编号数组', () => {
  for (const gameId of [0, '0', '042', ' ', -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1'.repeat(21)]) {
    const input = fixture()
    input.draft.gameId = input.flow.gameData.gameId = gameId
    expectSkip(input)
  }
  for (const queue of [420, 490, 1700, 900, 0]) expectSkip(fixture(queue))
  for (const key of Object.keys(fixture())) {
    for (const value of [null, undefined, {}, true, '103', [], new Proxy({}, {})])
      expectSkip({ ...fixture(), [key]: value })
  }
  for (const value of [0, -1, 0.1, NaN, Infinity, '61', 100001, null, {}]) {
    expectSkip({ ...fixture(), available: [103, value] })
    expectSkip({ ...fixture(), plan: { champions: [103, value], upgrade: true } })
  }
  for (const available of [new Set([103]), [{ championId: 103 }], [103, 103], [103, , 61]])
    expectSkip({ ...fixture(), available })
  const revoked = Proxy.revocable({}, {})
  revoked.revoke()
  expectSkip({ ...fixture(), draft: revoked.proxy })
  const input = fixture()
  Object.defineProperty(input.draft, 'timer', { get() { throw new Error('private-error') } })
  expectSkip(input)
})
