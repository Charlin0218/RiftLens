import { setTimeout as wait } from 'node:timers/promises'

import type { ClientCommand } from './client-commands.cjs'
import type { Move } from './decisions.cjs'
import type { Trace } from './diagnostics.cjs'
import type { ElevationComparison } from './windows-client.cjs'

export const LOBBY_READ_TIMEOUT_MS = 6000

// A provider belongs to a single user-selected connection. Sessions are
// per operation: cancelling a detail request must not stop a concurrent sync.
export interface LobbyProvider {
  readonly viaFolder: boolean
  createSession(signal: AbortSignal): LobbySession
  observeBackground?(signal: AbortSignal, invalidate: () => void): Promise<void>
  observeMessages?(
    signal: AbortSignal,
    receive: (event: unknown) => void,
    disconnected: () => void,
  ): Promise<void>
  observePhases?(
    signal: AbortSignal,
    changed: (phase: string) => void,
    disconnected: () => void,
    bench?: (kind: 'session' | 'swap', data: unknown) => void,
  ): Promise<void>
}

export type LobbyProviderFactory = (directory?: string) => LobbyProvider

export interface LobbySession {
  connect(trace?: Trace): Promise<void>
  read(path: string): Promise<unknown>
  lookup?(gameName: string, tagLine: string): Promise<unknown>
  write?(operation: ClientCommand): Promise<unknown>
  submit(move: Move): Promise<void>
  disconnect(): void
}

export type LobbyIssue =
  | 'offline'
  | 'discovery'
  | 'clientAccess'
  | 'pathUnavailable'
  | 'permission'
  | 'folderInvalid'
  | 'folderInactive'
  | 'folderEmpty'
  | 'folderBusy'
  | 'folderLarge'
  | 'folderFormat'
  | 'multiple'
  | 'connectError'
  | 'timeout'
  | 'badRequest'
  | 'certificate'
  | 'missing'
  | 'limited'
  | 'denied'
  | 'unreachable'
  | 'unavailable'

export class LobbyError extends Error {
  constructor(
    readonly issue: LobbyIssue,
    cause?: unknown,
    readonly elevation?: ElevationComparison,
  ) {
    super('大厅连接或请求失败 ' + issue, { cause })
  }
}

export async function waitForLobby<Result extends { state: string }>(
  signal: AbortSignal,
  read: () => Promise<Result>,
  pause: (signal: AbortSignal) => Promise<void> = (signal) =>
    wait(2000, undefined, { signal }),
): Promise<Result | { state: 'timeout' }> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (signal.aborted) return { state: 'timeout' }
    const result = await read()
    if (signal.aborted) return { state: 'timeout' }
    if (
      attempt === 3 ||
      ![
        'offline',
        'clientAccess',
        'login',
        'folderInactive',
        'folderEmpty',
        'folderBusy',
        'unreachable',
      ].includes(result.state)
    )
      return result
    try {
      await pause(signal)
    } catch (reason) {
      if (signal.aborted) return { state: 'timeout' }
      throw new Error('等待大厅重试失败', { cause: reason })
    }
  }
  return { state: 'timeout' }
}
