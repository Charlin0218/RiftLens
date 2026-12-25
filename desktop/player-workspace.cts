import {
  historyFor,
  matchesAccount,
  profile,
  publicPlayer,
  sameMatch,
  scoreboard,
  type Selection,
} from './history.cjs'
import {
  sameProfile,
  withLobby,
  type Board,
  type LobbySelection,
  type Read,
} from './lobby.cjs'
import {
  PlayerDirectory,
  playerHistory,
  lostAccess,
  type AccessLoss,
} from './players.cjs'
import { findPlayer, loadProfile } from './profile.cjs'
import { parseTimeline } from './timeline.cjs'

type Player = NonNullable<ReturnType<typeof profile>>
type Match = Selection['match']
const current = '/lol-summoner/v1/current-summoner'
type Allowed = () => Set<string>
const hidden = { state: 'hidden' } as const
const changed = { state: 'changed' } as const
const invalid = { state: 'invalid' } as const
const limited = { state: 'limited' } as const
function validPage(page: unknown): page is number {
  return (
    typeof page === 'number' &&
    Number.isSafeInteger(page) &&
    page >= 0 &&
    page < 100
  )
}
function visibleTarget(raw: unknown, player: Player, server: string) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('participantIdentities' in raw) ||
    !Array.isArray(raw.participantIdentities)
  )
    return false
  const entries = raw.participantIdentities.filter(
    (entry) => entry?.player?.puuid === player.puuid,
  )
  return entries.length === 1 && !!publicPlayer(entries[0].player, server)
}
async function loadResult(
  read: Read,
  selection: LobbySelection,
  target: Player,
  match: Match,
  onlyTimeline: boolean,
  register: PlayerDirectory['register'],
  restrictions?: PlayerDirectory['restrictions'],
  isCurrent?: () => boolean,
) {
  const before = profile(await read(current))
  if (!before || !matchesAccount(before, selection)) return changed
  const raw = await read('/lol-match-history/v1/games/' + match.gameId)
  if (!visibleTarget(raw, target, selection.server)) return hidden
  const owner = { puuid: target.puuid, summoner: null, account: null }
  const history = historyFor({ games: { games: [raw] } }, owner)
  if (
    history.state !== 'ready' ||
    history.server !== selection.server ||
    !sameMatch(history.matches[0], match) ||
    history.matches[0].durationSec !== match.durationSec
  )
    return invalid
  const frames = onlyTimeline
    ? await read('/lol-match-history/v1/game-timelines/' + match.gameId)
    : null
  if (!sameProfile(before, profile(await read(current)))) return changed
  if (isCurrent && !isCurrent()) return { state: 'cancelled' } as const
  const board = scoreboard(
    raw,
    owner,
    { id: history.id, server: history.server, match },
    onlyTimeline ? undefined : register,
    restrictions,
  )
  if (!board) return { state: 'incomplete' } as const
  if (!onlyTimeline) return { state: 'ready', board } as const
  try {
    const timeline = parseTimeline(frames, raw, target.puuid, match.gameId)
    return { state: 'ready', timeline } as const
  } catch (reason) {
    console.warn(
      '玩家时间线校验失败',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return invalid
  }
}

// Selections are held only for this linked account. The renderer never supplies
// a player identifier from the client, an API path or authoritative match data.
export class PlayerWorkspace {
  private readonly stop = new AbortController()
  private readonly targets = new Map<string, Player>()
  private readonly peers = new Map<string, Set<string>>()
  private readonly pages = new Map<string, Match[]>()
  private readonly owned = new Map<
    string,
    {
      match: Match
      board: Board
      pageKey: string
      until: number
    }
  >()
  private preview?: { key: string; match: Match; peers: Set<string> }
  private readonly versions = new Map<string, symbol>()
  private readonly profiles = new Map<string, symbol>()
  private busy = 0
  constructor(
    private readonly directory: PlayerDirectory,
    private readonly allowed: Allowed,
  ) {}
  close() {
    this.stop.abort()
    this.preview = undefined
    this.targets.clear()
    this.pages.clear()
    this.owned.clear()
    this.peers.clear()
    this.versions.clear()
    this.profiles.clear()
  }
  // Only the signed-in player's own validated detail pages can establish an encounter.
  ownDetail(gameId: string) {
    const entry = this.owned.get(gameId)
    if (!entry) return undefined
    if (
      entry.until <= Date.now() ||
      !this.pages.get(entry.pageKey)?.includes(entry.match)
    ) {
      this.owned.delete(gameId)
      return undefined
    }
    return entry
  }
  *ownBoards() {
    for (const gameId of this.owned.keys()) {
      const entry = this.ownDetail(gameId)
      if (entry) yield entry.board
    }
  }
  publicKeys() {
    const keys = new Set(this.targets.keys())
    for (const group of this.peers.values())
      for (const key of group) keys.add(key)
    const preview = this.preview
    if (
      preview &&
      this.directory.liveHistory(preview.key)?.includes(preview.match)
    )
      for (const key of preview.peers) keys.add(key)
    return keys
  }
  forget(key: string) {
    if (this.preview?.key === key) this.preview = undefined
    if (key === 'self') this.owned.clear()
    this.targets.delete(key)
    this.peers.delete(key)
    this.versions.delete(key)
    this.profiles.delete(key)
    for (const id of this.pages.keys())
      if (id.startsWith(key + ':')) this.pages.delete(id)
  }
  private keep(key: string, target: Player) {
    if (this.stop.signal.aborted) return
    this.targets.delete(key)
    this.targets.set(key, target)
    if (this.targets.size > 16) this.forget(this.targets.keys().next().value!)
  }
  retainTarget(key: unknown) {
    if (typeof key !== 'string' || key === 'self' || this.stop.signal.aborted)
      return false
    const target = this.resolve(key)
    if (!target) return false
    this.keep(key, target)
    return true
  }
  private resolve(key: unknown) {
    if (key === 'self') return this.targets.get(key) ?? null
    return this.directory.resolve(key, this.allowed())
  }
  private revoke(key: string, reason: AccessLoss) {
    this.forget(key)
    if (key !== 'self') this.directory.revoke(key, reason)
  }
  private async run<Result>(load: (signal: AbortSignal) => Promise<Result>) {
    if (this.stop.signal.aborted) return changed
    if (this.busy >= 5) return limited
    this.busy++
    const signal = AbortSignal.any([
      this.stop.signal,
      AbortSignal.timeout(18000),
    ])
    try {
      const result = await load(signal)
      return this.stop.signal.aborted ? changed : result
    } finally {
      this.busy--
    }
  }
  async find(selection: LobbySelection, input: unknown) {
    if (typeof input !== 'string' || input.length > 50) return invalid
    return this.run(async (signal) => {
      const result = await withLobby(
        signal,
        (read, _submit, session) =>
          findPlayer(
            read,
            selection,
            input,
            this.directory.register,
            session.lookup?.bind(session),
          ),
        selection.connection,
      )
      if (result.state === 'ready') {
        const player = this.directory.resolve(
          result.playerKey,
          new Set([result.playerKey]),
        )
        if (!player) return hidden
        this.keep(result.playerKey, player)
      }
      return result
    })
  }
  async profile(selection: LobbySelection, key: unknown) {
    if (typeof key !== 'string') return invalid
    const target = this.resolve(key)
    if (key !== 'self' && !target) return hidden
    if (target) this.keep(key, target)
    return this.run(async (signal) => {
      const generation = Symbol()
      this.profiles.set(key, generation)
      const isSameRound = this.directory.trackRound(key)
      const result = await withLobby(
        signal,
        async (read) => {
          const player = target ?? profile(await read(current))
          if (!player || (!target && !matchesAccount(player, selection)))
            return changed
          return loadProfile(read, selection, player)
        },
        selection.connection,
      )
      if (!isSameRound()) return { state: 'cancelled' } as const
      if (
        !signal.aborted &&
        key !== 'self' &&
        this.resolve(key) &&
        (result.state === 'hidden' || result.state === 'region')
      ) {
        this.revoke(key, result.state)
        return result
      }
      if (signal.aborted || this.profiles.get(key) !== generation)
        return { state: 'cancelled' } as const
      this.profiles.delete(key)
      if (key !== 'self' && this.resolve(key) !== target)
        return { state: 'cancelled' } as const
      return result
    })
  }
  async page(selection: LobbySelection, key: unknown, index: unknown) {
    if (!validPage(index) || typeof key !== 'string') return invalid
    const target = this.resolve(key)
    if (key !== 'self' && !target) return hidden
    if (target) this.keep(key, target)
    return this.run(async (signal) => {
      const generation = Symbol()
      this.versions.set(key, generation)
      const isSameRound = this.directory.trackRound(key)
      const result = await withLobby(
        signal,
        async (read) => {
          const player = target ?? profile(await read(current))
          if (!player || (!target && !matchesAccount(player, selection)))
            return changed
          const page = await playerHistory(
            read,
            selection,
            player,
            index,
            key === 'self' ? this.directory.restrictions : undefined,
          )
          if (page.state === 'ready' && key === 'self' && !signal.aborted)
            this.keep(key, player)
          return page
        },
        selection.connection,
      )
      if (!isSameRound()) return { state: 'cancelled' } as const
      // Within a round, denial applies even if the selected page changed.
      if (
        !signal.aborted &&
        key !== 'self' &&
        this.resolve(key) &&
        lostAccess(result.state)
      ) {
        this.revoke(key, result.state)
        return result
      }
      if (signal.aborted || this.versions.get(key) !== generation)
        return { state: 'cancelled' } as const
      this.versions.delete(key)
      if (key !== 'self' && this.resolve(key) !== target)
        return { state: 'cancelled' } as const
      const pageKey = key + ':' + index
      if (result.state === 'empty') this.pages.delete(pageKey)
      if (result.state === 'ready') {
        this.pages.delete(pageKey)
        this.pages.set(pageKey, result.matches)
        if (this.pages.size > 80)
          this.pages.delete(this.pages.keys().next().value!)
      } else if (lostAccess(result.state)) this.revoke(key, result.state)
      return result
    })
  }
  async detail(
    selection: LobbySelection,
    key: unknown,
    page: unknown,
    gameId: unknown,
    timeline: boolean,
  ) {
    if (
      (page !== 'roster' && !validPage(page)) ||
      typeof key !== 'string' ||
      typeof gameId !== 'string'
    )
      return invalid
    const target = this.resolve(key)
    const id = key + ':' + page
    const isPreview = page === 'roster'
    const records = () =>
      isPreview ? this.directory.liveHistory(key) : this.pages.get(id)
    const matches = records()
    const match = matches?.find((row) => row.gameId === gameId)
    if (
      !target ||
      !match ||
      (!isPreview && this.targets.get(key)?.puuid !== target.puuid)
    )
      return hidden
    const isSameRound = this.directory.trackRound(key)
    const isCurrent = () =>
      isSameRound() &&
      records() === matches &&
      (isPreview || this.targets.get(key)?.puuid === target.puuid) &&
      this.resolve(key)?.puuid === target.puuid
    return this.run(async (signal) => {
      const result = await withLobby(
        signal,
        (read) =>
          loadResult(
            read,
            selection,
            target,
            match,
            timeline,
            this.directory.register,
            key === 'self' ? this.directory.restrictions : undefined,
            () => !signal.aborted && isCurrent(),
          ),
        selection.connection,
      )
      if (
        !isCurrent() ||
        signal.aborted ||
        (timeline && this.resolve(key) !== target)
      )
        return { state: 'cancelled' } as const
      if (result.state === 'ready' && 'board' in result && result.board) {
        if (key === 'self' && matchesAccount(target, selection)) {
          this.owned.delete(gameId)
          this.owned.set(gameId, {
            match,
            board: result.board,
            pageKey: id,
            until: Date.now() + 600000,
          })
          if (this.owned.size > 40)
            this.owned.delete(this.owned.keys().next().value!)
        }
        if (isPreview) {
          // One transient preview, bounded by the roster's own grant and TTL.
          this.preview = {
            key,
            match,
            peers: new Set(
              result.board.members.flatMap((member) =>
                member.playerKey ? [member.playerKey] : [],
              ),
            ),
          }
          return result
        }
        const group = this.peers.get(key) ?? new Set<string>()
        for (const row of result.board.members)
          if (row.playerKey) group.add(row.playerKey)
        while (group.size > 200) group.delete(group.values().next().value!)
        this.peers.set(key, group)
      }
      return result
    })
  }
}
