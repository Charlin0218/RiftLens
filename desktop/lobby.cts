import type { Move } from './decisions.cjs'
import {
  LOBBY_READ_TIMEOUT_MS,
  LobbyError,
  type LobbyProvider,
} from './lobby-provider.cjs'
import type { Trace } from './diagnostics.cjs'
import {
  addParticipation,
  historyFor,
  profile,
  matchesAccount,
  scoreboard,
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
type Remember = (gameId: string, board: Board) => void

function sameProfile(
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
  remember?: Remember,
  syncDeadline = Number.POSITIVE_INFINITY,
) {
  const self = profile(await read(CURRENT))
  if (!self) return { state: 'login' } as const
  let raw: unknown
  try {
    raw = await read(HISTORY + self.puuid + '/matches?begIndex=0&endIndex=19')
  } catch (reason) {
    const issue = failure(reason)
    if (issue !== 'badRequest' && issue !== 'missing') throw reason
    // A slow failed request may span a login change. Recheck before using
    // the current-summoner alias, which follows the active account.
    if (!sameProfile(self, profile(await read(CURRENT))))
      return { state: 'changed' } as const
    raw = await read(CURRENT_HISTORY)
  }
  const result = historyFor(raw, self)
  let latest: Board | null = null
  // Only prefetch if there is time for both the optional detail and the
  // required identity check. The scoreboard remains available on demand.
  if (
    result.state === 'ready' &&
    result.matches[0].killParticipation === null &&
    syncDeadline - performance.now() > 2 * LOBBY_READ_TIMEOUT_MS
  ) {
    try {
      const detail = await read(
        '/lol-match-history/v1/games/' + result.matches[0].gameId,
      )
      addParticipation(result, detail, self)
      latest = scoreboard(detail, self, {
        id: result.id,
        server: result.server,
        match: result.matches[0],
      })
    } catch (reason) {
      console.warn('单局详情不可用，保留战绩摘要', failure(reason))
    }
  }
  const after = profile(await read(CURRENT))
  if (!sameProfile(self, after)) {
    return { state: 'changed' } as const
  }
  if (result.state === 'ready' && latest)
    remember?.(result.matches[0].gameId, latest)
  return result
}

export async function loadTeams(read: Read, selection: Selection) {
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
  const board = scoreboard(raw, before, selection)
  return board
    ? ({ state: 'ready', board } as const)
    : ({ state: 'incomplete' } as const)
}

export type LobbySelection = Selection & { connection: LobbyProvider }
export async function readLobby(
  signal: AbortSignal,
  connection: LobbyProvider,
  remember?: Remember,
  trace?: Trace,
  syncDeadline?: number,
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
              : url.startsWith('/lol-match-history/v1/games/')
                ? 'detail'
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
        remember,
        syncDeadline,
      ),
    connection,
    trace,
  )
  if (!signal.aborted) trace?.('result', result.state)
  if (result.state === 'ready')
    return { ...result, viaFolder: connection.viaFolder }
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

export function readTeams(signal: AbortSignal, selection: LobbySelection) {
  return withLobby(
    signal,
    (read) => loadTeams(read, selection),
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
  load: (read: Read, submit: Submit) => Promise<Result>,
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
    const result = await load(read, submit)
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
        phase === 'connect' || state === 'denied' || state === 'certificate',
    } as const
  } finally {
    signal.removeEventListener('abort', disconnect)
    disconnect()
  }
}
