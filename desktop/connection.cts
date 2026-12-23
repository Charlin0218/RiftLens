import { execFile } from 'node:child_process'
import { lstat, open } from 'node:fs/promises'
import { isAbsolute, join, win32 } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'

import type { HasagiClient } from '@hasagi/core'

import type { Trace } from './diagnostics.cjs'
import { clientPathScript } from './windows-client.cjs'

type FolderIssue =
  | 'folderInvalid'
  | 'folderInactive'
  | 'folderEmpty'
  | 'folderBusy'
  | 'folderLarge'
  | 'folderFormat'
  | 'permission'
  | 'pathUnavailable'
  | 'discovery'
  | 'multiple'
class DetectionError extends Error {
  constructor(
    readonly issue: FolderIssue,
    cause?: unknown,
  ) {
    super('大厅定位失败 ' + issue, { cause })
  }
}

export function discoveryIssue(
  error: unknown,
  source: 'process' | 'file' = 'process',
) {
  let cause = error
  let issue:
    'offline' | 'discovery' | 'clientAccess' | 'folderFormat' | 'connectError' =
    'connectError'
  for (let depth = 0; depth < 6 && cause instanceof Error; depth++) {
    if (cause instanceof DetectionError) return cause.issue
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') return 'permission' as const
    if (source === 'file' && code === 'EBUSY') return 'folderBusy' as const
    const text = cause.message
    if (text.startsWith("Could not find process 'LeagueClientUx'"))
      issue = 'offline'
    if (
      text.startsWith('Could not retrieve LeagueClientUx process ids') ||
      code === 'ENOENT'
    )
      issue = 'discovery'
    if (
      /^(Could not retrieve command line|Process with PID |Found process with PID )/.test(
        text,
      )
    )
      issue = 'clientAccess'
    if (
      /^(Lockfile does not have|Could not retrieve port and password from lockfile)/.test(
        text,
      )
    )
      issue = 'folderFormat'
    cause = cause.cause
  }
  return issue
}

async function localFileSize(
  path: string,
  kind: 'executable' | 'connection',
  trace?: Trace,
) {
  try {
    const file = await lstat(path)
    if (!file.isFile()) return null
    if (kind !== 'connection' || file.size !== 0) return file.size
    // A running client may still be creating this file. Check the open file's
    // metadata before declaring it empty; content is handled only by the SDK.
    trace?.('file', 'zeroReported')
    const handle = await open(path, 'r')
    try {
      const current = await handle.stat()
      return current.isFile() ? current.size : null
    } finally {
      await handle.close()
    }
  } catch (reason) {
    const code = (reason as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    if (code === 'EBUSY' && kind === 'connection')
      throw new DetectionError('folderBusy', reason)
    if (code === 'EPERM' || code === 'EACCES')
      throw new DetectionError('permission', reason)
    throw new DetectionError('folderInvalid', reason)
  }
}

// Accept a local game root or its LeagueClient directory, never a renderer-provided file.
export async function clientFolder(
  root: string,
  trace?: Trace,
  sdk?: { isPinned: boolean; connect: (file: string) => Promise<unknown> },
) {
  if (!isAbsolute(root) || /^[\\/]{2}/.test(root))
    throw new DetectionError('folderInvalid')
  let issue: FolderIssue = 'folderInvalid'
  const folders = sdk?.isPinned ? [root] : [root, join(root, 'LeagueClient')]
  for (const folder of folders) {
    if (
      (await localFileSize(join(folder, 'LeagueClient.exe'), 'executable')) ===
        null &&
      (await localFileSize(
        join(folder, 'LeagueClientUx.exe'),
        'executable',
      )) === null
    )
      continue
    trace?.('directory', 'ok')
    const file = join(folder, 'lockfile')
    const size = await localFileSize(file, 'connection', trace)
    if (size !== null && size > 0 && size <= 8192) {
      trace?.('file', 'ok')
      if (!sdk) return folder
      trace?.('sdkFile', 'begin')
      try {
        await sdk.connect(file)
        trace?.('sdkFile', 'ok')
        return folder
      } catch (reason) {
        const failure = discoveryIssue(reason, 'file')
        trace?.('sdkFile', failure, reason)
        if (failure === 'folderBusy') throw new DetectionError(failure, reason)
        // Only a schema rejection during initial discovery permits a second
        // candidate. Never change a bound directory on refresh or a write.
        if (failure !== 'folderFormat' || sdk.isPinned || folder !== root)
          throw reason
        issue = 'folderFormat'
        continue
      }
    }
    const current =
      size === null
        ? 'folderInactive'
        : size === 0
          ? 'folderEmpty'
          : 'folderLarge'
    trace?.('file', current)
    if (
      issue !== 'folderFormat' &&
      (issue === 'folderInvalid' || size !== null)
    )
      issue = current
  }
  throw new DetectionError(issue)
}

export function runningFolder(output: string, trace?: Trace) {
  const folders = new Map<string, string>()
  const markers = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    const path = line.trim()
    if (path.startsWith('#')) {
      markers.add(path)
      continue
    }
    if (
      !/^[a-z]:\\/i.test(path) ||
      !/^LeagueClient(Ux)?\.exe$/i.test(win32.basename(path))
    )
      continue
    const folder = win32.dirname(path)
    folders.set(folder.toLowerCase(), folder)
  }
  for (const state of ['uxNone', 'uxOne', 'uxMany'] as const) {
    if (markers.has('#' + state)) trace?.('ux', state)
  }
  if (markers.has('#moduleFailed')) trace?.('modulePath', 'failed')
  if (markers.has('#cimFailed')) trace?.('cimPath', 'failed')
  if (markers.has('#imageFailed')) trace?.('imagePath', 'failed')
  if (markers.has('#noClient')) trace?.('locate', 'noSessionClient')
  if (folders.size > 1) throw new DetectionError('multiple')
  const directory = folders.values().next().value
  if (directory) {
    const source = markers.has('#image')
      ? 'imagePath'
      : markers.has('#cim')
        ? 'cimPath'
        : 'modulePath'
    trace?.(source, 'ok')
    return directory
  }
  if (markers.has('#denied')) throw new DetectionError('permission')
  if (
    markers.has('#hidden') ||
    markers.has('#imageFailed') ||
    markers.has('#image')
  )
    throw new DetectionError('pathUnavailable')
  if (markers.has('#cimFailed') && markers.has('#noClient'))
    throw new DetectionError('discovery')
  return undefined
}

// Only inspect the two known executable paths in this Windows desktop session.
async function runningClient(signal: AbortSignal, trace?: Trace) {
  if (process.platform !== 'win32') return
  const ps = win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  try {
    const { stdout } = await promisify(execFile)(
      ps,
      ['-NoProfile', '-NonInteractive', '-Command', clientPathScript],
      {
        encoding: 'utf8',
        windowsHide: true,
        signal,
        timeout: 3000,
        maxBuffer: 16384,
      },
    )
    return runningFolder(stdout, trace)
  } catch (reason) {
    signal.throwIfAborted()
    if (reason instanceof DetectionError) throw reason
    throw new DetectionError('discovery', reason)
  }
}

export class LobbyConnection {
  private method: 'auto' | 'process' | 'folder' = 'auto'
  constructor(
    private directory?: string,
    private readonly locate = runningClient,
  ) {}
  get viaFolder() {
    return this.method === 'folder'
  }

  async connect(
    client: Pick<HasagiClient, 'connect'>,
    signal: AbortSignal,
    trace?: Trace,
  ) {
    const options = {
      useWebSocket: false,
      readinessCheck: false as const,
      maxConnectionAttempts: 1,
    }
    signal.throwIfAborted()
    // Only a user-selected directory or a successful SDK connection persists
    // between attempts. A discovered directory can be stale or not ready yet.
    let candidate = this.directory
    if (candidate === undefined) {
      trace?.('process', 'begin')
      try {
        await client.connect({ ...options, authenticationStrategy: 'process' })
        trace?.('process', 'ok')
        this.method = 'process'
        return
      } catch (reason) {
        signal.throwIfAborted()
        const issue = discoveryIssue(reason)
        trace?.('process', issue, reason)
        if (
          this.method !== 'auto' ||
          !['offline', 'clientAccess', 'discovery'].includes(issue)
        )
          throw reason
        trace?.('locate', 'begin')
        const found = await this.locate(signal, trace).catch(
          (error: unknown) => {
            trace?.('locate', discoveryIssue(error), error)
            throw error
          },
        )
        trace?.('locate', found ? 'ok' : 'missingPath')
        if (!found) throw reason
        candidate = found
      }
    }
    signal.throwIfAborted()
    trace?.('directory', 'begin')
    const directory = await clientFolder(candidate, trace, {
      isPinned: this.method === 'folder',
      connect: (file) => {
        signal.throwIfAborted()
        return client.connect({
          ...options,
          authenticationStrategy: 'lockfile',
          lockfile: file,
        })
      },
    }).catch((error: unknown) => {
      trace?.('directory', discoveryIssue(error), error)
      throw error
    })
    signal.throwIfAborted()
    this.directory = directory
    this.method = 'folder'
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
