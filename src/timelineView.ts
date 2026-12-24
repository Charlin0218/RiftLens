import type {
  MatchTimeline,
  TimelineEvent,
  TimelineFrame,
} from '../desktop/timeline.cts'
import type { BoardSummary } from './teamStats.ts'

export const seriesNames = {
  totalGold: '经济',
  cs: '补刀',
  xp: '经验',
  currentGold: '持有金币',
  level: '等级',
}
export type SeriesKey = keyof typeof seriesNames
export type Track = { kind: 'team' | 'player'; id: number }
export const eventLabels = {
  CHAMPION_KILL: '英雄击杀',
  BUILDING_KILL: '建筑',
  ELITE_MONSTER_KILL: '野怪',
  TURRET_PLATE_DESTROYED: '镀层',
}
const objects: Record<string, string> = {
  FIRE_DRAGON: '炼狱亚龙',
  AIR_DRAGON: '云霄亚龙',
  EARTH_DRAGON: '山脉亚龙',
  WATER_DRAGON: '海洋亚龙',
  HEXTECH_DRAGON: '海克斯科技亚龙',
  CHEMTECH_DRAGON: '炼金科技亚龙',
  ELDER_DRAGON: '远古巨龙',
  DRAGON: '小龙',
  HORDE: '虚空巢虫',
  RIFTHERALD: '峡谷先锋',
  BARON_NASHOR: '纳什男爵',
  ATAKHAN: '厄塔汗',
  INNER_TURRET: '二塔',
  OUTER_TURRET: '外塔',
  BASE_TURRET: '高地塔',
  NEXUS_TURRET: '门牙塔',
  TOWER_BUILDING: '防御塔',
  INHIBITOR_BUILDING: '水晶',
  TOP_LANE: '上路',
  MID_LANE: '中路',
  BOT_LANE: '下路',
}
export function clockText(ms: number) {
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0')
  )
}
export function eventName(event: TimelineEvent) {
  if (event.type === 'CHAMPION_KILL')
    return event.killerId === 0
      ? '处决'
      : event.killerId === event.victimId && event.victimId
        ? '阵亡'
        : '击杀'
  if (event.type === 'ELITE_MONSTER_KILL')
    return (
      objects[event.monsterSubType ?? ''] ??
      objects[event.monsterType ?? ''] ??
      '大型野怪'
    )
  const building =
    event.type === 'TURRET_PLATE_DESTROYED'
      ? '镀层'
      : (objects[event.towerType ?? ''] ??
        objects[event.buildingType ?? ''] ??
        '建筑')
  return (objects[event.laneType ?? ''] ?? '') + building
}
export function involves(event: TimelineEvent, participantId: number) {
  return (
    !participantId ||
    event.killerId === participantId ||
    event.victimId === participantId ||
    event.assistingParticipantIds.includes(participantId)
  )
}

export function sameRoster(
  timeline: MatchTimeline,
  board: BoardSummary,
  gameId: string,
) {
  const members = board.groups.flatMap((group) => group.players)
  if (timeline.gameId !== gameId || members.length !== timeline.players.length)
    return false
  return members.every((member) => {
    const player = timeline.players.find(
      (entry) => entry.participantId === member.detail?.participantId,
    )
    return (
      player &&
      player.isSelf === member.isSelf &&
      player.teamId === member.team &&
      player.championId === member.championId
    )
  })
}
function amount(frame: TimelineFrame, track: Track, field: SeriesKey) {
  if (track.kind === 'player')
    return (
      frame.players.find((player) => player.participantId === track.id)?.[
        field
      ] ?? null
    )
  if (field === 'level') return null
  return frame.teams.find((team) => team.teamId === track.id)?.[field] ?? null
}
export function series(
  frames: TimelineFrame[],
  left: Track,
  right: Track,
  field: SeriesKey,
  divisor: number,
) {
  return frames.map((frame) => {
    const read = (track: Track) => {
      const value = amount(frame, track, field)
      return value == null || divisor <= 0 ? null : value / divisor
    }
    const first = read(left)
    const second = read(right)
    return {
      timestamp: frame.timestamp,
      first,
      second,
      difference: first != null && second != null ? first - second : null,
    }
  })
}
export function nearest(rows: { timestamp: number }[], ms: number) {
  if (!rows.length) return -1
  return rows.reduce(
    (best, row, index) =>
      Math.abs(row.timestamp - ms) < Math.abs(rows[best].timestamp - ms)
        ? index
        : best,
    0,
  )
}
export function lineSegments(
  points: { timestamp: number }[],
  value: (index: number) => number | null,
  x: (ms: number) => number,
  y: (amount: number) => number,
) {
  const segments: string[][] = []
  let current: string[] = []
  points.forEach((point, index) => {
    const amount = value(index)
    if (amount == null) {
      current = []
      return
    }
    if (!current.length) segments.push(current)
    current.push(x(point.timestamp).toFixed(2) + ',' + y(amount).toFixed(2))
  })
  return segments.map((points) => points.join(' '))
}
