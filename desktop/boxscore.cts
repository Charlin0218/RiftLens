// LCU result fields used by the post-game panels. No raw participants cross IPC.
type Row = Record<string, unknown>
const measures = [
  'goldSpent',
  'totalMinionsKilled',
  'neutralMinionsKilled',
  'neutralMinionsKilledTeamJungle',
  'neutralMinionsKilledEnemyJungle',
  'physicalDamageDealtToChampions',
  'magicDamageDealtToChampions',
  'trueDamageDealtToChampions',
  'totalDamageDealt',
  'physicalDamageDealt',
  'magicDamageDealt',
  'trueDamageDealt',
  'damageDealtToObjectives',
  'damageDealtToTurrets',
  'damageDealtToBuildings',
  'physicalDamageTaken',
  'magicalDamageTaken',
  'trueDamageTaken',
  'damageSelfMitigated',
  'totalHeal',
  'totalHealsOnTeammates',
  'totalDamageShieldedOnTeammates',
  'totalUnitsHealed',
  'timeCCingOthers',
  'totalTimeCrowdControlDealt',
  'turretKills',
  'inhibitorKills',
  'wardsPlaced',
  'wardsKilled',
  'visionWardsBoughtInGame',
  'largestCriticalStrike',
  'doubleKills',
  'tripleKills',
  'quadraKills',
  'pentaKills',
  'killingSprees',
  'largestKillingSpree',
  'largestMultiKill',
  'longestTimeSpentLiving',
] as const
export type Measure = (typeof measures)[number]
export type PlayerDetails = {
  participantId: number
  position: string | null
  firstBlood: boolean | null
  firstTower: boolean | null
  stats: Partial<Record<Measure, number>>
  primary: number | null
  secondary: number | null
  runes: { id: number | null; values: (number | null)[] }[]
  shards: (number | null)[]
}
function nonnegative(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}
function bool(value: unknown) {
  return typeof value === 'boolean' ? value : null
}
export function playerDetails(
  participantId: number,
  position: string | null,
  raw: Row,
): { detail?: PlayerDetails } {
  const stats: PlayerDetails['stats'] = {}
  for (const field of measures) {
    const value = nonnegative(raw[field])
    if (value !== null) stats[field] = value
  }
  if (
    stats.magicalDamageTaken === undefined &&
    nonnegative(raw.magicDamageTaken) !== null
  )
    stats.magicalDamageTaken = Number(raw.magicDamageTaken)
  return {
    detail: {
      participantId,
      position,
      stats,
      firstBlood: bool(raw.firstBloodKill),
      firstTower: bool(raw.firstTowerKill),
      primary: nonnegative(raw.perkPrimaryStyle) || null,
      secondary: nonnegative(raw.perkSubStyle) || null,
      runes: Array.from({ length: 6 }, (_, index) => {
        const field = 'perk' + index
        return {
          id: nonnegative(raw[field]) || null,
          values: [1, 2, 3].map((slot) =>
            nonnegative(raw[field + 'Var' + slot]),
          ),
        }
      }),
      shards: [0, 1, 2].map(
        (index) => nonnegative(raw['statPerk' + index]) || null,
      ),
    },
  }
}
export type Objectives = {
  towers: number | null
  inhibitors: number | null
  dragons: number | null
  barons: number | null
  heralds: number | null
  grubs: number | null
  bans: number[]
}
export function objectives(
  teams: Row[],
  sides: Set<number>,
): { objectives?: Record<number, Objectives> } {
  const result: Record<number, Objectives> = {}
  for (const teamId of sides) {
    const matched = teams.filter((row) => row.teamId === teamId)
    if (matched.length !== 1) continue
    const team = matched[0]
    const bans: number[] = []
    if (Array.isArray(team.bans)) {
      for (const ban of team.bans.slice(0, 10)) {
        const id = nonnegative(ban?.championId)
        if (id) bans.push(id)
      }
    }
    result[teamId] = {
      towers: nonnegative(team.towerKills),
      inhibitors: nonnegative(team.inhibitorKills),
      dragons: nonnegative(team.dragonKills),
      barons: nonnegative(team.baronKills),
      heralds: nonnegative(team.riftHeraldKills),
      grubs: nonnegative(team.hordeKills),
      bans,
    }
  }
  return Object.keys(result).length ? { objectives: result } : {}
}
