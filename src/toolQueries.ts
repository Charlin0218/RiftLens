import type { ToolBridge } from './sources.ts'

export type ToolAccess = { bridge: ToolBridge; account: string }
export type Friend = Extract<
  Awaited<ReturnType<ToolBridge['friends']>>,
  { state: 'ready' }
>['friends'][number]
export type FriendGame =
  Awaited<ReturnType<ToolBridge['friendGame']>> | { state: 'unavailable' }
export function friendKeys(visible: Friend[], selected: Set<string>) {
  return [
    ...new Set(
      visible.flatMap((friend) =>
        friend.playerKey && selected.has(friend.playerKey)
          ? [friend.playerKey]
          : [],
      ),
    ),
  ]
}
export const availability: Record<string, string> = {
  away: '离开',
  chat: '在线',
  online: '在线',
  dnd: '忙碌',
  offline: '离线',
  mobile: '移动端',
  spectating: '观战中',
}
export async function readSelected(
  keys: string[],
  query: (key: string) => Promise<FriendGame>,
  receive: (key: string, data: FriendGame) => void,
  signal: AbortSignal,
) {
  let next = 0
  let stopped: string | null = null
  const pending = [...new Set(keys)]
  async function worker() {
    while (next < pending.length && !signal.aborted && !stopped) {
      const key = pending[next++]
      let data: FriendGame
      try {
        data = await query(key)
      } catch (error) {
        console.error(
          '读取好友最近对局失败',
          error instanceof Error ? error.name : '未知错误',
        )
        data = { state: 'unavailable' }
      }
      if (signal.aborted || stopped) return
      receive(key, data)
      if (
        [
          'limited',
          'login',
          'changed',
          'offline',
          'region',
          'cancelled',
        ].includes(data.state)
      )
        stopped = data.state
    }
  }
  await Promise.all([worker(), worker()])
  return signal.aborted ? 'cancelled' : (stopped ?? 'complete')
}
export function toolText(state: string) {
  const labels: Record<string, string> = {
    loading: '正在读取…',
    submitted: '已向大厅提交请求，请检查客户端进度。',
    replayPrepared: '已在大厅查到本局录像索引。',
    replayDownloading: '大厅已开始下载本局录像。',
    replayDownloaded: '已核对本局录像下载完成。',
    replayPlaying: '已核对客户端正在播放本局录像。',
    verified: '已核对当前生涯背景。',
    cancelled: '已取消',
    unchanged: '已是当前背景。',
    stale: '大厅信息有变化，请刷新后再试。',
    busy: '已有操作等待确认。',
    unverified: '大厅未确认操作结果，请先在客户端查看。',
    denied: '无权访问或客户端拒绝了请求',
    limited: '大厅限流，已停止查询',
    missing: '没有对应记录',
    hidden: '身份未公开',
    format: '客户端返回的格式无法识别',
    invalid: '无法核对所选数据，请刷新',
    login: '请重新登录大厅',
    offline: '请先连接大厅',
    region: '大区不一致',
    changed: '账号或大区已更换',
    unsupported: '当前大厅暂不支持这项操作',
    timeout: '请求超时，请稍后再试',
    unavailable: '大厅暂时不可用',
  }
  return labels[state] ?? '读取失败，请重新连接大厅'
}
