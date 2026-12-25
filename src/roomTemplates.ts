import { validReplyText } from '../desktop/message-text.cts'

const limit = 12
type Snapshot = { saved: string | null; templates: string[] }

function key(account: string) {
  return 'riftlens.quickMessages.v1.' + account
}

function validList(items: unknown): items is string[] {
  return (
    Array.isArray(items) &&
    items.length <= limit &&
    items.every((item) => validReplyText(item) && item === item.trim()) &&
    new Set(items).size === items.length
  )
}

export function readTemplates(account: string): Snapshot | null {
  try {
    const saved = localStorage.getItem(key(account))
    if (saved === null) return { saved, templates: [] }
    if (saved.length > 8192) return null
    const templates: unknown = JSON.parse(saved)
    return validList(templates) ? { saved, templates } : null
  } catch (reason) {
    console.warn(
      '读取消息模板失败',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return null
  }
}

export function saveTemplates(
  account: string,
  before: Snapshot,
  templates: string[],
) {
  if (templates.length > limit) return '最多保存 12 条消息。'
  if (new Set(templates).size !== templates.length) return '已保存相同的消息。'
  if (!validList(templates)) return '模板内容无效，请修改后重试。'
  try {
    if (localStorage.getItem(key(account)) !== before.saved)
      return '本机模板已有变化，请重新打开本页。'
    const saved = JSON.stringify(templates)
    localStorage.setItem(key(account), saved)
    return { saved, templates }
  } catch (reason) {
    console.warn(
      '保存消息模板失败',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return '保存失败，原模板已保留。请检查本机存储。'
  }
}
