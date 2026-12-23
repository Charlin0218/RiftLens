import { HasagiClient } from '@hasagi/core'

import type { Move } from './decisions.cjs'
import { discoveryIssue, LobbyConnection } from './connection.cjs'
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
export type Read = (url: string) => Promise<unknown>
export type Submit = (move: Move) => Promise<void>
function failure(reason: unknown) {
  const { errorCode, statusCode } = (reason ?? {}) as {
    errorCode?: string
    statusCode?: number
  }
  if (/TIMEOUT|TIMEDOUT|ECONNABORTED/.test(errorCode ?? '')) return 'timeout'
  if (/CERT|TLS|SSL|ISSUER|VERIFY/.test(errorCode ?? '')) return 'certificate'
  if (statusCode === 401 || statusCode === 403) return 'denied'
  if (statusCode === 429) return 'limited'
  if (statusCode === 404) return 'missing'
  return 'unavailable'
}

export type Board = NonNullable<ReturnType<typeof scoreboard>>
type Remember = (gameId: string, board: Board) => void
export async function loadHistory(read: Read, remember?: Remember) {
  const self = profile(await read(CURRENT))
  if (!self) return { state: 'login' } as const
  let raw: unknown
  try {
    raw = await read(
      HISTORY + 'current-summoner/matches?begIndex=0&endIndex=19',
    )
  } catch (reason) {
    if (failure(reason) !== 'missing') throw reason
    raw = await read(HISTORY + self.puuid + '/matches?begIndex=0&endIndex=19')
  }
  const result = historyFor(raw, self)
  let latest: Board | null = null
  if (
    result.state === 'ready' &&
    result.matches[0].killParticipation === null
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
  if (
    !after ||
    self.puuid !== after.puuid ||
    self.summoner !== after.summoner ||
    self.account !== after.account
  ) {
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

export type LobbySelection = Selection & { connection?: LobbyConnection }
export async function readLobby(
  signal: AbortSignal,
  remember?: Remember,
  connection = new LobbyConnection(),
  trace?: Trace,
) {
  trace?.('attempt', 'begin')
  let seenProfile = false
  const result = await withLobby(
    signal,
    (read) =>
      loadHistory(async (url) => {
        const stage =
          url === CURRENT
            ? seenProfile
              ? 'verify'
              : 'profile'
            : url.startsWith('/lol-match-history/v1/games/')
              ? 'detail'
              : 'history'
        if (url === CURRENT) seenProfile = true
        trace?.(stage, 'begin')
        try {
          const value = await read(url)
          trace?.(stage, 'ok')
          return value
        } catch (reason) {
          trace?.(stage, failure(reason), reason)
          throw reason
        }
      }, remember),
    connection,
    trace,
  )
  if (!signal.aborted) trace?.('result', result.state)
  return result.state === 'ready'
    ? { ...result, viaFolder: connection.viaFolder }
    : result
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

function command(move: Move) {
  switch (move.kind) {
    case 'accept':
      return { method: 'post', url: '/lol-matchmaking/v1/ready-check/accept' }
    case 'playAgain':
      return { method: 'post', url: '/lol-lobby/v2/play-again' }
    case 'pick':
    case 'ban':
      return {
        method: 'patch',
        url: '/lol-champ-select/v1/session/actions/' + move.id,
        data: { type: move.kind, championId: move.championId, completed: true },
      }
  }
}

export async function withLobby<Result>(
  signal: AbortSignal,
  load: (read: Read, submit: Submit) => Promise<Result>,
  connection = new LobbyConnection(),
  trace?: Trace,
) {
  const client = new HasagiClient()
  const disconnect = () => client.disconnect()
  signal.throwIfAborted()
  signal.addEventListener('abort', disconnect, { once: true })
  let phase: 'connect' | 'profile' | 'history' | 'submit' = 'connect'
  try {
    await connection.connect(client, signal, trace)
    signal.throwIfAborted()
    phase = 'profile'
    const submit: Submit = async (move) => {
      signal.throwIfAborted()
      phase = 'submit'
      await client.request({
        ...command(move),
        signal,
        timeout: 2200,
        proxy: false,
        maxRedirects: 0,
        maxContentLength: 1024 * 1024,
        retryOptions: { maxRetries: 0 },
      })
    }
    return await load(async (url) => {
      signal.throwIfAborted()
      if (url !== CURRENT) phase = 'history'
      return client.request({
        method: 'get',
        url,
        signal,
        proxy: false,
        maxRedirects: 0,
        timeout: 6000,
        maxContentLength: 8 * 1024 * 1024,
      })
    }, submit)
  } catch (reason) {
    const failureState = failure(reason)
    const state =
      phase === 'connect' && failureState === 'unavailable'
        ? discoveryIssue(reason)
        : failureState
    console.warn('大厅请求失败', phase, state)
    if (signal.aborted) return { state: 'timeout' } as const
    if (
      phase === 'profile' &&
      state === 'unavailable' &&
      ['ECONNREFUSED', 'ECONNRESET'].includes(
        (reason as { errorCode?: string })?.errorCode ?? '',
      )
    )
      return { state: 'unreachable', disconnect: true } as const
    if (phase === 'profile' && state === 'missing')
      return { state: 'login' } as const
    if (state === 'unavailable') return { state } as const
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
