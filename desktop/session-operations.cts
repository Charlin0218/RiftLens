import { isDeepStrictEqual } from 'node:util'

import type { ClientCommand } from './client-commands.cjs'
import {
  monitorIdentity,
  withLobby,
  type Read,
  type LobbySelection,
} from './lobby.cjs'
import type { LobbyIssue } from './lobby-provider.cjs'
import {
  parsePresets,
  inspectGrant,
  applyLockedPreset,
  type PresetPlan,
  type Grant,
  type PresetUpdate,
} from './preset-plan.cjs'
import {
  QueueFlow,
  queueRequest,
  startingRoom,
  type QueueResult,
} from './queue-flow.cjs'

export type OperationKind = 'preset' | 'queue'
export type OperationNotice = {
  kind: OperationKind
  active: boolean
  state:
    | QueueResult['state']
    | PresetUpdate['state']
    | LobbyIssue
    | 'login'
    | 'armed'
    | 'conflict'
    | 'room'
    | 'cancelled'
  action?: QueueResult['action']
  deadline?: number | null
  championId?: number
  result?: Extract<PresetUpdate, { state: 'finished' }>['result']
}
export type OperationQuestion =
  | {
      kind: 'preset'
      runes: boolean
      spells: boolean
      pageId?: number
      count: number
      isCurrentDraft: boolean
    }
  | {
      kind: 'queue'
      queueId?: number
      reconnect: boolean
      start: boolean
      delay: number
      mode?: 'solo' | 'party'
      minimum: number
      waitForInvitees: boolean
      timeout?: number
      estimated: boolean
    }
type Entry = {
  controller: AbortController
  selection: LobbySelection
  expiresAt: number
  cancel?: () => void
  last?: OperationNotice
  writing: boolean
}
type Queue = NonNullable<ReturnType<typeof queueRequest>>
type Permission =
  | { kind: 'preset'; plan: PresetPlan; grant: Grant }
  | { kind: 'queue'; plan: Queue }
type ArmResult =
  | { state: 'ready'; permission: Permission }
  | { state: OperationNotice['state'] & string; permission?: never }
type Schedule = (work: () => Promise<void>, ms: number) => () => void
function later(work: () => Promise<void>, ms: number) {
  const timer = setTimeout(() => void work(), ms)
  return () => clearTimeout(timer)
}
export class SessionOperations {
  private tasks = new Map<OperationKind, Entry>()
  private readonly uncertain = new Set<OperationKind>()
  private sequence = 0
  private readonly queue: QueueFlow
  constructor(
    private readonly current: () => LobbySelection | undefined,
    private readonly confirm: (question: OperationQuestion) => Promise<boolean>,
    private readonly notify: (notice: OperationNotice) => void,
    private readonly onChange: () => void,
    private readonly now: () => number = Date.now,
    private readonly schedule: Schedule = later,
  ) {
    this.queue = new QueueFlow(now)
  }

  private valid(entry: Entry) {
    const selection = this.current()
    return (
      !entry.controller.signal.aborted &&
      this.now() < entry.expiresAt &&
      selection?.id === entry.selection.id &&
      selection.server === entry.selection.server &&
      selection.connection === entry.selection.connection
    )
  }
  private publish(entry: Entry, notice: OperationNotice, disconnected = false) {
    if (this.tasks.get(notice.kind) !== entry) return
    if (notice.state === 'unverified') this.uncertain.add(notice.kind)
    if (!notice.active) this.clear(notice.kind)
    if (!isDeepStrictEqual(entry.last, notice)) {
      entry.last = notice
      this.notify(notice)
    }
    if (
      disconnected ||
      notice.state === 'login' ||
      notice.state === 'changed'
    ) {
      this.close()
      this.onChange()
    }
  }
  private clear(kind: OperationKind) {
    const entry = this.tasks.get(kind)
    this.tasks.delete(kind)
    entry?.controller.abort()
    entry?.cancel?.()
    if (kind === 'queue') this.queue.stop()
  }
  close() {
    this.clear('preset')
    this.clear('queue')
    this.uncertain.clear()
  }
  private stop(kind: OperationKind) {
    const entry = this.tasks.get(kind)
    if (kind === 'queue') this.queue.takeOver()
    if (entry?.writing) this.uncertain.add(kind)
    const state = this.uncertain.has(kind) ? 'unverified' : 'stopped'
    this.clear(kind)
    if (entry) this.notify({ kind, state, active: false })
    return state
  }
  async change(
    kind: OperationKind,
    input: unknown,
  ): Promise<OperationNotice['state']> {
    if (kind !== 'preset' && kind !== 'queue') return 'invalid'
    if (input === null) return this.stop(kind)
    if (this.tasks.has(kind)) return 'busy'
    const selection = this.current()
    if (!selection) return 'offline'
    const expiresAt = this.now() + (kind === 'preset' ? 30 : 120) * 60000
    const entry: Entry = {
      selection,
      controller: new AbortController(),
      expiresAt,
      writing: false,
    }
    this.uncertain.delete(kind)
    this.tasks.set(kind, entry)
    try {
      const result =
        kind === 'preset'
          ? await this.armPreset(entry, input)
          : await this.armQueue(entry, input)
      if (this.tasks.get(kind) !== entry) return 'cancelled'
      if (!this.valid(entry) || result.state !== 'ready') {
        const state =
          result.state !== 'ready' && this.valid(entry)
            ? result.state
            : this.now() >= entry.expiresAt
              ? 'expired'
              : 'changed'
        this.publish(
          entry,
          { kind, active: false, state },
          'disconnect' in result && result.disconnect === true,
        )
        return state
      }
      this.publish(entry, { kind, active: true, state: 'armed' })
      entry.cancel = this.schedule(() => this.poll(entry, result.permission), 0)
      return 'armed'
    } catch (reason) {
      console.warn(
        '准备大厅授权失败',
        kind,
        reason instanceof Error ? reason.name : '未知错误',
      )
      this.publish(entry, { kind, active: false, state: 'unavailable' })
      return 'unavailable'
    }
  }
  private monitored(kind: OperationKind, entry: Entry, read: Read) {
    return monitorIdentity(read, entry.selection, (state) => {
      if (this.tasks.get(kind) !== entry || entry.controller.signal.aborted)
        return
      this.publish(
        entry,
        { kind, active: false, state: entry.writing ? 'unverified' : state },
        true,
      )
    })
  }

  private async armPreset(entry: Entry, input: unknown): Promise<ArmResult> {
    const { selection } = entry
    const plan = parsePresets(input, selection.id)
    if (!plan) return { state: 'invalid' }
    const check = await withLobby(
      AbortSignal.any([entry.controller.signal, AbortSignal.timeout(12000)]),
      async (read, _submit, session) =>
        session.write
          ? inspectGrant(this.monitored('preset', entry, read), selection, plan)
          : ({ state: 'unsupported' } as const),
      selection.connection,
    )
    if (check.state !== 'ready') return check
    if (!this.valid(entry)) return { state: 'cancelled' }
    const { grant } = check
    const allowed = await this.confirm({
      kind: 'preset',
      runes: plan.runesEnabled,
      spells: plan.spellsEnabled,
      count: plan.entries.length,
      isCurrentDraft: !!grant.gameId,
      pageId: grant.kind === 'reuse' ? grant.pageId : undefined,
    })
    if (!allowed || !this.valid(entry)) return { state: 'cancelled' }
    return { state: 'ready', permission: { kind: 'preset', plan, grant } }
  }
  private async armQueue(entry: Entry, input: unknown): Promise<ArmResult> {
    const { selection } = entry
    const plan = queueRequest(
      input,
      selection.id,
      ++this.sequence,
      entry.expiresAt,
    )
    if (!plan) return { state: 'invalid' }
    const check = await withLobby(
      AbortSignal.any([entry.controller.signal, AbortSignal.timeout(12000)]),
      async (read, _submit, session) =>
        session.write
          ? startingRoom(this.monitored('queue', entry, read), selection, plan)
          : ({ state: 'unsupported' } as const),
      selection.connection,
    )
    if (check.state !== 'ready') return check
    if (!this.valid(entry)) return { state: 'cancelled' }
    const allowed = await this.confirm({
      kind: 'queue',
      queueId: plan.queueId,
      start: plan.start,
      reconnect: plan.reconnect,
      delay: plan.delaySeconds,
      mode: plan.mode,
      minimum: plan.minimumMembers,
      waitForInvitees: plan.waitForInvitees,
      estimated: plan.requeue === 'estimated-duration',
      timeout:
        plan.requeue === 'fixed-duration' ? plan.timeoutSeconds : undefined,
    })
    if (!allowed || !this.valid(entry)) return { state: 'cancelled' }
    if (!this.queue.configure(plan, check.party ?? undefined))
      return { state: 'invalid' }
    return { state: 'ready', permission: { kind: 'queue', plan } }
  }

  private async poll(entry: Entry, permission: Permission) {
    const { kind } = permission
    if (this.tasks.get(kind) !== entry) return
    if (!this.valid(entry)) {
      this.publish(entry, {
        kind,
        active: false,
        state: this.now() >= entry.expiresAt ? 'expired' : 'changed',
      })
      return
    }
    const signal = AbortSignal.any([
      entry.controller.signal,
      AbortSignal.timeout(kind === 'preset' ? 25000 : 12000),
    ])
    const isActive = () => !signal.aborted && this.valid(entry)
    try {
      const reply = await withLobby<QueueResult | PresetUpdate>(
        signal,
        async (source, _submit, session) => {
          const read = this.monitored(kind, entry, source)
          if (!session.write) return { state: 'unsupported' }
          const write = async (command: ClientCommand) => {
            if (!isActive()) throw new Error('大厅操作授权已失效')
            entry.writing = true
            return session.write!(command)
          }
          return permission.kind === 'preset'
            ? applyLockedPreset(
                read,
                write,
                entry.selection,
                permission.plan,
                permission.grant,
                signal,
                isActive,
              )
            : this.queue.tick(read, write, entry.selection, signal)
        },
        entry.selection.connection,
      )
      if (this.tasks.get(kind) !== entry) return
      if (!isActive()) {
        const state = entry.writing
          ? 'unverified'
          : signal.aborted
            ? 'timeout'
            : this.now() >= entry.expiresAt
              ? 'expired'
              : 'changed'
        this.publish(entry, { kind, active: false, state })
        return
      }
      entry.writing = false
      const action = 'action' in reply ? reply.action : undefined
      const active =
        [
          'idle',
          'selecting',
          'waiting',
          'countdown',
          'searching',
          'busy',
        ].includes(reply.state) ||
        (permission.kind === 'queue' &&
          permission.plan.reconnect &&
          reply.state === 'queue-timeout') ||
        (permission.kind === 'queue' &&
          reply.state === 'submitted' &&
          action !== 'reconnect' &&
          (permission.plan.reconnect || permission.plan.requeue !== 'never'))
      const notice: OperationNotice = { kind, active, state: reply.state }
      if ('action' in reply) {
        notice.action = reply.action
        notice.deadline = reply.deadline
      }
      if ('championId' in reply) notice.championId = reply.championId
      if ('result' in reply) notice.result = reply.result
      this.publish(
        entry,
        notice,
        'disconnect' in reply && reply.disconnect === true,
      )
      if (active && this.tasks.get(kind) === entry)
        entry.cancel = this.schedule(() => this.poll(entry, permission), 1000)
    } catch (reason) {
      console.warn(
        '大厅操作已停止',
        kind,
        reason instanceof Error ? reason.name : '未知错误',
      )
      this.publish(entry, {
        kind,
        active: false,
        state: entry.writing ? 'unverified' : 'unavailable',
      })
    }
  }
}
