import { HasagiClient } from '@hasagi/core'

import { discoveryIssue, LobbyConnection } from './connection.cjs'
import type { Move } from './decisions.cjs'
import {
  LobbyError,
  type LobbyProviderFactory,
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
        data: { type: move.kind, championId: move.championId, completed: true },
      }
  }
}

function translate(reason: unknown, connecting = false): LobbyError {
  const { errorCode, statusCode } = (reason ?? {}) as {
    errorCode?: string
    statusCode?: number
  }
  let issue: LobbyIssue
  if (/TIMEOUT|TIMEDOUT|ECONNABORTED/.test(errorCode ?? '')) issue = 'timeout'
  else if (/CERT|TLS|SSL|ISSUER|VERIFY/.test(errorCode ?? ''))
    issue = 'certificate'
  else if (statusCode === 401 || statusCode === 403) issue = 'denied'
  else if (statusCode === 429) issue = 'limited'
  else if (statusCode === 404) issue = 'missing'
  else if (connecting) issue = discoveryIssue(reason)
  else if (errorCode === 'ECONNREFUSED' || errorCode === 'ECONNRESET')
    issue = 'unreachable'
  else issue = 'unavailable'
  return new LobbyError(issue, reason)
}

export const createHasagiProvider: LobbyProviderFactory = (directory) => {
  const discovery = new LobbyConnection(directory)
  return {
    get viaFolder() {
      return discovery.viaFolder
    },
    createSession(signal) {
      const client = new HasagiClient()
      return {
        async connect(trace) {
          try {
            await discovery.connect(
              {
                connect: (target) => {
                  const options = {
                    useWebSocket: false,
                    readinessCheck: false as const,
                    maxConnectionAttempts: 1,
                  }
                  return target.kind === 'process'
                    ? client.connect({
                        ...options,
                        authenticationStrategy: 'process',
                      })
                    : client.connect({
                        ...options,
                        authenticationStrategy: 'lockfile',
                        lockfile: target.path,
                      })
                },
              },
              signal,
              trace,
            )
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
              timeout: 6000,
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
    },
  }
}
