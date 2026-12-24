import { useEffect, useRef, useState } from 'react'

import type { QueueSettings } from '../desktop/queue-flow.cts'
import type {
  OperationKind,
  OperationNotice,
} from '../desktop/session-operations.cts'
import type { PresetPlan } from '../desktop/preset-plan.cts'

type Request =
  | { kind: 'preset'; plan: PresetPlan | null }
  | { kind: 'queue'; plan: QueueSettings | null }
type Monitors = Partial<Record<OperationKind, OperationNotice>>
export function useOperations(
  account: string | undefined,
  disconnect: () => void,
) {
  const [updates, setUpdates] = useState<Monitors>({})
  const [pending, setPending] = useState<
    Partial<Record<OperationKind, boolean>>
  >({})
  const inFlight = useRef<Partial<Record<OperationKind, 'start' | 'stop'>>>({})
  const sequence = useRef({ preset: 0, queue: 0 })
  useEffect(() => {
    setUpdates({})
    setPending({})
    if (!account || !window.riftlens) return
    const remove = window.riftlens.onOperationNotice((notice) => {
      setUpdates((previous) => ({ ...previous, [notice.kind]: notice }))
    })
    return () => {
      inFlight.current = {}
      sequence.current.preset++
      sequence.current.queue++
      remove()
    }
  }, [account])
  async function submit(request: Request) {
    const bridge = window.riftlens
    const { kind } = request
    if (!bridge || !account) return
    if (
      inFlight.current[kind] === 'stop' ||
      (request.plan && inFlight.current[kind])
    )
      return
    inFlight.current[kind] = request.plan ? 'start' : 'stop'
    const id = ++sequence.current[kind]
    setPending((previous) => ({ ...previous, [kind]: true }))
    try {
      const state =
        request.kind === 'preset'
          ? await bridge.setPreset(request.plan)
          : await bridge.setQueue(request.plan)
      if (id !== sequence.current[kind]) return
      if (state !== 'armed' && state !== 'busy') {
        setUpdates((previous) => ({
          ...previous,
          [kind]: { kind, state, active: false },
        }))
      }
    } catch (reason) {
      if (id !== sequence.current[kind]) return
      console.warn(
        '未能核实授权状态',
        kind,
        reason instanceof Error ? reason.name : '未知错误',
      )
      disconnect()
    } finally {
      if (id === sequence.current[kind]) {
        delete inFlight.current[kind]
        setPending((previous) => ({ ...previous, [kind]: false }))
      }
    }
  }
  function stop(kind: OperationKind) {
    void submit({ kind, plan: null })
  }
  function stopAll() {
    for (const kind of ['preset', 'queue'] as const)
      if (updates[kind]?.active || inFlight.current[kind]) stop(kind)
  }
  function dismiss(kind: OperationKind) {
    setUpdates((previous) => ({ ...previous, [kind]: undefined }))
  }
  return {
    account,
    updates: account ? updates : {},
    pending,
    submit,
    stop,
    stopAll,
    dismiss,
  }
}
export type Operations = ReturnType<typeof useOperations>
