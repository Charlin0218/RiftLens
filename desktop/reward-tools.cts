import { randomUUID } from 'node:crypto'

import { matchesAccount, profile, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

type Row = Record<string, unknown>
type Player = NonNullable<ReturnType<typeof profile>>
type Failure = { state: 'changed' | 'region' | 'invalid' | 'missing' | 'unsupported'
  | 'denied' | 'limited' | 'timeout' | 'unavailable' | 'cancelled' }
type Option = {
  optionKey: string
  name: string | null
  quantity: number | null
  selected: boolean | null
  selectable: boolean | null
}
type Group = {
  groupKey: string
  name: string | null
  expiresAt: number | null
  expired: boolean | null
  minChoices: number | null
  maxChoices: number | null
  canSubmit: false
  options: Option[]
}
export type RewardResult = Failure | { state: 'ready'; groups: Group[] }

const snapshotLifetimeMs = 60_000
const current = '/lol-summoner/v1/current-summoner'
const grants = '/lol-rewards/v1/grants?status=PENDING_SELECTION'
const missions = '/lol-missions/v1/missions'
const invalid = { state: 'invalid' } as const
const cancelled = { state: 'cancelled' } as const

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function failure(reason: unknown): Failure {
  if (reason instanceof LobbyError) {
    switch (reason.issue) {
      case 'badRequest': return { state: 'unsupported' }
      case 'missing':
      case 'denied':
      case 'limited':
      case 'timeout': return { state: reason.issue }
    }
  }
  console.warn('待选奖励读取失败')
  return { state: 'unavailable' }
}

function conflict(source: Row, self: Player, server: string): Failure | null {
  for (const value of [source.platformId, source.currentPlatformId, source.region]) {
    if (value !== undefined && (typeof value !== 'string' || value.toUpperCase() !== server))
      return { state: 'region' }
  }
  for (const [value, expected] of [[source.summonerId, self.summoner],
    [source.accountId, self.account], [source.currentAccountId, self.account]]) {
    if (value !== undefined && (!expected ||
      (typeof value !== 'string' && !Number.isSafeInteger(value)) || String(value) !== expected)) return invalid
  }
  if (source.puuid !== undefined && source.puuid !== self.puuid) return invalid
  if (source.granteeId !== undefined && ![self.puuid, self.account, self.summoner]
    .some(owner => owner && owner === source.granteeId)) return invalid
  return null
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && !!value && value.trim() === value && !/[\p{C}]/u.test(value)
}

// Reject identifiers even when a different row echoes them in a localized title.
function collectPrivate(value: unknown, hidden: Set<string>) {
  for (const [field, item] of Object.entries(row(value))) {
    if (/Ids$/i.test(field) && Array.isArray(item)) {
      for (const key of item) if (identifier(key)) hidden.add(key.toLowerCase())
    }
    if (/(?:id|key|token|password|secret|authorization|session|internalName|uniqueName|rewardGroup)$/i.test(field)
      && (typeof item === 'string' || typeof item === 'number') && item !== '')
      hidden.add(String(item).toLowerCase())
  }
}

function label(value: unknown, hidden: Set<string>) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '()（）·&-]{0,79}$/u.test(text) ||
    !/\p{L}/u.test(text) || /[a-z0-9]{24}|[a-f0-9]{8}-[a-f0-9]{4}-|\d{7}/i.test(text) ||
    /bearer|password|session|token|puuid|accountId|summonerId/i.test(text)) return null
  const normalized = text.toLowerCase()
  const words = normalized.split(/[^a-z0-9]+/)
  const numbers = normalized.split(/\D+/)
  for (const secret of hidden) {
    if (/^\d+$/.test(secret) ? numbers.includes(secret) :
      secret.length > 1 ? normalized.includes(secret) : words.includes(secret) || normalized === secret) return null
  }
  return text
}

function count(value: unknown, limit: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= limit ? value : null
}

function optionsFor(source: Row, isMission: boolean, ids: unknown, hidden: Set<string>): Option[] | null {
  if (!Array.isArray(source.rewards) || !source.rewards.length) return null
  const bundles = new Map<string, Row[]>()
  for (const value of source.rewards) {
    const reward = row(value)
    const key = isMission ? reward.rewardGroup : reward.id
    if (!identifier(key) || (!isMission && bundles.has(key))) return null
    const bundle = bundles.get(key) ?? []
    bundle.push(reward)
    bundles.set(key, bundle)
  }
  const selected = new Set<string>()
  if (!isMission && ids != null) {
    if (!Array.isArray(ids)) return null
    for (const key of ids) {
      if (!identifier(key) || !bundles.has(key) || selected.has(key)) return null
      selected.add(key)
    }
  }
  return Array.from(bundles, ([key, bundle]) => {
    const names = bundle.map(reward => label(isMission ? reward.description : row(reward.localizations).title, hidden))
    const flags = new Set(bundle.map(reward => reward.rewardGroupSelected))
    const flag = isMission ? (flags.size === 1 ? bundle[0].rewardGroupSelected : null)
      : ids == null ? null : selected.has(key)
    return {
      optionKey: randomUUID(),
      name: names.every(Boolean) ? label(names.join(' · '), hidden) : null,
      quantity: bundle.length === 1 ? count(bundle[0].quantity, 0x7fffffff) : null,
      selected: typeof flag === 'boolean' ? flag : null,
      selectable: isMission && bundle.some(reward => reward.rewardFulfilled === true) ? false : null,
    }
  })
}

function groupFor(entry: Row, isMission: boolean, hidden: Set<string>, now: number): Group | null {
  const info = row(entry.info)
  const source = isMission ? entry : row(entry.rewardGroup)
  if (!isMission && (!identifier(source.id) || source.id !== info.rewardGroupId)) return null
  const options = optionsFor(source, isMission, info.selectedIds, hidden)
  if (!options) return null
  const strategy = row(isMission ? source.rewardStrategy : source.selectionStrategyConfig)
  const minChoices = isMission ? count(strategy.selectMinGroupCount, 65535)
    : count(strategy.minSelectionsAllowed, 0xffffffff)
  const maxChoices = isMission ? count(strategy.selectMaxGroupCount, 65535)
    : count(strategy.maxSelectionsAllowed, 0xffffffff)
  const selected = options.filter(option => option.selected === true).length
  if ((minChoices !== null && minChoices > options.length) ||
    (maxChoices !== null && (maxChoices < selected || (minChoices !== null && minChoices > maxChoices)))) return null

  // Only the mission has an end time. Do not convert seconds, infer a grant
  // deadline from dateCreated, or treat an inactive group as expired.
  const end = isMission ? source.endTime : null
  const expiresAt = typeof end === 'number' && Number.isSafeInteger(end) &&
    end >= 1e12 && end < 1e13 ? end : null
  const expired = expiresAt === null ? null : expiresAt <= now
  const isBlocked = expired || maxChoices === selected || (!isMission &&
    (source.active === false || source.rewardStrategy === 'ALL' || source.rewardStrategy === 'RANDOM'))
  // The mission group's strategy is an open string, with no published enum.
  const isChoice = !isMission && source.active === true && source.rewardStrategy === 'SELECTION' &&
    minChoices !== null && maxChoices !== null && maxChoices <= options.length
  for (const option of options) {
    if (isBlocked || option.selected) option.selectable = false
    else if (isChoice && option.selected === false) option.selectable = true
  }
  return {
    groupKey: randomUUID(),
    name: label(isMission ? source.title : row(source.localizations).title, hidden),
    expiresAt, expired, minChoices, maxChoices, canSubmit: false, options,
  }
}

function inspect(raw: unknown, isMission: boolean, self: Player, server: string, hidden: Set<string>) {
  if (raw == null) return { state: 'missing' } as const
  if (!Array.isArray(raw)) return invalid
  const pending: Row[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    const entry = row(value)
    const info = isMission ? entry : row(entry.info)
    const source = isMission ? entry : row(entry.rewardGroup)
    const rewards: unknown[] = Array.isArray(source.rewards) ? source.rewards : []
    const elements: unknown[] = Array.isArray(info.grantElements) ? info.grantElements : []
    collectPrivate(info.grantorDescription, hidden)
    collectPrivate(info.messageParameters, hidden)
    for (const item of [entry, info, source, ...rewards.map(row), ...elements.map(row)]) {
      const blocked = conflict(item, self, server)
      if (blocked) return blocked
      collectPrivate(item, hidden)
      collectPrivate(item.localizations, hidden)
    }
    if (!identifier(info.status) || (!isMission && !['FAILED', 'FULFILLED', 'PENDING_SELECTION',
      'PENDING_FULFILLMENT'].includes(info.status))) return invalid
    if (info.status !== (isMission ? 'SELECT_REWARDS' : 'PENDING_SELECTION')) continue
    if (!identifier(info.id) || seen.has(info.id)) return invalid
    seen.add(info.id)
    pending.push(entry)
  }
  return { state: 'ready', pending } as const
}

function connection(selection: Selection) {
  return 'connection' in selection ? selection.connection : undefined
}

// The keys are display references only. No grant IDs, raw responses or write
// capability survive the read, even for a valid snapshot.
export class RewardSession {
  #revision = 0
  #snapshot?: { id: string; server: string; lobby: unknown; until: number
    keys: Map<string, { expiresAt: number | null; options: Set<string> }> }

  clear() {
    this.#revision++
    this.#snapshot = undefined
  }

  isCurrent(selection: Selection, groupKey: string, optionKey: string): boolean {
    const snapshot = this.#snapshot
    const now = Date.now()
    if (!snapshot) return false
    if (now >= snapshot.until || now < snapshot.until - snapshotLifetimeMs) {
      this.clear()
      return false
    }
    if (selection.id !== snapshot.id ||
      selection.server !== snapshot.server || connection(selection) !== snapshot.lobby) return false
    const group = snapshot.keys.get(groupKey)
    if (!group) return false
    if (group.expiresAt !== null && now >= group.expiresAt) {
      snapshot.keys.delete(groupKey)
      return false
    }
    return group.options.has(optionKey)
  }

  async load(read: Read, selection: Selection): Promise<RewardResult> {
    this.clear()
    const revision = this.#revision
    const { id, server } = selection
    const lobby = connection(selection)
    const changed = () => selection.id !== id || selection.server !== server || connection(selection) !== lobby
    if (typeof id !== 'string' || !/^[A-Z0-9_-]{1,32}$/.test(server)) return { state: 'changed' }
    const hidden = new Set([id.toLowerCase()])
    try {
      const initial = row(await read(current))
      if (revision !== this.#revision) return cancelled
      const self = profile(initial)
      if (!self || changed() || !matchesAccount(self, selection) ||
        /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner)$/i.test(self.puuid))
        return { state: 'changed' }
      const blocked = conflict(initial, self, server)
      if (blocked) return blocked.state === 'region' ? blocked : { state: 'changed' }
      collectPrivate(initial, hidden)
      const query = async () => {
        const rewards = inspect(await read(grants), false, self, server, hidden)
        if (rewards.state !== 'ready') return rewards
        if (revision !== this.#revision || changed()) return cancelled
        const tasks = inspect(await read(missions), true, self, server, hidden)
        if (tasks.state !== 'ready') return tasks
        return { state: 'ready', rewards: rewards.pending, tasks: tasks.pending } as const
      }
      const result = await query().catch(failure)
      const final = row(await read(current))
      if (revision !== this.#revision) return cancelled
      if (changed() || !sameProfile(self, profile(final))) return { state: 'changed' }
      const denied = conflict(final, self, server)
      if (denied) return denied.state === 'region' ? denied : { state: 'changed' }
      if (result.state !== 'ready') return result
      collectPrivate(final, hidden)
      const now = Date.now()
      const groups: Group[] = []
      const keys = new Map<string, { expiresAt: number | null; options: Set<string> }>()
      for (const [entries, isMission] of [[result.rewards, false], [result.tasks, true]] as const) {
        for (const entry of entries) {
          const group = groupFor(entry, isMission, hidden, now)
          if (!group) return invalid
          groups.push(group)
          if (!group.expired) keys.set(group.groupKey, { expiresAt: group.expiresAt,
            options: new Set(group.options.map(option => option.optionKey)) })
        }
      }
      this.#snapshot = { id, server, lobby, until: now + snapshotLifetimeMs, keys }
      return { state: 'ready', groups }
    } catch (reason) {
      if (revision !== this.#revision) return cancelled
      if (changed() || (reason instanceof LobbyError && reason.issue === 'missing')) return { state: 'changed' }
      return failure(reason)
    }
  }
}
