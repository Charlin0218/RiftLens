import { HasagiClient } from '@hasagi/core'
import {
  getCredentialsByProcessId,
  getLeagueClientUxProcesses,
} from '@hasagi/core/credentials'

import { clientRequest } from './client-commands.cjs'
import {
  DetectionError,
  discoveryIssue,
  LobbyConnection,
  type ConnectionTarget,
} from './connection.cjs'
import type { Move } from './decisions.cjs'
import type { Trace } from './diagnostics.cjs'
import {
  LOBBY_READ_TIMEOUT_MS,
  LobbyError,
  type LobbyProvider,
  type LobbyProviderFactory,
  type LobbySession,
  type LobbyIssue,
} from './lobby-provider.cjs'

function command(move: Move) {
  switch (move.kind) {
    case 'accept':
      return { method: 'post', url: '/lol-matchmaking/v1/ready-check/accept' }
    case 'bench':
      if (
        !Number.isSafeInteger(move.championId) ||
        move.championId < 1 ||
        move.championId > 100000
      )
        throw new RangeError('换席英雄编号无效')
      return {
        method: 'post',
        url: '/lol-champ-select/v1/session/bench/swap/' + move.championId,
      }
    case 'playAgain':
      return { method: 'post', url: '/lol-lobby/v2/play-again' }
    case 'pick':
    case 'ban':
      return {
        method: 'patch',
        url: '/lol-champ-select/v1/session/actions/' + move.id,
        data:
          move.stage === 'intent'
            ? { championId: move.championId }
            : {
                type: move.kind,
                championId: move.championId,
                completed: move.stage !== 'hover',
              },
      }
  }
}

function translate(reason: unknown, isConnecting = false): LobbyError {
  if (isConnecting && reason instanceof LobbyError) return reason
  const { errorCode, statusCode } = (reason ?? {}) as {
    errorCode?: string
    statusCode?: number
  }
  let issue: LobbyIssue
  if (statusCode === 400) issue = 'badRequest'
  else if (statusCode === 401 || statusCode === 403) issue = 'denied'
  else if (statusCode === 429) issue = 'limited'
  else if (statusCode === 404) issue = 'missing'
  else if (/TIMEOUT|TIMEDOUT|ECONNABORTED/.test(errorCode ?? ''))
    issue = 'timeout'
  else if (/CERT|TLS|SSL|ISSUER|VERIFY/.test(errorCode ?? ''))
    issue = 'certificate'
  else if (isConnecting) issue = discoveryIssue(reason)
  else if (errorCode === 'ECONNREFUSED' || errorCode === 'ECONNRESET')
    issue = 'unreachable'
  else issue = 'unavailable'
  const elevation =
    isConnecting && reason instanceof DetectionError
      ? reason.elevation
      : undefined
  return new LobbyError(issue, reason, elevation)
}

type Connect = (
  client: HasagiClient,
  signal: AbortSignal,
  useWebSocket: boolean,
  trace?: Trace,
) => Promise<void>

function connectionOptions(useWebSocket: boolean) {
  return {
    useWebSocket,
    ...(useWebSocket ? { webSocketTimeoutMs: 4000 } : {}),
    readinessCheck: false as const,
    maxConnectionAttempts: 1,
  }
}

function connectTarget(
  client: HasagiClient,
  target: ConnectionTarget,
  useWebSocket: boolean,
) {
  const settings = connectionOptions(useWebSocket)
  return target.kind === 'process'
    ? client.connect({ ...settings, authenticationStrategy: 'process' })
    : client.connect({
        ...settings,
        authenticationStrategy: 'lockfile',
        lockfile: target.path,
      })
}

async function uniqueProcess(signal: AbortSignal) {
  signal.throwIfAborted()
  const candidates = await getLeagueClientUxProcesses().catch((reason) => {
    throw new LobbyError('discovery', reason)
  })
  signal.throwIfAborted()
  if (!Array.isArray(candidates)) throw new LobbyError('discovery')
  if (!candidates.length) throw new LobbyError('offline')
  if (candidates.length > 1) throw new LobbyError('multiple')
  const [pid] = candidates
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new LobbyError('discovery')
  return pid
}

// The SDK's process strategy picks the first UX. Automatic sessions and event
// streams must stay on one verified instance, without a lockfile fallback.
export const createAutoHasagiProvider: LobbyProviderFactory = () => {
  let bound: { pid: number; port: number } | undefined
  return createProvider(async (client, signal, useWebSocket, trace) => {
    trace?.('process', 'begin')
    const pid = await uniqueProcess(signal)
    signal.throwIfAborted()
    if (bound && bound.pid !== pid) throw new LobbyError('discovery')
    const credentials = await getCredentialsByProcessId(pid).catch((reason) => {
      throw new LobbyError('clientAccess', reason)
    })
    signal.throwIfAborted()
    if (
      credentials?.processId !== pid ||
      !Number.isInteger(credentials.port) ||
      credentials.port < 1 ||
      credentials.port > 65535 ||
      typeof credentials.password !== 'string' ||
      !credentials.password.trim()
    )
      throw new LobbyError('discovery')
    // Recheck after the asynchronous lookup, then pass this exact endpoint.
    if ((await uniqueProcess(signal)) !== pid) throw new LobbyError('discovery')
    signal.throwIfAborted()
    bound ??= { pid, port: credentials.port }
    if (bound.pid !== pid || bound.port !== credentials.port)
      throw new LobbyError('discovery')
    await client.connect({
      ...connectionOptions(useWebSocket),
      authenticationStrategy: 'manual',
      credentials,
    })
    signal.throwIfAborted()
    if (client.getProcessId() !== bound.pid || client.getPort() !== bound.port)
      throw new LobbyError('discovery')
    trace?.('process', 'ok')
  })
}

function createSession(connect: Connect, signal: AbortSignal): LobbySession {
  const client = new HasagiClient()
  return {
    async connect(trace) {
      try {
        await connect(client, signal, false, trace)
      } catch (reason) {
        throw translate(reason, true)
      }
    },
    async read(url) {
      try {
        return await client.request({
          method: 'get',
          url,
          signal,
          proxy: false,
          maxRedirects: 0,
          timeout: LOBBY_READ_TIMEOUT_MS,
          maxContentLength: 8 * 1024 * 1024,
        })
      } catch (reason) {
        throw translate(reason)
      }
    },
    async lookup(gameName, tagLine) {
      signal.throwIfAborted()
      try {
        return await client.request({
          method: 'post',
          url: '/lol-summoner/v1/summoners/aliases',
          data: [{ gameName, tagLine }],
          signal,
          timeout: LOBBY_READ_TIMEOUT_MS,
          proxy: false,
          maxRedirects: 0,
          maxContentLength: 256 * 1024,
          retryOptions: { maxRetries: 0 },
        })
      } catch (reason) {
        throw translate(reason)
      }
    },
    async write(operation) {
      signal.throwIfAborted()
      const request = clientRequest(operation)
      try {
        const result = await client.request({
          ...request,
          signal,
          timeout: 4500,
          proxy: false,
          maxRedirects: 0,
          maxContentLength: 1024 * 1024,
          retryOptions: { maxRetries: 0 },
        })
        // No independent search token is available. Neither a raw response
        // nor elapsed time proves this request started or cancelled a search.
        if (
          operation.kind === 'cancelMatchmaking' ||
          operation.kind === 'startMatchmaking'
        )
          return undefined
        return result
      } catch (reason) {
        throw translate(reason)
      }
    },
    async submit(move) {
      try {
        await client.request({
          ...command(move),
          signal,
          timeout: 2200,
          proxy: false,
          maxRedirects: 0,
          maxContentLength: 1024 * 1024,
          retryOptions: { maxRetries: 0 },
        })
      } catch (reason) {
        throw translate(reason)
      }
    },

    disconnect: () => client.disconnect(),
  }
}

async function observe(
  connect: Connect,
  signal: AbortSignal,
  listen: (client: HasagiClient) => void,
  disconnected: () => void,
) {
  signal.throwIfAborted()
  const client = new HasagiClient()
  const stop = () => {
    client.removeAllLCUEventListeners()
    client.disconnect()
  }
  const lost = () => {
    if (!signal.aborted) disconnected()
  }
  listen(client)
  signal.addEventListener('abort', stop, { once: true })
  try {
    await connect(client, signal, true)
    signal.throwIfAborted()
    client.once('disconnected', lost)
    client.once('websocket-error', lost)
  } catch (reason) {
    signal.removeEventListener('abort', stop)
    if (!signal.aborted) stop()
    throw translate(reason, true)
  }
}

export const createHasagiProvider: LobbyProviderFactory = (directory) => {
  const discovery = new LobbyConnection(directory)
  return createProvider(
    (client, signal, useWebSocket, trace) =>
      discovery.connect(
        { connect: (target) => connectTarget(client, target, useWebSocket) },
        signal,
        trace,
      ),
    () => discovery.viaFolder,
  )
}

function createProvider(
  connect: Connect,
  viaFolder = () => false,
): LobbyProvider {
  return {
    get viaFolder() {
      return viaFolder()
    },
    createSession: (signal) => createSession(connect, signal),
    observePhases(signal, changed, disconnected, bench) {
      return observe(
        connect,
        signal,
        (client) => {
          if (bench) {
            client.addLCUEventListener({
              path: '/lol-champ-select/v1/session',
              callback(event) {
                if (!signal.aborted)
                  bench(
                    'session',
                    event.eventType === 'Delete' ? null : event.data,
                  )
              },
            })
            client.addLCUEventListener({
              path: '/lol-champ-select/v1/ongoing-champion-swap',
              callback(event) {
                if (!signal.aborted && event.eventType !== 'Delete')
                  bench('swap', event.data)
              },
            })
          }
          client.addLCUEventListener({
            name: 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase',
            callback(event) {
              if (!signal.aborted)
                changed(
                  event.eventType !== 'Delete' && typeof event.data === 'string'
                    ? event.data
                    : 'None',
                )
            },
          })
        },
        disconnected,
      )
    },
    observeBackground(signal, invalidate) {
      return observe(
        connect,
        signal,
        (client) => {
          client.addLCUEventListener({
            path: '/lol-summoner/v1/current-summoner/summoner-profile',
            callback() {
              if (!signal.aborted) invalidate()
            },
          })
        },
        invalidate,
      )
    },
    observeMessages(signal, receive, disconnected) {
      return observe(
        connect,
        signal,
        (client) => {
          client.addLCUEventListener({
            path: /^\/lol-chat\/v1\/conversations\/[\w-]{1,128}\/messages\/[\w-]{1,128}$/,
            types: ['Create'],
            callback(event) {
              if (!signal.aborted) receive(event)
            },
          })
        },
        disconnected,
      )
    },
  }
}
