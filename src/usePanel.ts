import { useEffect, useRef, useState } from 'react'

import type { PanelCommand, PanelStatus } from '../desktop/ongoing-window.cts'
import type { SourceBridge } from './sources.ts'

export function usePanel(
  bridge?: SourceBridge,
  kind: 'roster' | 'timer' = 'roster',
) {
  const manage = kind === 'timer' ? bridge?.manageTimer : bridge?.managePanel
  const subscribe =
    kind === 'timer' ? bridge?.onTimerStatus : bridge?.onPanelStatus
  const [status, setStatus] = useState<PanelStatus>({
    open: false,
    pinned: false,
    failed: false,
  })
  const generation = useRef(0)

  async function send(command: PanelCommand) {
    if (!manage) return
    const request = ++generation.current
    try {
      const latest = await manage(command)
      if (generation.current === request) setStatus(latest)
    } catch (error) {
      console.warn(
        kind === 'timer' ? '计时小窗操作失败' : '对局小窗操作失败',
        error instanceof Error ? error.name : '未知错误',
      )
      if (generation.current === request)
        setStatus((previous) => ({ ...previous, failed: true }))
    }
  }

  useEffect(() => {
    if (!subscribe) return
    const unsubscribe = subscribe((next) => {
      generation.current++
      setStatus(next)
    })
    void send('status')
    return () => {
      generation.current++
      unsubscribe()
    }
  }, [manage, subscribe])

  return { ...status, supported: !!manage && !!subscribe, send }
}
