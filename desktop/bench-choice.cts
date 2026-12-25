import { types } from 'node:util'

import { z } from 'zod'

import type { profile } from './history.cjs'

type Self = NonNullable<ReturnType<typeof profile>>
type BenchDecision = { skip: string } | {
  move: { kind: 'bench'; gameId: string; cellId: number; championId: number; previousId: number }
}

// Accept data snapshots only. Never invoke a caller's accessors or proxy traps.
function isSnapshot(input: unknown) {
  const pending = [input]
  const seen = new WeakSet<object>()
  while (pending.length) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'function') return false
      continue
    }
    if (types.isProxy(value)) return false
    if (seen.has(value)) continue
    seen.add(value)
    const prototype = Object.getPrototypeOf(value)
    const keys = Reflect.ownKeys(value)
    if (Array.isArray(value)) {
      if (prototype !== Array.prototype || keys.length !== value.length + 1) return false
    } else if (prototype !== Object.prototype && prototype !== null) return false
    for (const key of keys) {
      const property = Object.getOwnPropertyDescriptor(value, key)
      if (typeof key !== 'string' || !property || !('value' in property)) return false
      pending.push(property.value)
    }
  }
  return true
}

const idString = z.string().regex(/^[1-9]\d{0,19}$/)
const identifier = z.union([z.int().positive(), idString]).transform(String)
const hero = z.int().positive().max(100000)
const cell = z.int().nonnegative()
const queueId = z.union([z.literal(450), z.literal(2400)])
const puuid = z.string().regex(/^[\w-]{1,128}$/).refine((value) =>
  !/^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner)$/i.test(value))
const identity = z.object({ puuid, summoner: idString.nullable(), account: idString.nullable() })
const ids = z.array(hero).nonempty().refine((values) => new Set(values).size === values.length)
const preferences = z.strictObject({ champions: ids, upgrade: z.boolean() })
const optionalFalse = z.literal(false).optional()
const matched = {
  isSpectating: optionalFalse, isSpectator: optionalFalse, isCustomGame: optionalFalse,
  gameType: z.literal('MATCHED_GAME').optional(), gameMode: z.string().optional(),
}
const gameflow = z.object({
  ...matched,
  phase: z.literal('ChampSelect'),
  map: z.object({ id: z.literal(12).optional(), gameMode: z.string().optional() }).optional(),
  gameData: z.object({
    ...matched,
    gameId: identifier, isCustomGame: z.literal(false), queueId: queueId.optional(),
    playerChampionSelections: z.array(z.object({ puuid: z.string(), championId: cell })).optional(),
    queue: z.object({
      ...matched, id: queueId, isCustom: optionalFalse,
      mapId: z.literal(12).optional(),
    }),
  }),
})

const member = z.object({
  cellId: cell, championId: hero.or(z.literal(0)), championPickIntent: cell.optional(),
  puuid: z.string().optional(), summonerId: identifier.or(z.literal(0)).optional(),
  accountId: identifier.or(z.literal(0)).optional(), isSelf: z.boolean().optional(),
  isSpectator: optionalFalse, isSpectating: optionalFalse, isPickIntenting: z.boolean().optional(),
})
const inactive = z.object({
  id: cell, cellId: cell, state: z.enum(['INVALID', 'AVAILABLE']),
})
const completedAction = z.object({
  actorCellId: cell, type: z.string().min(1), championId: z.int(),
  completed: z.literal(true), isInProgress: z.literal(false), isAllyAction: z.boolean().optional(),
})
const draft = z.object({
  ...matched,
  gameId: identifier, queueId, isCustomGame: z.literal(false), isSpectating: z.literal(false),
  skipChampionSelect: optionalFalse, benchEnabled: z.literal(true),
  timer: z.object({ phase: z.literal('FINALIZATION') }),
  localPlayerCellId: cell, myTeam: z.array(member).nonempty(), theirTeam: z.array(member).optional(),
  benchChampions: z.array(z.object({ championId: hero, isPriority: z.boolean().optional() })).nonempty(),
  actions: z.array(z.array(completedAction)), trades: z.array(inactive),
  pickOrderSwaps: z.array(inactive).optional(), positionSwaps: z.array(inactive).optional(),
  swaps: z.array(inactive).optional(), ongoingChampionSwap: z.null().optional(),
  ongoingTrade: z.null().optional(), isPickIntenting: optionalFalse,
  bans: z.object({ myTeamBans: z.array(z.int()), theirTeamBans: z.array(z.int()) }).optional(),
})

type Draft = z.infer<typeof draft>
type Member = z.infer<typeof member>

function matchesGame(session: Draft, flow: z.infer<typeof gameflow>) {
  const { gameData, map } = flow
  const { queue } = gameData
  if (gameData.gameId !== session.gameId || queue.id !== session.queueId ||
    (gameData.queueId !== undefined && gameData.queueId !== queue.id)) return false
  // HN10 lcu/match-history/games/q_450.json and q_2400.json, lines 7, 9, 11, 1577.
  const expected = queue.id === 450 ? 'ARAM' : 'KIWI'
  const modes = [queue.gameMode, map?.gameMode, gameData.gameMode, flow.gameMode, session.gameMode]
  return (queue.gameMode === expected || map?.gameMode === expected) &&
    modes.every((mode) => mode === undefined || mode === expected)
}

function localPlayer(session: Draft, self: Self) {
  const own = session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
  if (!own || !own.championId || own.isSelf === false) return null
  if (own.puuid === undefined && own.summonerId === undefined) return null
  if (own.puuid !== undefined && own.puuid !== self.puuid) return null
  if (own.summonerId !== undefined && own.summonerId !== self.summoner) return null
  if (own.accountId !== undefined && own.accountId !== self.account) return null
  const players = [...session.myTeam, ...(session.theirTeam ?? [])]
  if (new Set(players.map((player) => player.cellId)).size !== players.length) return null
  if (players.some((player) => player !== own && (
    player.isSelf || player.puuid === self.puuid || player.summonerId === self.summoner ||
    player.accountId === self.account || player.championId === own.championId
  ))) return null
  return own
}

// A matching completed pick is consistent with the assigned champion. A single
// snapshot cannot attribute that pick (or an earlier bench change) to a human.
function hasConflict(session: Draft, own: Member, bench: Set<number>) {
  if (own.isPickIntenting || own.championPickIntent !== 0 || bench.size !== session.benchChampions.length) return true
  const local = session.actions.flat().filter((action) => action.actorCellId === own.cellId)
  if (local.length > 1 || local.some((action) => action.type !== 'pick' ||
    action.isAllyAction === false || action.championId !== own.championId)) return true
  const players = [...session.myTeam, ...(session.theirTeam ?? [])]
  if (players.some((player) => bench.has(player.championId))) return true
  const bans = session.bans
  return !!bans && [...bans.myTeamBans, ...bans.theirTeamBans].some((championId) =>
    championId === own.championId || bench.has(championId))
}

export function chooseBench(
  rawDraft: unknown, rawGameflow: unknown, self: Self, available: unknown,
  plan: { champions: number[]; upgrade: boolean },
): BenchDecision {
  if (![rawDraft, rawGameflow, self, available, plan].every(isSnapshot))
    return { skip: '无法核实备选席数据' }
  const session = draft.safeParse(rawDraft).data
  const flow = gameflow.safeParse(rawGameflow).data
  if (!session || !flow || !matchesGame(session, flow))
    return { skip: '等待可核实的大乱斗备选阶段' }
  const player = identity.safeParse(self).data
  const own = player && localPlayer(session, player)
  if (!player || !own) return { skip: '无法核实本人位置与当前英雄' }
  const selections = flow.gameData.playerChampionSelections?.filter((entry) => entry.puuid === player.puuid)
  if (selections && (selections.length > 1 || selections.some((entry) => entry.championId !== own.championId)))
    return { skip: '两份快照中的本人选人记录不一致' }
  const bench = new Set(session.benchChampions.map((item) => item.championId))
  if (hasConflict(session, own, bench)) return { skip: '选人状态冲突，保留当前英雄' }

  // pickable-champion-ids returns number[]. Akari builds its Set from this array.
  const pickable = ids.safeParse(available).data
  const choice = preferences.safeParse(plan).data
  if (!pickable || !choice) return { skip: '缺少可信的可用英雄或优先级' }
  const previousId = own.championId
  const current = choice.champions.indexOf(previousId)
  if (current !== -1 && !choice.upgrade) return { skip: '当前英雄已在方案中' }
  const candidates = current === -1 ? choice.champions : choice.champions.slice(0, current)
  const allowed = new Set(pickable)
  const championId = candidates.find((candidate) => bench.has(candidate) && allowed.has(candidate))
  if (!championId) return { skip: '没有可换的更优英雄' }
  return { move: { kind: 'bench', gameId: session.gameId, cellId: own.cellId, championId, previousId } }
}
