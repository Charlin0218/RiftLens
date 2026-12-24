import type { Board } from '../desktop/lobby.cts'
import type { Loadout, Match } from './review.ts'
import { paths, statRows } from './runePage.ts'

type Member = Board['members'][number]

// Local examples only. Real snapshots never use these fallback builds.
function sampleLoadout(championId: number): Loadout {
  const build = (
    items: number[],
    spell2Id: number,
    keystoneId: number,
    secondaryStyleId: number,
  ) => ({ items, spell1Id: 4, spell2Id, keystoneId, secondaryStyleId })
  if ([117, 16, 99].includes(championId))
    return build([3869, 3111, 3504, 6617, 3107, 0, 3364], 3, 8214, 8400)
  if ([89, 201, 412, 497].includes(championId))
    return build([3869, 3111, 3109, 3190, 3075, 0, 3364], 14, 8439, 8300)
  if ([254, 234, 64, 121, 5, 11, 76].includes(championId))
    return build([3078, 3111, 3071, 3053, 6333, 3065, 3364], 11, 8010, 8300)
  if ([103, 134, 61, 7, 84].includes(championId))
    return build([3118, 3020, 4645, 3089, 3157, 3135, 3363], 14, 8112, 8200)
  if (championId === 157)
    return build([3153, 3006, 6673, 3031, 6333, 3072, 3340], 14, 8008, 8400)
  if (championId === 81)
    return build([3078, 3042, 3111, 3161, 3072, 3036, 3363], 21, 8005, 8300)
  if ([222, 145, 498, 236, 51, 202, 67].includes(championId))
    return build([3006, 6672, 3031, 3046, 3036, 3072, 3363], 21, 8008, 8300)
  return build([3071, 3047, 3053, 3161, 6333, 3065, 3340], 12, 8010, 8400)
}

function distribute(total: number, weights: number[]) {
  const sum = weights.reduce((left, right) => left + right, 0)
  let remainder = total
  return weights.map((weight, index) => {
    const value =
      index === weights.length - 1
        ? remainder
        : Math.floor((total * weight) / sum)
    remainder -= value
    return value
  })
}

function exampleDetail(
  player: Member,
  index: number,
): NonNullable<Member['detail']> {
  const key = player.loadout!.keystoneId!
  const primary = paths.find((path) => path.rows[0].includes(key))!
  const secondary = paths.find(
    (path) => path.id === player.loadout!.secondaryStyleId,
  )!
  const extras = [...primary.rows.slice(1), ...secondary.rows.slice(1, 3)]
  const slots = [key, ...extras.map((row) => row[index % row.length])]
  const damage = player.damage ?? 0
  const physical = Math.floor(damage * (index % 2 ? 0.76 : 0.18))
  const magic = Math.floor((damage - physical) * 0.92)
  const taken = player.damageTaken ?? 0
  const wards = 4 + index
  const jungle = index % 5 === 1 ? Math.round((player.cs ?? 0) * 0.88) : index
  return {
    participantId: index + 1,
    position: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'][index % 5],
    firstBlood: index === 2,
    firstTower: index === 3,
    primary: primary.id,
    secondary: secondary.id,
    runes: slots.map((id, slot) => ({
      id,
      values: [
        slot ? 3 + index : Math.floor(damage * 0.073),
        slot ? 21 : 89,
        0,
      ],
    })),
    shards: statRows.map((row) => row[index % row.length]),
    stats: {
      physicalDamageDealtToChampions: physical,
      magicDamageDealtToChampions: magic,
      trueDamageDealtToChampions: damage - physical - magic,
      totalDamageDealt: damage * 5,
      damageDealtToObjectives: 3770 + index * 445,
      damageDealtToTurrets: 3420 - index * 256,
      physicalDamageTaken: Math.floor(taken * 0.48),
      magicalDamageTaken: Math.floor(taken * 0.47),
      trueDamageTaken:
        taken - Math.floor(taken * 0.48) - Math.floor(taken * 0.47),
      totalHeal: 2410 + index * 260,
      damageSelfMitigated: Math.round(taken * 0.56),
      goldSpent: (player.gold ?? 0) - 178,
      totalMinionsKilled: (player.cs ?? 0) - jungle,
      neutralMinionsKilled: jungle,
      wardsPlaced: wards,
      wardsKilled: index,
      visionWardsBoughtInGame: index % 4,
      timeCCingOthers: 9 + index * 3,
      doubleKills: Math.floor((player.kills ?? 0) / 5),
      tripleKills: Math.floor((player.kills ?? 0) / 11),
    },
  }
}

export function demoBoard(match: Match): Board {
  const seed = Number(match.gameId) % 3
  const ownKills = Math.round(
    (match.kills + match.assists) / (match.killParticipation || 1),
  )
  const enemyKills = ownKills + (match.win ? -6 : 5)
  const allies = distribute(ownKills - match.kills, [5, 6, 8, 1])
  const kills = [...allies, ...distribute(enemyKills, [5, 4, 7, 6, 1])]
  const deaths = [
    ...distribute(enemyKills - match.deaths, [4, 5, 3, 2]),
    ...distribute(ownKills, [5, 5, 3, 6, 4]),
  ]
  const roster = [
    [86, 254, 145, 89, 122, 121, 84, 51, 117],
    [58, 234, 498, 497, 24, 5, 134, 202, 99],
    [114, 76, 236, 201, 54, 11, 7, 67, 16],
  ][seed]
  if (match.position === 'JUNGLE') roster[1] = 61
  if (match.position === 'BOTTOM') roster[2] = 61
  const names = [
    '听风过峡谷',
    '蓝区漫游者',
    '月下弦',
    '星河入梦',
    '雾里看花',
    '逆流而上',
    '零点以后',
    '长街落雨',
    '小熊软糖',
  ]
  const members: Member[] = roster.map((championId, index) => ({
    championId,
    team: index < 4 ? 100 : 200,
    placement: null,
    isSelf: false,
    playerKey: 'demo-' + index,
    name: names[index],
    level: 13 + ((index + seed) % 5),
    kills: kills[index],
    deaths: deaths[index],
    assists: Math.min(
      (index < 4 ? ownKills : enemyKills) - kills[index],
      4 + (((index + seed) * 7) % 14),
    ),
    cs: [198, 159, 231, 32, 186, 172, 208, 218, 27][index] + seed * 3,
    gold: 8450 + kills[index] * 587 + index * 67,
    vision: 14 + index * 3 + seed,
    damageTaken: 9480 + deaths[index] * 1830 + index * 431,
    loadout: sampleLoadout(championId),
    damage: 6720 + kills[index] * 2140 + index * 317,
  }))
  members.splice(
    match.position === 'JUNGLE' ? 1 : match.position === 'BOTTOM' ? 3 : 2,
    0,
    {
      team: 100,
      placement: null,
      isSelf: true,
      playerKey: 'demo-self',
      name: '峡谷旅人',
      championId: match.championId,
      level: match.level ?? null,
      kills: match.kills,
      deaths: match.deaths,
      assists: match.assists,
      cs: match.cs ?? null,
      gold: match.goldEarned ?? null,
      vision: match.visionScore ?? null,
      damage: match.damageDealt ?? null,
      damageTaken: match.damageTaken ?? null,
      loadout: sampleLoadout(match.championId),
    },
  )
  for (const [index, player] of members.entries())
    player.detail = exampleDetail(player, index)
  const leading = {
    towers: 9,
    inhibitors: 2,
    dragons: 3,
    barons: 1,
    heralds: 1,
    grubs: 3,
  }
  const trailing = {
    towers: 4,
    inhibitors: 0,
    dragons: 1,
    barons: 0,
    heralds: 0,
    grubs: 0,
  }
  return {
    gameId: String(match.gameId),
    creation: match.creation,
    arena: false,
    hasVerifiedRoster: true,
    members,
    objectives: {
      100: {
        ...(match.win ? leading : trailing),
        bans: [238, 54, 350, 114, 84],
      },
      200: { ...(match.win ? trailing : leading), bans: [53, 23, 30, 35, 55] },
    },
  }
}
