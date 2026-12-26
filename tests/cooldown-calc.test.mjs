import assert from 'node:assert/strict'
import test from 'node:test'

import {
  computeChampionAbilities,
  computeSpellCooldown,
  dynamicBaseSpellCooldown,
  itemAbilityHaste,
  itemSummonerHaste,
  matchEnemy,
  parseChampionCatalog,
  parseItemAbilityHaste,
  parseItemsCatalog,
  parseLiveEnemies,
  resolveLiveSpellId,
  ultimateRankForLevel,
} from '../desktop-build/cooldown-calc.cjs'
import { TimerMirror } from '../desktop-build/timer-mirror.cjs'
import { publicTeams } from '../desktop-build/players.cjs'
import { profile } from '../desktop-build/history.cjs'

test('召唤师技能急速公式：模式 + 明朗鞋/猩红明朗鞋 + 星界洞悉默认开启与关闭', () => {
  const noHaste = computeSpellCooldown(4, 300, 'CLASSIC', {
    gameTime: 120,
    level: 6,
    itemHaste: 0,
    hasInspiration: false,
  })
  assert.equal(noHaste.seconds, 300)
  assert.equal(noHaste.secondsNoInsight, undefined)

  const ionian = itemSummonerHaste([1001, 3158, 3070])
  assert.deepEqual(ionian, { haste: 10, itemId: 3158 })

  const upgraded = itemSummonerHaste([3158, 3171])
  assert.deepEqual(upgraded, { haste: 20, itemId: 3171 })

  const withBoth = computeSpellCooldown(4, 300, 'CLASSIC', {
    gameTime: 900,
    level: 11,
    itemHaste: ionian.haste,
    hasInspiration: true,
  })
  assert.equal(withBoth.seconds, 30000 / 128)
  assert.equal(withBoth.secondsNoInsight, 30000 / 110)

  const aramWithInsight = computeSpellCooldown(4, 300, 'ARAM', {
    gameTime: 300,
    level: 9,
    itemHaste: 10,
    hasInspiration: true,
  })
  assert.equal(aramWithInsight.seconds, 30000 / 198)
  assert.equal(aramWithInsight.secondsNoInsight, 30000 / 180)
})

test('传送动态基础冷却：10 分钟前 360s，10 分钟后随等级 330s 降至 240s', () => {
  assert.equal(dynamicBaseSpellCooldown(12, 360, 'CLASSIC', 599, 9), 360)
  assert.equal(dynamicBaseSpellCooldown(12, 360, 'CLASSIC', 600, 9), 330)
  assert.equal(dynamicBaseSpellCooldown(12, 360, 'CLASSIC', 600, 10), 320)
  assert.equal(dynamicBaseSpellCooldown(12, 360, 'CLASSIC', 900, 14), 280)
  assert.equal(dynamicBaseSpellCooldown(12, 360, 'CLASSIC', 1800, 18), 240)
  assert.equal(dynamicBaseSpellCooldown(12, 360, 'URF', 900, 18), 360)
})

test('装备技能急速解析：区分技能急速与召唤师技能急速，兼容中英文', () => {
  assert.equal(
    parseItemAbilityHaste({
      id: 3158,
      description:
        '<mainText><stats><attention>10</attention>技能急速<br><attention>45</attention>移动速度</stats><br>获得<attention>10</attention>召唤师技能急速</mainText>',
    }),
    10,
  )
  assert.equal(
    parseItemAbilityHaste({
      id: 3071,
      description:
        '<stats><attention>20</attention> Ability Haste<br><attention>40</attention> Attack Damage</stats>',
    }),
    20,
  )
  assert.equal(
    parseItemAbilityHaste({
      id: 9999,
      description: '仅提供<attention>15</attention>召唤师技能急速',
    }),
    0,
  )
  const catalog = parseItemsCatalog([
    { id: 3158, abilityHaste: 10 },
    { id: 3071, stats: { abilityHaste: 20 } },
    { id: 1001, description: '<stats><attention>25</attention>移动速度</stats>' },
  ])
  assert.equal(itemAbilityHaste([3158, 3071, 1001], catalog), 30)
})

test('英雄大招与 Q/W/E 冷却计算：按等级分档与装备技能急速折算', () => {
  assert.equal(ultimateRankForLevel(5, 3), 0)
  assert.equal(ultimateRankForLevel(6, 3), 1)
  assert.equal(ultimateRankForLevel(11, 3), 2)
  assert.equal(ultimateRankForLevel(16, 3), 3)
  assert.equal(ultimateRankForLevel(16, 1), 1)

  const ahri = parseChampionCatalog({
    id: 103,
    alias: 'Ahri',
    name: '九尾妖狐',
    spells: [
      { spellKey: 'q', name: '欺诈宝珠', cooldownCoefficients: [7, 7, 7, 7, 7, 7] },
      { spellKey: 'w', name: '妖异狐火', cooldownCoefficients: [9, 8, 7, 6, 5, 5] },
      { spellKey: 'e', name: '魅惑妖术', cooldownCoefficients: [12, 12, 12, 12, 12, 12] },
      { spellKey: 'r', name: '灵魄突袭', cooldownCoefficients: [130, 115, 100, 100] },
    ],
  })
  assert.ok(ahri)
  const pre6 = computeChampionAbilities(ahri, 5, 25)
  assert.equal(pre6.ultimate?.rank, 0)
  assert.equal(pre6.ultimate?.seconds, null)
  assert.equal(pre6.abilities.length, 3)
  assert.equal(pre6.abilities[1].effective[0], 900 / 125)
  assert.equal(pre6.abilities[1].effective[4], 500 / 125)

  const lv11 = computeChampionAbilities(ahri, 11, 25)
  assert.equal(lv11.ultimate?.rank, 2)
  assert.equal(lv11.ultimate?.seconds, 11500 / 125)
})

test('本机 playerlist 解析与匹配：识别启迪系、启封秘籍、装备与同名英雄防误猜', () => {
  assert.equal(
    resolveLiveSpellId({
      rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerFlash_DisplayName',
    }),
    4,
  )
  assert.equal(resolveLiveSpellId({ displayName: '传送' }), 12)

  const enemies = parseLiveEnemies(
    [
      { riotId: 'Self#HN10', team: 'ORDER' },
      {
        riotId: 'EnemyA#HN10',
        team: 'CHAOS',
        championName: '九尾妖狐',
        rawChampionName: 'game_character_displayname_Ahri',
        level: 11,
        items: [{ itemID: 3158 }, { itemID: 3071 }],
        runes: {
          keystone: { id: 8360 },
          primaryRuneTree: { id: 8300 },
          secondaryRuneTree: { id: 8200 },
        },
        summonerSpells: {
          summonerSpellOne: {
            rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerFlash_DisplayName',
          },
          summonerSpellTwo: {
            rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerDot_DisplayName',
          },
        },
      },
    ],
    'Self#HN10',
  )
  assert.equal(enemies.length, 1)
  assert.equal(enemies[0].hasInspiration, true)
  assert.equal(enemies[0].hasSpellbook, true)
  assert.deepEqual(enemies[0].liveSpellIds, [4, 14])
  assert.deepEqual(enemies[0].itemIds, [3158, 3071])

  const spec = {
    103: { id: 103, alias: 'Ahri', name: '九尾妖狐', spells: [] },
  }
  assert.ok(
    matchEnemy({ identity: null, championId: 103, position: 2 }, enemies, spec),
  )
  assert.equal(
    matchEnemy(
      { identity: 'EnemyA#HN10', championId: 157, position: 2 },
      [{ ...enemies[0], championId: 103 }],
      spec,
    ),
    null,
  )
  // Duplicate champion with no identity match -> do not guess
  assert.equal(
    matchEnemy(
      { identity: null, championId: 103, position: 2 },
      [enemies[0], { ...enemies[0], identity: 'EnemyB#HN10' }],
      spec,
    ),
    null,
  )
})

test('TimerMirror 局内买鞋/升级/切换秘籍技能实时更新冷却且不递增 round', async () => {
  const mirror = new TimerMirror(() => {})
  const owner = { puuid: 'sample-self', gameName: 'Self', tagLine: 'HN10' }
  const enemy = {
    selectedPosition: 'MIDDLE',
    puuid: 'other-mid',
    championId: 103,
    gameName: 'EnemyMid',
    tagLine: 'HN10',
  }
  const game = {
    gameId: 9500,
    queue: { id: 420, gameMode: 'CLASSIC' },
    teamOne: [enemy],
    teamTwo: [owner],
    playerChampionSelections: [{ ...enemy, spell1Id: 4, spell2Id: 12 }],
  }
  const room = publicTeams(
    { phase: 'InProgress', gameData: game },
    null,
    profile(owner),
    (row) => 'key-' + row.puuid,
    'HN10',
  )
  const spellCatalog = [
    { id: 4, cooldown: 300 },
    { id: 12, cooldown: 360 },
    { id: 14, cooldown: 180 },
  ]
  const abilityCatalog = {
    items: { 3158: 10, 3071: 20 },
    champions: {
      103: parseChampionCatalog({
        id: 103,
        alias: 'Ahri',
        name: '九尾妖狐',
        spells: [
          { spellKey: 'q', name: '欺诈宝珠', cooldownCoefficients: [7, 7, 7, 7, 7] },
          { spellKey: 'w', name: '妖异狐火', cooldownCoefficients: [9, 8, 7, 6, 5] },
          { spellKey: 'e', name: '魅惑妖术', cooldownCoefficients: [12, 12, 12, 12, 12] },
          { spellKey: 'r', name: '灵魄突袭', cooldownCoefficients: [130, 115, 100] },
        ],
      }),
    },
  }
  mirror.roster(
    room,
    game,
    owner,
    spellCatalog,
    (key) => key.slice(4),
    'HN10',
    abilityCatalog,
  )
  const initial = mirror.snapshot(false)
  const baseRound = initial.round
  assert.equal(initial.players[0].spells[0].seconds, 300)
  assert.equal(initial.players[0].spells[1].seconds, 360)

  // Tick 1: Lv 5, no boots, Inspiration tree (Cosmic Insight defaults ON)
  await mirror.tick(async () => ({
    activePlayer: { riotId: 'Self#HN10' },
    gameData: { gameId: 9500, gameTime: 300, gameMode: 'CLASSIC' },
    allPlayers: [
      { riotId: 'Self#HN10', team: 'ORDER', isDead: false, respawnTimer: 0 },
      {
        riotId: 'EnemyMid#HN10',
        team: 'CHAOS',
        level: 5,
        items: [],
        runes: {
          keystone: { id: 8360 },
          primaryRuneTree: { id: 8300 },
          secondaryRuneTree: { id: 8200 },
        },
        summonerSpells: {
          summonerSpellOne: { rawDisplayName: 'SummonerFlash' },
          summonerSpellTwo: { rawDisplayName: 'SummonerTeleport' },
        },
      },
    ],
    events: { Events: [] },
  }))
  const snap1 = mirror.snapshot(false)
  assert.equal(snap1.round, baseRound, 'live tick must not increment round')
  assert.equal(snap1.players[0].hasInspiration, true)
  assert.equal(snap1.players[0].spells[0].seconds, 30000 / 118)
  assert.equal(snap1.players[0].spells[0].secondsNoInsight, 300)
  assert.equal(snap1.players[0].ultimate.rank, 0)
  assert.equal(snap1.players[0].ultimate.seconds, null)

  // Tick 2: Lv 11 after 10:00, buys Ionian Boots (3158) + Black Cleaver (3071), Spellbook swaps TP -> Ignite
  await mirror.tick(async () => ({
    activePlayer: { riotId: 'Self#HN10' },
    gameData: { gameId: 9500, gameTime: 780, gameMode: 'CLASSIC' },
    allPlayers: [
      { riotId: 'Self#HN10', team: 'ORDER', isDead: false, respawnTimer: 0 },
      {
        riotId: 'EnemyMid#HN10',
        team: 'CHAOS',
        level: 11,
        items: [{ itemID: 3158 }, { itemID: 3071 }],
        runes: {
          keystone: { id: 8360 },
          primaryRuneTree: { id: 8300 },
          secondaryRuneTree: { id: 8200 },
        },
        summonerSpells: {
          summonerSpellOne: { rawDisplayName: 'SummonerFlash' },
          summonerSpellTwo: { rawDisplayName: 'SummonerDot' },
        },
      },
    ],
    events: { Events: [] },
  }))
  const snap2 = mirror.snapshot(false)
  assert.equal(snap2.round, baseRound, 'buying boots / leveling must not reset running timers')
  assert.equal(snap2.players[0].itemSummonerHaste, 10)
  assert.equal(snap2.players[0].spells[0].seconds, 30000 / 128)
  assert.equal(snap2.players[0].spells[1].id, 14)
  assert.equal(snap2.players[0].spells[1].seconds, 18000 / 128)
  assert.equal(snap2.players[0].abilityHaste, 30)
  assert.equal(snap2.players[0].ultimate.rank, 2)
  assert.equal(snap2.players[0].ultimate.seconds, 11500 / 130)
  assert.doesNotMatch(
    JSON.stringify(snap2),
    /puuid|key-|EnemyMid|Self|9500|HN10/,
  )

  // Re-polling roster with same enemy composition keeps live enrichment & round
  mirror.roster(
    room,
    game,
    owner,
    spellCatalog,
    (key) => key.slice(4),
    'HN10',
    abilityCatalog,
  )
  const snap3 = mirror.snapshot(false)
  assert.equal(snap3.round, baseRound)
  assert.equal(snap3.players[0].itemSummonerHaste, 10)
  assert.equal(snap3.players[0].ultimate.rank, 2)
})

function enemyFixture(overrides = {}) {
  return {
    identity: null,
    championId: 86,
    championName: null,
    rawChampionName: null,
    position: null,
    level: 9,
    itemIds: [],
    hasInspiration: false,
    hasSpellbook: false,
    liveSpellIds: [null, null],
    ...overrides,
  }
}

test('敌方身份明确冲突时不按英雄回退匹配，缺身份时仍可唯一按英雄匹配', () => {
  const slot = { identity: 'Alice#CN1', championId: 86, position: 0 }
  // Both sides identified, identities differ -> never borrow Bob's live data.
  assert.equal(
    matchEnemy(slot, [enemyFixture({ identity: 'Bob#CN1' })], {}),
    null,
  )
  // Conflicting identified enemy plus an unidentified same-champion enemy:
  // only the unidentified one is eligible.
  const anonymous = enemyFixture({ level: 3 })
  assert.equal(
    matchEnemy(
      slot,
      [enemyFixture({ identity: 'Bob#CN1' }), anonymous],
      {},
    ),
    anonymous,
  )
  // Enemy without identity -> unique champion match still allowed.
  assert.equal(matchEnemy(slot, [anonymous], {}), anonymous)
  // Slot without identity -> unique champion match still allowed.
  const bob = enemyFixture({ identity: 'Bob#CN1' })
  assert.equal(
    matchEnemy({ identity: null, championId: 86, position: 0 }, [bob], {}),
    bob,
  )
  // Exact identity match still wins.
  const alice = enemyFixture({ identity: 'Alice#CN1' })
  assert.equal(matchEnemy(slot, [bob, alice], {}), alice)
})

function mirrorGame(gameId) {
  const owner = { puuid: 'sample-self', gameName: 'Self', tagLine: 'HN10' }
  const enemy = {
    selectedPosition: 'MIDDLE',
    puuid: 'other-mid',
    championId: 103,
    gameName: 'EnemyMid',
    tagLine: 'HN10',
  }
  const game = {
    gameId,
    queue: { id: 420, gameMode: 'CLASSIC' },
    teamOne: [enemy],
    teamTwo: [owner],
    playerChampionSelections: [{ ...enemy, spell1Id: 4, spell2Id: 12 }],
  }
  const room = publicTeams(
    { phase: 'InProgress', gameData: game },
    null,
    profile(owner),
    (row) => 'key-' + row.puuid,
    'HN10',
  )
  return { owner, game, room }
}

const regressionSpells = [
  { id: 4, cooldown: 300 },
  { id: 12, cooldown: 360 },
]
const regressionAbilities = {
  items: { 3158: 0, 3071: 20 },
  champions: {
    103: parseChampionCatalog({
      id: 103,
      alias: 'Ahri',
      name: '九尾妖狐',
      spells: [
        { spellKey: 'q', name: '欺诈宝珠', cooldownCoefficients: [7, 7, 7, 7, 7] },
        { spellKey: 'r', name: '灵魄突袭', cooldownCoefficients: [130, 115, 100] },
      ],
    }),
  },
}

test('相同敌方与英雄进入下一局时不继承上局等级与装备急速', async () => {
  const mirror = new TimerMirror(() => {})
  const first = mirrorGame(9600)
  const project = (current, abilities = regressionAbilities) =>
    mirror.roster(
      current.room,
      current.game,
      current.owner,
      regressionSpells,
      (key) => key.slice(4),
      'HN10',
      abilities,
    )
  project(first)
  await mirror.tick(async () => ({
    activePlayer: { riotId: 'Self#HN10', team: 'ORDER' },
    gameData: { gameId: 9600, gameTime: 900, gameMode: 'CLASSIC' },
    allPlayers: [
      { riotId: 'Self#HN10', team: 'ORDER', isDead: false, respawnTimer: 0 },
      {
        riotId: 'EnemyMid#HN10',
        team: 'CHAOS',
        level: 11,
        items: [{ itemID: 3158 }, { itemID: 3071 }],
        summonerSpells: {
          summonerSpellOne: { rawDisplayName: 'SummonerFlash' },
          summonerSpellTwo: { rawDisplayName: 'SummonerTeleport' },
        },
      },
    ],
    events: { Events: [] },
  }))
  const before = mirror.snapshot(false)
  assert.equal(before.players[0].level, 11)
  assert.equal(before.players[0].abilityHaste, 20)
  assert.equal(before.players[0].itemSummonerHaste, 10)

  // Same-game re-poll keeps the live enrichment.
  project(first)
  assert.equal(mirror.snapshot(false).players[0].level, 11)

  const second = mirrorGame(9601)
  project(second)
  const after = mirror.snapshot(false)
  assert.ok(after.round > before.round)
  assert.equal(after.players.length, 1)
  assert.equal(after.players[0].level, null)
  assert.equal(after.players[0].abilityHaste, 0)
  assert.equal(after.players[0].itemSummonerHaste, 0)
  assert.equal(after.players[0].summonerHasteItem, null)
  assert.equal(after.players[0].spells[0].seconds, 300)
  // A later same-game poll must not resurrect the old game's live data.
  project(second)
  assert.equal(mirror.snapshot(false).players[0].level, null)
  assert.equal(mirror.snapshot(false).players[0].abilityHaste, 0)
})

test('装备与英雄目录首次读取失败后，下一次轮询会重试并恢复急速', async () => {
  const mirror = new TimerMirror(() => {})
  const current = mirrorGame(9700)
  let itemsCalls = 0
  let championCalls = 0
  const read = async (path) => {
    if (path === '/lol-game-data/assets/v1/items.json') {
      itemsCalls++
      if (itemsCalls === 1) throw new Error('transient items failure')
      return [{ id: 3071, abilityHaste: 20 }]
    }
    if (path === '/lol-game-data/assets/v1/champions/103.json') {
      championCalls++
      if (championCalls === 1) throw new Error('transient champion failure')
      return {
        id: 103,
        alias: 'Ahri',
        name: '九尾妖狐',
        spells: [
          { spellKey: 'q', name: '欺诈宝珠', cooldownCoefficients: [7, 7, 7, 7, 7] },
          { spellKey: 'r', name: '灵魄突袭', cooldownCoefficients: [130, 115, 100] },
        ],
      }
    }
    throw new Error('意外读取 ' + path)
  }
  const poll = async () => {
    const abilities = await mirror.abilityCatalog(read, '9700', [103])
    mirror.roster(
      current.room,
      current.game,
      current.owner,
      regressionSpells,
      (key) => key.slice(4),
      'HN10',
      abilities,
    )
  }
  const liveTick = () =>
    mirror.tick(async () => ({
      activePlayer: { riotId: 'Self#HN10', team: 'ORDER' },
      gameData: { gameId: 9700, gameTime: 600, gameMode: 'CLASSIC' },
      allPlayers: [
        { riotId: 'Self#HN10', team: 'ORDER', isDead: false, respawnTimer: 0 },
        {
          riotId: 'EnemyMid#HN10',
          team: 'CHAOS',
          level: 11,
          items: [{ itemID: 3071 }],
        },
      ],
      events: { Events: [] },
    }))

  await poll()
  await liveTick()
  assert.equal(itemsCalls, 1)
  assert.equal(championCalls, 1)
  const failed = mirror.snapshot(false)
  assert.equal(failed.players[0].abilityHaste, 0)
  assert.equal(failed.players[0].ultimate, null)

  await poll()
  await liveTick()
  assert.equal(itemsCalls, 2, 'items catalog retried after failure')
  assert.equal(championCalls, 2, 'champion catalog retried after failure')
  const recovered = mirror.snapshot(false)
  assert.equal(recovered.players[0].abilityHaste, 20)
  assert.ok(recovered.players[0].ultimate)
  assert.equal(recovered.players[0].ultimate.rank, 2)

  // Successful reads are cached for the rest of the game.
  await poll()
  assert.equal(itemsCalls, 2)
  assert.equal(championCalls, 2)
})
