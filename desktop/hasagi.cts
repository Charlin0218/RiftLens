import { HasagiClient } from '@hasagi/core'

import { clientRequest } from './client-commands.cjs'
import {
  DetectionError,
  discoveryIssue,
  LobbyConnection,
  type ConnectionTarget,
} from './connection.cjs'
import type { Move } from './decisions.cjs'
import {
  LOBBY_READ_TIMEOUT_MS,
  LobbyError,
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

function connectTarget(
  client: HasagiClient,
  target: ConnectionTarget,
  useWebSocket = false,
) {
  const options = {
    useWebSocket,
    ...(useWebSocket ? { webSocketTimeoutMs: 4000 } : {}),
    readinessCheck: false as const,
    maxConnectionAttempts: 1,
  }
  return target.kind === 'process'
    ? client.connect({ ...options, authenticationStrategy: 'process' })
    : client.connect({
        ...options,
        authenticationStrategy: 'lockfile',
        lockfile: target.path,
      })
}

function createSession(
  discovery: LobbyConnection,
  signal: AbortSignal,
): LobbySession {
  const client = new HasagiClient()
  const connector = {
    connect: (target: ConnectionTarget) => connectTarget(client, target),
  }
  return {
    async connect(trace) {
      try {
        await discovery.connect(connector, signal, trace)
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
  discovery: LobbyConnection,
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
    await discovery.connect(
      { connect: (target) => connectTarget(client, target, true) },
      signal,
    )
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
  return {
    get viaFolder() {
      return discovery.viaFolder
    },
    createSession: (signal) => createSession(discovery, signal),
    observePhases(signal, changed, disconnected, bench) {
      return observe(
        discovery,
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
        discovery,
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
        discovery,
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
