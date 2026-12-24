import { z } from 'zod'

import {
  applyChampionConfig,
  lockedChoice,
  pageGrant,
  type ConfigCommand,
  type ConfigResult,
  type ConfigRequest,
} from './champion-config.cjs'
import { profile, matchesAccount, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'

const id = z.int().positive().max(100000)
const presets = z.strictObject({
  account: z.string().regex(/^[a-f0-9]{64}$/),
  runesEnabled: z.boolean(),
  spellsEnabled: z.boolean(),
  entries: z
    .array(
      z.strictObject({
        championId: id,
        profile: z
          .string()
          .regex(
            /^(?:ranked-(?:default|top|jungle|middle|bottom|utility)|normal(?:-(?:top|jungle|middle|bottom|utility))?|aram|urf|arena|one-for-all|ultimate|bot)$/,
          ),
        runes: z
          .strictObject({
            primaryStyleId: id,
            subStyleId: id,
            selectedPerkIds: z.array(id).length(9),
          })
          .optional(),
        spells: z.strictObject({ spell1Id: id, spell2Id: id }).optional(),
      }),
    )
    .min(1)
    .max(4000),
})
export type PresetPlan = z.infer<typeof presets>
export function parsePresets(input: unknown, account: string) {
  const plan = presets.safeParse(input).data
  if (
    !plan ||
    plan.account !== account ||
    (!plan.runesEnabled && !plan.spellsEnabled)
  )
    return null
  const keys = new Set<string>()
  for (const { championId, profile, runes, spells } of plan.entries) {
    const key = championId + ':' + profile
    if (
      keys.has(key) ||
      (!runes && !spells) ||
      (!plan.runesEnabled && runes) ||
      (!plan.spellsEnabled && spells) ||
      (runes && runes.primaryStyleId === runes.subStyleId) ||
      (spells && spells.spell1Id === spells.spell2Id)
    )
      return null
    keys.add(key)
  }
  if (
    (plan.runesEnabled && !plan.entries.some((entry) => entry.runes)) ||
    (plan.spellsEnabled && !plan.entries.some((entry) => entry.spells))
  )
    return null
  return plan
}
const current = '/lol-summoner/v1/current-summoner'
const modes: Record<number, string> = {
  400: 'normal',
  430: 'normal',
  480: 'normal',
  490: 'normal',
  420: 'ranked-default',
  440: 'ranked-default',
  450: 'aram',
  1700: 'arena',
  1710: 'arena',
  1750: 'arena',
  1900: 'urf',
  1020: 'one-for-all',
  1400: 'ultimate',
  870: 'bot',
  880: 'bot',
  890: 'bot',
}
export function choosePreset(
  plan: PresetPlan,
  choice: NonNullable<ReturnType<typeof lockedChoice>>,
): ConfigRequest['preset'] | null {
  const mode = modes[choice.queueId]
  if (!mode) return null
  const overrides =
    mode === 'ranked-default'
      ? 'ranked-' + choice.position
      : mode === 'normal'
        ? 'normal-' + choice.position
        : undefined
  const pool = plan.entries.filter(
    (entry) => entry.championId === choice.championId,
  )
  const lane = pool.find((entry) => entry.profile === overrides)
  const fallback = pool.find((entry) => entry.profile === mode)
  const runes = lane?.runes ?? fallback?.runes
  const spells = lane?.spells ?? fallback?.spells
  if ((plan.runesEnabled && !runes) || (plan.spellsEnabled && !spells))
    return null
  return { runes, spells }
}

export type Grant = (
  NonNullable<ReturnType<typeof pageGrant>> | { kind: 'skills' }
) & {
  gameId?: string
  isConsumed?: boolean
}
const draftIdentity = z.object({
  gameId: z
    .union([z.int().positive(), z.string().regex(/^[1-9]\d{0,19}$/)])
    .transform(String),
})

export async function inspectGrant(
  read: Read,
  selection: Selection,
  plan: PresetPlan,
) {
  const before = profile(await read(current))
  if (
    !before ||
    !matchesAccount(before, selection) ||
    plan.account !== selection.id
  )
    return { state: 'changed' } as const
  const phase = await read('/lol-gameflow/v1/gameflow-phase')
  if (typeof phase !== 'string' || !phase)
    return { state: 'unsupported' } as const
  const activeDraft =
    phase === 'ChampSelect'
      ? draftIdentity.safeParse(await read('/lol-champ-select/v1/session')).data
      : undefined
  if (phase === 'ChampSelect' && !activeDraft)
    return { state: 'unsupported' } as const
  const grant = plan.runesEnabled
    ? pageGrant(await read('/lol-perks/v1/pages'))
    : { kind: 'skills' as const }
  if (!sameProfile(before, profile(await read(current))))
    return { state: 'changed' } as const
  if (!grant) return { state: 'conflict' } as const
  return {
    state: 'ready',
    grant: { ...grant, gameId: activeDraft?.gameId },
  } as const
}
export type PresetUpdate =
  | { state: 'idle' | 'selecting' | 'changed' | 'stopped' | 'unsupported' }
  | { state: 'unmatched'; championId: number }
  | { state: 'finished'; championId: number; result: ConfigResult }

// Exactly one verified locked match per explicit activation. Saving a draft is never authorization.
export async function applyLockedPreset(
  read: Read,
  write: ((command: ConfigCommand) => Promise<unknown>) | undefined,
  selection: Selection,
  plan: PresetPlan,
  grant: Grant,
  signal: AbortSignal,
  isActive: () => boolean,
): Promise<PresetUpdate> {
  if (signal.aborted || !isActive() || grant.isConsumed)
    return { state: 'stopped' }
  if (!write || plan.runesEnabled === (grant.kind === 'skills'))
    return { state: 'unsupported' }
  const self = profile(await read(current))
  if (
    !self ||
    !matchesAccount(self, selection) ||
    selection.id !== plan.account
  )
    return { state: 'changed' }
  if ((await read('/lol-gameflow/v1/gameflow-phase')) !== 'ChampSelect')
    return { state: grant.gameId ? 'stopped' : 'idle' }
  const raw = await read('/lol-champ-select/v1/session')
  const currentId = draftIdentity.safeParse(raw).data?.gameId
  if (
    !currentId ||
    grant.isConsumed ||
    (grant.gameId && grant.gameId !== String(currentId))
  )
    return { state: 'stopped' }
  grant.gameId = String(currentId)
  const choice = lockedChoice(raw, self)
  if (!choice) return { state: 'selecting' }
  grant.isConsumed = true
  const preset = choosePreset(plan, choice)
  if (!preset) return { state: 'unmatched', championId: choice.championId }
  if (signal.aborted || !isActive()) return { state: 'stopped' }
  const result = await applyChampionConfig(read, write, {
    selection,
    account: selection.id,
    ...choice,
    phase: 'ChampSelect',
    preset,
    ...(grant.kind === 'reuse'
      ? { pageId: grant.pageId, pageRevision: grant.revision }
      : {}),
    enabled: true,
    authorized: true,
    runesEnabled: plan.runesEnabled,
    spellsEnabled: plan.spellsEnabled,
    manualOverride: false,
    stop: false,
    signal,
    isActive,
  })
  return { state: 'finished', championId: choice.championId, result }
}
