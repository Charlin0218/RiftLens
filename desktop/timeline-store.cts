import { sameMatch } from './history.cjs'
import { withLobby, type LobbySelection } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'
import {
  loadTimeline,
  TimelineAccountChanged,
  type MatchTimeline,
} from './timeline.cjs'

export type TimelineReply =
  | { state: 'ready'; timeline: MatchTimeline }
  | {
      state:
        | 'changed'
        | 'missing'
        | 'limited'
        | 'cancelled'
        | 'timeout'
        | 'denied'
        | 'invalid'
        | 'unavailable'
    }

type Entry = {
  selection: LobbySelection
  controller: AbortController
  request: Promise<TimelineReply>
  expires: number
}

function sameSelection(left: LobbySelection, right: LobbySelection) {
  return (
    left.connection === right.connection &&
    left.id === right.id &&
    left.server === right.server &&
    left.match.durationSec === right.match.durationSec &&
    sameMatch(left.match, right.match)
  )
}

async function fetchTimeline(
  signal: AbortSignal,
  selection: LobbySelection,
): Promise<TimelineReply> {
  const result = await withLobby(
    signal,
    async (read) => {
      try {
        const timeline = await loadTimeline(read, selection)
        return { state: 'ready', timeline } as const
      } catch (reason) {
        if (reason instanceof TimelineAccountChanged)
          return { state: 'changed' } as const
        if (reason instanceof LobbyError) throw reason
        console.warn(
          '时间线与对局核对失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        return { state: 'invalid' } as const
      }
    },
    selection.connection,
  )
  switch (result.state) {
    case 'ready':
    case 'changed':
    case 'invalid':
      return result
    case 'login':
      return { state: 'changed' }
    case 'timeout':
    case 'missing':
    case 'denied':
    case 'limited':
      return { state: result.state }
    default:
      return { state: 'unavailable' }
  }
}

export class TimelineStore {
  readonly #entries = new Map<string, Entry>()
  constructor(
    private readonly fetch = fetchTimeline,
    private readonly now = Date.now,
  ) {}

  retain(allowed: ReadonlyMap<string, LobbySelection>) {
    for (const [id, entry] of this.#entries) {
      const next = allowed.get(id)
      if (
        !next ||
        !sameSelection(entry.selection, next) ||
        entry.expires <= this.now()
      ) {
        entry.controller.abort()
        this.#entries.delete(id)
      }
    }
  }
  clear() {
    this.retain(new Map())
  }
  get(selection: LobbySelection): Promise<TimelineReply> {
    const id = selection.match.gameId
    const old = this.#entries.get(id)
    if (old) {
      if (sameSelection(selection, old.selection) && old.expires > this.now())
        return old.request
      old.controller.abort()
      this.#entries.delete(id)
    }
    const running = Array.from(this.#entries.values()).filter(
      (entry) => entry.expires === Infinity,
    )
    if (running.length >= 3) return Promise.resolve({ state: 'limited' })
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(16000),
    ])
    const timeout = new Promise<TimelineReply>((resolve) => {
      signal.addEventListener(
        'abort',
        () =>
          resolve({
            state: controller.signal.aborted ? 'cancelled' : 'timeout',
          }),
        { once: true },
      )
    })
    const request = Promise.race([this.fetch(signal, selection), timeout])
      .then((result): TimelineReply => {
        const current = this.#entries.get(id)
        if (current?.controller !== controller || controller.signal.aborted)
          return { state: 'cancelled' }
        if (
          result.state === 'ready' &&
          result.timeline.gameId === id &&
          !signal.aborted
        ) {
          current.expires = this.now() + 600000
          return result
        }
        this.#entries.delete(id)
        if (signal.aborted) return { state: 'timeout' }
        return result.state === 'ready' ? { state: 'invalid' } : result
      })
      .catch((reason): TimelineReply => {
        if (this.#entries.get(id)?.controller !== controller)
          return { state: 'cancelled' }
        this.#entries.delete(id)
        console.warn(
          '时间线请求失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        return { state: 'unavailable' }
      })
    this.#entries.set(id, { selection, controller, request, expires: Infinity })
    return request
  }
}
