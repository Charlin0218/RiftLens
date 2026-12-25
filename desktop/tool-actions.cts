import { isDeepStrictEqual } from 'node:util'

import type { ToolCommand } from './client-commands.cjs'
import { profile, sameMatch, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'
import {
  confirmBackground,
  currentBackground,
  loadBackgrounds,
  replayIndexPlan,
  replaySnapshot,
  type ReplayResult,
} from './toolkit.cjs'

export type ToolAction = 'watch' | 'download' | 'prepare' | 'background'
export type ToolResult =
  | Exclude<ReplayResult, { state: 'ready' }>
  | {
      state:
        | 'submitted'
        | 'replayPrepared'
        | 'replayDownloading'
        | 'replayDownloaded'
        | 'replayPlaying'
        | 'verified'
        | 'cancelled'
        | 'stale'
        | 'unverified'
        | 'busy'
        | 'unchanged'
    }
export type ConfirmTool = (
  action: ToolAction,
  label: string,
) => Promise<boolean>
type ReadyPlan = {
  state: 'ready'
  label: string
  command: ToolCommand
  previous?: number
  version?: string
  wasIdle?: boolean
}
type Plan = ReadyPlan | ToolResult

async function plan(
  read: Read,
  selection: Selection,
  action: ToolAction,
  target: unknown,
): Promise<Plan> {
  if (action === 'background') {
    if (
      typeof target !== 'number' ||
      !Number.isSafeInteger(target) ||
      target <= 0
    )
      return { state: 'invalid' }
    const owned = await loadBackgrounds(read, selection)
    if (owned.state !== 'ready') return owned
    const skin = owned.skins.find((entry) => entry.skinId === target)
    if (!skin) return { state: 'denied' }
    const previous = await currentBackground(read, selection)
    if (previous.state !== 'ready') return previous
    if (previous.skinId === target) return { state: 'unchanged' }
    return {
      state: 'ready',
      command: { kind: 'setBackground', skinId: target },
      label: skin.name,
      previous: previous.skinId,
    }
  }
  const gameId = selection.match.gameId
  if (target !== gameId) return { state: 'invalid' }
  const label = '对局 #' + gameId
  if (action === 'prepare') {
    const index = await replayIndexPlan(read, selection)
    return index.state === 'ready' ? { ...index, label } : index
  }
  const snapshot = await replaySnapshot(read, selection, action)
  if (snapshot.state !== 'ready') return snapshot
  const { replay, playback } = snapshot
  const version = replay.gameVersion
  if (!version) return { state: 'unsupported' }
  if (action === 'watch' && replay.canWatch && playback !== 'busy' && playback !== 'playing')
    return {
      state: 'ready', command: { kind: 'watchReplay', gameId }, label,
      version, wasIdle: playback === 'idle',
    }
  if (action === 'download' && replay.canDownload)
    return {
      state: 'ready',
      command: { kind: 'downloadReplay', gameId },
      label,
      version,
    }
  return { state: 'unsupported' }
}

async function checkReplay(
  read: Read,
  selection: Selection,
  action: Exclude<ToolAction, 'background'>,
  before: ReadyPlan,
  isActive: () => boolean,
  hasReceipt: boolean,
): Promise<ToolResult> {
  const after = await replaySnapshot(read, selection, action)
  if (!isActive()) return { state: 'unverified' }
  if (after.state === 'changed' || after.state === 'region') return after
  if (!hasReceipt) return { state: 'unverified' }
  if (after.state === 'missing' && action === 'prepare') return { state: 'submitted' }
  if (after.state !== 'ready') return { state: 'unverified' }
  const { status, gameVersion, clientVersion } = after.replay
  const version = before.command.kind === 'prepareReplay' ? before.command.gameVersion : before.version
  if (!version || gameVersion !== version || clientVersion !== version || status === 'incompatible')
    return { state: 'unverified' }
  if (action === 'prepare') return { state: 'replayPrepared' }
  if (action === 'download') {
    if (status === 'downloading') return { state: 'replayDownloading' }
    if (status === 'watch') return { state: 'replayDownloaded' }
  }
  if (action === 'watch' && status === 'watch' && before.wasIdle && after.playback === 'playing')
    return { state: 'replayPlaying' }
  return { state: 'submitted' }
}

async function executeToolAction(
  read: Read,
  write: ((command: ToolCommand) => Promise<unknown>) | undefined,
  selection: Selection,
  action: ToolAction,
  target: unknown,
  isActive: () => boolean,
  confirm: ConfirmTool,
): Promise<ToolResult> {
  if (!isActive()) return { state: 'cancelled' }
  if (!write) return { state: 'unsupported' }
  const initial = await plan(read, selection, action, target)
  if (initial.state !== 'ready') return initial
  if (!isActive() || !(await confirm(action, initial.label)) || !isActive())
    return { state: 'cancelled' }
  const verified = await plan(read, selection, action, target)
  if (verified.state !== 'ready') return verified
  if (!isActive() || !isDeepStrictEqual(verified, initial))
    return { state: 'stale' }
  if (action === 'background') {
    const latest = await confirmBackground(read, selection)
    if (latest.state !== 'ready') return latest
    if (!isActive() || latest.skinId !== initial.previous)
      return { state: 'stale' }
  }
  let hasReceipt = false
  try {
    const receipt = await write(verified.command)
    // All three replay POSTs return void. Unexpected data is not a receipt.
    hasReceipt = receipt == null || receipt === ''
  } catch (reason) {
    const issue = reason instanceof LobbyError ? reason.issue : 'unavailable'
    console.warn('大厅未确认工具操作')
    if (issue === 'denied' || issue === 'limited') return { state: issue }
    if (action === 'background' || issue === 'offline' || issue === 'certificate')
      return { state: 'unverified' }
    // An ambiguous write can still reveal a changed login. Never retry it.
  }
  if (!isActive()) return { state: 'unverified' }
  if (action !== 'background')
    return checkReplay(read, selection, action, verified, isActive, hasReceipt)
  const current = await currentBackground(read, selection)
  if (current.state === 'changed' || current.state === 'region') return current
  return {
    state:
      isActive() && current.state === 'ready' && current.skinId === target
        ? 'verified'
        : 'unverified',
  }
}

// ToolSession serializes the connection. Keep a direct caller from submitting
// the same selection again while confirmation or read-back is still pending.
const pending = new WeakSet<Selection>()

export async function runToolAction(
  read: Read,
  write: ((command: ToolCommand) => Promise<unknown>) | undefined,
  selection: Selection,
  action: ToolAction,
  target: unknown,
  isActive: () => boolean,
  confirm: ConfirmTool,
): Promise<ToolResult> {
  if (action === 'background')
    return executeToolAction(read, write, selection, action, target, isActive, confirm)
  if (pending.has(selection)) return { state: 'busy' }
  const { id, server } = selection
  const match = { ...selection.match }
  let isInvalidated = false
  function active() {
    if (!isActive() || selection.id !== id || selection.server !== server ||
      !sameMatch(match, selection.match)) isInvalidated = true
    return !isInvalidated
  }
  let owner: ReturnType<typeof profile> = null
  const checkedRead: Read = async path => {
    if (!active()) throw new LobbyError('offline')
    const result = await read(path)
    if (!active()) throw new LobbyError('offline')
    if (path === '/lol-summoner/v1/current-summoner') {
      const current = profile(result)
      if (owner && !sameProfile(owner, current)) throw new LobbyError('missing')
      owner = current
    }
    return result
  }
  pending.add(selection)
  try {
    return await executeToolAction(checkedRead, write, selection, action, target, active, confirm)
  } finally {
    pending.delete(selection)
  }
}
