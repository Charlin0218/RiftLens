import { isDeepStrictEqual } from 'node:util'

import { z } from 'zod'

import { matchesAccount, profile, type Selection } from './history.cjs'
import type { Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

const CURRENT = '/lol-summoner/v1/current-summoner'
const PHASE = '/lol-gameflow/v1/gameflow-phase'
const FLOW = '/lol-gameflow/v1/session'
const DRAFT = '/lol-champ-select/v1/session'
const MY_SELECTION = '/lol-champ-select/v1/session/my-selection'
const STYLES = '/lol-game-data/assets/v1/perkstyles.json'
const SPELLS = '/lol-game-data/assets/v1/summoner-spells.json'
const INVENTORY = '/lol-perks/v1/inventory'
const PAGES = '/lol-perks/v1/pages'
const CURRENT_PAGE = '/lol-perks/v1/currentpage'
const PAGE_NAME = 'RiftLens'

const id = z.int().positive()
const gameId = z.union([id, z.string().regex(/^[1-9]\d{0,19}$/)]).transform(String)
const account = z.string().regex(/^[a-f0-9]{64}$/)
const runes = z.strictObject({
  primaryStyleId: id,
  subStyleId: id,
  selectedPerkIds: z.array(id).length(9),
})
const spells = z.strictObject({ spell1Id: id, spell2Id: id })
const config = z.strictObject({
  selection: z.object({ id: account, server: z.string().regex(/^[A-Z0-9_-]{1,32}$/) }),
  account,
  gameId,
  queueId: id,
  phase: z.string(),
  position: z.string().toLowerCase(),
  championId: id.max(100000),
  preset: z.strictObject({ runes: runes.optional(), spells: spells.optional() }),
  // Only the caller's explicit grant for the dedicated page permits its reuse.
  pageId: id.optional(),
  pageRevision: z.string().min(1).max(4096).optional(),
  enabled: z.boolean(),
  authorized: z.boolean(),
  runesEnabled: z.boolean(),
  spellsEnabled: z.boolean(),
  manualOverride: z.boolean(),
  stop: z.boolean(),
  signal: z.instanceof(AbortSignal).optional(),
  isActive: z.custom<() => boolean>((value) => typeof value === 'function').optional(),
})
export type ConfigRequest = Omit<z.input<typeof config>, 'selection'> & {
  selection: Selection
}
type Runes = z.infer<typeof runes>
type Spells = z.infer<typeof spells>
export type ConfigCommand =
  | { kind: 'createRunePage'; name: string; primaryStyleId: number }
  | ({ kind: 'updateRunePage'; pageId: number; name: string } & Runes)
  | { kind: 'selectRunePage'; pageId: number }
  | ({ kind: 'setSummonerSpells' } & Spells)
type Write = (command: ConfigCommand) => Promise<unknown>
type State = 'ready' | 'disabled' | 'invalid' | 'changed' | 'manual' | 'unsupported'
  | 'denied' | 'limited' | 'stopped' | 'write-failed' | 'partial' | 'unverified'
type Item = {
  state: State
  applied: boolean
  verification: 'none' | 'unchanged' | 'verified' | 'unverified' | 'write-failed'
}
export type ConfigResult = Record<'runes' | 'spells', Item>
type Plan = ConfigResult & { steps: ConfigCommand['kind'][] }

const queues = new Map<number, string>([
  [400, 'CLASSIC'], [430, 'CLASSIC'], [480, 'SWIFTPLAY'], [490, 'CLASSIC'],
  [420, 'CLASSIC'], [440, 'CLASSIC'], [870, 'CLASSIC'], [880, 'CLASSIC'],
  [890, 'CLASSIC'], [1900, 'URF'], [1020, 'ONEFORALL'], [1400, 'ULTBOOK'],
  [1700, 'CHERRY'], [1710, 'CHERRY'], [1750, 'CHERRY'], [450, 'ARAM'],
])
const positions = ['top', 'jungle', 'middle', 'bottom', 'utility']
const flow = z.object({
  phase: z.literal('ChampSelect'),
  map: z.object({ gameMode: z.string().optional() }).optional(),
  gameData: z.object({
    gameId, isCustomGame: z.literal(false).optional(),
    queue: z.object({ id, gameMode: z.string().optional(), isCustom: z.literal(false).optional() }),
  }),
})
const cell = z.int().nonnegative()
const player = z.object({
  cellId: cell, puuid: z.string().optional(), summonerId: gameId.optional(),
  assignedPosition: z.string().toLowerCase(), championId: z.int(),
  championPickIntent: z.int().optional(), spell1Id: cell.optional(), spell2Id: cell.optional(),
})
const draft = z.object({
  gameId, queueId: id, localPlayerCellId: cell,
  isSpectating: z.literal(false).optional(), skipChampionSelect: z.literal(false).optional(),
  isCustomGame: z.literal(false).optional(),
  myTeam: z.array(z.object({ cellId: cell }).passthrough()),
  actions: z.array(z.array(z.object({
    actorCellId: z.int(), type: z.string(), championId: z.int(),
    completed: z.boolean(), isAllyAction: z.boolean().optional(), isInProgress: z.boolean().optional(),
  }))),
})
type Snapshot = z.output<typeof config>
type Self = NonNullable<ReturnType<typeof profile>>

class Halt extends Error {
  constructor(readonly state: State, options?: ErrorOptions) { super(state, options) }
}
function check(condition: unknown, state: State = 'changed'): asserts condition {
  if (!condition) throw new Halt(state)
}

type LockedChoice = Pick<Snapshot, 'gameId' | 'queueId' | 'championId' | 'position'>
function lockedCell(session: z.infer<typeof draft>, expected: LockedChoice, self: Self) {
  const local = session.localPlayerCellId
  const members = session.myTeam.filter((member) => member.cellId === local)
  check(members.length === 1 && session.gameId === expected.gameId &&
    session.queueId === expected.queueId)
  const own = player.safeParse(members[0]).data
  check(own && own.assignedPosition === expected.position &&
    own.championId === expected.championId &&
    (!own.championPickIntent || own.championPickIntent === expected.championId))
  check(own.puuid ? own.puuid === self.puuid : self.summoner && own.summonerId === self.summoner)
  check(!own.summonerId || own.summonerId === self.summoner)
  const picks = session.actions.flat().filter((action) =>
    action.actorCellId === local && action.type === 'pick')
  check(picks.length === 1 && picks[0].completed && picks[0].isAllyAction !== false &&
    !picks[0].isInProgress && picks[0].championId === expected.championId)
  return own
}

function knownPosition(queueId: number, position: string) {
  if (positions.includes(position)) return true
  // Queues without lanes may return an explicit empty position. Ranked queues must identify a lane.
  return position === '' && [450, 1700, 1710, 1750, 1900, 1020, 1400].includes(queueId)
}

export function lockedChoice(raw: unknown, self: Self): LockedChoice | null {
  const session = draft.safeParse(raw).data
  if (!session) return null
  const local = session.myTeam.find((member) => member.cellId === session.localPlayerCellId)
  const own = player.safeParse(local).data
  if (!own || own.championId <= 0 || !knownPosition(session.queueId, own.assignedPosition)) return null
  const choice = { gameId: session.gameId, queueId: session.queueId,
    championId: own.championId, position: own.assignedPosition }
  try {
    lockedCell(session, choice, self)
    return choice
  } catch (error) {
    if (error instanceof Halt) return null
    throw new Error('校验本人选人记录失败', { cause: error })
  }
}

const styleCatalog = z.object({
  schemaVersion: z.literal(2).optional(),
  styles: z.array(z.object({
    id, allowedSubStyles: z.array(id),
    slots: z.array(z.object({ type: z.string(), perks: z.array(id) })),
  })),
})
function validRunes(raw: unknown, target: Runes) {
  const styles = styleCatalog.safeParse(raw).data?.styles
  if (!styles || new Set(styles.map((style) => style.id)).size !== styles.length) return false
  const primary = styles.find((style) => style.id === target.primaryStyleId)
  const secondary = styles.find((style) => style.id === target.subStyleId)
  if (!primary || !secondary || primary === secondary || !primary.allowedSubStyles.includes(secondary.id))
    return false
  const slots = (style: typeof primary, type: string) =>
    style.slots.filter((slot) => slot.type === type)
  const key = slots(primary, 'kKeyStone')
  const main = slots(primary, 'kMixedRegularSplashable')
  const sub = slots(secondary, 'kMixedRegularSplashable')
  const stats = slots(primary, 'kStatMod')
  const ids = target.selectedPerkIds
  const rows = ids.slice(4, 6).map((choice) => sub.filter((slot) => slot.perks.includes(choice)))
  return key.length === 1 && main.length === 3 && sub.length === 3 && stats.length === 3 &&
    new Set(ids.slice(0, 6)).size === 6 &&
    [...key, ...main].every((slot, index) => slot.perks.includes(ids[index])) &&
    rows.every((matches) => matches.length === 1) && rows[0][0] !== rows[1][0] &&
    stats.every((slot, index) => slot.perks.includes(ids[index + 6]))
}

const spellCatalog = z.array(z.object({
  id, gameModes: z.array(z.string()), summonerLevel: cell.optional(),
}))
function validSpells(raw: unknown, target: Spells, mode: string, level?: number) {
  const list = spellCatalog.safeParse(raw).data
  return !!list && target.spell1Id !== target.spell2Id &&
    [target.spell1Id, target.spell2Id].every((choice) => {
      const matches = list.filter((spell) => spell.id === choice)
      return matches.length === 1 && matches[0].gameModes.includes(mode) &&
        (matches[0].summonerLevel ?? 0) <= (level ?? 0)
    })
}

const inventory = z.object({
  canAddCustomPage: z.boolean(), isCustomPageCreationUnlocked: z.boolean().optional(),
  customPageCount: cell.optional(), ownedPageCount: cell.optional(),
})
const page = z.object({
  id: z.int().refine((value) => value !== 0), name: z.string(), isEditable: z.boolean().optional(),
  isTemporary: z.boolean().optional(), isRecommendationOverride: z.boolean().optional(),
  primaryStyleId: z.int().optional(), subStyleId: z.int().optional(),
  selectedPerkIds: z.array(z.int()).optional(), lastModified: cell.optional(), isValid: z.boolean().optional(),
})
type Page = z.infer<typeof page>
const pages = z.array(page)
const current = z.union([z.int().refine((value) => value !== 0), page])
const selectionSpells = z.object({
  spell1Id: cell, spell2Id: cell, cellId: cell.optional(), championId: id.optional(),
  puuid: z.string().optional(), assignedPosition: z.string().toLowerCase().optional(),
})
function dedicated(item?: Page) {
  return item?.name === PAGE_NAME && item.isEditable === true &&
    item.isTemporary === false && item.isRecommendationOverride !== true
}
export function pageGrant(raw: unknown) {
  const list = pages.safeParse(raw).data
  if (!list || new Set(list.map((entry) => entry.id)).size !== list.length) return null
  const named = list.filter((entry) => entry.name === PAGE_NAME)
  if (!named.length) return { kind: 'create' } as const
  if (named.length !== 1 || !dedicated(named[0]) || named[0].id <= 0) return null
  return { kind: 'reuse', pageId: named[0].id, revision: JSON.stringify(named[0]) } as const
}
function sameRunes(item: Page, target: Runes) {
  return item.primaryStyleId === target.primaryStyleId &&
    item.subStyleId === target.subStyleId && isDeepStrictEqual(item.selectedPerkIds, target.selectedPerkIds)
}

function gate(request: ConfigRequest): State | undefined {
  if (request?.stop === true || request?.signal?.aborted) return 'stopped'
  if (request?.manualOverride === true) return 'manual'
  if (request?.enabled !== true || !(request.runesEnabled === true || request.spellsEnabled === true))
    return 'disabled'
  if (request.authorized !== true) return 'denied'
  if (!request.signal && request.isActive === undefined) return 'denied'
  if (request.isActive !== undefined) {
    if (typeof request.isActive !== 'function') return 'invalid'
    try {
      if (request.isActive() !== true) return 'stopped'
    } catch (error) {
      console.warn('英雄配置连接检查失败', error instanceof Error ? 'error' : 'unknown')
      return 'stopped'
    }
  }
}
function item(state: State, verification: Item['verification'] = 'none', applied = false): Item {
  return { state, applied, verification }
}

// Claims survive polling callbacks and changes to lane, champion, or preset.
type Claim = { cancelled?: State }
const attempts = new Map<string, Claim>()

function sessionReader(read: Read, request: ConfigRequest, expected: Snapshot, claim: Claim) {
  let identity: Self | undefined
  let local: number | undefined
  let level: number | undefined
  const mode = queues.get(expected.queueId)
  check(mode && knownPosition(expected.queueId, expected.position), 'unsupported')
  function guard() {
    const blocked = claim.cancelled ?? gate(request)
    if (blocked) throw new Halt(blocked)
    check(expected.signal === request.signal && !expected.signal?.aborted, 'stopped')
    check(isDeepStrictEqual(config.safeParse(request).data, expected))
  }
  async function get(path: string) {
    guard()
    const raw = await read(path)
    guard()
    return raw
  }
  async function context(previous?: Spells) {
    const raw = await get(CURRENT)
    const self = profile(raw)
    check(self && matchesAccount(self, request.selection) && (!identity || isDeepStrictEqual(self, identity)))
    identity = self
    level = z.object({ summonerLevel: cell }).safeParse(raw).data?.summonerLevel
    check(await get(PHASE) === 'ChampSelect')
    const live = flow.safeParse(await get(FLOW)).data
    check(live && live.gameData.gameId === expected.gameId && live.gameData.queue.id === expected.queueId)
    const queueMode = live.gameData.queue.gameMode
    const mapMode = live.map?.gameMode
    // 已有单双排连接可只提供双端队列号。任何明确的模式都必须与队列一致。
    check(queueMode !== undefined || mapMode !== undefined || expected.queueId === 420, 'unsupported')
    check((queueMode === undefined || queueMode === mode) && (mapMode === undefined || mapMode === mode))
    const session = draft.safeParse(await get(DRAFT)).data
    check(session)
    const own = lockedCell(session, expected, self)
    check(local === undefined || local === own.cellId)
    local = own.cellId
    if (previous) {
      check((own.spell1Id === undefined || own.spell1Id === previous.spell1Id) &&
        (own.spell2Id === undefined || own.spell2Id === previous.spell2Id), 'manual')
    }
  }
  async function readSpells() {
    const active = selectionSpells.safeParse(await get(MY_SELECTION)).data
    check(active, 'unverified')
    check((active.cellId === undefined || active.cellId === local) &&
      (active.championId === undefined || active.championId === expected.championId) &&
      (active.assignedPosition === undefined || active.assignedPosition === expected.position) &&
      (active.puuid === undefined || active.puuid === identity?.puuid))
    return { spell1Id: active.spell1Id, spell2Id: active.spell2Id }
  }
  return { guard, get, context, readSpells, mode, level: () => level }
}
type Reader = ReturnType<typeof sessionReader>

async function readPages(reader: Reader) {
  const list = pages.safeParse(await reader.get(PAGES)).data
  const active = current.safeParse(await reader.get(CURRENT_PAGE)).data
  check(list && active && new Set(list.map((entry) => entry.id)).size === list.length, 'unverified')
  const activeId = typeof active === 'number' ? active : active.id
  const selected = list.find((entry) => entry.id === activeId)
  check(selected, 'unverified')
  if (typeof active !== 'number') {
    for (const field of ['name', 'primaryStyleId', 'subStyleId', 'selectedPerkIds', 'isValid', 'lastModified'] as const)
      check(active[field] === undefined || isDeepStrictEqual(active[field], selected[field]), 'unverified')
  }
  // currentpage 可以只返回数字 ID。若返回对象，就不能用列表补齐其缺失的有效性。
  const isValid = selected.isValid === true && (typeof active === 'number' || active.isValid === true)
  return { list, selected, activeId, isValid }
}
type Pages = Awaited<ReturnType<typeof readPages>>
async function canCreate(reader: Reader) {
  const data = inventory.safeParse(await reader.get(INVENTORY)).data
  check(data, 'unverified')
  return data.canAddCustomPage && data.isCustomPageCreationUnlocked !== false &&
    (data.customPageCount === undefined || data.ownedPageCount === undefined ||
      data.customPageCount < data.ownedPageCount)
}

type RuneStep = Exclude<ConfigCommand['kind'], 'setSummonerSpells'>
function runeSteps(state: Pages, target: Runes, pageId: number | undefined, space: boolean): RuneStep[] | State {
  if (sameRunes(state.selected, target)) return state.isValid ? [] : 'unverified'
  const named = state.list.filter((entry) => entry.name === PAGE_NAME)
  if (pageId === undefined) {
    if (named.length) return 'denied'
    return space ? ['createRunePage', 'updateRunePage', 'selectRunePage'] : 'limited'
  }
  const owned = named[0]
  if (named.length !== 1 || owned.id !== pageId || !dedicated(owned)) return 'denied'
  const steps: RuneStep[] = []
  if (!sameRunes(owned, target)) steps.push('updateRunePage')
  else if (owned.isValid !== true) return 'unverified'
  if (state.activeId !== pageId) steps.push('selectRunePage')
  return steps
}

function runeCommand(kind: RuneStep, target: Runes, pageId?: number): ConfigCommand {
  const { primaryStyleId, subStyleId, selectedPerkIds } = target
  if (kind === 'createRunePage') return { kind, name: PAGE_NAME, primaryStyleId }
  check(pageId, 'unverified')
  if (kind === 'selectRunePage') return { kind, pageId }
  return { kind, pageId, name: PAGE_NAME, primaryStyleId, subStyleId, selectedPerkIds: [...selectedPerkIds] }
}

function verifyPage(before: Pages, after: Pages, kind: RuneStep, target: Runes, pageId: number, response: unknown) {
  const owned = after.list.find((entry) => entry.id === pageId)
  check(owned && dedicated(owned) && after.list.filter((entry) => entry.name === PAGE_NAME).length === 1,
    'unverified')
  if (kind === 'createRunePage') {
    // 新建空白页可以尚未填满，但必须明确返回当前有效性。
    check(owned.isValid !== undefined && !before.list.some((entry) => entry.id === pageId) &&
      owned.primaryStyleId === target.primaryStyleId, 'unverified')
    // A partial creation receipt cannot prove ownership of pre-populated slots.
    const created = page.partial().safeParse(response).data
    for (const field of ['name', 'primaryStyleId', 'subStyleId', 'selectedPerkIds', 'lastModified'] as const)
      check(created?.[field] === undefined || isDeepStrictEqual(created[field], owned[field]), 'unverified')
    check(created?.selectedPerkIds || !owned.selectedPerkIds?.some((entry) => entry !== 0), 'unverified')
  } else {
    check(owned.isValid === true && sameRunes(owned, target), 'unverified')
    if (after.activeId === pageId) check(after.isValid, 'unverified')
  }
  if (kind === 'selectRunePage') check(after.activeId === pageId, 'unverified')
  else check(after.activeId === before.activeId || (kind === 'createRunePage' && after.activeId === pageId), 'manual')
}

async function prepare(reader: Reader, expected: Snapshot, plan: Plan) {
  await reader.context()
  const { runes: target, spells: pair } = expected.preset
  if (expected.runesEnabled && (!target || !validRunes(await reader.get(STYLES), target)))
    plan.runes = item('invalid')
  if (expected.spellsEnabled && (!pair || !validSpells(await reader.get(SPELLS), pair, reader.mode, reader.level())))
    plan.spells = item('invalid')
  let baseline: Pages | undefined
  if (target && plan.runes.state === 'ready') {
    const space = await canCreate(reader)
    baseline = await readPages(reader)
    if (expected.pageRevision) {
      const owned = baseline.list.find((entry) => entry.id === expected.pageId)
      check(owned && JSON.stringify(owned) === expected.pageRevision, 'manual')
    }
    const steps = runeSteps(baseline, target, expected.pageId, space)
    if (typeof steps === 'string') plan.runes = item(steps, steps === 'unverified' ? 'unverified' : 'none')
    else if (!steps.length) plan.runes = item('ready', 'unchanged')
    else plan.steps.push(...steps)
  }
  let previous: Spells | undefined
  if (pair && plan.spells.state === 'ready') {
    previous = await reader.readSpells()
    if (isDeepStrictEqual(previous, pair)) plan.spells = item('ready', 'unchanged')
    else plan.steps.push('setSummonerSpells')
  }
  await reader.context()
  reader.guard()
  // Validate the complete request before allowing either enabled branch to run.
  if ([plan.runes, plan.spells].some((entry) => !['ready', 'disabled'].includes(entry.state))) {
    for (const entry of [plan.runes, plan.spells])
      if (entry.state === 'ready' && entry.verification === 'none') entry.state = 'stopped'
    plan.steps = []
  }
  return { baseline, previous }
}

// 写端抛错时，请求可能已经生效。只认适配器明确识别的拒绝，不解析异常文本。
function writeFailure(error: unknown): State {
  if (error instanceof LobbyError) {
    if (error.issue === 'denied' || error.issue === 'limited') return error.issue
    if (error.issue === 'badRequest' || error.issue === 'missing') return 'write-failed'
  }
  return 'unverified'
}

function canReadBack(command: ConfigCommand, response: unknown) {
  // 适配器直接返回资源。混有状态或错误的响应不能仅凭其中的页号或技能判定成功。
  if (response && typeof response === 'object' &&
    ['error', 'errorCode', 'state', 'status', 'success', 'ok'].some((key) => Object.hasOwn(response, key)))
    return false
  // 新建必须取得新页 ID，其他写端可以成功返回空正文。所有成功路径仍须独立回读。
  if (command.kind === 'createRunePage')
    return id.safeParse(response).success || page.partial().extend({ id }).safeParse(response).success
  if (response === undefined || response === '' || response === true) return true
  if (command.kind === 'setSummonerSpells') {
    const receipt = selectionSpells.safeParse(response).data
    return receipt?.spell1Id === command.spell1Id && receipt.spell2Id === command.spell2Id
  }
  if (command.kind === 'selectRunePage' && response === command.pageId) return true
  const receipt = page.safeParse(response).data
  return receipt?.id === command.pageId && receipt.isValid === true &&
    (command.kind === 'selectRunePage' || sameRunes(receipt, command))
}

async function execute(reader: Reader, write: Write, expected: Snapshot, plan: Plan,
  initial: Awaited<ReturnType<typeof prepare>>) {
  let { baseline } = initial
  let pageId = expected.pageId
  const { runes: target, spells: pair } = expected.preset
  async function checkLoadout(kind: ConfigCommand['kind']) {
    if (baseline) {
      const latest = await readPages(reader)
      if (kind === 'setSummonerSpells' && !latest.isValid) {
        const applied = plan.runes.applied
        plan.runes = item(applied ? 'partial' : 'unverified', 'unverified', applied)
        throw new Halt('stopped')
      }
      if (kind === 'selectRunePage')
        check(latest.list.find((entry) => entry.id === pageId)?.isValid === true, 'unverified')
      check(isDeepStrictEqual(latest, baseline), 'manual')
    }
    if (initial.previous)
      check(isDeepStrictEqual(await reader.readSpells(), initial.previous), 'manual')
  }
  for (const kind of [...plan.steps]) {
    const part = kind === 'setSummonerSpells' ? 'spells' : 'runes'
    const result = plan[part]
    // 分开读取的选人上下文和配置都可能失效，交叉复核以捕获等待期间的手改。
    await checkLoadout(kind)
    await reader.context(initial.previous)
    await checkLoadout(kind)
    if (kind === 'createRunePage') check(await canCreate(reader), 'limited')
    await reader.context(initial.previous)
    await checkLoadout(kind)
    let command: ConfigCommand
    if (kind === 'setSummonerSpells') {
      check(pair, 'invalid')
      command = { kind, spell1Id: pair.spell1Id, spell2Id: pair.spell2Id }
    } else {
      check(target && baseline, 'invalid')
      command = runeCommand(kind, target, pageId)
    }
    // 配置回读时可能已退出选人。阶段必须是提交前最后一个异步读取。
    check(await reader.get(PHASE) === 'ChampSelect')
    reader.guard()
    // A rejected transport may already have sent the command. Never retry it.
    result.verification = 'unverified'
    let response: unknown
    try {
      response = await write(command)
    } catch (error) {
      const state = writeFailure(error)
      if (state !== 'unverified') result.verification = 'write-failed'
      throw new Halt(state, { cause: error })
    }
    reader.guard()
    if (response === false) {
      result.verification = 'write-failed'
      throw new Halt('write-failed')
    }
    check(canReadBack(command, response), 'unverified')
    await reader.context()
    let manualChange = false
    if (kind === 'setSummonerSpells') {
      check(isDeepStrictEqual(await reader.readSpells(), pair), 'unverified')
    } else {
      check(target && baseline, 'invalid')
      if (kind === 'createRunePage') {
        pageId = z.union([id, z.object({ id }).transform((entry) => entry.id)]).safeParse(response).data
        check(pageId && !baseline.list.some((entry) => entry.id === pageId), 'unverified')
      }
      check(pageId, 'unverified')
      const after = await readPages(reader)
      verifyPage(baseline, after, kind, target, pageId, response)
      // An edit to the user's current page during our write must not become
      // the new baseline for a subsequent automatic selection.
      manualChange = baseline.activeId !== pageId && baseline.activeId === after.activeId &&
        !isDeepStrictEqual(baseline.selected, after.selected)
      baseline = after
    }
    await reader.context()
    reader.guard()
    result.applied = true
    result.verification = 'verified'
    check(!manualChange, 'manual')
    plan.steps.shift()
  }
}

function interrupted(plan: Plan, state: State) {
  const [next] = plan.steps
  const part = next === 'setSummonerSpells' ? 'spells' : 'runes'
  for (const key of ['runes', 'spells'] as const) {
    const result = plan[key]
    if (result.state !== 'ready' || result.verification === 'unchanged') continue
    if (result.applied) {
      if (key === 'runes' && next && part === 'runes') {
        result.state = 'partial'
        if (state === 'unverified') result.verification = 'unverified'
      }
      continue
    }
    result.state = key === 'spells' && part === 'runes' && next ? 'stopped' : state
    if (result.state === 'unverified') result.verification = 'unverified'
  }
  plan.steps = []
}

async function run(read: Read, request: ConfigRequest, write?: Write): Promise<Plan> {
  const blocked = gate(request)
  const plan: Plan = {
    runes: item(request?.runesEnabled === true ? 'ready' : 'disabled'),
    spells: item(request?.spellsEnabled === true ? 'ready' : 'disabled'),
    steps: [],
  }
  try {
    const expected = config.safeParse(request).data
    if (!expected) throw new Halt(blocked ?? 'invalid')
    check(expected.selection.id === expected.account, 'denied')
    const key = expected.account + ':' + expected.gameId
    const claim: Claim = {}
    if (write && blocked) {
      const active = attempts.get(key)
      if (active) active.cancelled = blocked
      else if (blocked === 'manual' || blocked === 'stopped') attempts.set(key, { cancelled: blocked })
    }
    if (blocked) throw new Halt(blocked)
    check(expected.phase === 'ChampSelect')
    const reader = sessionReader(read, request, expected, claim)
    if (write) {
      check(!attempts.has(key), 'stopped')
      attempts.set(key, claim)
    }
    const initial = await prepare(reader, expected, plan)
    if (write) await execute(reader, write, expected, plan, initial)
  } catch (error) {
    const reason = error instanceof Halt ? error.state : 'unverified'
    if (!(error instanceof Halt) || error.cause !== undefined || reason === 'write-failed')
      console.warn('英雄配置已中止', reason)
    // 提交后的超时既可能表现为网络异常，也可能先由 AbortSignal 中断回读。
    const pending = plan.runes.verification === 'unverified' || plan.spells.verification === 'unverified'
    const timedOut = request?.signal?.aborted && request.signal.reason?.name === 'TimeoutError'
    const uncertain = pending && (reason === 'unverified' || timedOut)
    interrupted(plan, uncertain ? 'unverified' : gate(request) ?? reason)
  }
  return plan
}

export function buildChampionConfigPlan(read: Read, request: ConfigRequest): Promise<Plan> {
  return run(read, request)
}

export async function applyChampionConfig(read: Read, write: Write, request: ConfigRequest): Promise<ConfigResult> {
  const { runes, spells } = await run(read, request, write)
  return { runes, spells }
}
