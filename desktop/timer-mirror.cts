import { isDeepStrictEqual } from 'node:util'

import { publicPlayer } from './history.cjs'
import { LiveFeed, type LiveTick, type LiveScope } from './live-feed.cjs'
import type { ReadResource } from './live.cjs'
import type { Read } from './lobby.cjs'
import type { publicTeams } from './players.cjs'

type Row = Record<string, unknown>
type Room = Extract<ReturnType<typeof publicTeams>, { state: 'ready' }>
type Spell = { id: number; seconds: number | null }
type TimerRow = { championId: number; position: number; spells: Spell[] }
type Slot = TimerRow & { key: string }
type Clock = Extract<LiveTick, { state: 'ready' }>['info']
export type TimerSnapshot = {
  sequence: number
  round: number
  state: 'demo' | 'waiting' | 'playing'
  players: TimerRow[]
  respawn: Clock | null
}
const haste: Record<string, number> = {
  CLASSIC: 0,
  PRACTICETOOL: 0,
  ARAM: 70,
  KIWI: 70,
  URF: 300,
  ONEFORALL: 0,
  NEXUSBLITZ: 0,
  ULTBOOK: 0,
}
const positions = [
  ['TOP'],
  ['JUNGLE'],
  ['MIDDLE', 'MID'],
  ['BOTTOM', 'BOT', 'ADC'],
  ['UTILITY', 'SUPPORT', 'SUP'],
]

function rows(value: unknown): Row[] {
  return Array.isArray(value)
    ? value.filter((item) => item && typeof item === 'object')
    : []
}
function spell(id: unknown, mode: string, catalog: Row[]): Spell | null {
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    id > 100000
  )
    return null
  const entries = catalog.filter((item) => item.id === id)
  const base = entries.length === 1 ? entries[0].cooldown : null
  const seconds =
    typeof base === 'number' &&
    Number.isFinite(base) &&
    base > 0 &&
    base <= 3600 &&
    Object.hasOwn(haste, mode)
      ? (base * 100) / (100 + haste[mode])
      : null
  return { id, seconds }
}

function slots(
  room: Room,
  game: Row,
  mode: string,
  catalog: Row[],
  resolve: (key: string) => string | undefined,
  server: string,
) {
  const selections = rows(game.playerChampionSelections)
  const members = [...rows(game.teamOne), ...rows(game.teamTwo)]
  return room.players
    .flatMap((player): Slot[] => {
      const key = player.playerKey
      if (!key || player.side !== 'other' || !player.championId) return []
      const puuid = resolve(key)
      if (!puuid) return []
      const matches = selections.filter((item) => item.puuid === puuid)
      const selected = matches[0]
      if (
        matches.length !== 1 ||
        selected.championId !== player.championId ||
        !publicPlayer(selected, server)
      )
        return []
      const first = spell(selected.spell1Id, mode, catalog)
      const second = spell(selected.spell2Id, mode, catalog)
      if (!first || !second || first.id === second.id) return []
      const seat = members.find((item) => item.puuid === puuid)
      const position = positions.findIndex((names) =>
        names.includes(String(seat?.selectedPosition).toUpperCase()),
      )
      return [
        {
          key,
          championId: player.championId,
          position: position < 0 ? 5 : position,
          spells: [first, second],
        },
      ]
    })
    .sort((left, right) => left.position - right.position)
}

export class TimerMirror {
  private readonly feed = new LiveFeed()
  private scope?: LiveScope
  private clock: Clock | null = null
  private players: Slot[] = []
  private sequence = 0
  private round = 0
  private book?: { game: string; entries: Row[] }

  constructor(private readonly publish: () => void) {}

  async catalog(read: Read, game: string) {
    if (this.book?.game === game) return this.book.entries
    try {
      return rows(
        await read('/lol-game-data/assets/v1/summoner-spells.json'),
      ).map(({ id, cooldown }) => ({ id, cooldown }))
    } catch (reason) {
      console.warn(
        '技能冷却目录不可用，保留正计时',
        reason instanceof Error ? reason.name : '未知错误',
      )
      return []
    }
  }

  private update() {
    this.sequence++
    this.publish()
  }

  clear() {
    this.feed.setScope()
    this.resetSnapshot()
  }

  awaitFreshRoster() {
    // Keep the death baseline private until setScope confirms the same game.
    this.feed.invalidatePending()
    this.resetSnapshot()
  }

  private resetSnapshot() {
    if (!this.scope && !this.players.length && !this.book) return
    this.book = undefined
    this.scope = undefined
    this.clock = null
    this.players = []
    this.round++
    this.update()
  }

  clearIfDifferent(game?: string) {
    if (this.scope && this.scope.game !== game) this.clear()
  }

  roster(
    room: Room,
    game: Row,
    self: Row,
    catalog: Row[] | undefined,
    resolve: (key: string) => string | undefined,
    server: string,
  ) {
    if (
      !room.gameId ||
      room.phase !== 'InProgress' ||
      String(game.gameId) !== room.gameId
    )
      return this.clear()
    const queue = game.queue as Row | undefined
    const mode =
      typeof queue?.gameMode === 'string' ? queue.gameMode : undefined
    const owner =
      typeof self.gameName === 'string' &&
      self.gameName &&
      typeof self.tagLine === 'string' &&
      self.tagLine
        ? self.gameName + '#' + self.tagLine
        : undefined
    const next = { game: room.gameId, owner, mode }
    if (!isDeepStrictEqual(this.scope, next)) {
      this.round++
      this.scope = next
      this.feed.setScope(next)
      this.clock = null
      this.book = undefined
    }
    if (catalog) this.book = { game: room.gameId, entries: catalog }
    const players = slots(
      room,
      game,
      mode ?? '',
      this.book?.entries ?? [],
      resolve,
      server,
    )
    if (!isDeepStrictEqual(players, this.players)) this.round++
    this.players = players
    this.update()
  }

  revoke(key: string) {
    if (!this.players.some((item) => item.key === key)) return
    this.players = this.players.filter((item) => item.key !== key)
    this.round++
    this.update()
  }

  async tick(read: ReadResource): Promise<LiveTick> {
    const scope = this.scope
    if (!scope) return { state: 'idle' }
    const result = await this.feed.read(read)
    if (scope !== this.scope) return { state: 'idle' }
    this.clock = result.state === 'ready' ? result.info : null
    this.update()
    return result
  }

  snapshot(demo: boolean): TimerSnapshot {
    return {
      sequence: this.sequence,
      round: this.round,
      state: demo ? 'demo' : this.scope ? 'playing' : 'waiting',
      players: demo
        ? []
        : this.players.map(({ championId, position, spells }) => ({
            championId,
            position,
            spells,
          })),
      respawn: demo ? null : this.clock,
    }
  }
}
