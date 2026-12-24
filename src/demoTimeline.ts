import type {
  MatchTimeline,
  TimelineEvent,
  TimelineFrame,
} from '../desktop/timeline.cts'
import type { Match } from './review.ts'
import type { BoardSummary } from './teamStats.ts'

// Local demonstration only. Never fill gaps in client responses with example events.
export function demoTimeline(match: Match, board: BoardSummary): MatchTimeline {
  const members = board.groups.flatMap((group) => group.players)
  const duration = match.durationSec * 1000
  const players = members.map((member) => {
    const participantId = member.detail!.participantId
    const slots = [1, 2, 3, 1, 1, 4, 1, 2, 1, 2, 4, 2, 2, 3, 3, 4, 3, 3]
    return {
      participantId,
      teamId: member.team,
      isSelf: member.isSelf,
      championId: member.championId,
      skills: slots.slice(0, member.level ?? 0).map((skillSlot, index) => ({
        skillSlot,
        timestamp:
          Math.round((duration * index) / (member.level ?? 18)) + 10000,
      })),
      items: (member.loadout?.items ?? [])
        .flatMap((itemId, index) =>
          itemId
            ? [
                {
                  timestamp: Math.round(
                    duration * (index === 6 ? 0.003 : (index + 0.5) / 6),
                  ),
                  type: 'ITEM_PURCHASED' as const,
                  itemId,
                  beforeId: null,
                  afterId: null,
                },
              ]
            : [],
        )
        .sort((a, b) => a.timestamp - b.timestamp),
    }
  })
  const frames: TimelineFrame[] = []
  for (let index = 0; index <= Math.ceil(duration / 60000); index++) {
    const timestamp = Math.min(index * 60000, duration)
    const ratio = timestamp / duration
    const rows = members.map((member) => {
      const slot = member.detail!.participantId
      const phase =
        Math.sin(Math.PI * ratio) * Math.sin(13 * ratio + 0.2 * slot) * 0.065
      const growth = Math.max(
        0,
        Math.min(1, ratio + (member.team === 100 ? phase : -phase)),
      )
      return {
        participantId: slot,
        totalGold: Math.round(500 + ((member.gold ?? 0) - 500) * growth),
        currentGold: Math.round(500 + ((timestamp / 1250 + slot * 130) % 920)),
        level: Math.round(1 + ((member.level ?? 0) - 1) * ratio),
        cs: Math.round((member.cs ?? 0) * ratio),
        xp: Math.round((member.level ?? 0) * 830 * ratio),
      }
    })
    frames.push({
      timestamp,
      players: rows,
      teams: board.groups.map((group) => {
        const total = (key: 'totalGold' | 'currentGold' | 'xp' | 'cs') =>
          rows
            .filter((row) =>
              group.players.some(
                (member) => member.detail!.participantId === row.participantId,
              ),
            )
            .reduce((sum, player) => sum + player[key], 0)
        return {
          teamId: group.team,
          totalGold: total('totalGold'),
          currentGold: total('currentGold'),
          xp: total('xp'),
          cs: total('cs'),
        }
      }),
    })
  }
  const events: TimelineEvent[] = []
  // The same replay must look identical when opened from either team.
  const teams = [...board.groups].sort((a, b) => a.team - b.team)
  for (const [index, group] of teams.entries()) {
    const opponents = teams[1 - index]
    const slots = (team: typeof group, key: 'kills' | 'deaths') =>
      team.players
        .flatMap((player) =>
          Array<number>(player[key] ?? 0).fill(player.detail!.participantId),
        )
        .sort((a, b) => a - b)
    const kills = slots(group, 'kills')
    const deaths = slots(opponents, 'deaths')
    const firstBlood = group.players.find((member) => member.detail?.firstBlood)
      ?.detail?.participantId
    const firstTower = group.players.find((member) => member.detail?.firstTower)
      ?.detail?.participantId
    if (firstBlood && kills.includes(firstBlood)) {
      kills.splice(kills.indexOf(firstBlood), 1)
      kills.unshift(firstBlood)
    }
    const blank = {
      killerTeamId: group.team,
      teamId: null,
      towerType: null,
      buildingType: null,
      monsterType: null,
      monsterSubType: null,
      laneType: null,
    }
    const fights = kills.map((killerId, turn): TimelineEvent => ({
      ...blank,
      assistingParticipantIds: [],
      type: 'CHAMPION_KILL',
      killerId,
      victimId: deaths[(turn + 3) % deaths.length],
      timestamp:
        turn === 0 && firstBlood
          ? 98000
          : Math.max(
              99000,
              Math.round(((duration - 98000) * (turn + 0.5)) / kills.length) +
                71000 +
                index * 8700,
            ),
    }))
    for (const member of group.players) {
      const slot = member.detail!.participantId
      const candidates = fights.filter((event) => event.killerId !== slot)
      for (let i = 0; i < (member.assists ?? 0) && i < candidates.length; i++)
        candidates[(i + slot) % candidates.length].assistingParticipantIds.push(
          slot,
        )
    }
    events.push(...fights)
    const teamIds = group.players.map((player) => player.detail!.participantId)
    const objectives = group.objectives!
    for (let i = 0; i < (objectives.towers ?? 0); i++)
      events.push({
        ...blank,
        assistingParticipantIds: [],
        type: 'BUILDING_KILL',
        timestamp:
          i === 0 && firstTower
            ? Math.round(duration * 0.38)
            : Math.round(
                duration * (0.38 + (0.61 * (i + 0.5)) / objectives.towers!),
              ),
        killerId: i === 0 && firstTower ? firstTower : teamIds[(i + 3) % 5],
        victimId: null,
        teamId: opponents.team,
        buildingType: 'TOWER_BUILDING',
        towerType: ['OUTER_TURRET', 'INNER_TURRET', 'BASE_TURRET'][
          Math.floor(i / 3)
        ],
        laneType: ['MID_LANE', 'TOP_LANE', 'BOT_LANE'][i % 3],
      })
    events.push({
      ...blank,
      assistingParticipantIds: [],
      type: 'TURRET_PLATE_DESTROYED',
      timestamp: 289100 + index * 30000,
      killerId: teamIds[2],
      victimId: null,
      teamId: opponents.team,
      laneType: 'MID_LANE',
    })
    for (let i = 0; i < (objectives.dragons ?? 0); i++)
      events.push({
        ...blank,
        assistingParticipantIds: [],
        type: 'ELITE_MONSTER_KILL',
        timestamp:
          370000 +
          (objectives.dragons === 1 ? 1 : i === 0 ? 0 : i + 1) * 338000,
        killerId: teamIds[1],
        victimId: null,
        monsterType: 'DRAGON',
      })
  }
  return {
    gameId: String(match.gameId),
    identityEvidence: 'request',
    coverage: {
      finalFrame: 'matched',
      eventFrames: 'provided',
      skills: true,
      items: true,
    },
    players,
    frames,
    events: events.sort((a, b) => a.timestamp - b.timestamp),
  }
}
