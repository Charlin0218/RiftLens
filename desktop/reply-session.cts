import { checkIncoming, parseIncoming, validReplyText, type Incoming } from './away-reply.cjs'
import type { Selection, Read } from './away-reply.cjs'

export type ReplyWrite = {
  kind: 'reply'
  conversationId: string
  body: string
}
export type ReplyNotice = {
  state: 'disabled' | 'armed' | 'submitted' | 'unverified' | 'changed' | 'skip' | 'unavailable' | 'stopped' | 'busy'
  active: boolean
  count: number
  expiresAt: number | null
}
type Confirm = (text: string) => Promise<boolean>
type Send = (command: ReplyWrite) => Promise<unknown>
type Entry = {
  selection: Selection
  text: string
  startedAt: number
  expiresAt: number
  controller: AbortController
}

function validSelection(selection: Selection | undefined): selection is Selection {
  return !!selection && typeof selection.id === 'string' && selection.id.length > 0 &&
    typeof selection.server === 'string' && /^[A-Z0-9]{2,8}$/i.test(selection.server)
}

function notice(state: ReplyNotice['state'], active: boolean, count: number, expiresAt: number | null): ReplyNotice {
  return { state, active, count, expiresAt }
}

export class ReplySession {
  private entry?: Entry
  private sequence = 0
  private readonly seen = new Set<string>()
  private readonly recent = new Map<string, number>()
  private processing: Promise<ReplyNotice> = Promise.resolve(notice('disabled', false, 0, null))

  constructor(private readonly now: () => number = Date.now) {}

  status(): ReplyNotice {
    const entry = this.entry
    if (!entry) return notice('disabled', false, 0, null)
    if (this.now() >= entry.expiresAt) {
      this.stop()
      return notice('stopped', false, 0, null)
    }
    return notice('armed', true, this.recent.size, entry.expiresAt)
  }

  async change(
    input: unknown,
    selection: Selection | undefined,
    confirm: Confirm,
  ): Promise<ReplyNotice> {
    if (input === null) {
      this.stop()
      return notice('stopped', false, 0, null)
    }
    if (this.entry) return this.status().active ? notice('busy', true, this.recent.size, this.entry.expiresAt) : notice('stopped', false, 0, null)
    if (!validSelection(selection) || !input || typeof input !== 'object' || Array.isArray(input))
      return notice('disabled', false, 0, null)
    const value = input as Record<string, unknown>
    if (Object.keys(value).length !== 1 || !validReplyText(value.text))
      return notice('disabled', false, 0, null)
    const sequence = ++this.sequence
    if (!(await confirm(value.text)) || sequence !== this.sequence)
      return notice('stopped', false, 0, null)
    const startedAt = this.now()
    this.entry = {
      selection,
      text: value.text,
      startedAt,
      expiresAt: startedAt + 30 * 60 * 1000,
      controller: new AbortController(),
    }
    this.seen.clear()
    this.recent.clear()
    return this.status()
  }

  stop() {
    this.sequence++
    this.entry?.controller.abort()
    this.entry = undefined
    this.seen.clear()
    this.recent.clear()
  }

  receive(raw: unknown, read: Read, send: Send): Promise<ReplyNotice> {
    const next = this.processing.then(() => this.receiveOne(raw, read, send))
    this.processing = next.catch(() => this.status())
    return next
  }

  private async receiveOne(raw: unknown, read: Read, send: Send): Promise<ReplyNotice> {
    const entry = this.entry
    if (!entry || entry.controller.signal.aborted) return notice('disabled', false, 0, null)
    const now = this.now()
    if (now >= entry.expiresAt) {
      this.stop()
      return notice('stopped', false, 0, null)
    }
    const incoming = parseIncoming(raw, entry.startedAt, now)
    if (!incoming) return this.status()
    const key = incoming.conversationId + '\u0000' + incoming.messageId
    if (this.seen.has(key)) return this.status()
    this.seen.add(key)
    for (const [sender, at] of this.recent)
      if (at + 30_000 <= now) this.recent.delete(sender)
    if (this.recent.size >= 5 || this.recent.has(incoming.conversationId)) return this.status()
    const eligibility = await checkIncoming(read, entry.selection, incoming)
    if (this.entry !== entry || entry.controller.signal.aborted) return notice('stopped', false, 0, null)
    if (eligibility !== 'eligible') return notice(eligibility, true, this.recent.size, entry.expiresAt)
    this.recent.set(incoming.conversationId, now)
    try {
      await send({ kind: 'reply', conversationId: incoming.conversationId, body: entry.text })
    } catch (reason) {
      console.warn('好友回复未核实', reason instanceof Error ? reason.name : '未知错误')
      return notice('unverified', true, this.recent.size, entry.expiresAt)
    }
    return notice('submitted', true, this.recent.size, entry.expiresAt)
  }
}
