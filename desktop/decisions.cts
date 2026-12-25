import { z } from 'zod'

import type { BenchMove } from './bench-schedule.cjs'
import type { profile } from './history.cjs'

const heroId = z.int().positive().max(100000)
const list = z
  .array(heroId)
  .max(5)
  .refine((ids) => new Set(ids).size === ids.length)
const lane = z.enum(['top', 'jungle', 'middle', 'bottom', 'utility'])
const delaySeconds = z.int().min(0).max(10)
const planSchema = z.strictObject({
  account: z.string().regex(/^[a-f0-9]{64}$/),
  profile: z.enum([
    'normal',
    'aram',
    'urf',
    'arena',
    'one-for-all',
    'ultimate',
    'bot',
    'custom',
    'ranked-default',
    'ranked-top',
    'ranked-jungle',
    'ranked-middle',
    'ranked-bottom',
    'ranked-utility',
  ]),
  accept: z.boolean(),
  delay: delaySeconds,
  pick: list,
  ban: list,
  lanes: z
    .partialRecord(lane, z.strictObject({ pick: list, ban: list }))
    .optional(),
  preselect: z.boolean().optional(),
  ignoreAllyIntent: z.boolean().optional(),
  lockMode: z.enum(['hover', 'delay', 'instant']).optional(),
  lockDelay: delaySeconds.optional(),
  banDelay: delaySeconds.optional(),
  banLockMode: z.enum(['hover', 'delay', 'instant']).optional(),
  bench: z
    .strictObject({
      champions: list.min(1),
      upgrade: z.boolean(),
      delaySeconds,
    })
    .optional(),
  playAgain: z.boolean(),
})
export type ActionPlan = z.infer<typeof planSchema>

function priorities(plan: ActionPlan, position: string) {
  const role = lane.safeParse(position.toLowerCase())
  const override = role.success ? plan.lanes?.[role.data] : undefined
  return {
    pick: override?.pick.length ? override.pick : plan.pick,
    ban: override?.ban.length ? override.ban : plan.ban,
  }
}
export function hasCandidates(plan: ActionPlan, kind: 'pick' | 'ban') {
  return (
    plan[kind].length > 0 ||
    Object.values(plan.lanes ?? {}).some((choice) => !!choice?.[kind].length)
  )
}
export function parsePlan(input: unknown, account: string) {
  const result = planSchema.safeParse(input)
  if (!result.success || result.data.account !== account) return null
  const plan = result.data
  const hasDraft = hasCandidates(plan, 'pick') || hasCandidates(plan, 'ban')
  if (hasDraft && plan.profile === 'aram') return null
  if (plan.bench && plan.profile !== 'aram') return null
  const positions = Object.keys(plan.lanes ?? {})
  if (positions.length && !['normal', 'ranked-default'].includes(plan.profile))
    return null
  for (const position of ['', ...positions]) {
    const choices = priorities(plan, position)
    if (choices.pick.some((id) => choices.ban.includes(id))) return null
  }
  return hasDraft || plan.bench || plan.accept || plan.playAgain ? plan : null
}

const gameId = z
  .union([z.int().positive(), z.string().regex(/^[1-9]\d{0,19}$/)])
  .transform(String)
const cellId = z.int().nonnegative()
const player = z.object({
  cellId,
  championId: z.int(),
  championPickIntent: z.int().optional(),
  assignedPosition: z.string().optional(),
  puuid: z.string().optional(),
  summonerId: z.union([z.int(), z.string()]).optional(),
})
const action = z.object({
  id: cellId,
  actorCellId: z.int(),
  type: z.string(),
  championId: z.int(),
  completed: z.boolean(),
  isInProgress: z.boolean().optional(),
  isAllyAction: z.boolean().optional(),
})
const draft = z.object({
  gameId,
  queueId: z.int().nonnegative().optional(),
  localPlayerCellId: cellId,
  myTeam: z.array(player).nonempty(),
  theirTeam: z.array(player),
  actions: z.array(z.array(action)),
  isSpectating: z.literal(false).optional(),
  isCustomGame: z.boolean().optional(),
  skipChampionSelect: z.literal(false).optional(),
  benchEnabled: z.literal(false).optional(),
  allowRerolling: z.literal(false).optional(),
  allowSubsetChampionPicks: z.literal(false).optional(),
  timer: z.object({ phase: z.enum(['PLANNING', 'BAN_PICK']) }),
  bans: z.object({
    myTeamBans: z.array(z.int()),
    theirTeamBans: z.array(z.int()),
  }),
})
const game = z.object({
  phase: z.string(),
  gameData: z.object({
    gameId,
    isCustomGame: z.boolean().optional(),
    isSpectating: z.literal(false).optional(),
    queue: z
      .object({ id: z.int(), isCustom: z.boolean().optional() })
      .optional(),
  }),
})
export function currentGame(raw: unknown, phase: string) {
  const result = game.safeParse(raw)
  if (!result.success || result.data.phase !== phase) return null
  const data = result.data.gameData
  if (phase !== 'ChampSelect' && (data.isCustomGame || data.queue?.isCustom))
    return null
  return data
}
export function isPending(raw: unknown) {
  return z
    .object({
      state: z.literal('InProgress'),
      playerResponse: z.literal('None'),
    })
    .safeParse(raw).success
}
function supports(plan: ActionPlan, queue: number, position: string) {
  if (plan.profile === 'normal') return [400, 430, 480, 490].includes(queue)
  if (plan.profile === 'urf') return queue === 1900
  if (plan.profile === 'arena') return [1700, 1710, 1750].includes(queue)
  if (plan.profile === 'one-for-all') return queue === 1020
  if (plan.profile === 'ultimate') return queue === 1400
  if (plan.profile === 'bot') return [870, 880, 890].includes(queue)
  return (
    [420, 440].includes(queue) &&
    (plan.profile === 'ranked-default' ||
      plan.profile === 'ranked-' + position.toLowerCase())
  )
}

export type DraftMove = {
  kind: 'ban' | 'pick'
  stage?: 'intent' | 'hover'
  gameId: string
  id: number
  championId: number
  cellId: number
}
export type Move =
  | DraftMove
  | BenchMove
  | { kind: 'accept' }
  | { kind: 'playAgain'; gameId: string }
export type Decision = { move: DraftMove } | { skip: string }

// During planning only the local player's uncompleted pick can receive
// an intent. A ban or a future pick is never executed ahead of its turn.
function localAction(session: z.infer<typeof draft>, preselect = false) {
  const planning = session.timer.phase === 'PLANNING'
  if (planning && !preselect) return null
  const actions = session.actions.flat()
  const active = actions.filter(
    (item) =>
      item.actorCellId === session.localPlayerCellId &&
      !item.completed &&
      (planning ? item.type === 'pick' : item.isInProgress),
  )
  const current = active[0]
  if (
    active.length !== 1 ||
    current.isAllyAction === false ||
    actions.filter((item) => item.id === current.id).length !== 1
  )
    return null
  return current
}

function blockedChampions(
  session: z.infer<typeof draft>,
  current: z.infer<typeof action>,
  ignoreAllyIntent: boolean,
) {
  const blocked = new Set([
    ...session.bans.myTeamBans,
    ...session.bans.theirTeamBans,
  ])
  for (const member of session.theirTeam) blocked.add(member.championId)
  for (const member of session.myTeam) {
    const teammate = member.cellId !== session.localPlayerCellId
    if (teammate || current.type === 'ban') blocked.add(member.championId)
    if (current.type === 'ban' || (teammate && !ignoreAllyIntent))
      blocked.add(member.championPickIntent ?? 0)
  }
  for (const item of session.actions.flat())
    if (item.id !== current.id && (item.completed || item.isInProgress))
      blocked.add(item.championId)
  return blocked
}

export function chooseDraft(
  raw: unknown,
  plan: ActionPlan,
  self: NonNullable<ReturnType<typeof profile>>,
  available: unknown,
  fallbackGame?: ReturnType<typeof currentGame>,
  preview?: DraftMove,
): Decision {
  const result = draft.safeParse(raw)
  if (!result.success) return { skip: '等待可核实的选禁阶段' }
  const session = result.data
  const local = session.myTeam.filter(
    (member) => member.cellId === session.localPlayerCellId,
  )
  const own = local[0]
  if (
    local.length !== 1 ||
    (own.puuid
      ? own.puuid !== self.puuid
      : !self.summoner || String(own.summonerId) !== self.summoner)
  )
    return { skip: '无法确认本人选人位置，请手动操作' }
  const queue =
    session.queueId ||
    (fallbackGame?.gameId === session.gameId ? fallbackGame.queue?.id : 0)
  if (plan.profile === 'custom') {
    if (
      session.isCustomGame !== true ||
      session.queueId !== 0 ||
      fallbackGame?.gameId !== session.gameId ||
      fallbackGame.isCustomGame !== true ||
      fallbackGame.queue?.id !== 0 ||
      fallbackGame.queue.isCustom === false
    )
      return { skip: '仅在大厅和选人信息均确认自定义对局时生效' }
  } else if (
    session.isCustomGame ||
    fallbackGame?.isCustomGame ||
    fallbackGame?.queue?.isCustom ||
    !queue ||
    !supports(plan, queue, own.assignedPosition ?? '')
  )
    return { skip: '队列或分路与方案不符，请手动操作' }
  const current = localAction(session, plan.preselect)
  if (!current) return { skip: '等待本人选禁回合' }
  const kind = current.type
  const choices = priorities(plan, own.assignedPosition ?? '')
  if ((kind !== 'ban' && kind !== 'pick') || !choices[kind].length)
    return { skip: '本回合由你手动操作' }
  const previous =
    preview?.kind === kind &&
    preview.gameId === session.gameId &&
    preview.cellId === own.cellId &&
    preview.id === current.id
      ? preview
      : undefined
  const intent = session.timer.phase === 'PLANNING'
  if (
    (intent &&
      own.championPickIntent &&
      own.championPickIntent !== previous?.championId) ||
    (current.championId !== 0 && current.championId !== previous?.championId) ||
    (kind === 'pick' &&
      own.championId > 0 &&
      own.championId !== previous?.championId)
  )
    return { skip: '已检测到手动选择，保留你的操作' }
  if (previous?.stage === 'hover' && current.championId !== previous.championId)
    return { skip: '未确认本人亮出的英雄，请手动锁定' }
  const eligible = z.array(heroId).safeParse(available)
  if (!eligible.success) return { skip: '缺少可用英雄列表，请手动操作' }
  const blocked = blockedChampions(session, current, !!plan.ignoreAllyIntent)
  const championId = choices[kind].find(
    (id) => eligible.data.includes(id) && !blocked.has(id),
  )
  if (!championId) return { skip: '候选均不可用，请手动操作' }
  if (previous?.stage === 'hover' && previous.championId !== championId)
    return { skip: '亮出后候选已变化，请手动锁定' }
  if (
    kind === 'pick' &&
    own.championPickIntent &&
    own.championPickIntent > 0 &&
    own.championPickIntent !== championId
  )
    return { skip: '你的预选与方案不同，请手动锁定' }
  const move: DraftMove = {
    kind,
    id: current.id,
    cellId: own.cellId,
    championId,
    gameId: session.gameId,
  }
  const lock = kind === 'pick' ? plan.lockMode : plan.banLockMode
  if (intent) move.stage = 'intent'
  else if (
    lock === 'hover' ||
    (lock === 'delay' && previous?.stage !== 'hover')
  )
    move.stage = 'hover'
  return { move }
}

export function draftKind(raw: unknown, preselect = false) {
  const snapshot = draft.safeParse(raw)
  if (!snapshot.success) return null
  const session = snapshot.data
  const current = localAction(session, preselect)
  if (current?.type !== 'pick' && current?.type !== 'ban') return null
  return { kind: current.type as 'pick' | 'ban', needsQueue: !session.queueId }
}
