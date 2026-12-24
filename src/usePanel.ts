import { useEffect, useRef, useState } from 'react'

import type { PanelCommand, PanelStatus } from '../desktop/ongoing-window.cts'
import type { SourceBridge } from './sources.ts'

export function usePanel(bridge?: SourceBridge) {
  const [status, setStatus] = useState<PanelStatus>({
    open: false,
    pinned: false,
    failed: false,
  })
  const generation = useRef(0)

  async function send(command: PanelCommand) {
    if (!bridge) return
    const request = ++generation.current
    try {
      const latest = await bridge.managePanel(command)
      if (generation.current === request) setStatus(latest)
    } catch (error) {
      console.warn(
        '对局小窗操作失败',
        error instanceof Error ? error.name : '未知错误',
      )
      if (generation.current === request)
        setStatus((previous) => ({ ...previous, failed: true }))
    }
  }

  useEffect(() => {
    if (!bridge) return
    const unsubscribe = bridge.onPanelStatus((next) => {
      generation.current++
      setStatus(next)
    })
    void send('status')
    return () => {
      generation.current++
      unsubscribe()
    }
  }, [bridge])

  return { ...status, supported: !!bridge, send }
}
