import { isDeepStrictEqual } from 'node:util'

import {
  computeChampionAbilities,
  computeSpellCooldown,
  itemAbilityHaste,
  itemSummonerHaste,
  matchEnemy,
  MODE_HASTE,
  parseChampionCatalog,
  parseItemsCatalog,
  type AbilityCatalog,
  type AbilityCooldown,
  type LiveEnemy,
  type SpellCooldown,
} from './cooldown-calc.cjs'
import { publicPlayer } from './history.cjs'
import { LiveFeed, type LiveTick, type LiveScope } from './live-feed.cjs'
import type { ReadResource } from './live.cjs'
import type { Read } from './lobby.cjs'
import type { publicTeams } from './players.cjs'

type Row = Record<string, unknown>
type Room = Extract<ReturnType<typeof publicTeams>, { state: 'ready' }>
export type Spell = SpellCooldown
export type TimerRow = {
  championId: number
  position: number
  spells: Spell[]
  level: number | null
  modeHaste: number | null
  itemSummonerHaste: number
  summonerHasteItem: number | null
  hasInspiration: boolean
  hasSpellbook: boolean
  abilityHaste: number
  ultimate: AbilityCooldown | null
  abilities: AbilityCooldown[]
}
type LiveSlotState = {
  level: number | null
  itemIds: number[]
  hasInspiration: boolean
  hasSpellbook: boolean
  liveSpellIds: [number | null, number | null]
}
type Slot = {
  key: string
  identity: string | null
  championId: number
  position: number
  baseSpellIds: [number, number]
  live: LiveSlotState | null
  row: TimerRow
}
type Clock = Extract<LiveTick, { state: 'ready' }>['info']
export type TimerSnapshot = {
  sequence: number
  round: number
  state: 'demo' | 'waiting' | 'playing'
  players: TimerRow[]
  respawn: Clock | null
}
const EMPTY_ABILITIES: AbilityCatalog = { items: {}, champions: {} }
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

function validSpellId(id: unknown): number | null {
  return typeof id === 'number' &&
    Number.isSafeInteger(id) &&
    id > 0 &&
    id <= 100000
    ? id
    : null
}

function catalogBaseCooldown(id: number, catalog: Row[]): number | null {
  const entries = catalog.filter((item) => item.id === id)
  const base = entries.length === 1 ? entries[0].cooldown : null
  return typeof base === 'number' &&
    Number.isFinite(base) &&
    base > 0 &&
    base <= 3600
    ? base
    : null
}

function slotIdentity(seat: Row | undefined, selected: Row): string | null {
  for (const source of [seat, selected]) {
    if (!source) continue
    const gameName =
      typeof source.gameName === 'string' ? source.gameName.trim() : ''
    const tagLine =
      typeof source.tagLine === 'string' ? source.tagLine.trim() : ''
    if (gameName && tagLine) return gameName + '#' + tagLine
    const riotId =
      typeof source.riotId === 'string' ? source.riotId.trim() : ''
    if (riotId) return riotId
    const summonerName =
      typeof source.summonerName === 'string' ? source.summonerName.trim() : ''
    if (summonerName) return summonerName
  }
  return null
}

function buildTimerRow(
  championId: number,
  position: number,
  baseSpellIds: [number, number],
  live: LiveSlotState | null,
  mode: string,
  catalog: Row[],
  abilities: AbilityCatalog,
  gameTime: number | null,
): TimerRow {
  const liveIds = live?.liveSpellIds
  const activeSpellIds: [number, number] =
    liveIds &&
    liveIds[0] !== null &&
    liveIds[1] !== null &&
    liveIds[0] !== liveIds[1]
      ? [liveIds[0], liveIds[1]]
      : baseSpellIds
  const itemIds = live?.itemIds ?? []
  const summonerHaste = itemSummonerHaste(itemIds)
  const hasInspiration = live?.hasInspiration ?? false
  const hasSpellbook = live?.hasSpellbook ?? false
  const level = live?.level ?? null
  const modeHaste = Object.hasOwn(MODE_HASTE, mode) ? MODE_HASTE[mode] : null
  const spells = activeSpellIds.map((id) =>
    computeSpellCooldown(id, catalogBaseCooldown(id, catalog), mode, {
      gameTime,
      level,
      itemHaste: summonerHaste.haste,
      hasInspiration,
    }),
  )
  const abilityHaste = itemAbilityHaste(itemIds, abilities.items)
  const computed = computeChampionAbilities(
    abilities.champions[championId],
    level,
    abilityHaste,
  )
  return {
    championId,
    position,
    spells,
    level,
    modeHaste,
    itemSummonerHaste: summonerHaste.haste,
    summonerHasteItem: summonerHaste.itemId,
    hasInspiration,
    hasSpellbook,
    abilityHaste,
    ultimate: computed.ultimate,
    abilities: computed.abilities,
  }
}

function slots(
  room: Room,
  game: Row,
  mode: string,
  catalog: Row[],
  abilities: AbilityCatalog,
  gameTime: number | null,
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
      const firstId = validSpellId(selected.spell1Id)
      const secondId = validSpellId(selected.spell2Id)
      if (firstId === null || secondId === null || firstId === secondId)
        return []
      const seat = members.find((item) => item.puuid === puuid)
      const position = positions.findIndex((names) =>
        names.includes(String(seat?.selectedPosition).toUpperCase()),
      )
      const lane = position < 0 ? 5 : position
      const baseSpellIds: [number, number] = [firstId, secondId]
      return [
        {
          key,
          identity: slotIdentity(seat, selected),
          championId: player.championId,
          position: lane,
          baseSpellIds,
          live: null,
          row: buildTimerRow(
            player.championId,
            lane,
            baseSpellIds,
            null,
            mode,
            catalog,
            abilities,
            gameTime,
          ),
        },
      ]
    })
    .sort((left, right) => left.position - right.position)
}

function sameRosterStructure(left: Slot[], right: Slot[]): boolean {
  if (left.length !== right.length) return false
  return left.every(
    (item, index) =>
      item.key === right[index].key &&
      item.championId === right[index].championId &&
      item.position === right[index].position &&
      item.baseSpellIds[0] === right[index].baseSpellIds[0] &&
      item.baseSpellIds[1] === right[index].baseSpellIds[1],
  )
}

export class TimerMirror {
  private readonly feed = new LiveFeed()
  private scope?: LiveScope
  private clock: Clock | null = null
  private gameTime: number | null = null
  private players: Slot[] = []
  private sequence = 0
  private round = 0
  private book?: { game: string; entries: Row[] }
  private abilitiesBook?: {
    game: string
    itemsLoaded: boolean
    fetchedChampions: Set<number>
    data: AbilityCatalog
  }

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
      return undefined
    }
  }

  async abilityCatalog(
    read: Read,
    game: string,
    championIds: readonly number[],
  ): Promise<AbilityCatalog> {
    if (!this.abilitiesBook || this.abilitiesBook.game !== game) {
      this.abilitiesBook = {
        game,
        itemsLoaded: false,
        fetchedChampions: new Set(),
        data: { items: {}, champions: {} },
      }
    }
    const cache = this.abilitiesBook
    if (!cache.itemsLoaded) {
      try {
        cache.data.items = parseItemsCatalog(
          await read('/lol-game-data/assets/v1/items.json'),
        )
        // Only a successful read locks the catalog; failures retry on the next poll.
        cache.itemsLoaded = true
      } catch (reason) {
        console.warn(
          '装备急速目录不可用，按 0 估算',
          reason instanceof Error ? reason.name : '未知错误',
        )
      }
    }
    const missing = Array.from(
      new Set(
        championIds.filter(
          (id) =>
            Number.isSafeInteger(id) &&
            id > 0 &&
            id <= 100000 &&
            !cache.fetchedChampions.has(id),
        ),
      ),
    )
    if (missing.length > 0) {
      await Promise.all(
        missing.map(async (id) => {
          try {
            const parsed = parseChampionCatalog(
              await read(`/lol-game-data/assets/v1/champions/${id}.json`),
            )
            if (parsed) {
              cache.data.champions[id] = parsed
              cache.fetchedChampions.add(id)
            }
          } catch (reason) {
            console.warn(
              '英雄技能目录不可用',
              id,
              reason instanceof Error ? reason.name : '未知错误',
            )
          }
        }),
      )
    }
    return cache.data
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
    if (!this.scope && !this.players.length && !this.book && !this.abilitiesBook)
      return
    this.book = undefined
    this.abilitiesBook = undefined
    this.scope = undefined
    this.clock = null
    this.gameTime = null
    this.players = []
    this.round++
    this.update()
  }

  clearIfDifferent(game?: string) {
    if (this.scope && this.scope.game !== game) this.clear()
  }

  private currentAbilities(): AbilityCatalog {
    return this.abilitiesBook?.data ?? EMPTY_ABILITIES
  }

  roster(
    room: Room,
    game: Row,
    self: Row,
    catalog: Row[] | undefined,
    resolve: (key: string) => string | undefined,
    server: string,
    abilities?: AbilityCatalog,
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
    const scopeChanged = !isDeepStrictEqual(this.scope, next)
    if (scopeChanged) {
      this.round++
      this.scope = next
      this.feed.setScope(next)
      this.clock = null
      this.gameTime = null
      this.book = undefined
      this.abilitiesBook = undefined
    }
    if (catalog !== undefined) this.book = { game: room.gameId, entries: catalog }
    if (abilities) {
      // abilityCatalog runs just before this call for the same game, so keep its
      // load state: an empty item table after a failed read must stay retryable.
      const loaded = this.abilitiesBook
      const itemsLoaded =
        Object.keys(abilities.items).length > 0 ||
        Boolean(
          loaded && loaded.game === room.gameId && loaded.itemsLoaded,
        )
      this.abilitiesBook = {
        game: room.gameId,
        itemsLoaded,
        fetchedChampions: new Set(
          Object.keys(abilities.champions).map(Number),
        ),
        data: abilities,
      }
    }
    const activeAbilities = this.currentAbilities()
    const fresh = slots(
      room,
      game,
      mode ?? '',
      this.book?.entries ?? [],
      activeAbilities,
      this.gameTime,
      resolve,
      server,
    )
    // Live level/items belong to one game only: never carry them into a new game,
    // even when the same enemy, champion, position and spells appear again.
    if (!scopeChanged && sameRosterStructure(this.players, fresh)) {
      this.players = fresh.map((slot, index) => {
        const live = this.players[index].live
        return {
          ...slot,
          live,
          row: buildTimerRow(
            slot.championId,
            slot.position,
            slot.baseSpellIds,
            live,
            mode ?? '',
            this.book?.entries ?? [],
            activeAbilities,
            this.gameTime,
          ),
        }
      })
    } else {
      this.round++
      this.players = fresh
    }
    this.update()
  }

  revoke(key: string) {
    if (!this.players.some((item) => item.key === key)) return
    this.players = this.players.filter((item) => item.key !== key)
    this.round++
    this.update()
  }

  private applyLiveEnemies(enemies: readonly LiveEnemy[]) {
    const mode = this.scope?.mode ?? ''
    const catalog = this.book?.entries ?? []
    const abilities = this.currentAbilities()
    this.players = this.players.map((slot) => {
      const matched = matchEnemy(slot, enemies, abilities.champions)
      const live: LiveSlotState | null = matched
        ? {
            level: matched.level,
            itemIds: matched.itemIds,
            hasInspiration: matched.hasInspiration,
            hasSpellbook: matched.hasSpellbook,
            liveSpellIds: matched.liveSpellIds,
          }
        : slot.live
      return {
        ...slot,
        live,
        row: buildTimerRow(
          slot.championId,
          slot.position,
          slot.baseSpellIds,
          live,
          mode,
          catalog,
          abilities,
          this.gameTime,
        ),
      }
    })
  }

  async tick(read: ReadResource): Promise<LiveTick> {
    const scope = this.scope
    if (!scope) return { state: 'idle' }
    const result = await this.feed.read(read)
    if (scope !== this.scope) return { state: 'idle' }
    if (result.state === 'ready') {
      this.clock = result.info
      this.gameTime = result.elapsed
      this.applyLiveEnemies(this.feed.enemyStats())
    } else {
      this.clock = null
    }
    this.update()
    return result
  }

  snapshot(demo: boolean): TimerSnapshot {
    return {
      sequence: this.sequence,
      round: this.round,
      state: demo ? 'demo' : this.scope ? 'playing' : 'waiting',
      players: demo ? [] : this.players.map((slot) => slot.row),
      respawn: demo ? null : this.clock,
    }
  }
}
