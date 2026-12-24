import { isDeepStrictEqual } from 'node:util'

import { z } from 'zod'

import { matchesAccount, profile, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

// 参考 LeagueAkari（Hanxven，MIT）auto-gameflow 的房主检查、重连延时和排队计时。
// 轮询、传输和撤销信号由主进程负责。一次授权只管理自己发起的一次匹配及一次重排。
const current = '/lol-summoner/v1/current-summoner'
const phasePath = '/lol-gameflow/v1/gameflow-phase'
const sessionPath = '/lol-gameflow/v1/session'
const lobbyPath = '/lol-lobby/v2/lobby'
const searchPath = '/lol-matchmaking/v1/search'
const positive = z.int().positive()
const planSchema = z.strictObject({
  account: z.string().regex(/^[a-f0-9]{64}$/),
  version: positive,
  expiresAt: positive,
  reconnect: z.boolean().default(false),
  start: z.boolean().default(false),
  leaderConfirmed: z.boolean().default(false),
  queueId: positive.optional(),
  mode: z.enum(['solo', 'party']).optional(),
  minimumMembers: positive.max(24).default(1),
  waitForInvitees: z.boolean().default(true),
  delaySeconds: z.int().min(0).max(3600).default(5),
  requeue: z.enum(['never', 'fixed-duration', 'estimated-duration']).default('never'),
  timeoutSeconds: positive.optional(),
}).refine((plan) => {
  if (!plan.start) return plan.requeue === 'never'
  return plan.leaderConfirmed && !!plan.queueId && !!plan.mode &&
    (plan.mode !== 'solo' || plan.minimumMembers === 1) &&
    (plan.requeue !== 'fixed-duration' || !!plan.timeoutSeconds)
})

export type QueuePlan = z.input<typeof planSchema>
export type QueueSettings = Omit<QueuePlan, 'version' | 'expiresAt'>

export function queueRequest(input: unknown, account: string, version: number, expiresAt: number) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    'version' in input || 'expiresAt' in input) return null
  const plan = planSchema.safeParse({ ...input, version, expiresAt }).data
  if (!plan || plan.account !== account || !(plan.start || plan.reconnect)) return null
  return plan
}

// Hold only the private room identifier while a native confirmation is open.
export async function startingRoom(read: Read, selection: Selection, plan: Plan) {
  const self = profile(await read(current))
  if (!self || !matchesAccount(self, selection) || plan.account !== selection.id)
    return { state: 'changed' } as const
  if (!plan.start) return { state: 'ready', party: null } as const
  if (await read(phasePath) !== 'Lobby') return { state: 'room' } as const
  try {
    const lobby = inspectLobby(await read(lobbyPath), plan, self)
    if (!sameProfile(self, profile(await read(current)))) return { state: 'changed' } as const
    return { state: 'ready', party: lobby.room.party } as const
  } catch (reason) {
    if (reason instanceof Halt || reason instanceof z.ZodError) return { state: 'room' } as const
    throw new Error('核对当前匹配房间失败', { cause: reason })
  }
}

export type QueueCommand = { kind: 'reconnect' | 'startMatchmaking' | 'cancelMatchmaking' }
type Write = (command: QueueCommand) => Promise<unknown>
type State = 'disabled' | 'invalid' | 'expired' | 'stopped' | 'manual' | 'changed'
  | 'queue-timeout' | 'busy' | 'idle' | 'waiting' | 'countdown' | 'searching' | 'submitted' | 'done'
  | 'denied' | 'limited' | 'timeout' | 'unavailable' | 'write-failed' | 'unverified'
export type QueueResult = {
  state: State
  /** 仅表示本轮实际调用的命令，提交不等于服务端已生效。 */
  action: QueueCommand['kind'] | null
  /** 下一次可能动作的时间（毫秒）。到点仍需重新核验。 */
  deadline: number | null
}
function result(state: State, action: QueueResult['action'] = null, deadline: number | null = null): QueueResult {
  return { state, action, deadline }
}

type Plan = z.output<typeof planSchema>
type Self = NonNullable<ReturnType<typeof profile>>
class Halt extends Error {
  constructor(readonly state: State) {
    super(state)
  }
}
function requireState(condition: unknown, state: State = 'manual'): asserts condition {
  if (!condition) throw new Halt(state)
}

const identifier = z.union([positive, z.string().regex(/^[1-9]\d{0,19}$/)]).transform(String)
const key = z.string().min(1).max(128).regex(/^\S+$/)
const revision = z.union([z.int().nonnegative(), key]).optional()
const participant = z.object({
  puuid: z.string().regex(/^[\w-]{1,128}$/).refine((value) => !/^[-0]+$/.test(value)),
  summonerId: identifier.optional(),
})
const member = participant.extend({
  isLeader: z.boolean(), isBot: z.literal(false).optional(),
  isSpectator: z.literal(false).optional(), allowedStartActivity: z.boolean().optional(),
})
const regionFields = z.object({
  platformId: key.optional(),
  currentPlatformId: key.optional(),
})
const lobbySchema = z.object({
  version: revision,
  partyId: key,
  canStartActivity: z.boolean(),
  gameConfig: z.object({
    isCustom: z.literal(false), queueId: positive, gameMode: key,
    premadeSizeAllowed: z.boolean().optional(),
    allowablePremadeSizes: z.array(positive).optional(),
    maxLobbySize: positive.optional(),
  }),
  members: z.array(member).min(1).max(24),
  localMember: member,
  invitations: z.array(z.object({
    state: z.enum(['Pending', 'Requested', 'OnHold', 'Accepted', 'Declined', 'Joined', 'Kicked', 'Error']),
  })),
  restrictions: z.array(z.unknown()).optional(),
})
const seconds = z.number().nonnegative()
const searchSchema = z.object({
  searchId: key.optional(),
  version: revision,
  isCurrentlyInQueue: z.boolean(),
  searchState: key,
  lobbyId: z.string().optional(),
  queueId: z.int().nonnegative().optional(),
  timeInQueue: seconds.optional(),
  estimatedQueueTime: seconds.optional(),
  readyCheck: z.object({ state: key }).optional(),
  errors: z.array(z.object({ penaltyTimeRemaining: seconds })),
  lowPriorityData: z.object({
    penaltyTime: seconds, penaltyTimeRemaining: seconds,
  }).optional(),
})
const gameSchema = z.object({
  version: revision,
  phase: z.literal('Reconnect'),
  isSpectating: z.literal(false).optional(),
  gameData: z.object({
    gameId: identifier, isCustomGame: z.literal(false),
    queue: z.object({ id: positive, isCustom: z.literal(false).optional() }),
    teamOne: z.array(z.unknown()), teamTwo: z.array(z.unknown()),
  }),
})
function isSelf(player: z.infer<typeof participant>, self: Self) {
  return player.puuid === self.puuid &&
    (player.summonerId === undefined || player.summonerId === self.summoner)
}

function reconnectTarget(raw: unknown, self: Self) {
  const session = gameSchema.parse(raw)
  const game = session.gameData
  // 对方的身份可能被隐藏。只解析与本人标识相关的候选行，冲突或多行均拒绝。
  const own = [...game.teamOne, ...game.teamTwo].filter((row) => {
    if (!row || typeof row !== 'object') return false
    const player = row as Record<string, unknown>
    return player.puuid === self.puuid ||
      (self.summoner !== null && identifier.safeParse(player.summonerId).data === self.summoner)
  })
  requireState(own.length === 1, 'denied')
  const player = participant.extend({ isSpectator: z.literal(false).optional() }).parse(own[0])
  requireState(isSelf(player, self), 'denied')
  return { gameId: game.gameId, queueId: game.queue.id, version: session.version }
}

function inspectLobby(raw: unknown, plan: Plan, self: Self) {
  const lobby = lobbySchema.parse(raw)
  const { members, gameConfig, localMember } = lobby
  const leader = members.find((player) => player.isLeader)
  const roster = members.map((player) => player.puuid).sort()
  const summoners = members.flatMap((player) => player.summonerId ? [player.summonerId] : [])
  requireState(new Set(roster).size === roster.length &&
    new Set(summoners).size === summoners.length &&
    members.filter((player) => player.isLeader).length === 1)
  requireState(leader && isSelf(leader, self) && localMember.isLeader && isSelf(localMember, self), 'denied')
  requireState(members.every((player) => player === leader || player.summonerId !== self.summoner))
  requireState(plan.queueId === gameConfig.queueId && (plan.mode !== 'solo' || members.length === 1))
  const enough = members.length >= Math.max(plan.minimumMembers, plan.mode === 'party' ? 2 : 1)
  const invited = lobby.invitations.some(({ state }) =>
    ['Pending', 'OnHold', 'Requested', 'Accepted'].includes(state))
  const available = enough && (!plan.waitForInvitees || !invited) &&
    !lobby.restrictions?.length && gameConfig.premadeSizeAllowed !== false &&
    (!gameConfig.maxLobbySize || members.length <= gameConfig.maxLobbySize) &&
    (!gameConfig.allowablePremadeSizes?.length || gameConfig.allowablePremadeSizes.includes(members.length))
  return {
    room: { party: lobby.partyId, mode: gameConfig.gameMode, roster },
    version: lobby.version, available,
    canStart: lobby.canStartActivity && leader.allowedStartActivity !== false &&
      localMember.allowedStartActivity !== false,
  }
}

type Room = ReturnType<typeof inspectLobby>['room']
type Search = z.infer<typeof searchSchema>
type Run = {
  plan: Plan
  self?: Self
  stage: 'initial' | 'searching' | 'requeue' | 'done'
  party?: string
  room?: Room
  countdown?: { target: unknown; due: number }
  startedAt?: number
  startedSearchId?: string
  search?: { observedAt: number; elapsed: number; penalty: number; version: Search['version'] }
}
type Candidate =
  | { kind: 'reconnect'; target: ReturnType<typeof reconnectTarget> }
  | { kind: 'startMatchmaking' | 'cancelMatchmaking'; target: unknown }

function countdown(run: Run, candidate: Candidate, now: number, delay: number): Candidate | QueueResult {
  run.countdown ??= { target: candidate.target, due: now + delay * 1000 }
  requireState(isDeepStrictEqual(run.countdown.target, candidate.target))
  if (now < run.countdown.due)
    return result('countdown', null, Math.min(run.plan.expiresAt, run.countdown.due))
  return candidate
}

// 同房重排后计时也可能比上一次大。对照开排时刻和相邻观测，只容许不足一秒的取整偏差。
const clockToleranceMs = 1000
function timeoutAction(run: Run, search: Search, target: unknown, now: number): Candidate | QueueResult {
  const { plan, startedAt } = run
  const elapsed = search.timeInQueue
  requireState(startedAt !== undefined && elapsed !== undefined && run.room)
  requireState(search.isCurrentlyInQueue && search.searchState === 'Searching' &&
    search.lobbyId === run.room.party && search.queueId === plan.queueId)
  if (run.startedSearchId) requireState(search.searchId === run.startedSearchId)
  const ageMs = now - startedAt
  requireState(ageMs >= 0 && Math.abs(ageMs - elapsed * 1000) < clockToleranceMs)
  const penalty = search.lowPriorityData?.penaltyTime ?? 0
  const previous = run.search
  if (previous) {
    const interval = now - previous.observedAt
    const progress = (elapsed - previous.elapsed) * 1000
    requireState(interval >= 0 && progress >= 0 && Math.abs(interval - progress) < clockToleranceMs)
    requireState(search.version === previous.version && penalty === previous.penalty)
  }
  run.search = { observedAt: now, elapsed, penalty, version: search.version }
  const threshold = plan.requeue === 'fixed-duration' ? plan.timeoutSeconds : search.estimatedQueueTime
  if (!threshold || search.lowPriorityData?.penaltyTimeRemaining || search.errors.length)
    return result('searching')
  const remaining = threshold + penalty - Math.min(ageMs / 1000, elapsed)
  if (remaining > 0)
    return result('searching', null, Math.min(plan.expiresAt, now + Math.ceil(remaining * 1000)))
  // A room, timestamps and a version cannot distinguish a user's instant restart.
  if (!run.startedSearchId) {
    run.stage = 'done'
    return result('queue-timeout')
  }
  return { kind: 'cancelMatchmaking', target: { target, threshold } }
}

async function readSearch(read: Read, initial: boolean) {
  try {
    return searchSchema.parse(await read(searchPath))
  } catch (reason) {
    // 上游 lc-state 初始化允许尚未创建搜索资源。仅首次开始前适用，不能推断取消成功。
    if (initial && reason instanceof LobbyError && reason.issue === 'missing') return null
    throw reason
  }
}

async function queueAction(
  read: Read, run: Run, self: Self, now: () => number,
): Promise<Candidate | QueueResult> {
  const lobby = inspectLobby(await read(lobbyPath), run.plan, self)
  const { room } = lobby
  run.party ??= room.party
  requireState(run.party === room.party)
  if (run.room) requireState(isDeepStrictEqual(room, run.room))
  const search = await readSearch(read, run.stage === 'initial')
  requireState(!search?.readyCheck || search.readyCheck.state === 'Invalid')
  const target = {
    room, version: lobby.version, searchVersion: search?.version,
    searchState: search?.searchState, queueId: search?.queueId, lobbyId: search?.lobbyId,
  }
  if (run.stage === 'searching') {
    requireState(lobby.available && search)
    return timeoutAction(run, search, target, now())
  }
  if (search) {
    requireState(!search.isCurrentlyInQueue &&
      (search.searchState === 'Invalid' || (run.stage === 'requeue' && search.searchState === 'Canceled')))
    requireState(!search.queueId || search.queueId === run.plan.queueId)
    requireState(!search.lobbyId || search.lobbyId === room.party)
  }
  if (!lobby.available || !lobby.canStart || search?.errors.length ||
      search?.lowPriorityData?.penaltyTimeRemaining) {
    requireState(run.stage === 'initial' && !run.countdown)
    return result('waiting')
  }
  run.room = room
  return countdown(run, { kind: 'startMatchmaking', target }, now(), run.plan.delaySeconds)
}

// 仅由能证明本次取消归属的 Provider 生成。HTTP 成功、空响应或回到 Lobby 均不足以证明。
const ownership = z.strictObject({ startedSearchId: key })
const cancellation = z.strictObject({ cancelledByThisRequest: z.literal(true) })
function failure(reason: unknown, action: QueueResult['action'], returned: boolean): State {
  if (reason instanceof Halt) return reason.state
  if (action) {
    if (!returned && reason instanceof LobbyError) {
      if (reason.issue === 'denied' || reason.issue === 'limited') return reason.issue
      if (reason.issue === 'badRequest' || reason.issue === 'missing') return 'write-failed'
    }
    return 'unverified'
  }
  if (reason instanceof z.ZodError) return 'invalid'
  if (reason instanceof LobbyError) {
    const issue = reason.issue
    if (issue === 'denied' || issue === 'timeout' || issue === 'limited') return issue
  }
  return 'unavailable'
}

export class QueueFlow {
  private run?: Run
  private inactive: State = 'disabled'
  private version = 0
  private busy = false
  private readonly reconnectAttempts = new Set<string>()

  constructor(private readonly now: () => number = Date.now) {}

  /** 配置变更会废弃旧轮次。重新启用须使用更高版本，不能用旧计划恢复。 */
  configure(input: QueuePlan, party?: string): boolean {
    // 旧确认可能晚于新授权返回，拒绝它时必须保留当前倒计时和在途核验。
    const plan = planSchema.safeParse(input).data
    const incoming = plan?.version ?? positive.safeParse(input?.version).data
    if (incoming !== undefined && incoming <= this.version) return false
    if (!plan) {
      this.disarm('invalid')
      return false
    }
    this.version = plan.version
    const now = this.now()
    if (!Number.isFinite(now) || now >= plan.expiresAt) {
      this.disarm('expired')
      return false
    }
    if (plan.start || plan.reconnect) {
      this.run = { plan, stage: plan.start ? 'initial' : 'done', party }
    } else {
      this.disarm('disabled')
    }
    return true
  }

  stop() {
    this.disarm('stopped')
  }

  takeOver() {
    this.disarm('manual')
  }

  private disarm(state: State) {
    this.run = undefined
    this.inactive = state
  }

  private reconnectKey(run: Run, gameId: string) {
    // 账号摘要已包含大区，不同账号或大区可能出现同一局号。
    return JSON.stringify([run.plan.account, gameId])
  }

  private async propose(
    read: Read, run: Run, self: Self, phase: string,
  ): Promise<Candidate | QueueResult> {
    if (run.stage !== 'done') {
      const expected = run.stage === 'searching' ? 'Matchmaking' : 'Lobby'
      if (phase === expected) return queueAction(read, run, self, this.now)
      // 手动开始、手动取消或已离开房间，原授权不可在下次回房时复活。
      run.stage = 'done'
      run.countdown = undefined
      if (!run.plan.reconnect || phase === 'Lobby' || phase === 'Matchmaking')
        throw new Halt('manual')
    }
    if (phase !== 'Reconnect' || !run.plan.reconnect) {
      run.countdown = undefined
      return result(run.plan.reconnect ? 'idle' : 'done')
    }
    const target = reconnectTarget(await read(sessionPath), self)
    if (this.reconnectAttempts.has(this.reconnectKey(run, target.gameId))) return result('done')
    return countdown(run, { kind: 'reconnect', target }, this.now(), 10)
  }

  private submitted(run: Run, kind: QueueCommand['kind'], sentAt: number, receipt: unknown) {
    run.countdown = undefined
    if (kind === 'cancelMatchmaking') {
      requireState(cancellation.safeParse(receipt).success, 'unverified')
      run.stage = 'requeue'
    } else if (kind === 'startMatchmaking') {
      run.startedAt = sentAt
      run.startedSearchId = ownership.safeParse(receipt).data?.startedSearchId
      run.stage = run.stage === 'initial' && run.plan.requeue !== 'never' ? 'searching' : 'done'
    }
  }

  async tick(read: Read, write: Write, selection: Selection, signal: AbortSignal): Promise<QueueResult> {
    const run = this.run
    if (!run) return result(this.inactive)
    if (this.busy) return result('busy')
    this.busy = true
    let action: QueueResult['action'] = null
    let returned = false
    const check = () => {
      requireState(this.run === run, this.run ? 'stopped' : this.inactive)
      requireState(signal && signal.aborted === false, 'stopped')
      requireState(selection?.id === run.plan.account, 'changed')
      const now = this.now()
      requireState(Number.isFinite(now) && now < run.plan.expiresAt, 'expired')
      return now
    }
    const guarded: Read = async (path) => {
      check()
      const value = await read(path)
      check()
      return value
    }
    const account = async () => {
      const raw = await guarded(current)
      const self = profile(raw)
      requireState(self && matchesAccount(self, selection) &&
        (!run.self || sameProfile(run.self, self)), 'changed')
      const region = regionFields.parse(raw)
      requireState(Object.values(region).every((value) =>
        value === undefined || value.toUpperCase() === selection.server), 'changed')
      run.self = self
      return self
    }
    try {
      check()
      if (run.stage === 'done' && !run.plan.reconnect) return result('done')
      const self = await account()
      const phase = key.parse(await guarded(phasePath))
      const first = await this.propose(guarded, run, self, phase)
      if ('state' in first) {
        await account()
        check()
        return first
      }
      const second = await this.propose(guarded, run, self, phase)
      requireState(isDeepStrictEqual(first, second))
      requireState(await guarded(phasePath) === phase)
      await account()
      const sentAt = check()
      if (first.kind === 'cancelMatchmaking') {
        // 阶段和账号核验也可能阻塞，不能用过期的搜索快照取消。
        requireState(run.search && sentAt >= run.search.observedAt &&
          sentAt - run.search.observedAt < clockToleranceMs)
      }
      action = first.kind
      // 在调用写端之前占用重连机会，异常和回读失败均不自动重试。
      if (first.kind === 'reconnect') this.reconnectAttempts.add(this.reconnectKey(run, first.target.gameId))
      const receipt = await write({ kind: first.kind })
      returned = true
      check()
      await account()
      check()
      this.submitted(run, first.kind, sentAt, receipt)
      return result('submitted', action)
    } catch (reason) {
      if (this.run !== run) return result(this.run ? 'stopped' : this.inactive, action)
      const state = signal?.aborted ? 'stopped' : failure(reason, action, returned)
      this.disarm(state)
      return result(state, action)
    } finally {
      this.busy = false
    }
  }
}
