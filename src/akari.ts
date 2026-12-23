// Adapted from LeagueAkari 47fe03d, Copyright (c) 2026 Hanxven.
// MIT license and upstream file links are included in UPSTREAM.md.

const GAME_MODE_TYPE_MAP: Readonly<Record<string, string>> = {
  CLASSIC: 'normal',
  ARAM: 'aram',
  URF: 'urf',
  NEXUSBLITZ: 'nexusblitz',
  ULTBOOK: 'ultbook',
}

export function resolveChampionPresetKey(
  presets: Readonly<Record<string, unknown>> | undefined,
  gameMode: string,
  queueType: string,
  position: string,
) {
  if (gameMode === 'CLASSIC') {
    if (queueType.startsWith('RANKED_')) {
      const positionKey = 'ranked-' + position
      return presets?.[positionKey] ? positionKey : 'ranked-default'
    }
    return 'normal'
  }
  return Object.hasOwn(GAME_MODE_TYPE_MAP, gameMode)
    ? GAME_MODE_TYPE_MAP[gameMode]
    : null
}

export function getPhaseCalibratedDelayMs(args: {
  configuredDelayMs: number
  targetOffsetMs: number
  timer: { elapsedMs: number; remainingMs: number } | null
}) {
  const { configuredDelayMs, targetOffsetMs, timer } = args
  if (!timer) return configuredDelayMs
  return Math.max(
    0,
    Math.min(
      configuredDelayMs,
      targetOffsetMs - timer.elapsedMs,
      timer.remainingMs,
    ),
  )
}

// Only normal lobby draft rules. The simulator supplies the complete grid.
export type GridChampion = {
  isBanned: boolean
  isTeammateIntent: boolean
  isPicked: boolean
}
export function expectedChampions(
  intent: 'pick' | 'ban',
  champions: readonly number[],
  grid: ReadonlyMap<number, GridChampion>,
) {
  return champions.map((id) => {
    const entry = grid.get(id)
    if (!entry) return { id, status: 'unknown' } as const
    if (entry.isBanned) return { id, status: 'banned' } as const
    if (entry.isTeammateIntent) return { id, status: 'pick-intented' } as const
    if (entry.isPicked) return { id, status: 'picked' } as const
    return { id, status: intent === 'pick' ? 'pickable' : 'bannable' } as const
  })
}
