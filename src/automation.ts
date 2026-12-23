import { z } from 'zod'

import {
  expectedChampions,
  getPhaseCalibratedDelayMs,
  resolveChampionPresetKey,
} from './akari.ts'
import { browserSchemas } from './browserSchemas.ts'
import { heroes } from './champions.ts'
import type { Match } from './review.ts'

export const profiles = {
  'ranked-default': '排位 · 默认',
  'ranked-top': '排位 · 上路',
  'ranked-jungle': '排位 · 打野',
  'ranked-middle': '排位 · 中路',
  'ranked-bottom': '排位 · 下路',
  'ranked-utility': '排位 · 辅助',
  normal: '普通匹配',
  aram: '极地大乱斗',
  urf: '无限火力',
}
export type Profile = keyof typeof profiles
export const spells = [
  '闪现',
  '点燃',
  '传送',
  '惩戒',
  '治疗术',
  '屏障',
  '净化',
  '疾跑',
  '虚弱',
  '标记',
] as const
export const runes = [
  '电刑',
  '黑暗收割',
  '丛刃',
  '征服者',
  '强攻',
  '致命节奏',
  '迅捷步法',
  '召唤：艾黎',
  '奥术彗星',
  '相位猛冲',
  '不灭之握',
  '余震',
  '守护者',
  '冰川增幅',
  '启封的秘籍',
  '先攻',
] as const
export const preferencesKey = 'riftlens.automation.v1'

const getSettingsSchemas = browserSchemas(() => {
  const heroId = z
    .number()
    .int()
    .positive()
    .refine((id) => Object.hasOwn(heroes, id))
  const choices = z
    .array(heroId)
    .max(5)
    .refine((ids) => new Set(ids).size === ids.length)
  const preset = z
    .object({
      first: z.enum(spells),
      second: z.enum(spells),
      rune: z.enum(runes),
    })
    .refine((row) => row.first !== row.second)
  const profile = z.enum(Object.keys(profiles) as Profile[])
  const settingsSchema = z.object({
    profile,
    reminders: z.object({
      ready: z.boolean(),
      select: z.boolean(),
      reconnect: z.boolean(),
      review: z.boolean(),
    }),
    delay: z.number().int().min(0).max(10),
    accept: z.boolean(),
    pick: z.boolean(),
    ban: z.boolean(),
    playAgain: z.boolean(),
    choices: z.partialRecord(
      profile,
      z.object({ pick: choices, ban: choices }),
    ),
    presets: z.record(
      z
        .string()
        .regex(/^[1-9]\d*$/)
        .refine((id) => Object.hasOwn(heroes, id)),
      z.partialRecord(profile, preset),
    ),
  })
  return { settingsSchema, preset }
})

type SettingsSchemas = ReturnType<typeof getSettingsSchemas>
export type Settings = z.infer<SettingsSchemas['settingsSchema']>
export type Preset = z.infer<SettingsSchemas['preset']>

export function readSettings(raw: string | null): Settings {
  if (raw !== null)
    return getSettingsSchemas().settingsSchema.parse(JSON.parse(raw))
  return {
    profile: 'ranked-middle',
    reminders: { ready: false, select: false, reconnect: false, review: false },
    delay: 2,
    accept: false,
    pick: false,
    ban: false,
    playAgain: false,
    choices: { 'ranked-middle': { pick: [103, 61, 134], ban: [238, 7] } },
    presets: {
      '103': {
        'ranked-default': { first: '闪现', second: '点燃', rune: '电刑' },
      },
    },
  }
}
export function candidates(settings: Settings) {
  return settings.choices[settings.profile] ?? { pick: [], ban: [] }
}
export function matchPreset(settings: Settings, championId: number) {
  const presets = settings.presets[String(championId)]
  const key = settings.profile
  const ranked = key.startsWith('ranked-')
  const mode = ranked || key === 'normal' ? 'CLASSIC' : key.toUpperCase()
  const matched = resolveChampionPresetKey(
    presets,
    mode,
    ranked ? 'RANKED_SOLO_5x5' : '',
    key.slice(7),
  ) as Profile | null
  if (!matched || !presets?.[matched]) return null
  return { key: matched, config: presets[matched] }
}
export function updatedPreset(
  settings: Settings,
  id: number,
  value: Preset | null,
): Settings {
  const slots = { ...settings.presets[String(id)] }
  if (value) slots[settings.profile] = value
  else delete slots[settings.profile]
  const presets = { ...settings.presets }
  if (Object.keys(slots).length) presets[String(id)] = slots
  else delete presets[String(id)]
  return getSettingsSchemas().settingsSchema.parse({ ...settings, presets })
}
export function describePreset(config: Preset) {
  return [config.rune, config.first, config.second].join(' · ')
}

type Step = { label: string; result: string; delayMs: number }
const reasons = {
  banned: '已被禁用',
  'pick-intented': '队友预选',
  picked: '已被选走',
  unknown: '未知英雄',
}
export function rehearsal(
  settings: Settings,
  unavailable: number,
  teammate: number,
): Step[] {
  const steps: Step[] = []
  const pool = candidates(settings)
  const grid = new Map(
    [...pool.ban, ...pool.pick].map((id) => [
      id,
      {
        isBanned: id === unavailable,
        isTeammateIntent: id === teammate,
        isPicked: false,
      },
    ]),
  )
  function choose(intent: 'pick' | 'ban') {
    const label = intent === 'pick' ? '选用' : '禁用'
    for (const { id, status } of expectedChampions(
      intent,
      pool[intent],
      grid,
    )) {
      if (status === 'pickable' || status === 'bannable') {
        steps.push({ label, result: heroes[id], delayMs: 450 })
        return id
      }
      steps.push({
        label,
        result: '跳过' + heroes[id] + ' · ' + reasons[status],
        delayMs: 350,
      })
    }
    steps.push({ label, result: '无可用候选，保留手动操作', delayMs: 350 })
    return null
  }
  if (settings.accept) {
    const delay = settings.delay * 1000
    steps.push({
      label: '匹配',
      result: '模拟确认对局',
      delayMs: getPhaseCalibratedDelayMs({
        configuredDelayMs: delay,
        targetOffsetMs: delay,
        timer: { elapsedMs: 0, remainingMs: 10000 },
      }),
    })
  }
  if (settings.profile === 'aram') {
    if (settings.ban || settings.pick)
      steps.push({ label: '随机模式', result: '跳过常规选禁', delayMs: 350 })
  } else {
    if (settings.ban) {
      const banned = choose('ban')
      if (banned)
        grid.set(banned, {
          isBanned: true,
          isTeammateIntent: false,
          isPicked: false,
        })
    }
    if (settings.pick) {
      const picked = choose('pick')
      const selected = picked && matchPreset(settings, picked)
      if (picked)
        steps.push({
          label: '预设',
          result: selected
            ? describePreset(selected.config)
            : '没有匹配的英雄预设',
          delayMs: 400,
        })
    }
  }
  if (settings.playAgain)
    steps.push({ label: '赛后', result: '模拟返回房间', delayMs: 450 })
  return steps
}

type Latest = Pick<Match, 'creation' | 'gameId'>
export function newResult(
  previous: Latest | undefined,
  latest: Latest | undefined,
) {
  return (
    !!previous &&
    !!latest &&
    latest.creation > previous.creation &&
    String(latest.gameId) !== String(previous.gameId)
  )
}
