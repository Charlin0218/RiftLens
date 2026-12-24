import type { Measure } from '../desktop/boxscore.cts'
import { fraction, type BoardSummary, type Member } from './teamStats.ts'

const basic = {
  damage: '对英雄总伤害',
  damageTaken: '承受伤害',
  gold: '获得金币',
  cs: '总补刀',
  vision: '视野得分',
  kills: '击杀',
  deaths: '死亡',
  assists: '助攻',
  level: '英雄等级',
}
const extra: Record<Measure, string> = {
  physicalDamageDealtToChampions: '对英雄物理伤害',
  magicDamageDealtToChampions: '对英雄魔法伤害',
  trueDamageDealtToChampions: '对英雄真实伤害',
  totalDamageDealt: '造成总伤害',
  physicalDamageDealt: '物理伤害',
  magicDamageDealt: '魔法伤害',
  trueDamageDealt: '真实伤害',
  damageDealtToObjectives: '对战略点伤害',
  damageDealtToTurrets: '对防御塔伤害',
  damageDealtToBuildings: '对建筑伤害',
  physicalDamageTaken: '承受物理伤害',
  magicalDamageTaken: '承受魔法伤害',
  trueDamageTaken: '承受真实伤害',
  damageSelfMitigated: '自我减免伤害',
  totalHeal: '总治疗量',
  totalHealsOnTeammates: '治疗队友',
  totalDamageShieldedOnTeammates: '为队友抵挡伤害',
  totalUnitsHealed: '治疗单位数',
  goldSpent: '消耗金币',
  totalMinionsKilled: '击杀小兵',
  neutralMinionsKilled: '击杀野怪',
  neutralMinionsKilledTeamJungle: '己方野怪',
  neutralMinionsKilledEnemyJungle: '敌方野怪',
  turretKills: '摧毁防御塔',
  inhibitorKills: '摧毁水晶',
  timeCCingOthers: '控制英雄时长（秒）',
  totalTimeCrowdControlDealt: '总控制时长（秒）',
  wardsPlaced: '放置守卫',
  wardsKilled: '摧毁守卫',
  visionWardsBoughtInGame: '购买控制守卫',
  largestCriticalStrike: '最高暴击',
  doubleKills: '双杀',
  tripleKills: '三杀',
  quadraKills: '四杀',
  pentaKills: '五杀',
  killingSprees: '连杀次数',
  largestKillingSpree: '最高连杀',
  largestMultiKill: '最高多杀',
  longestTimeSpentLiving: '最长存活（秒）',
}
export const labels = { ...basic, ...extra }
export type Metric = keyof typeof labels
export const categories: Record<string, Metric[]> = {
  对英雄伤害: [
    'damage',
    'physicalDamageDealtToChampions',
    'magicDamageDealtToChampions',
    'trueDamageDealtToChampions',
  ],
  伤害与推塔: [
    'totalDamageDealt',
    'physicalDamageDealt',
    'magicDamageDealt',
    'trueDamageDealt',
    'damageDealtToObjectives',
    'damageDealtToTurrets',
    'damageDealtToBuildings',
    'turretKills',
    'inhibitorKills',
  ],
  防御与治疗: [
    'damageTaken',
    'physicalDamageTaken',
    'magicalDamageTaken',
    'trueDamageTaken',
    'damageSelfMitigated',
    'totalHeal',
    'totalHealsOnTeammates',
    'totalDamageShieldedOnTeammates',
    'totalUnitsHealed',
  ],
  经济与发育: [
    'gold',
    'goldSpent',
    'cs',
    'totalMinionsKilled',
    'neutralMinionsKilled',
    'neutralMinionsKilledTeamJungle',
    'neutralMinionsKilledEnemyJungle',
    'level',
  ],
  视野与控制: [
    'vision',
    'wardsPlaced',
    'wardsKilled',
    'visionWardsBoughtInGame',
    'timeCCingOthers',
    'totalTimeCrowdControlDealt',
  ],
  战斗: [
    'kills',
    'deaths',
    'assists',
    'doubleKills',
    'tripleKills',
    'quadraKills',
    'pentaKills',
    'killingSprees',
    'largestKillingSpree',
    'largestMultiKill',
    'largestCriticalStrike',
    'longestTimeSpentLiving',
  ],
}
const nonAdditive = new Set<Metric>([
  'level',
  'largestCriticalStrike',
  'largestMultiKill',
  'largestKillingSpree',
  'longestTimeSpentLiving',
])
export function supportsRates(metric: Metric) {
  return !nonAdditive.has(metric)
}
export function measured(member: Member, metric: Metric) {
  return Object.hasOwn(basic, metric)
    ? member[metric as keyof typeof basic]
    : (member.detail?.stats[metric as Measure] ?? null)
}
export function availableMetrics(board: BoardSummary) {
  const players = board.groups.flatMap((group) => group.players)
  return Object.entries(categories)
    .map(([title, fields]) => ({
      title,
      fields: fields.filter((field) =>
        players.some((player) => measured(player, field) != null),
      ),
    }))
    .filter((group) => group.fields.length > 0)
}
export function compareMetric(
  board: BoardSummary,
  metric: Metric,
  perMinute: number | null,
  sorted: boolean,
) {
  let peak = 0
  const teams = board.groups.map((group) => {
    const points = group.players.map((player) => {
      const raw = measured(player, metric)
      const value =
        raw != null && perMinute && supportsRates(metric)
          ? (raw * 60) / perMinute
          : raw
      if (value != null) peak = Math.max(peak, value)
      return { player, value }
    })
    if (sorted)
      points.sort((left, right) => (right.value ?? -1) - (left.value ?? -1))
    const total =
      board.isStandard &&
      supportsRates(metric) &&
      points.every((point) => point.value != null)
        ? points.reduce((sum, point) => sum + point.value!, 0)
        : null
    return {
      group,
      total,
      points: points.map((point) => ({
        ...point,
        share: fraction(point.value, total),
      })),
    }
  })
  return { teams, peak }
}
