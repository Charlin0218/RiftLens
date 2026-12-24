import { isDeepStrictEqual } from 'node:util'

import type { ToolCommand } from './client-commands.cjs'
import type { Selection } from './history.cjs'
import type { Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'
import {
  confirmBackground,
  currentBackground,
  loadBackgrounds,
  loadReplay,
  replayIndexPlan,
  type ReplayResult,
} from './toolkit.cjs'

export type ToolAction = 'watch' | 'download' | 'prepare' | 'background'
export type ToolResult =
  | Exclude<ReplayResult, { state: 'ready' }>
  | {
      state:
        | 'submitted'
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
type Plan =
  | { state: 'ready'; label: string; command: ToolCommand; previous?: number }
  | ToolResult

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
  const replay = await loadReplay(read, selection)
  if (replay.state !== 'ready') return replay
  if (action === 'watch' && replay.canWatch)
    return { state: 'ready', command: { kind: 'watchReplay', gameId }, label }
  if (action === 'download' && replay.canDownload)
    return {
      state: 'ready',
      command: { kind: 'downloadReplay', gameId },
      label,
    }
  return { state: 'unsupported' }
}

export async function runToolAction(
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
  try {
    await write(verified.command)
  } catch (reason) {
    const issue = reason instanceof LobbyError ? reason.issue : 'unavailable'
    console.warn('大厅未确认工具操作', action, issue)
    if (issue === 'denied' || issue === 'limited') return { state: issue }
    // Includes timeouts. Never send the same command twice on ambiguous results.
    return { state: 'unverified' }
  }
  if (!isActive()) return { state: 'unverified' }
  if (action !== 'background') return { state: 'submitted' }
  const current = await currentBackground(read, selection)
  if (current.state === 'changed' || current.state === 'region') return current
  return {
    state:
      isActive() && current.state === 'ready' && current.skinId === target
        ? 'verified'
        : 'unverified',
  }
}
