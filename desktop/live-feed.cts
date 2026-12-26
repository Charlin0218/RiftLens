import { parseLiveEnemies, type LiveEnemy } from './cooldown-calc.cjs'
import { describeError, type ReadResource } from './live.cjs'
import { identity, parseRespawnTimer, uniquePlayer } from './respawn-timer.cjs'

const names = {
  GameStart: '游戏开始',
  MinionsSpawning: '出兵',
  FirstBrick: '首塔',
  FirstBlood: '一血',
  TurretKilled: '防御塔被摧毁',
  InhibKilled: '水晶被摧毁',
  InhibRespawned: '水晶复活',
  DragonKill: '巨龙被击杀',
  BaronKill: '男爵被击杀',
  HeraldKill: '先锋被击杀',
  ChampionKill: '英雄击杀',
  Multikill: '连续击杀',
  Ace: '团灭',
  GameEnd: '游戏结束',
  HordeKill: '虚空巢虫被击杀',
} as const

function row(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
}

function count(raw: unknown) {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0
    ? raw
    : null
}

function seconds(raw: unknown) {
  return typeof raw === 'number' &&
    Number.isFinite(raw) &&
    raw >= 0 &&
    raw <= 86400
    ? raw
    : null
}

function eventKey(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    return String(value)
  if (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 120 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(value)
  )
    return value
  return null
}

export function recentEvents(raw: unknown, now: number) {
  const events = row(raw).Events
  if (!Array.isArray(events)) return null
  const seen = new Set<string>()
  return events
    .slice(-2048)
    .flatMap((value) => {
      const event = row(value)
      const time = seconds(event.EventTime)
      const name = event.EventName
      if (
        time === null ||
        time > now + 1 ||
        typeof name !== 'string' ||
        !Object.hasOwn(names, name)
      )
        return []
      const id = eventKey(event.EventID)
      if (id !== null) {
        const key = id + '\u0000' + name + '\u0000' + time
        if (seen.has(key)) return []
        seen.add(key)
      }
      return [{ time, text: names[name as keyof typeof names] }]
    })
    .sort((left, right) => right.time - left.time)
    .slice(0, 12)
}

export type LiveTick =
  | {
      state: 'ready'
      elapsed: number
      events: ReturnType<typeof recentEvents>
      info: { isDead: boolean; timeLeft: number; totalTime: number }
      scores: {
        kills: number | null
        deaths: number | null
        assists: number | null
        cs: number | null
        level: number | null
      }
    }
  | { state: 'missing' | 'idle' | 'unavailable' | 'certificate' | 'timeout' }

export type LiveScope = { game: string; owner?: string; mode?: string }

export function parseLive(raw: unknown, scope: LiveScope): LiveTick {
  const value = row(raw)
  const game = row(value.gameData)
  const elapsed = seconds(game.gameTime)
  const owner = identity(value.activePlayer)
  if (
    elapsed === null ||
    !owner ||
    !scope.game ||
    (scope.owner && scope.owner !== owner) ||
    (scope.mode && game.gameMode && scope.mode !== game.gameMode) ||
    (game.gameId != null && String(game.gameId) !== scope.game)
  )
    return { state: 'missing' }
  const self = uniquePlayer(value.allPlayers, owner)
  const timer = parseRespawnTimer(value.allPlayers, owner)
  if (!timer || !self) return { state: 'missing' }
  const scores = row(self.scores)
  const { isDead, timeLeft, totalTime } = timer
  return {
    state: 'ready',
    elapsed,
    info: { isDead, timeLeft, totalTime },
    events: recentEvents(value.events, elapsed),
    scores: {
      kills: count(scores.kills),
      deaths: count(scores.deaths),
      assists: count(scores.assists),
      cs: count(scores.creepScore),
      level: count(self.level),
    },
  }
}

async function snapshot(read: ReadResource) {
  try {
    const data = row(await read('allgamedata'))
    if (data.events == null) {
      // Optional events must not mask a valid player timer.
      const events = await read('eventdata').catch((reason) => {
        console.warn('本机事件暂不可用', describeError(reason))
        return null
      })
      return { ...data, events }
    }
    return data
  } catch (reason) {
    if ((reason as NodeJS.ErrnoException)?.code !== 'NOT_FOUND') throw reason
  }
  const initial = row(await read('gamestats'))
  const activePlayer = await read('activeplayer')
  const allPlayers = await read('playerlist')
  const events = await read('eventdata').catch((reason) => {
    console.warn('本机事件暂不可用', describeError(reason))
    return null
  })
  const gameData = row(await read('gamestats'))
  const before = seconds(initial.gameTime)
  const after = seconds(gameData.gameTime)
  if (
    before === null ||
    after === null ||
    after < before ||
    initial.gameId !== gameData.gameId ||
    initial.gameMode !== gameData.gameMode
  )
    return null
  return { activePlayer, allPlayers, gameData, events }
}

// One active request per round. A revoked round cannot restart the clock.
export class LiveFeed {
  private scope?: LiveScope
  private pending?: Promise<LiveTick>
  private total = 0
  private previous = 0
  private dead = false
  private deaths: number | null = null
  private enemies: LiveEnemy[] = []

  enemyStats(): readonly LiveEnemy[] {
    return this.enemies
  }

  invalidatePending() {
    // A new request must not join or accept a read from before the window opened.
    if (this.scope) this.scope = { ...this.scope }
    this.pending = undefined
  }

  setScope(next?: LiveScope) {
    if (
      next &&
      next.game === this.scope?.game &&
      next.owner === this.scope.owner &&
      next.mode === this.scope.mode
    )
      return
    this.scope = next
    this.pending = undefined
    this.total = 0
    this.previous = 0
    this.dead = false
    this.deaths = null
    this.enemies = []
  }
  read(read: ReadResource): Promise<LiveTick> {
    if (!this.scope) return Promise.resolve({ state: 'idle' })
    if (this.pending) return this.pending
    const current = this.scope
    const request = snapshot(read)
      .then((raw): LiveTick => {
        if (current !== this.scope) return { state: 'idle' }
        const result = parseLive(raw, current)
        if (result.state !== 'ready') return result
        const rawObj = row(raw)
        this.enemies = parseLiveEnemies(
          rawObj.allPlayers,
          identity(rawObj.activePlayer),
        )
        const deaths = result.scores.deaths
        if (
          !result.info.isDead ||
          result.elapsed < this.previous ||
          (deaths !== null && this.deaths !== null && deaths !== this.deaths)
        ) {
          this.total = 0
          this.dead = false
          this.deaths = null
        }
        if (result.info.isDead && !this.dead) {
          this.total = result.info.timeLeft
          this.dead = true
        }
        if (this.dead && deaths !== null) this.deaths = deaths
        this.previous = result.elapsed
        result.info.totalTime = this.total
        return result
      })
      .catch((reason): LiveTick => ({
        state: current === this.scope ? describeError(reason) : 'idle',
      }))
      .finally(() => {
        if (this.pending === request) this.pending = undefined
      })
    this.pending = request
    return request
  }
}
