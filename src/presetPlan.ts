import type { OperationNotice } from '../desktop/session-operations.cts'
import type { PresetPlan } from '../desktop/preset-plan.cts'
import type { Settings, Preset } from './automation.ts'
import { heroes } from './champions.ts'
import { validPage, runeName } from './runePage.ts'

export const spellIds: Record<Preset['first'], number> = {
  闪现: 4,
  点燃: 14,
  传送: 12,
  惩戒: 11,
  治疗术: 7,
  屏障: 21,
  净化: 1,
  疾跑: 6,
  虚弱: 3,
  标记: 32,
}

export function buildPresetPlan(
  settings: Settings,
  account: string,
  runesEnabled: boolean,
  spellsEnabled: boolean,
): PresetPlan | null {
  if (!runesEnabled && !spellsEnabled) return null
  const entries: PresetPlan['entries'] = []
  for (const [hero, records] of Object.entries(settings.presets)) {
    for (const [profile, config] of Object.entries(records)) {
      if (!config) continue
      const page = config.runePage
      const entry: PresetPlan['entries'][number] = {
        championId: Number(hero),
        profile,
      }
      if (
        runesEnabled &&
        page &&
        page.slots.every((value) => value > 0) &&
        validPage(page) &&
        (runeName(page.slots[0]) === config.rune ||
          (config.rune === '相位猛冲' && page.slots[0] === 8230))
      ) {
        entry.runes = {
          primaryStyleId: page.primary,
          subStyleId: page.secondary,
          selectedPerkIds: [...page.slots],
        }
      }
      if (
        spellsEnabled &&
        config.first !== config.second &&
        spellIds[config.first] &&
        spellIds[config.second]
      ) {
        entry.spells = {
          spell1Id: spellIds[config.first],
          spell2Id: spellIds[config.second],
        }
      }
      if (entry.runes || entry.spells) entries.push(entry)
    }
  }
  if (
    (runesEnabled && !entries.some((entry) => entry.runes)) ||
    (spellsEnabled && !entries.some((entry) => entry.spells))
  )
    return null
  return { account, runesEnabled, spellsEnabled, entries }
}

const states: Record<string, string> = {
  armed: '已启用',
  waiting: '等待房间满足匹配条件',
  searching: '正在匹配',
  room: '请以房主身份回到所选队列的房间',
  offline: '请先连接大厅',
  manual: '检测到手动更改，已停止',
  changed: '账号或对局已变化，已停止',
  limited: '大厅限制了本次操作',
  timeout: '大厅响应超时',
  'queue-timeout': '已达到等待时长，匹配仍由大厅管理，请在大厅查看。',
  unsupported: '当前客户端不支持所选操作',
  conflict: 'RiftLens 专页重复或不可编辑，请先在大厅检查',
  invalid: '配置不完整或不符合当前模式',
  denied: '大厅拒绝了本次操作',
  expired: '本次授权已到期',
  unverified: '操作结果未核实，请在大厅查看',
  cancelled: '已取消授权',
  stopped: '已停止',
  busy: '已有任务正在运行',
  selecting: '等待本人锁定英雄',
  unmatched: '没有匹配的完整预设，已停止',
  done: '本次流程已结束',
  'write-failed': '提交失败，请在大厅查看',
  partial: '部分变更已提交，请在大厅检查',
}
export function operationText(notice: OperationNotice, now: number) {
  const { state, kind, championId, result, deadline, action } = notice
  const name = championId
    ? (heroes[championId] ?? '英雄 ' + championId) + ' · '
    : ''
  if (result) {
    const parts: string[] = []
    for (const key of ['runes', 'spells'] as const) {
      const part = result[key]
      if (part.state === 'disabled') continue
      const label = key === 'runes' ? '符文' : '技能'
      const text =
        part.state === 'ready'
          ? part.verification === 'verified'
            ? '已应用并核实'
            : part.verification === 'unchanged'
              ? '已匹配'
              : '未核实'
          : (states[part.state] ?? '未核实')
      parts.push(label + text)
    }
    return name + parts.join(' · ')
  }
  if (state === 'idle')
    return kind === 'preset' ? '等待进入选人阶段' : '等待出现断线重连状态'
  if (state === 'countdown' && deadline != null)
    return Math.max(0, Math.ceil((deadline - now) / 1000)) + ' 秒后复核并提交'
  if (state === 'submitted')
    return (
      (action === 'startMatchmaking'
        ? '匹配'
        : action === 'reconnect'
          ? '重连'
          : '取消匹配') + '请求已提交'
    )
  return name + (states[state] ?? '操作未完成，请检查客户端')
}
