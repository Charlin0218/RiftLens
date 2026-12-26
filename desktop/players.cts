import { randomUUID } from 'node:crypto'

import {
  MatchRestrictions,
  displayName,
  historyFor,
  matchesAccount,
  matchesPlatform,
  profile,
  publicPlayer,
  rosterIdentity,
  type RegisterPlayer,
  type Selection,
} from './history.cjs'
import {
  sameProfile,
  withLobby,
  type LobbySelection,
  type Read,
} from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'
import { readRoomStatus } from './room-status.cjs'
import type { TimerMirror } from './timer-mirror.cjs'

// Same-region League Client match history and gameflow grouping adapted from
// LeagueAkari, MIT (Hanxven). See UPSTREAM.md for the source locations.
type Player = NonNullable<ReturnType<typeof profile>>
const current = '/lol-summoner/v1/current-summoner'
const flow = '/lol-gameflow/v1/session'
const draft = '/lol-champ-select/v1/session'
type Row = Record<string, unknown>
function object(raw: unknown): Row {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Row)
    : {}
}
function list(raw: unknown) {
  return Array.isArray(raw) ? raw.slice(0, 24).map(object) : []
}
function positiveId(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null
}

export async function playerHistory(
  read: Read,
  selection: Selection,
  player: Player,
  pageIndex = 0,
  restrictions?: MatchRestrictions,
) {
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || pageIndex > 99)
    return { state: 'invalid' } as const
  const before = profile(await read(current))
  if (!before || !matchesAccount(before, selection))
    return { state: 'changed' } as const
  const path = '/lol-match-history/v1/products/lol/' + player.puuid + '/matches'
  let raw: unknown
  try {
    const start = pageIndex * 20
    raw = await read(path + '?begIndex=' + start + '&endIndex=' + (start + 19))
  } catch (reason) {
    if (!(reason instanceof LobbyError) || reason.issue !== 'badRequest')
      throw reason
    if (pageIndex !== 0) return { state: 'unsupported' } as const
    const check = profile(await read(current))
    if (!sameProfile(before, check)) return { state: 'changed' } as const
    // Never use current-summoner as an alias for another player.
    raw = await read(path)
  }
  const after = profile(await read(current))
  if (!sameProfile(before, after)) return { state: 'changed' } as const
  // PUUID is the only permitted match key for a different player.
  const page = object(raw)
  const games = object(page.games).games
  if (!Array.isArray(games)) return { state: 'format' } as const
  const identities = new Map<string, Row>()
  const visible = games.filter((entry) => {
    const game = object(entry)
    const targets = list(game.participantIdentities)
      .map((item) => object(item.player))
      .filter((item) => item.puuid === player.puuid)
    const identity =
      targets.length === 1 ? publicPlayer(targets[0], selection.server) : null
    if (!identity || conflicts(player, identity)) return false
    identities.set(String(game.gameId), targets[0])
    return true
  })
  if (games.length && !visible.length) return { state: 'hidden' } as const
  const result = historyFor(
    { platformId: page.platformId, games: { games: visible } },
    {
      puuid: player.puuid,
      account: null,
      summoner: null,
    },
  )
  if (result.state !== 'ready') return result
  if (result.server !== selection.server) return { state: 'region' } as const
  if (restrictions && matchesAccount(player, selection)) {
    const selected = new Map(
      result.matches.map((match) => [match.gameId, match]),
    )
    for (const entry of visible) {
      const match = selected.get(String(entry.gameId))
      if (
        match &&
        entry.gameCreation === match.creation &&
        matchesPlatform(entry, selection.server)
      )
        restrictions.observe(entry, selection.server, match)
    }
  }
  const identity = identities.get(result.matches[0].gameId)
  return {
    state: 'ready',
    matches: result.matches,
    name: identity ? displayName(identity) : null,
    hasMore: games.length >= 20 && pageIndex < 99,
  } as const
}

function rosterId(value: unknown) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return ''
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : ''
}

export function publicTeams(
  session: unknown,
  draftSession: unknown,
  self: Player,
  register: (player: Player, gameId: string) => string | null,
  server?: string,
) {
  const { phase, gameData } = object(session)
  const game = object(gameData)
  const isDraft = phase === 'ChampSelect'
  if (phase !== 'InProgress' && phase !== 'Reconnect' && !isDraft)
    return { state: phase === 'GameStart' ? 'starting' : 'idle' } as const
  const select = object(draftSession)
  const flowId = rosterId(game.gameId)
  const draftId = isDraft ? rosterId(select.gameId) : ''
  if (flowId && draftId && flowId !== draftId)
    return { state: 'starting' } as const
  const gameId = flowId || draftId
  const queue = object(game.queue)
  const queueId =
    game.isCustomGame || queue.isCustom || queue.id === 0
      ? 0
      : (positiveId(queue.id) ??
        (select.queueId === 0 ? 0 : positiveId(select.queueId)))
  const arena =
    queue.gameMode === 'CHERRY' ||
    queue.type === 'CHERRY' ||
    [1700, 1710, 1750].includes(queueId ?? 0)
  const teams = isDraft
    ? [list(select.myTeam), list(select.theirTeam)]
    : [list(game.teamOne), list(game.teamTwo)]
  const all = teams.flat()
  const own = all.filter((item) => item.puuid === self.puuid)
  if (
    own.length !== 1 ||
    all.length > 24 ||
    (isDraft &&
      (select.isSpectating ||
        !teams[0].includes(own[0]) ||
        typeof select.localPlayerCellId !== 'number' ||
        !Number.isSafeInteger(select.localPlayerCellId) ||
        select.localPlayerCellId < 0 ||
        own[0].cellId !== select.localPlayerCellId))
  )
    return { state: 'starting' } as const
  const side = teams[0].includes(own[0]) ? 0 : 1
  const selections = list(game.playerChampionSelections)
  const players = teams.flatMap((team, index) =>
    team.map((item) => {
      const isSelf = own[0] === item
      const visible =
        isSelf || !isDraft || item.nameVisibilityType === 'VISIBLE'
      const identity = isSelf
        ? self
        : visible
          ? rosterIdentity(item, all, self, server)
          : null
      const playerKey = identity ? register(identity, gameId) : null
      const identifiable = !!identity && !!playerKey
      const champions =
        !isDraft && identifiable
          ? selections.filter((row) => row.puuid === identity.puuid)
          : []
      return {
        side: arena
          ? ('all' as const)
          : side === index
            ? ('own' as const)
            : ('other' as const),
        team: isDraft || arena ? null : index === 0 ? 100 : 200,
        isSelf,
        championId:
          positiveId(item.championId) ??
          (champions.length === 1 ? positiveId(champions[0].championId) : null),
        name: identifiable ? displayName(item) : null,
        playerKey,
      }
    }),
  )
  return {
    state: 'ready',
    phase,
    queueId,
    players,
    gameId,
  } as const
}

async function ongoing(read: Read, selection: Selection, timer?: TimerMirror) {
  const owner = object(await read(current))
  const self = profile(owner)
  if (
    !self ||
    !matchesAccount(self, selection) ||
    !matchesPlatform(owner, selection.server)
  )
    return { state: 'changed' } as const
  const session = object(await read(flow))
  const room = await readRoomStatus(read, session.phase, self, selection.server)
  const raw = session.phase === 'ChampSelect' ? await read(draft) : null
  const game = object(session.gameData)
  const id = rosterId(game.gameId)
  const selections = list(game.playerChampionSelections)
  const wantCatalog = Boolean(
    timer && id && session.phase === 'InProgress' && selections.length,
  )
  const catalog = wantCatalog ? await timer!.catalog(read, id) : undefined
  const abilities = wantCatalog
    ? await timer!.abilityCatalog(
        read,
        id,
        selections
          .map((item) => object(item).championId)
          .filter(
            (value): value is number =>
              typeof value === 'number' &&
              Number.isSafeInteger(value) &&
              value > 0,
          ),
      )
    : undefined
  const after = await read(current)
  if (
    !sameProfile(self, profile(after)) ||
    !matchesPlatform(after, selection.server)
  )
    return { state: 'changed' } as const
  if (room) return { state: 'idle', room } as const
  return {
    state: 'received',
    session,
    raw,
    self,
    owner,
    catalog,
    abilities,
  } as const
}

function conflicts(left: Player, right: Player) {
  return Boolean(
    (left.summoner && right.summoner && left.summoner !== right.summoner) ||
    (left.account && right.account && left.account !== right.account),
  )
}

type PlayerResult = Awaited<ReturnType<typeof queryPlayer>>
function queryPlayer(
  signal: AbortSignal,
  selection: LobbySelection,
  player: Player,
) {
  return withLobby(
    signal,
    (read) => playerHistory(read, selection, player),
    selection.connection,
  )
}

// Only opaque, connection-local references ever cross IPC. The main process
// additionally checks that the reference still belongs to a displayed roster.
export type AccessLoss = 'denied' | 'hidden' | 'region'
export function lostAccess(state: string): state is AccessLoss {
  return state === 'denied' || state === 'hidden' || state === 'region'
}
export class PlayerDirectory {
  constructor(
    private readonly onRevoke?: (key: string, reason: AccessLoss) => void,
  ) {}
  readonly restrictions = new MatchRestrictions()
  private readonly players = new Map<string, Player>()
  private readonly keys = new Map<string, string>()
  private readonly pending = new Map<string, Promise<PlayerResult>>()
  private readonly cache = new Map<
    string,
    { result: PlayerResult; until: number }
  >()
  private readonly stop = new AbortController()
  private live = new Set<string>()
  private revision = 0
  private liveGame = ''
  private round = Symbol()
  private readonly rosterKeys = new Set<string>()
  private readonly deniedInGame = new Set<string>()

  readonly register: RegisterPlayer = (player) => {
    const previous = this.keys.get(player.puuid)
    if (previous) {
      const known = this.players.get(previous)!
      if (conflicts(known, player)) {
        this.revoke(previous)
        return previous
      }
      if (
        (!known.summoner && player.summoner) ||
        (!known.account && player.account)
      ) {
        this.players.set(previous, {
          puuid: known.puuid,
          summoner: known.summoner ?? player.summoner,
          account: known.account ?? player.account,
        })
        this.cache.delete(previous)
      }
      return previous
    }
    const key = randomUUID()
    this.players.set(key, { ...player })
    this.keys.set(player.puuid, key)
    return key
  }

  resolve(key: unknown, allowed: Set<string>) {
    if (
      this.stop.signal.aborted ||
      typeof key !== 'string' ||
      (!allowed.has(key) && !this.live.has(key))
    )
      return null
    return this.players.get(key) ?? null
  }

  close() {
    this.stop.abort()
    this.restrictions.clear()
    this.players.clear()
    this.keys.clear()
    this.pending.clear()
    this.cache.clear()
    this.live.clear()
    this.deniedInGame.clear()
    this.rosterKeys.clear()
    this.liveGame = ''
  }

  revoke(key: string, reason: AccessLoss | null = 'hidden') {
    const player = this.players.get(key)
    if (!player) return
    if (reason && this.rosterKeys.has(key)) this.deniedInGame.add(player.puuid)
    this.players.delete(key)
    this.keys.delete(player.puuid)
    this.live.delete(key)
    this.cache.delete(key)
    // In-flight results check the old key, which is never reissued.
    this.pending.delete(key)
    if (reason) this.onRevoke?.(key, reason)
  }

  // Retain only the round a shared player key belonged to at dispatch.
  // Repeated polls, partial frames and identity enrichment stay in that round.
  trackRound(key: string) {
    const round = this.rosterKeys.has(key) ? this.round : null
    return () => round === null || round === this.round
  }

  retain(allowed: Set<string>) {
    for (const key of this.players.keys())
      // While a live request is pending, keep its denial effective across a
      // transitional frame. resolve() still requires an active grant.
      if (
        !allowed.has(key) &&
        !this.live.has(key) &&
        !(this.pending.has(key) && this.rosterKeys.has(key))
      )
        this.revoke(key, null)
  }

  invalidateRosterPoll() {
    this.revision++
  }

  releaseRoster(allowed: Set<string>) {
    this.invalidateRosterPoll()
    this.live.clear()
    this.retain(allowed)
  }

  async roster(
    selection: LobbySelection,
    timer?: TimerMirror,
    wantSpells = false,
  ) {
    const revision = ++this.revision
    const response = await withLobby(
      AbortSignal.any([this.stop.signal, AbortSignal.timeout(12000)]),
      (read) => ongoing(read, selection, wantSpells ? timer : undefined),
      selection.connection,
    )
    if (revision !== this.revision || this.stop.signal.aborted)
      return { state: 'cancelled' } as const
    const result =
      response.state === 'received'
        ? this.project(response, selection.server)
        : response
    if (timer && result.state === 'ready' && response.state === 'received') {
      timer.roster(
        result,
        object(response.session.gameData),
        response.owner,
        response.catalog,
        (key) => this.players.get(key)?.puuid,
        selection.server,
        response.abilities,
      )
    } else timer?.clear()
    this.live = new Set(
      result.state === 'ready'
        ? result.players.flatMap((player) =>
            player.playerKey ? [player.playerKey] : [],
          )
        : [],
    )
    return result
  }

  private project(
    data: Extract<Awaited<ReturnType<typeof ongoing>>, { state: 'received' }>,
    server: string,
  ) {
    const { session, raw, self } = data
    // publicTeams calls register only after validating the phase, both game
    // references and the owner's seat. A transitional frame is not a new game.
    return publicTeams(
      session,
      raw,
      self,
      (player, next) => {
        if (next && next !== this.liveGame) {
          this.round = Symbol()
          for (const key of this.rosterKeys) {
            this.pending.delete(key)
            this.cache.delete(key)
          }
          this.liveGame = next
          this.live.clear()
          this.rosterKeys.clear()
          this.deniedInGame.clear()
        }
        if (this.deniedInGame.has(player.puuid)) return null
        const key = this.register(player)
        if (!this.players.has(key)) return null
        this.rosterKeys.add(key)
        return key
      },
      server,
    )
  }

  liveHistory(key: string) {
    if (!this.live.has(key)) return undefined
    const cached = this.cache.get(key)
    if (
      !cached ||
      cached.until <= Date.now() ||
      cached.result.state !== 'ready'
    )
      return undefined
    return cached.result.matches
  }

  async history(selection: LobbySelection, key: unknown, allowed: Set<string>) {
    if (typeof key !== 'string' || (!allowed.has(key) && !this.live.has(key)))
      return { state: 'hidden' } as const
    const target = this.players.get(key)
    if (!target || this.stop.signal.aborted) return { state: 'hidden' } as const
    const cached = this.cache.get(key)
    if (cached && cached.until > Date.now()) return cached.result
    const active = this.pending.get(key)
    if (active) return active
    if (this.pending.size >= 4) return { state: 'limited' } as const
    const request: Promise<PlayerResult> = queryPlayer(
      AbortSignal.any([this.stop.signal, AbortSignal.timeout(15000)]),
      selection,
      target,
    )
      .then((result) => {
        // Enrichment replaces the evidence object, never the opaque key.
        // An older positive result may be stale, but a denial still applies.
        if (
          this.stop.signal.aborted ||
          !this.players.has(key) ||
          this.pending.get(key) !== request
        )
          return { state: 'hidden' } as const
        if (lostAccess(result.state)) {
          this.revoke(key, result.state)
          return result
        }
        if (this.players.get(key) !== target)
          return { state: 'hidden' } as const
        if (result.state === 'ready')
          this.cache.set(key, { result, until: Date.now() + 60000 })
        return result
      })
      .finally(() => {
        if (this.pending.get(key) === request) this.pending.delete(key)
      })
    this.pending.set(key, request)
    return request
  }
}
