import { describeError, type ReadResource } from './live.cjs'

export type RespawnInfo = {
  isDead: boolean
  timeLeft: number
  totalTime: number
  playerName: string
}

export type RespawnResult =
  | { state: 'ready'; info: RespawnInfo }
  | { state: 'missing' | 'idle' | 'timeout' | 'certificate' | 'unavailable' }

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() && value.length <= 120
    ? value.trim()
    : null
}

export function identity(raw: unknown): string | null {
  const value = record(raw)
  if (!value) return null
  const riotId = text(value.riotId)
  const gameName = text(value.riotIdGameName)
  const tagLine = text(value.riotIdTagLine)
  const combined = gameName && tagLine ? gameName + '#' + tagLine : null
  if (riotId && combined && riotId !== combined) return null
  return riotId ?? combined ?? text(value.summonerName)
}

export function uniquePlayer(raw: unknown, expected: string | null) {
  if (!expected || !Array.isArray(raw) || raw.length > 24) return null
  const matches = raw.filter((row) => identity(row) === expected)
  return matches.length === 1 ? record(matches[0]) : null
}

function finiteSeconds(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 3600
    ? value
    : null
}

export function parseRespawnTimer(
  raw: unknown,
  selfName: string | null,
): RespawnInfo | null {
  if (!selfName || !Array.isArray(raw)) return null
  const value = uniquePlayer(raw, selfName)
  if (!value || typeof value.isDead !== 'boolean') return null
  const timer = finiteSeconds(value.respawnTimer)
  if (timer === null) return null
  return {
    isDead: value.isDead,
    timeLeft: value.isDead ? timer : 0,
    totalTime: value.isDead ? timer : 0,
    playerName: selfName,
  }
}

export async function readRespawnTimer(
  read: ReadResource,
): Promise<RespawnResult> {
  try {
    const self = identity(await read('activeplayer'))
    if (!self) return { state: 'idle' }
    const info = parseRespawnTimer(await read('playerlist'), self)
    return info ? { state: 'ready', info } : { state: 'missing' }
  } catch (reason) {
    return { state: describeError(reason) }
  }
}
