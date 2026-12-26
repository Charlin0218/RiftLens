import type { LobbyProvider } from './lobby-provider.cjs'

// Phase events carry no verified match ID. They can advance the next read,
// but only the normal history request can supply a new result.
export function scheduleHistoryRefresh(
  publish: () => void,
  automatic?: LobbyProvider,
) {
  const stream = new AbortController()
  const pollMs = 60_000
  const settlementMs = 1_500
  let isStopped = false
  let phase: 'initial' | 'playing' | 'settling' | 'finished' = 'initial'
  let timer = setTimeout(tick, pollMs)

  function tick() {
    if (isStopped) return
    timer = setTimeout(tick, pollMs)
    publish()
  }

  function changed(next: string) {
    if (stream.signal.aborted) return
    if (next === 'InProgress' || next === 'GameStart') {
      phase = 'playing'
      return
    }
    if (phase === 'finished') return
    if (next === 'WaitingForStats' || next === 'PreEndOfGame') {
      phase = 'settling'
      return
    }
    const returned = next === 'Lobby' && phase !== 'initial'
    if (next !== 'EndOfGame' && !returned) return
    phase = 'finished'
    clearTimeout(timer)
    timer = setTimeout(tick, settlementMs)
  }

  function lost() {
    if (stream.signal.aborted) return
    stream.abort()
    console.warn('赛后阶段订阅不可用，继续定时刷新战绩')
  }
  // Only automatic connections bind the event stream to a verified instance.
  if (automatic?.observePhases)
    void automatic.observePhases(stream.signal, changed, lost).catch(lost)

  return () => {
    isStopped = true
    clearTimeout(timer)
    stream.abort()
  }
}
