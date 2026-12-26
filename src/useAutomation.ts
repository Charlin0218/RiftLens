import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { FlowUpdate } from '../desktop/flow.cts'
import {
  describePreset,
  matchPreset,
  newResult,
  preferencesKey,
  profiles,
  readSettings,
  type Settings,
} from './automation.ts'
import { heroes } from './champions.ts'
import { restorePreferences, storePreferences } from './preferenceBackup.ts'
import type { Match } from './review.ts'
import { useOperations } from './useOperations.ts'
import { useReplies } from './useReplies.ts'
import { useActions, type ActionBridge } from './useActions.ts'

export type FlowBridge = ActionBridge & {
  watchFlow: (options: [boolean, boolean, boolean] | null) => Promise<boolean>
  onFlow: (listener: (update: FlowUpdate) => void) => () => void
}

function initialPreferences() {
  try {
    const stored = localStorage.getItem(preferencesKey)
    return {
      settings: readSettings(stored),
      isSaved: stored !== null,
      error: '',
    }
  } catch (reason) {
    console.warn(
      '无法加载自动化偏好',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return {
      settings: readSettings(null),
      isSaved: false,
      error: '本机配置无法读取，已使用默认设置。',
    }
  }
}

function describeFlow(
  flow: FlowUpdate | null,
  settings: Settings,
  plan: ReturnType<typeof useActions>['plan'],
) {
  if (!flow) return ''
  if (flow.state === 'denied')
    return '大厅拒绝读取提醒信息，阶段提醒已停止。关闭再开启提醒可重试。'
  if (flow.state === 'limited') return '大厅请求受限，一分钟后再试。'
  if (flow.state === 'format' || flow.state === 'missing')
    return '当前大厅未提供可识别的阶段信息。关闭再开启提醒可重试。'
  if (flow.state !== 'ready') return '大厅阶段暂不可用，稍后自动重试。'
  if (flow.phase === 'ReadyCheck' && settings.reminders.ready && !plan?.accept)
    return '匹配成功，请回到大厅确认对局。'
  if (flow.phase === 'Reconnect' && settings.reminders.reconnect)
    return '对局可以重新连接，请回到大厅检查。'
  if (flow.phase !== 'ChampSelect' || !settings.reminders.select) return ''
  const id = flow.championId
  if (!id || !heroes[id])
    return plan &&
      (plan.pick.length ||
        Object.values(plan.lanes ?? {}).some((pool) => pool?.pick.length))
      ? ''
      : '已进入选人阶段，请回到大厅选择英雄。'
  const result = matchPreset(settings, id)
  return (
    heroes[id] +
    '　·　' +
    (result
      ? profiles[result.key] + '　·　' + describePreset(result.config)
      : '当前方案没有该英雄的预设')
  )
}

export function useAutomation(
  account: string | undefined,
  latest: Match | undefined,
  stop: () => void,
) {
  const [{ settings, isSaved, error }, setPreferences] =
    useState(initialPreferences)
  const actions = useActions(account, stop)
  const operations = useOperations(account, stop)
  const replies = useReplies(account, stop)
  const [flow, setFlow] = useState<FlowUpdate | null>(null)
  const [warning, setWarning] = useState('')
  const [review, setReview] = useState<{
    account: string
    gameId: string
  } | null>(null)
  const last = useRef<{ account: string; match: Match } | null>(null)
  const { select, reconnect } = settings.reminders
  const ready = settings.reminders.ready && !actions.plan?.accept
  function save(next: Settings) {
    try {
      storePreferences(localStorage, next)
      setPreferences({ settings: next, isSaved: true, error: '' })
    } catch (reason) {
      console.warn(
        '自动化配置写入失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setPreferences({
        settings: next,
        isSaved: false,
        error: '无法写入本机，本次更改仅在当前窗口有效。',
      })
    }
  }
  function restore(next: Settings) {
    const confirmed = restorePreferences(localStorage, settings, next)
    setPreferences({ settings: confirmed, isSaved: true, error: '' })
  }
  const onInvalid = useEffectEvent(() => {
    stop()
    setWarning('登录状态已变更或连接被拒绝，已停止同步和提醒，请重新连接。')
  })
  useEffect(() => {
    setFlow(null)
    const bridge = window.riftlens
    if (!bridge || !account || !(ready || select || reconnect)) return
    setWarning('')
    let active = true
    const remove = bridge.onFlow((update) => {
      if (!active) return
      if (
        update.state === 'changed' ||
        update.state === 'login' ||
        ('disconnect' in update && update.disconnect)
      ) {
        onInvalid()
        return
      }
      setFlow(update)
    })
    void bridge
      .watchFlow([ready, select, reconnect])
      .then((ok) => {
        if (active && !ok) setWarning('大厅提醒未能启动，请重新连接。')
      })
      .catch((reason) => {
        console.warn('启动提醒失败', reason.name)
        if (active) setWarning('无法启动大厅提醒，请重新连接。')
      })
    return () => {
      active = false
      remove()
      void bridge
        .watchFlow(null)
        .catch((reason) => console.warn('停止提醒失败', reason.name))
    }
  }, [account, ready, select, reconnect])
  useEffect(() => {
    if (!account || !latest || !settings.reminders.review) {
      last.current = null
      setReview(null)
      return
    }
    if (account !== last.current?.account) {
      last.current = { account, match: latest }
      setReview(null)
    } else if (newResult(last.current.match, latest)) {
      last.current = { account, match: latest }
      setReview({ account, gameId: String(latest.gameId) })
    }
  }, [account, latest, settings.reminders.review])
  return {
    operations,
    replies,
    actions,
    settings,
    isSaved,
    restore,
    save,
    error,
    warning,
    dismissWarning: () => setWarning(''),
    notice: account ? describeFlow(flow, settings, actions.plan) : '',
    review:
      review &&
      review.account === account &&
      latest &&
      review.gameId === String(latest.gameId) &&
      settings.reminders.review
        ? (heroes[latest.championId] ?? '新对局')
        : '',
    dismiss: () => setReview(null),
  }
}
