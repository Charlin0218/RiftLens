import type { PlayerDirectory } from '../desktop/players.cts'
import { demoBoard } from './demoBoard.ts'
import { demo } from './matches.ts'
import { parseSaved, type Match } from './review.ts'
import { summarizeBoard } from './teamStats.ts'

export type Target = {
  queueId?: number
  name: string | null
  playerKey?: string | null
  isSelf: boolean
  championId: number | null
}
type Query = Awaited<ReturnType<PlayerDirectory['history']>>
export type Recent =
  | { state: 'ready'; matches: Match[]; name: string | null }
  | { state: Exclude<Query['state'], 'ready'> | 'loading' }

export function exampleHistory(target: Target): Match[] {
  return demo().flatMap((match) => {
    const board = summarizeBoard(demoBoard(match), match.win)
    const group = board?.groups.find((team) =>
      team.players.some((player) => player.playerKey === target.playerKey),
    )
    const row = group?.players.find(
      (player) => player.playerKey === target.playerKey,
    )
    if (
      !group ||
      !row?.championId ||
      row.kills == null ||
      row.deaths == null ||
      row.assists == null
    )
      return []
    return [
      {
        gameId: match.gameId,
        creation: match.creation,
        durationSec: match.durationSec,
        queueId: match.queueId,
        championId: row.championId,
        win: group.isOwn === match.win,
        kills: row.kills,
        deaths: row.deaths,
        assists: row.assists,
        cs: row.cs,
        goldEarned: row.gold,
        damageDealt: row.damage,
        damageTaken: row.damageTaken,
        level: row.level,
        visionScore: row.vision,
        loadout: row.loadout,
        killParticipation: group.totals.kills
          ? (row.kills + row.assists) / group.totals.kills
          : null,
      },
    ]
  })
}

export function statusLabel(state: Recent['state']) {
  switch (state) {
    case 'hidden':
      return '玩家身份未公开'
    case 'missing':
      return '大厅未提供该玩家的战绩'
    case 'denied':
      return '战绩未公开或暂无权限'
    case 'region':
      return '仅支持同区战绩'
    case 'empty':
      return '暂无近期战绩'
    case 'invalid':
      return '未找到可核实的对局'
    case 'limited':
      return '大厅限流，请稍后重试'
    case 'loading':
      return '正在读取战绩…'
    case 'timeout':
      return '读取超时，请重试'
    case 'changed':
    case 'offline':
    case 'login':
      return '连接已变化，请重新连接'
    default:
      return '战绩加载失败，请重试'
  }
}

export async function loadPlayer(
  target: Target,
  isDemo: boolean,
  own: Match[],
): Promise<Recent> {
  if (target.isSelf) return { state: 'ready', matches: own, name: target.name }
  if (!target.playerKey) return { state: 'hidden' }
  if (isDemo)
    return {
      state: 'ready',
      matches: exampleHistory(target),
      name: target.name,
    }
  if (!window.riftlens) return { state: 'offline' }
  try {
    const result = await window.riftlens.playerHistory(target.playerKey)
    return result.state === 'ready'
      ? { ...result, matches: parseSaved(result.matches) }
      : result
  } catch (error) {
    console.warn(
      '读取玩家战绩失败',
      error instanceof Error ? error.name : '未知错误',
    )
    return { state: 'unavailable' }
  }
}
