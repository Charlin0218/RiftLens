import { useEffect, useRef, useState } from 'react'

import type { ReplyNotice } from '../desktop/reply-session.cts'

const initialText = '我现在离开，稍后回复'

function describe(notice: ReplyNotice | undefined) {
  if (!notice) return '默认关闭'
  const labels: Record<ReplyNotice['state'], string> = {
    disabled: '默认关闭',
    armed: '已启用，等待离开状态下的好友私聊',
    submitted: '已启用，已提交 ' + notice.count + ' 条回复',
    limit: '已提交 5 条回复，本次授权已结束。',
    unverified: '回复可能已发出，结果未核实。自动回复已停止，请查看客户端。',
    changed: '账号、区服或好友身份已变化，自动回复已停止。',
    unavailable: '无法核对聊天连接或好友状态，自动回复已停止。',
    stopped: '已停止自动回复',
    expired: '30 分钟授权已到期，自动回复已停止。',
    invalid: '请输入 1 至 120 个字的单行回复，不含链接、命令或敏感信息。',
    cancelled: '已取消启用',
    offline: '请先连接大厅。',
    denied: '大厅拒绝提交，自动回复已停止。',
    limited: '达到请求限制，自动回复已停止。',
  }
  return labels[notice.state]
}

export function useReplies(
  account: string | undefined,
  disconnect: () => void,
) {
  const [text, setText] = useState(initialText)
  const [notice, setNotice] = useState<ReplyNotice>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const inFlight = useRef<'start' | 'stop' | null>(null)

  function receive(next: ReplyNotice) {
    setNotice((previous) =>
      !previous || next.revision > previous.revision ? next : previous,
    )
  }

  useEffect(() => {
    setPending(false)
    setText(initialText)
    setNotice((previous) =>
      !account && previous?.state === 'unverified' ? previous : undefined,
    )
    if (account) setError('')
    const remove = window.riftlens?.onReplyNotice(receive)
    return () => {
      request.current++
      inFlight.current = null
      remove?.()
    }
  }, [account])

  async function change(action: 'start' | 'stop') {
    const bridge = window.riftlens
    if (
      !account ||
      !bridge ||
      inFlight.current === 'stop' ||
      (action === 'start' && inFlight.current)
    )
      return
    const sequence = ++request.current
    inFlight.current = action
    setPending(true)
    try {
      const next = await bridge.manageReply(
        action === 'start' ? { account, text } : null,
      )
      if (sequence === request.current) receive(next)
    } catch (reason) {
      if (sequence !== request.current) return
      console.warn(
        '无法核实离开回复授权',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setError('无法核实离开回复状态，已请求断开。请检查客户端。')
      disconnect()
    } finally {
      if (sequence === request.current) {
        setPending(false)
        inFlight.current = null
      }
    }
  }

  const active = !!account && notice?.active === true
  return {
    connected: !!account && !!window.riftlens,
    active,
    pending,
    text,
    setText,
    warning: error || (notice?.state === 'unverified' ? describe(notice) : ''),
    message: pending ? '正在处理离开回复授权…' : describe(notice),
    start: () => void change('start'),
    stop: () => {
      if (active || inFlight.current) void change('stop')
    },
  }
}
