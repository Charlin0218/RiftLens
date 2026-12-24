import { HasagiClient } from '@hasagi/core'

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
  else if (/TIMEOUT|TIMEDOUT|ECONNABORTED/.test(errorCode ?? '')) issue = 'timeout'
  else if (/CERT|TLS|SSL|ISSUER|VERIFY/.test(errorCode ?? ''))
    issue = 'certificate'
  else if (isConnecting) issue = discoveryIssue(reason)
  else if (errorCode === 'ECONNREFUSED' || errorCode === 'ECONNRESET')
    issue = 'unreachable'
  else issue = 'unavailable'
  const elevation =
    isConnecting && reason instanceof DetectionError ? reason.elevation : undefined
  return new LobbyError(issue, reason, elevation)
}

function connectTarget(client: HasagiClient, target: ConnectionTarget) {
  const options = {
    useWebSocket: false,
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

export const createHasagiProvider: LobbyProviderFactory = (directory) => {
  const discovery = new LobbyConnection(directory)
  return {
    get viaFolder() {
      return discovery.viaFolder
    },
    createSession: (signal) => createSession(discovery, signal),
  }
}
