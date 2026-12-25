import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { ToolAction } from '../desktop/tool-actions.cts'
import { toolText, type ToolAccess } from './toolQueries.ts'

export function useToolRead<T extends { state: string }>(
  load: () => Promise<T>,
  target = 'active',
  poll?: (result: T) => boolean,
) {
  const [revision, refresh] = useState(0)
  const [value, set] = useState<{
    target: string
    revision: number
    result: T | { state: 'unavailable' }
  }>()
  const request = useEffectEvent(load)
  const needsUpdate = useEffectEvent((result: T) => !!poll?.(result))
  useEffect(() => {
    let isOpen = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let updates = 0
    async function read() {
      try {
        const result = await request()
        if (!isOpen) return
        set({ target, revision, result })
        if (needsUpdate(result) && updates++ < 30)
          timer = setTimeout(read, 3500)
      } catch (error) {
        console.error(
          '读取工具数据失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (isOpen) set({ target, revision, result: { state: 'unavailable' } })
      }
    }
    if (target) void read()
    return () => {
      isOpen = false
      clearTimeout(timer)
    }
  }, [target, revision])
  const result =
    value?.target === target && value?.revision === revision
      ? value.result
      : undefined
  const loadedRevision =
    value?.target === target && value?.revision === revision
      ? value.revision
      : undefined
  return {
    result,
    loadedRevision,
    reload: () => refresh((before) => before + 1),
  }
}

export function useToolAction(
  { account, bridge }: ToolAccess,
  refresh: () => void,
) {
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionState, setActionState] = useState<string>()
  const current = useRef(0)
  useEffect(
    () => () => {
      current.current++
    },
    [],
  )
  async function submit(action: ToolAction, target: string | number) {
    if (pending) return
    const ticket = ++current.current
    setNotice('')
    setPending(true)
    try {
      const response = await bridge.toolAction(account, action, target)
      if (ticket !== current.current) return
      setNotice(toolText(response.state))
      setActionState(response.state)
      if (
        [
          'submitted',
          'verified',
          'unchanged',
          'stale',
          'unverified',
          'replayPrepared',
          'replayDownloading',
          'replayDownloaded',
          'replayPlaying',
        ].includes(response.state)
      )
        refresh()
    } catch (error) {
      console.error(
        '工具请求未确认',
        error instanceof Error ? error.name : '未知错误',
      )
      if (ticket === current.current) setNotice(toolText('unverified'))
    } finally {
      if (ticket === current.current) setPending(false)
    }
  }
  function clearNotice() {
    setNotice('')
    setActionState(undefined)
  }
  return { pending, notice, actionState, clearNotice, submit }
}
