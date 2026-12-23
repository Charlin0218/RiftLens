import type { Selection } from './history.cjs'
import { readFlow, type FlowPhase } from './lobby.cjs'

type Flags = { ready: boolean; select: boolean; reconnect: boolean }
export type FlowUpdate = Awaited<ReturnType<typeof readFlow>>

function allowed(phase: FlowPhase, flags: Flags) {
  switch (phase) {
    case 'ReadyCheck':
      return flags.ready
    case 'ChampSelect':
      return flags.select
    case 'Reconnect':
      return flags.reconnect
    default:
      return false
  }
}

export function observeFlow(
  selection: Selection,
  flags: Flags,
  publish: (update: FlowUpdate, flash: boolean) => void,
  read = readFlow,
) {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  let last: FlowPhase = 'other'
  async function check() {
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(5500),
    ])
    let result: FlowUpdate
    try {
      result = await read(signal, selection, flags.select)
    } catch (reason) {
      if (controller.signal.aborted) return
      console.warn(
        '阶段读取异常',
        reason instanceof Error ? reason.name : '未知错误',
      )
      result = { state: 'unavailable' }
    }
    if (controller.signal.aborted) return
    if (signal.aborted) result = { state: 'timeout' }
    if (result.state === 'ready') {
      const phase = allowed(result.phase, flags) ? result.phase : 'other'
      publish(
        phase === 'other'
          ? { state: 'ready', phase, championId: null }
          : result,
        phase !== 'other' && phase !== last,
      )
      last = phase
    } else {
      publish(result, false)
      if (
        ['changed', 'denied', 'certificate', 'missing', 'format'].includes(
          result.state,
        )
      )
        return
    }
    if (controller.signal.aborted) return
    const delay =
      result.state === 'limited'
        ? 60000
        : result.state === 'ready'
          ? 3000
          : 15000
    timer = setTimeout(() => void check(), delay)
  }
  void check()
  return () => {
    controller.abort()
    clearTimeout(timer)
  }
}
