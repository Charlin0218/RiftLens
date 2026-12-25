import type { Move } from './decisions.cjs'
import {
  LobbyError,
  type LobbyProvider,
  type LobbySession,
} from './lobby-provider.cjs'
import type { Trace } from './diagnostics.cjs'
import {
  historyBoards,
  historyFor,
  profile,
  matchesAccount,
  matchesPlatform,
  scoreboard,
  type MatchRestrictions,
  type RegisterPlayer,
  type Selection,
} from './history.cjs'

const CURRENT = '/lol-summoner/v1/current-summoner'
const HISTORY = '/lol-match-history/v1/products/lol/'
const CURRENT_HISTORY = HISTORY + 'current-summoner/matches'
export type Read = (url: string) => Promise<unknown>
export type Submit = (move: Move) => Promise<void>
function failure(reason: unknown) {
  return reason instanceof LobbyError ? reason.issue : 'unavailable'
}

export type Board = NonNullable<ReturnType<typeof scoreboard>>

export type ConnectionLoss = 'login' | 'changed' | LobbyError['issue']

// 任务会把大厅异常转成各自的结果。在转换前同步停止同一连接上的其他授权。
export function monitorIdentity(
  read: Read,
  selection: Selection,
  onLoss: (state: ConnectionLoss) => void,
): Read {
  return async (path) => {
    let raw: unknown
    try {
      raw = await read(path)
    } catch (reason) {
      const state = failure(reason)
      if (state === 'certificate' || state === 'offline') onLoss(state)
      else if (path === CURRENT) {
        if (state === 'missing') onLoss('login')
        else if (state === 'denied' || state === 'unreachable') onLoss(state)
      }
      throw reason
    }
    if (path === CURRENT) {
      const person = profile(raw)
      if (!person) onLoss('login')
      else if (
        !matchesAccount(person, selection) ||
        !matchesPlatform(raw, selection.server)
      )
        onLoss('changed')
    }
    return raw
  }
}

// All sessions created for a verified selection share the same loss signal.
// Individual resources (including another player's history) can be denied
// without invalidating the owner. Never promote an old reply to a new link.
export function linkedProvider(
  provider: LobbyProvider,
  selection: Selection,
  onLoss: (state: ConnectionLoss) => void,
): LobbyProvider {
  const lifetime = new AbortController()
  return {
    get viaFolder() {
      return provider.viaFolder
    },
    observePhases: provider.observePhases?.bind(provider),
    observeBackground: provider.observeBackground?.bind(provider),
    observeMessages: provider.observeMessages?.bind(provider),
    createSession(signal) {
      const guard = AbortSignal.any([lifetime.signal, signal])
      const session = provider.createSession(guard)
      function invalidate(state: ConnectionLoss) {
        if (guard.aborted) return
        lifetime.abort()
        onLoss(state)
      }
      const read = monitorIdentity(
        session.read.bind(session),
        selection,
        invalidate,
      )
      return {
        async connect(trace) {
          guard.throwIfAborted()
          try {
            await session.connect(trace)
          } catch (reason) {
            const issue = failure(reason)
            if (
              issue !== 'timeout' &&
              issue !== 'limited' &&
              issue !== 'unavailable'
            )
              invalidate(issue)
            throw reason
          }
        },
        async read(path) {
          guard.throwIfAborted()
          const result = await read(path)
          guard.throwIfAborted()
          return result
        },
        lookup: session.lookup?.bind(session),
        write: session.write?.bind(session),
        submit: session.submit.bind(session),
        disconnect: session.disconnect.bind(session),
      }
    },
  }
}

export function sameProfile(
  before: NonNullable<ReturnType<typeof profile>>,
  after: ReturnType<typeof profile>,
) {
  return (
    after !== null &&
    before.puuid === after.puuid &&
    before.summoner === after.summoner &&
    before.account === after.account
  )
}

export async function loadHistory(
  read: Read,
  register?: RegisterPlayer,
  previous?: Selection,
  restrictions?: MatchRestrictions,
) {
  const current = await read(CURRENT)
  const self = profile(current)
  if (!self) return { state: 'login' } as const
  if (
    previous &&
    (!matchesAccount(self, previous) ||
      !matchesPlatform(current, previous.server))
  )
    return { state: 'changed' } as const
  const profiles = [current]
  const isSame = (value: unknown) => {
    profiles.push(value)
    return (
      sameProfile(self, profile(value)) &&
      (!previous || matchesPlatform(value, previous.server))
    )
  }
  let raw: unknown
  try {
    raw = await read(HISTORY + self.puuid + '/matches?begIndex=0&endIndex=19')
  } catch (reason) {
    const issue = failure(reason)
    if (issue !== 'badRequest' && issue !== 'missing') throw reason
    // A slow failed request may span a login change. Recheck before using
    // the current-summoner alias, which follows the active account.
    if (!isSame(await read(CURRENT))) return { state: 'changed' } as const
    raw = await read(CURRENT_HISTORY)
  }
  if (
    !isSame(await read(CURRENT)) ||
    (previous && !matchesPlatform(raw, previous.server))
  )
    return { state: 'changed' } as const
  const result = historyFor(raw, self)
  if (
    result.state === 'ready' &&
    ![...profiles, raw].every((value) => matchesPlatform(value, result.server))
  )
    return { state: 'changed' } as const
  return result.state === 'ready'
    ? {
        ...result,
        boards: historyBoards(raw, self, result, register, restrictions),
      }
    : result
}

export async function loadTeams(
  read: Read,
  selection: Selection,
  register?: RegisterPlayer,
  restrictions?: MatchRestrictions,
) {
  const before = profile(await read(CURRENT))
  if (!before || !matchesAccount(before, selection))
    return { state: 'changed' } as const
  const raw = await read(
    '/lol-match-history/v1/games/' + selection.match.gameId,
  )
  const after = profile(await read(CURRENT))
  if (
    !after ||
    !matchesAccount(after, selection) ||
    before.summoner !== after.summoner ||
    before.account !== after.account
  )
    return { state: 'changed' } as const
  const board = scoreboard(
    raw,
    before,
    selection,
    register,
    restrictions,
    'getGame',
  )
  return board
    ? ({ state: 'ready', board } as const)
    : ({ state: 'incomplete' } as const)
}

export type LobbySelection = Selection & { connection: LobbyProvider }
export async function readLobby(
  signal: AbortSignal,
  connection: LobbyProvider,
  trace?: Trace,
  register?: RegisterPlayer,
  previous?: Selection,
  restrictions?: MatchRestrictions,
) {
  trace?.('attempt', 'begin')
  let seenProfile = false
  let canRetryHistory = false
  const result = await withLobby(
    signal,
    (read) =>
      loadHistory(
        async (url) => {
          const stage =
            url === CURRENT
              ? seenProfile
                ? 'verify'
                : 'profile'
              : url === CURRENT_HISTORY
                ? 'historyCurrent'
                : 'historySelf'
          if (url === CURRENT) seenProfile = true
          if (stage === 'historySelf' || stage === 'historyCurrent')
            canRetryHistory = true
          trace?.(stage, 'begin')
          try {
            const value = await read(url)
            trace?.(stage, 'ok')
            return value
          } catch (reason) {
            if (stage === 'verify') canRetryHistory = false
            trace?.(stage, failure(reason), reason)
            throw reason
          }
        },
        register,
        previous,
        restrictions,
      ),
    connection,
    trace,
  )
  if (!signal.aborted) trace?.('result', result.state)
  if (result.state === 'ready')
    return { ...result, viaFolder: connection.viaFolder }
  // This is the login owner's history. Rejecting a different resource (for
  // example a friend's history or the rune catalogue) is scoped to that request.
  if (previous && result.state === 'login')
    return { state: 'login', disconnect: true } as const
  if (result.state === 'denied')
    return { state: 'denied', disconnect: true } as const
  if (
    canRetryHistory &&
    !signal.aborted &&
    result.state !== 'changed' &&
    !('disconnect' in result && result.disconnect)
  )
    return {
      ...result,
      historyPending: true as const,
      viaFolder: connection.viaFolder,
    }
  return result
}

export function readTeams(
  signal: AbortSignal,
  selection: LobbySelection,
  register?: RegisterPlayer,
  restrictions?: MatchRestrictions,
) {
  return withLobby(
    signal,
    (read) => loadTeams(read, selection, register, restrictions),
    selection.connection,
  )
}

export type FlowPhase = 'ReadyCheck' | 'ChampSelect' | 'Reconnect' | 'other'

export async function loadFlow(
  read: Read,
  selection: Selection,
  includeChampion: boolean,
) {
  const before = profile(await read(CURRENT))
  if (!before || !matchesAccount(before, selection))
    return { state: 'changed' } as const
  const raw = await read('/lol-gameflow/v1/gameflow-phase')
  if (typeof raw !== 'string' || !raw) return { state: 'format' } as const
  let phase: FlowPhase =
    raw === 'ReadyCheck' || raw === 'ChampSelect' || raw === 'Reconnect'
      ? raw
      : 'other'
  let championId: number | null = null
  if (phase === 'ChampSelect' && includeChampion) {
    try {
      const id = await read('/lol-champ-select/v1/current-champion')
      if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
        championId = id
    } catch (reason) {
      if (failure(reason) !== 'missing') throw reason
      console.warn('本次选人暂未提供当前英雄')
    }
    if ((await read('/lol-gameflow/v1/gameflow-phase')) !== phase) {
      phase = 'other'
      championId = null
    }
  }
  if (phase !== 'other') {
    const after = profile(await read(CURRENT))
    if (
      !after ||
      !matchesAccount(after, selection) ||
      before.summoner !== after.summoner
    )
      return { state: 'changed' } as const
  }
  return { state: 'ready' as const, phase, championId }
}

export function readFlow(
  signal: AbortSignal,
  selection: LobbySelection,
  includeChampion: boolean,
) {
  return withLobby(
    signal,
    (read) => loadFlow(read, selection, includeChampion),
    selection.connection,
  )
}

export async function withLobby<Result>(
  signal: AbortSignal,
  load: (read: Read, submit: Submit, session: LobbySession) => Promise<Result>,
  provider: LobbyProvider,
  trace?: Trace,
) {
  signal.throwIfAborted()
  const session = provider.createSession(signal)
  let isClosed = false
  function disconnect() {
    if (isClosed) return
    isClosed = true
    session.disconnect()
  }
  signal.addEventListener('abort', disconnect, { once: true })
  let phase: 'connect' | 'profile' | 'history' | 'submit' = 'connect'
  try {
    await session.connect(trace)
    signal.throwIfAborted()
    phase = 'profile'
    const read: Read = async (url) => {
      signal.throwIfAborted()
      phase = url === CURRENT ? 'profile' : 'history'
      return session.read(url)
    }
    const submit: Submit = async (move) => {
      signal.throwIfAborted()
      phase = 'submit'
      await session.submit(move)
    }
    const result = await load(read, submit, session)
    signal.throwIfAborted()
    return result
  } catch (reason) {
    if (signal.aborted) return { state: 'timeout' } as const
    const state = failure(reason)
    console.warn('大厅请求失败', phase, state)
    if (phase === 'profile' && state === 'missing')
      return { state: 'login' } as const
    if (state === 'unreachable') {
      if (phase === 'profile') return { state, disconnect: true } as const
      return { state: 'unavailable' } as const
    }
    if (state === 'unavailable') return { state } as const
    if (
      phase === 'connect' &&
      (state === 'folderEmpty' || state === 'folderInactive') &&
      reason instanceof LobbyError &&
      reason.elevation
    )
      return { state, disconnect: true, elevation: reason.elevation } as const
    return {
      state,
      disconnect:
        phase === 'connect' ||
        (phase === 'profile' && state === 'denied') ||
        state === 'certificate',
    } as const
  } finally {
    signal.removeEventListener('abort', disconnect)
    disconnect()
  }
}
