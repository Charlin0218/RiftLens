import type { Board } from '../desktop/lobby.cts'
import type { ProfileResult } from '../desktop/profile.cts'
import { heroes } from './champions.ts'
import { demoBoard } from './demoBoard.ts'
import { demo } from './matches.ts'
import { exampleHistory, type Target } from './playerHistory.ts'
import { parseSaved, type Match } from './review.ts'
import type { SourceBridge } from './sources.ts'

export type PlayerTab = {
  key: string
  name: string
  page: number
  previousIds?: string[]
}
export type PlayerProfile = Extract<ProfileResult, { state: 'ready' }>
export function playerTab(target: Target): PlayerTab | null {
  const key =
    target.isSelf || target.playerKey === 'demo-self'
      ? 'self'
      : target.playerKey
  if (!key) return null
  const name = target.name || heroes[target.championId ?? 0] || '公开玩家'
  return { key, name, page: 0 }
}
export function samplePlayers() {
  return demoBoard(demo()[0]).members.flatMap((member) => {
    const tab = playerTab(member)
    return !member.isSelf && tab ? [tab] : []
  })
}
export function previewPlayer(tab: PlayerTab, own: Match[]) {
  const matches =
    tab.key === 'self'
      ? own
      : exampleHistory({
          isSelf: false,
          playerKey: tab.key,
          championId: null,
          name: tab.name,
        })
  const boards: Record<string, Board> = {}
  for (const game of demo()) {
    const board = demoBoard(game)
    if (tab.key !== 'self')
      for (const member of board.members)
        member.isSelf = member.playerKey === tab.key
    boards[String(game.gameId)] = board
  }
  return { matches, boards }
}
export type PageResult = Awaited<ReturnType<SourceBridge['playerPage']>>
export function checkedPage(
  result: { matches: unknown; hasMore: boolean },
  previousIds: string[] = [],
) {
  const seen = new Set(previousIds)
  const validated = parseSaved(result.matches)
  const matches = validated.filter((match) => {
    const id = String(match.gameId)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  return {
    matches,
    hasMore: result.hasMore,
    ids: validated.map((match) => String(match.gameId)),
  }
}
export async function getPlayerBoard(
  bridge: SourceBridge,
  tab: PlayerTab,
  gameId: string,
): ReturnType<typeof import('../desktop/lobby.cts').readTeams> {
  const response = await bridge.playerDetail(tab.key, tab.page, gameId, false)
  if (response.state === 'ready' && 'board' in response && response.board)
    return { state: 'ready', board: response.board }
  if (response.state === 'hidden') return { state: 'denied', disconnect: false }
  if (
    response.state === 'ready' ||
    response.state === 'offline' ||
    response.state === 'cancelled'
  )
    return { state: 'unavailable' }
  if (response.state === 'limited')
    return { state: 'limited', disconnect: false }
  if (response.state === 'invalid') return { state: 'incomplete' }
  return response
}
const tiers: Record<string, string> = {
  IRON: '坚韧黑铁',
  BRONZE: '英勇黄铜',
  SILVER: '不屈白银',
  GOLD: '荣耀黄金',
  PLATINUM: '华贵铂金',
  EMERALD: '流光翡翠',
  DIAMOND: '璀璨钻石',
  MASTER: '超凡大师',
  GRANDMASTER: '傲世宗师',
  CHALLENGER: '最强王者',
  UNRANKED: '未定级',
}
export function rankText(rank: PlayerProfile['solo']) {
  if (!rank?.tier) return '—'
  return [
    tiers[rank.tier] ?? rank.tier,
    rank.division,
    rank.lp == null || rank.tier === 'UNRANKED' ? null : rank.lp + ' 胜点',
  ]
    .filter(Boolean)
    .join(' ')
}
export function queryStatus(state: string) {
  return (
    (
      {
        loading: '读取中…',
        offline: '请先连接大厅',
        invalid: '无法核对该玩家或对局',
        format: '请输入完整的玩家名#标签',
        hidden: '玩家身份未公开',
        denied: '未公开或无权查看',
        region: '仅支持同区查询',
        unsupported: '当前客户端不支持该查询',
        missing: '没有对应记录',
        empty: '暂无该页战绩',
        changed: '账号或大区已更换',
        cancelled: '本次读取已取消',
        limited: '大厅限流，请稍后重试',
        timeout: '大厅响应超时',
        unavailable: '大厅暂时不可用',
        demo: '无法找到该演示玩家',
      } as Record<string, string>
    )[state] ?? '无法读取，请重试'
  )
}
