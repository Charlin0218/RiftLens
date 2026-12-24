import type { readTeams } from '../desktop/lobby.cts'

type Reply = Awaited<ReturnType<typeof readTeams>>
type State = Reply['state'] | 'loading'

export function rosterLoader(
  missing: string[],
  request: (id: string) => Promise<Reply>,
  receive: (id: string, value: Reply | { state: 'loading' }) => void,
) {
  const queued = new Set(missing)
  const priority = new Set<string>()
  const active = new Set<string>()
  let stopped = false
  function stop() {
    stopped = true
    queued.clear()
    priority.clear()
  }
  function drain() {
    while (!stopped && active.size < (priority.size ? 3 : 2)) {
      const id = (priority.size ? priority : queued).values().next().value
      if (!id) break
      void read(id)
    }
  }
  async function read(id: string) {
    queued.delete(id)
    priority.delete(id)
    active.add(id)
    receive(id, { state: 'loading' })
    let result: Reply
    try {
      result = await request(id)
    } catch (reason) {
      console.warn(
        '读取对局失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      result = { state: 'unavailable' }
    }
    active.delete(id)
    if (stopped) return
    receive(id, result)
    if (result.state === 'changed' || result.state === 'login') return stop()
    if (result.state === 'limited' || result.state === 'denied') {
      for (const remaining of queued) receive(remaining, result)
      queued.clear()
      priority.clear()
    }
    drain()
  }
  function prioritize(id: string) {
    if (stopped || active.has(id)) return
    queued.add(id)
    priority.add(id)
    drain()
  }
  return { start: drain, stop, prioritize }
}

export function rosterError(state: State | undefined) {
  switch (state) {
    case undefined:
    case 'loading':
    case 'ready':
      return ''
    case 'incomplete':
      return '本局结算不完整，无法确认双方阵容。'
    case 'timeout':
      return '读取双方结算超时，请稍后重试。'
    case 'limited':
      return '大厅请求受限，请稍后重试。'
    case 'denied':
      return '大厅未授权读取这局战绩。'
    default:
      return '暂时无法读取双方结算，请检查大厅连接。'
  }
}
