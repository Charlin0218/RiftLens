import type { Selection } from './history.cjs'
import type { PlayerDirectory } from './players.cjs'

type Roster = Awaited<ReturnType<PlayerDirectory['roster']>>
type Room = Extract<Roster, { state: 'ready' }>
type Result = Awaited<ReturnType<PlayerDirectory['history']>>
type Match = Selection['match']
export type PreviewMatch = Pick<
  Match,
  'championId' | 'queueId' | 'win' | 'kills' | 'deaths' | 'assists'
> & { remake?: boolean; abort?: boolean }
export type PreviewPlayer = Pick<
  Room['players'][number],
  'side' | 'name' | 'isSelf' | 'championId'
> & {
  status: 'ready' | 'loading' | 'private' | 'unavailable'
  recent: PreviewMatch[]
}
export type RosterView =
  | { state: 'demo' | 'idle' | 'starting' | 'unavailable' }
  | {
      state: 'ready'
      phase: Room['phase']
      queueId: number | null
      players: PreviewPlayer[]
    }
export type RosterSnapshot = { sequence: number; view: RosterView }

function preview(matches: PreviewMatch[]) {
  return matches
    .slice(0, 20)
    .map(
      ({
        championId,
        queueId,
        win,
        kills,
        deaths,
        assists,
        remake,
        abort,
      }) => ({
        ...(remake === true ? { remake: true } : {}),
        ...(abort === true ? { abort: true } : {}),
        championId,
        queueId,
        win,
        kills,
        deaths,
        assists,
      }),
    )
}

// The small window only observes results already obtained for the main window.
export class RosterMirror {
  private room?: Room
  private readonly recent = new Map<
    string,
    Pick<PreviewPlayer, 'status' | 'recent'>
  >()
  private own: PreviewMatch[] = []
  private state: 'idle' | 'starting' | 'unavailable' = 'idle'
  private sequence = 0
  private generation = 0

  constructor(private readonly publish: () => void) {}

  get revision() {
    return this.generation
  }

  private notify() {
    this.sequence++
    this.publish()
  }

  clear(state: 'idle' | 'starting' | 'unavailable' = 'idle') {
    this.room = undefined
    this.recent.clear()
    this.own = []
    this.state = state
    this.generation++
    this.notify()
  }

  roster(result: Roster, own: Match[]) {
    if (result.state === 'cancelled') return
    if (result.state !== 'ready') {
      this.clear(
        result.state === 'idle' || result.state === 'starting'
          ? result.state
          : 'unavailable',
      )
      return
    }
    if (
      this.room?.gameId !== result.gameId ||
      this.room.players.length !== result.players.length ||
      this.room.players.some(
        (row, index) => row.playerKey !== result.players[index].playerKey,
      )
    ) {
      this.generation++
      this.recent.clear()
    }
    this.room = result
    this.own = preview(own)
    this.notify()
  }

  revoke(key: string) {
    if (!this.room?.players.some((player) => player.playerKey === key)) return
    this.recent.set(key, { status: 'private', recent: [] })
    this.notify()
  }

  history(revision: number, key: unknown, result: Result) {
    if (
      revision !== this.generation ||
      typeof key !== 'string' ||
      this.recent.get(key)?.status === 'private' ||
      !this.room?.players.some(
        (player) => !player.isSelf && player.playerKey === key,
      )
    )
      return
    if (result.state === 'ready')
      this.recent.set(key, { status: 'ready', recent: preview(result.matches) })
    else if (
      result.state === 'hidden' ||
      result.state === 'denied' ||
      result.state === 'region'
    ) {
      this.revoke(key)
      return
    } else this.recent.set(key, { status: 'unavailable', recent: [] })
    this.notify()
  }

  snapshot(isDemo: boolean): RosterSnapshot {
    const sequence = this.sequence
    if (isDemo) return { sequence, view: { state: 'demo' } }
    if (!this.room) return { sequence, view: { state: this.state } }
    const { phase, queueId, players } = this.room
    return {
      sequence,
      view: {
        state: 'ready',
        phase,
        queueId,
        players: players.map((player) => {
          const { side, isSelf, championId, playerKey } = player
          const data = playerKey ? this.recent.get(playerKey) : undefined
          const status = isSelf
            ? 'ready'
            : !playerKey
              ? 'private'
              : (data?.status ?? 'loading')
          return {
            side,
            isSelf,
            championId,
            status,
            name: status === 'private' ? null : player.name,
            recent: isSelf ? this.own : (data?.recent ?? []),
          }
        }),
      },
    }
  }
}
