import {
  checkIncoming,
  parseIncoming,
  validReplyText,
  type Incoming,
} from './away-reply.cjs'
import { withLobby, type LobbySelection } from './lobby.cjs'

const grantDuration = 30 * 60_000
const messageLifetime = 30_000
const maxRecipients = 5

export type ReplyNotice = {
  state:
    | 'disabled'
    | 'armed'
    | 'submitted'
    | 'unverified'
    | 'changed'
    | 'unavailable'
    | 'stopped'
    | 'expired'
    | 'limit'
    | 'invalid'
    | 'cancelled'
    | 'offline'
    | 'denied'
    | 'limited'
  active: boolean
  count: number
  expiresAt: number | null
  revision: number
}

type Grant = {
  selection: LobbySelection
  text: string
  controller: AbortController
  startedAt?: number
  timer?: NodeJS.Timeout
  seen: Set<string>
  recipients: Set<number>
  conversations: Set<string>
  lastSubmission: number
  checking: boolean
  writing: boolean
  count: number
}

function approvedText(input: unknown, account: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return
  const prototype = Object.getPrototypeOf(input)
  if (prototype !== Object.prototype && prototype !== null) return
  const value = input as Record<string, unknown>
  if (
    Object.keys(value).length === 2 &&
    value.account === account &&
    validReplyText(value.text)
  )
    return value.text
}

export class ReplySession {
  private grant?: Grant
  private notice: ReplyNotice = {
    state: 'disabled',
    active: false,
    count: 0,
    expiresAt: null,
    revision: 0,
  }

  constructor(
    private readonly current: () => LobbySelection | undefined,
    private readonly confirm: (text: string) => Promise<boolean>,
    private readonly notify: (notice: ReplyNotice) => void,
    private readonly now: () => number = Date.now,
  ) {}

  private publish(
    state: ReplyNotice['state'],
    count = 0,
    expiresAt: number | null = null,
  ) {
    this.notice = {
      state,
      count,
      active: expiresAt !== null,
      expiresAt,
      revision: this.notice.revision + 1,
    }
    this.notify(this.notice)
    return this.notice
  }

  private end(grant: Grant, state: ReplyNotice['state']) {
    if (this.grant !== grant) return this.notice
    this.grant = undefined
    clearTimeout(grant.timer)
    grant.controller.abort()
    return this.publish(grant.writing ? 'unverified' : state, grant.count)
  }

  stop() {
    return this.grant ? this.end(this.grant, 'stopped') : this.notice
  }

  private valid(grant: Grant) {
    if (this.grant !== grant) return false
    const current = this.current()
    if (
      !current ||
      current.connection !== grant.selection.connection ||
      current.id !== grant.selection.id ||
      current.server !== grant.selection.server
    ) {
      this.end(grant, 'changed')
      return false
    }
    const now = this.now()
    if (
      grant.startedAt !== undefined &&
      (now < grant.startedAt || now >= grant.startedAt + grantDuration)
    ) {
      this.end(grant, 'expired')
      return false
    }
    return true
  }

  async change(input: unknown): Promise<ReplyNotice> {
    if (input === null) return this.stop()
    if (this.grant) return this.notice
    const selection = this.current()
    if (!selection) return this.publish('offline')
    const text = approvedText(input, selection.id)
    if (!text) return this.publish('invalid')
    const provider = selection.connection
    if (!provider.observeMessages) return this.publish('unavailable')
    const grant: Grant = {
      selection: { ...selection },
      text,
      controller: new AbortController(),
      seen: new Set(),
      recipients: new Set(),
      conversations: new Set(),
      count: 0,
      lastSubmission: -Infinity,
      checking: false,
      writing: false,
    }
    this.grant = grant
    try {
      const accepted = await this.confirm(text)
      if (!this.valid(grant)) return this.notice
      if (!accepted) return this.end(grant, 'cancelled')
      await provider.observeMessages(
        grant.controller.signal,
        (raw) => this.receive(grant, raw),
        () => this.end(grant, 'unavailable'),
      )
      if (!this.valid(grant)) return this.notice
      grant.startedAt = this.now()
      grant.timer = setTimeout(() => this.end(grant, 'expired'), grantDuration)
      grant.timer.unref()
      return this.publish('armed', 0, grant.startedAt + grantDuration)
    } catch (reason) {
      if (!grant.controller.signal.aborted)
        console.warn(
          '离开回复订阅失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
      return this.end(grant, 'unavailable')
    }
  }

  private receive(grant: Grant, raw: unknown) {
    if (!this.valid(grant) || grant.startedAt === undefined) return
    const now = this.now()
    const incoming = parseIncoming(
      raw,
      Math.max(grant.startedAt, now - messageLifetime),
      now,
    )
    if (!incoming) return
    const key = incoming.conversationId + '/' + incoming.messageId
    if (
      grant.seen.has(key) ||
      grant.recipients.has(incoming.summonerId) ||
      grant.conversations.has(incoming.conversationId)
    )
      return
    if (grant.seen.size >= 256) return this.end(grant, 'limited')
    grant.seen.add(key)
    if (grant.checking || now - grant.lastSubmission < messageLifetime) return
    // parseIncoming validated this timestamp. Keep no raw event or chat body across awaits.
    const eventTime = Date.parse(
      (raw as { data: { timestamp: string } }).data.timestamp,
    )
    grant.checking = true
    void this.process(grant, incoming, eventTime)
  }

  private async process(grant: Grant, incoming: Incoming, eventTime: number) {
    const signal = AbortSignal.any([
      grant.controller.signal,
      AbortSignal.timeout(10_000),
    ])
    try {
      const result = await withLobby(
        signal,
        async (read, _submit, session) => {
          const state = await checkIncoming(read, grant.selection, incoming)
          if (state !== 'eligible') return { state }
          if (!session.write || !this.valid(grant) || signal.aborted)
            return { state: 'unavailable' }
          const now = this.now()
          if (now < eventTime || now - eventTime >= messageLifetime)
            return { state: 'skip' }
          grant.writing = true
          grant.recipients.add(incoming.summonerId)
          grant.conversations.add(incoming.conversationId)
          grant.lastSubmission = now
          await session.write({
            kind: 'reply',
            conversationId: incoming.conversationId,
            body: grant.text,
          })
          return { state: 'submitted' }
        },
        grant.selection.connection,
      )
      if (!this.valid(grant) || grant.startedAt === undefined) return
      const { state } = result
      if (state === 'skip') return
      if (state === 'denied' || state === 'limited') {
        grant.writing = false
        this.end(grant, state)
      } else if (state === 'submitted' && !signal.aborted) {
        grant.writing = false
        grant.count++
        if (grant.count >= maxRecipients) this.end(grant, 'limit')
        else
          this.publish(
            'submitted',
            grant.count,
            grant.startedAt + grantDuration,
          )
      } else {
        this.end(grant, state === 'changed' ? 'changed' : 'unavailable')
      }
    } catch (reason) {
      console.warn(
        '离开回复处理失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      this.end(grant, 'unavailable')
    } finally {
      grant.checking = false
    }
  }
}
