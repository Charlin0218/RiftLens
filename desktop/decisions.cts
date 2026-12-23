import { z } from 'zod'

import type { profile } from './history.cjs'

const heroId = z.int().positive().max(100000)
const list = z
  .array(heroId)
  .max(5)
  .refine((ids) => new Set(ids).size === ids.length)
const planSchema = z.strictObject({
  account: z.string().regex(/^[a-f0-9]{64}$/),
  profile: z.enum([
    'normal',
    'aram',
    'urf',
    'ranked-default',
    'ranked-top',
    'ranked-jungle',
    'ranked-middle',
    'ranked-bottom',
    'ranked-utility',
  ]),
  accept: z.boolean(),
  delay: z.int().min(0).max(10),
  pick: list,
  ban: list,
  playAgain: z.boolean(),
})
export type ActionPlan = z.infer<typeof planSchema>
export function parsePlan(input: unknown, account: string) {
  const result = planSchema.safeParse(input)
  if (!result.success || result.data.account !== account) return null
  const plan = result.data
  const hasDraft = plan.pick.length + plan.ban.length > 0
  if (hasDraft && plan.profile === 'aram') return null
  if (plan.pick.some((id) => plan.ban.includes(id))) return null
  return hasDraft || plan.accept || plan.playAgain ? plan : null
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
  isCustomGame: z.literal(false).optional(),
  skipChampionSelect: z.literal(false).optional(),
  benchEnabled: z.literal(false).optional(),
  timer: z.object({ phase: z.literal('BAN_PICK') }),
  bans: z.object({
    myTeamBans: z.array(z.int()),
    theirTeamBans: z.array(z.int()),
  }),
})
const game = z.object({
  phase: z.string(),
  gameData: z.object({
    gameId,
    isCustomGame: z.literal(false).optional(),
    queue: z.object({ id: z.int() }).optional(),
  }),
})
export function currentGame(raw: unknown, phase: string) {
  const result = game.safeParse(raw)
  return result.success && result.data.phase === phase
    ? result.data.gameData
    : null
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
  if (plan.profile === 'normal') return [400, 430, 490].includes(queue)
  if (plan.profile === 'urf') return [900, 1020].includes(queue)
  return (
    [420, 440].includes(queue) &&
    (plan.profile === 'ranked-default' ||
      plan.profile === 'ranked-' + position.toLowerCase())
  )
}

export type DraftMove = {
  kind: 'ban' | 'pick'
  gameId: string
  id: number
  championId: number
  cellId: number
}
export type Move =
  DraftMove | { kind: 'accept' } | { kind: 'playAgain'; gameId: string }
export type Decision = { move: DraftMove } | { skip: string }
export function chooseDraft(
  raw: unknown,
  plan: ActionPlan,
  self: NonNullable<ReturnType<typeof profile>>,
  available: unknown,
  fallbackGame?: ReturnType<typeof currentGame>,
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
  if (!queue || !supports(plan, queue, own.assignedPosition ?? ''))
    return { skip: '队列或分路与方案不符，请手动操作' }
  const actions = session.actions.flat()
  const active = actions.filter(
    (item) =>
      item.actorCellId === own.cellId && item.isInProgress && !item.completed,
  )
  const current = active[0]
  if (
    active.length !== 1 ||
    current.isAllyAction === false ||
    actions.filter((item) => item.id === current.id).length !== 1
  )
    return { skip: '等待本人选禁回合' }
  const kind = current.type
  if ((kind !== 'ban' && kind !== 'pick') || !plan[kind].length)
    return { skip: '本回合由你手动操作' }
  if (current.championId !== 0 || (kind === 'pick' && own.championId > 0))
    return { skip: '已检测到手动选择，保留你的操作' }
  const eligible = z.array(heroId).safeParse(available)
  if (!eligible.success) return { skip: '缺少可用英雄列表，请手动操作' }
  const blocked = new Set([
    ...session.bans.myTeamBans,
    ...session.bans.theirTeamBans,
  ])
  for (const member of [...session.myTeam, ...session.theirTeam])
    blocked.add(member.championId)
  for (const member of session.myTeam) {
    if (member.cellId !== own.cellId || kind === 'ban')
      blocked.add(member.championPickIntent ?? 0)
  }
  for (const item of actions)
    if (item.completed || item.isInProgress) blocked.add(item.championId)
  const championId = plan[kind].find(
    (id) => eligible.data.includes(id) && !blocked.has(id),
  )
  if (!championId) return { skip: '候选均不可用，请手动操作' }
  if (
    kind === 'pick' &&
    own.championPickIntent &&
    own.championPickIntent > 0 &&
    own.championPickIntent !== championId
  )
    return { skip: '你的预选与方案不同，请手动锁定' }
  return {
    move: {
      kind,
      id: current.id,
      cellId: own.cellId,
      championId,
      gameId: session.gameId,
    },
  }
}

export function draftKind(raw: unknown) {
  const snapshot = draft.safeParse(raw)
  if (!snapshot.success) return null
  const session = snapshot.data
  const current = session.actions
    .flat()
    .find(
      (item) =>
        item.actorCellId === session.localPlayerCellId &&
        item.isInProgress &&
        !item.completed,
    )
  if (current?.type !== 'pick' && current?.type !== 'ban') return null
  return { kind: current.type as 'pick' | 'ban', needsQueue: !session.queueId }
}
