import type { ReadResource } from './live.cjs'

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

function identity(raw: unknown): string | null {
  const value = record(raw)
  if (!value) return null
  const riotId = text(value.riotId)
  if (riotId) return riotId
  const gameName = text(value.riotIdGameName)
  const tagLine = text(value.riotIdTagLine)
  if (gameName && tagLine) return gameName + '#' + tagLine
  return text(value.summonerName)
}

function sameIdentity(raw: unknown, expected: string): boolean {
  const value = record(raw)
  if (!value) return false
  return [
    value.riotId,
    value.summonerName,
    identity(value),
  ].some((candidate) => candidate === expected)
}

function finiteSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3600
    ? value
    : null
}

export function parseRespawnTimer(
  raw: unknown,
  selfName: string | null,
): RespawnInfo | null {
  if (!selfName || !Array.isArray(raw)) return null
  const player = raw.find((item) => sameIdentity(item, selfName))
  const value = record(player)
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

type RespawnFailure = Exclude<RespawnResult['state'], 'ready'>

function failure(reason: unknown): RespawnFailure {
  const code = String((reason as NodeJS.ErrnoException)?.code ?? '')
  if (code === 'ABORT_ERR' || code === 'ETIMEDOUT') return 'timeout'
  if (/CERT|SELF_SIGNED|ISSUER|VERIFY|TLS|SSL/.test(code))
    return 'certificate'
  return 'unavailable'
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
    return { state: failure(reason) }
  }
}
