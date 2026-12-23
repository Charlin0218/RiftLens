import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { ActionPlan } from '../desktop/decisions.cts'
import type { ActionNotice } from '../desktop/execute.cts'
import { heroes } from './champions.ts'

export type ActionBridge = {
  setActions: (plan: ActionPlan | null) => Promise<boolean>
  onActionNotice: (receive: (notice: ActionNotice) => void) => () => void
}

export function useActions(
  account: string | undefined,
  disconnect: () => void,
) {
  const [plan, setPlan] = useState<ActionPlan | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const generation = useRef(0)
  const disconnectNow = useEffectEvent(disconnect)
  useEffect(() => {
    generation.current++
    setPlan(null)
    setPending(false)
    setMessage('')
    if (!account || !window.riftlens) return
    setError('')
    return window.riftlens.onActionNotice((notice) => {
      const hero = notice.championId
        ? (heroes[notice.championId] ?? '英雄 ' + notice.championId)
        : ''
      setMessage(notice.message + (hero ? ' · ' + hero : ''))
      if (notice.stopped) {
        setError(notice.message)
        generation.current++
        setPlan(null)
        setPending(false)
      }
      if (notice.disconnect) disconnectNow()
    })
  }, [account])

  async function change(next: ActionPlan | null) {
    if (!window.riftlens || !account || pending) return
    const token = ++generation.current
    setPending(true)
    try {
      const ok = await window.riftlens.setActions(next)
      if (token !== generation.current) return
      if (!ok) {
        disconnect()
        setError('未能确认自动操作状态，已断开。请检查方案后重新连接。')
        return
      }
      setPlan(next)
      setError('')
      setMessage(next ? '等待大厅阶段变化' : '')
    } catch (reason) {
      if (token !== generation.current) return
      console.warn(
        '无法切换大厅操作',
        reason instanceof Error ? reason.name : '未知错误',
      )
      disconnect()
      setError('无法确认操作已停止，请退出 RiftLens 并检查大厅。')
    } finally {
      if (token === generation.current) setPending(false)
    }
  }
  return {
    plan: plan?.account === account ? plan : null,
    message,
    error,
    pending,
    start: (next: Omit<ActionPlan, 'account'>) => {
      if (account) void change({ ...next, account })
    },
    stop: () => void change(null),
    dismiss: () => setError(''),
  }
}
