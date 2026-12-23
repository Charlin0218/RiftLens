import { z } from 'zod'

import { browserSchemas } from './browserSchemas.ts'

const getArchiveSchemas = browserSchemas(() => {
  const count = z.number().int().nonnegative()
  const loadoutSchema = z.object({
    items: z.array(count.nullable()).length(7),
    spell1Id: count.nullable(),
    spell2Id: count.nullable(),
    keystoneId: count.nullable(),
    secondaryStyleId: count.nullable(),
  })
  const gameSchema = z.object({
    gameId: z.union([count, z.string().regex(/^\d+$/)]),
    creation: count.max(8640000000000000),
    durationSec: count.positive(),
    queueId: count.nullish(),
  })
  const playerSchema = z.object({
    puuid: z.string().min(1),
    championId: count.positive(),
    kills: count,
    deaths: count,
    assists: count,
    win: z.boolean(),
    cs: count.nullish(),
    damageDealt: count.nullish(),
    position: z
      .enum([
        'TOP',
        'JUNGLE',
        'MIDDLE',
        'MID',
        'BOTTOM',
        'ADC',
        'UTILITY',
        'SUPPORT',
      ])
      .nullish()
      .catch(null),
    level: count.nullish().catch(null),
    goldEarned: count.nullish().catch(null),
    visionScore: count.nullish().catch(null),
    damageTaken: count.nullish().catch(null),
    damageToTowers: count.nullish().catch(null),
    loadout: loadoutSchema.optional().catch(undefined),
    killParticipation: z.number().min(0).max(1).nullish(),
    remake: z.boolean().optional(),
    abort: z.boolean().optional(),
    result: z.enum(['win', 'loss']).optional(),
  })
  const storeSchema = z.object({
    version: z.literal(1).optional(),
    puuid: z.string().min(1),
    serverId: z.union([z.string(), count]).nullish(),
    games: z.record(z.string(), z.unknown()),
    participants: z.record(z.string(), z.unknown()),
  })

  return {
    loadoutSchema,
    gameSchema,
    playerSchema,
    storeSchema,
    identitySchema: storeSchema.pick({ puuid: true, serverId: true }),
    savedSchema: z
      .array(gameSchema.merge(playerSchema.omit({ puuid: true })))
      .min(1)
      .max(100),
  }
})

type ArchiveSchemas = ReturnType<typeof getArchiveSchemas>
export type Loadout = z.infer<ArchiveSchemas['loadoutSchema']>
export type Match = Omit<z.infer<ArchiveSchemas['playerSchema']>, 'puuid'> &
  z.infer<ArchiveSchemas['gameSchema']>

export function readBuddy(input: unknown) {
  const { storeSchema, gameSchema, playerSchema } = getArchiveSchemas()
  const source = storeSchema.parse(input)
  const matches: Match[] = []
  for (const [key, raw] of Object.entries(source.games)) {
    const game = gameSchema.safeParse(raw)
    const rows = source.participants[key]
    if (
      !game.success ||
      String(game.data.gameId) !== key ||
      !Array.isArray(rows)
    )
      continue
    const own = rows.filter((row) => row?.puuid === source.puuid)
    if (own.length !== 1) continue
    const player = playerSchema.safeParse(own[0])
    if (!player.success || player.data.remake || player.data.abort) continue
    if (
      player.data.result &&
      (player.data.result === 'win') !== player.data.win
    )
      continue
    const { puuid, ...stats } = player.data
    matches.push({ ...game.data, ...stats })
  }
  if (!matches.length) throw new Error('未找到有效的本人对局')
  return {
    matches: matches.sort((left, right) => right.creation - left.creation),
    skipped: Object.keys(source.games).length - matches.length,
  }
}

export function review(match: Match) {
  const farm =
    match.cs == null ? null : ((match.cs * 60) / match.durationSec).toFixed(1)
  const participation =
    match.killParticipation == null
      ? null
      : Math.round(match.killParticipation * 100) + '%'
  const cards = [
    {
      title: '生存与收益',
      fact: '本局死亡 ' + match.deaths + ' 次',
      tip: match.deaths
        ? '回看一次阵亡前的视野和撤退路线，找出可以提前离场的时机。'
        : '回看一次安全撤退，记录当时用来判断风险的信号。',
    },
  ]
  if (participation)
    cards.push({
      title: '团队协作',
      fact: '参团率 ' + participation,
      tip: '对照回放里的一次团战，检查你在开团前是否有时间赶到。',
    })
  if (farm)
    cards.push({
      title: '发育节奏',
      fact: '每分钟补刀 ' + farm,
      tip: '回看一次回城前的兵线，检查是否能减少漏掉的补刀。',
    })
  return { farm, participation, cards }
}

export function selectedCard(answer: string, size: number) {
  if (!/^[0-9]$/.test(answer.trim()) || Number(answer) >= size)
    throw new Error('模型未返回有效建议编号')
  return Number(answer)
}

export async function archiveId(input: unknown) {
  const source = getArchiveSchemas().identitySchema.parse(input)
  if (source.serverId == null || String(source.serverId).trim() === '')
    return null
  const identity = JSON.stringify([String(source.serverId), source.puuid])
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(identity),
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export function parseSaved(rows: unknown) {
  return getArchiveSchemas().savedSchema.parse(rows)
}

export function priorities(answer: string, size: number) {
  const text = answer.trim()
  if (!text.startsWith('[')) return [selectedCard(text, size)]
  const indexes = z
    .array(z.number().int().min(0).lt(size))
    .min(1)
    .max(2)
    .parse(JSON.parse(text))
  if (new Set(indexes).size !== indexes.length) throw new Error('重复建议')
  return indexes
}
