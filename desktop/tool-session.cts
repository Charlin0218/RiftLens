import { loadChampionInfo } from './champion-info.cjs'
import { loadFriends, loadFriendLastGame } from './friend-tools.cjs'
import { sameMatch } from './history.cjs'
import { withLobby, type LobbySelection, type Read } from './lobby.cjs'
import type { LobbySession } from './lobby-provider.cjs'
import { lostAccess, type PlayerDirectory } from './players.cjs'
import { RewardSession } from './reward-tools.cjs'
import { SkinCollectionSession, type StoredGame } from './skin-collection.cjs'
import { sendRoomMessage } from './room-message.cjs'
import { validReplyText } from './away-reply.cjs'
import { runToolAction, type ToolAction } from './tool-actions.cjs'
import {
  loadBackgrounds,
  loadInventory,
  loadReplay,
  currentBackground,
} from './toolkit.cjs'

type Current = (game?: string) => LobbySelection | undefined
export type SessionAction = ToolAction | 'room'
type Context = {
  signal: AbortSignal
  read: Read
  session: LobbySession
  selection: LobbySelection
  isActive: () => boolean
  markSubmitted: () => void
}
const cancelled = { state: 'cancelled' } as const
const invalid = { state: 'invalid' } as const
const offline = { state: 'offline' } as const
const limited = { state: 'limited' } as const

// Lives only for one connected source. A refresh may replace match objects
// without changing their identity. A changed connection invalidates every call.
export class ToolSession {
  private readonly rewards = new RewardSession()
  private readonly skins: SkinCollectionSession
  private readonly closeSignal = new AbortController()
  private pending = 0
  private isWriting = false
  private nextMessageAt = 0
  private batch = new AbortController()
  private revision = 0
  private friendUntil = 0
  private readonly friendsAllowed = new Set<string>()
  private readonly pendingFriends = new Set<string>()

  constructor(
    private readonly directory: PlayerDirectory,
    private readonly current: Current,
    private readonly confirm: (
      action: SessionAction,
      label: string,
    ) => Promise<boolean>,
    private readonly onChange: () => void,
    recent?: (account: string) => StoredGame[],
  ) {
    this.skins = new SkinCollectionSession(recent)
  }
  close() {
    this.closeSignal.abort()
    this.rewards.clear()
    this.skins.clear()
    this.stopBatch()
    this.friendsAllowed.clear()
  }
  keys() {
    if (Date.now() >= this.friendUntil) this.friendsAllowed.clear()
    return new Set(this.friendsAllowed)
  }
  stopBatch() {
    this.batch.abort()
    this.batch = new AbortController()
    this.pendingFriends.clear()
  }

  private async query<T extends { state: string }>(
    account: unknown,
    load: (context: Context) => Promise<T>,
    game?: string,
    batch?: AbortSignal,
    isAction = false,
  ) {
    const selected = this.current(game)
    const selection = selected && { ...selected, match: { ...selected.match } }
    let hasSubmitted = false
    const markSubmitted = () => {
      hasSubmitted = true
    }
    if (
      this.closeSignal.signal.aborted ||
      !selection ||
      selection.id !== account
    )
      return offline
    if (this.pending >= 4) return limited
    const signal = AbortSignal.any([
      this.closeSignal.signal,
      AbortSignal.timeout(isAction ? 90000 : 25000),
      ...(batch ? [batch] : []),
    ])
    const isActive = () => {
      const now = this.current(game)
      return (
        !signal.aborted &&
        !!now &&
        selection.id === now.id &&
        selection.server === now.server &&
        now.connection === selection.connection &&
        (!game || sameMatch(selection.match, now.match))
      )
    }
    this.pending++
    try {
      const result = await withLobby(
        signal,
        async (read, _submit, session) =>
          load({ read, session, selection, isActive, markSubmitted, signal }),
        selection.connection,
      )
      if (hasSubmitted && !isActive()) return { state: 'unverified' } as const
      if (this.closeSignal.signal.aborted || batch?.aborted) return cancelled
      if (signal.aborted)
        return { state: isAction ? 'unverified' : 'timeout' } as const
      if (!isActive()) return cancelled
      if (result.state === 'changed' || result.state === 'login')
        this.onChange()
      return result
    } finally {
      this.pending--
    }
  }
  championInfo(account: unknown, championId: unknown) {
    if (
      typeof championId !== 'number' ||
      !Number.isInteger(championId) ||
      championId < 1 ||
      championId > 100000
    )
      return Promise.resolve(invalid)
    return this.query(account, ({ read, selection }) =>
      loadChampionInfo(read, selection, championId),
    )
  }
  rewardChoices(account: unknown) {
    return this.query(account, ({ read, selection }) =>
      this.rewards.load(read, selection),
    )
  }
  skinCollection(account: unknown, refresh: unknown = false) {
    if (refresh !== false && refresh !== true)
      return Promise.resolve(invalid)
    return this.query(account, ({ read, selection }) =>
      this.skins.load(read, selection, refresh),
    )
  }
  inventory(account: unknown) {
    return this.query(account, ({ read, selection }) =>
      loadInventory(read, selection),
    )
  }
  backgrounds(account: unknown) {
    return this.query(account, async ({ read, selection }) => {
      const result = await loadBackgrounds(read, selection)
      if (result.state !== 'ready') return result
      const profile = await currentBackground(read, selection)
      if (profile.state === 'changed' || profile.state === 'region')
        return profile
      return {
        ...result,
        current: profile.state === 'ready' ? profile.skinId : null,
      }
    })
  }
  replay(account: unknown, game: unknown) {
    if (typeof game !== 'string' || !/^\d{1,20}$/.test(game))
      return Promise.resolve(invalid)
    return this.query(
      account,
      ({ read, selection }) => loadReplay(read, selection),
      game,
    )
  }
  async friends(account: unknown) {
    if (this.current()?.id !== account) return offline
    this.stopBatch()
    this.friendsAllowed.clear()
    const revision = ++this.revision
    const result = await this.query(
      account,
      ({ read, selection, isActive }) =>
        loadFriends(read, selection, (player) =>
          isActive() && revision === this.revision
            ? this.directory.register(player)
            : '',
        ),
      undefined,
      this.batch.signal,
    )
    if (this.revision !== revision) return cancelled
    if (result.state === 'ready') {
      this.friendUntil = Date.now() + 600000
      for (const friend of result.friends)
        if (friend.playerKey) this.friendsAllowed.add(friend.playerKey)
    }
    return result
  }
  async lastGame(account: unknown, key: unknown) {
    if (typeof key !== 'string' || !this.keys().has(key)) return invalid
    const target = this.directory.resolve(key, this.friendsAllowed)
    if (!target) return invalid
    if (this.pendingFriends.size >= 2 || this.pendingFriends.has(key))
      return limited
    const isSameRound = this.directory.trackRound(key)
    this.pendingFriends.add(key)
    const batch = this.batch
    try {
      const result = await this.query(
        account,
        ({ read, selection }) => loadFriendLastGame(read, selection, target),
        undefined,
        batch.signal,
      )
      if (batch.signal.aborted || !isSameRound() || !this.keys().has(key))
        return cancelled
      const current = this.directory.resolve(key, this.friendsAllowed)
      if (!current) return cancelled
      if (lostAccess(result.state)) {
        this.friendsAllowed.delete(key)
        this.directory.revoke(key, result.state)
        return result
      }
      if (current !== target) return cancelled
      if (result.state === 'limited') this.stopBatch()
      return result
    } finally {
      if (this.batch === batch) this.pendingFriends.delete(key)
    }
  }
  private async sendMessage(account: unknown, text: unknown) {
    if (!validReplyText(text)) return invalid
    if (this.isWriting) return { state: 'busy' } as const
    if (Date.now() < this.nextMessageAt) return { state: 'cooldown' } as const
    this.isWriting = true
    try {
      return await this.query(
        account,
        async ({ read, selection, session, isActive, markSubmitted }) => ({
          state: await sendRoomMessage(
            read,
            selection,
            text,
            isActive,
            (label) => this.confirm('room', label),
            session.write
              ? (command) => {
                  markSubmitted()
                  this.nextMessageAt = Date.now() + 10_000
                  return session.write!(command)
                }
              : undefined,
          ),
        }),
        undefined,
        undefined,
        true,
      )
    } finally {
      this.isWriting = false
    }
  }

  async act(account: unknown, action: unknown, target: unknown) {
    if (action === 'room') return this.sendMessage(account, target)
    if (
      action !== 'prepare' &&
      action !== 'download' &&
      action !== 'watch' &&
      action !== 'background'
    )
      return invalid
    if (
      action !== 'background' &&
      (typeof target !== 'string' || !/^\d{1,20}$/.test(target))
    )
      return invalid
    if (
      action === 'background' &&
      (typeof target !== 'number' ||
        !Number.isSafeInteger(target) ||
        target <= 0)
    )
      return invalid
    if (this.isWriting) return { state: 'busy' } as const
    this.isWriting = true
    try {
      return await this.query(
        account,
        async ({
          read,
          session,
          selection,
          isActive,
          markSubmitted,
          signal,
        }) => {
          const watch = new AbortController()
          let invalidated = false
          try {
            if (
              action === 'background' &&
              selection.connection.observeBackground
            )
              await selection.connection.observeBackground(
                AbortSignal.any([signal, watch.signal]),
                () => {
                  invalidated = true
                },
              )
            if (invalidated) return { state: 'stale' } as const
            const result = await runToolAction(
              read,
              session.write
                ? (command) => {
                    // Changes caused by our own write belong to the read-back.
                    watch.abort()
                    markSubmitted()
                    return session.write!(command)
                  }
                : undefined,
              selection,
              action,
              target,
              () => !invalidated && isActive(),
              this.confirm,
            )
            return invalidated ? ({ state: 'stale' } as const) : result
          } finally {
            watch.abort()
          }
        },
        typeof target === 'string' ? target : undefined,
        undefined,
        true,
      )
    } finally {
      this.isWriting = false
    }
  }
}
