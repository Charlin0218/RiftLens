import type { Match } from './review.ts'

import { heroes } from './champions.ts'
const modes: Record<number, string> = {
  420: '单双排',
  440: '灵活组排',
  450: '极地大乱斗',
  400: '征召模式',
  430: '普通匹配',
  480: '快速模式',
  0: '自定义',
  490: '快速匹配',
  700: '峡谷冠军杯赛',
  720: '大乱斗冠军杯赛',
  830: '人机 · 入门',
  840: '人机 · 新手',
  850: '人机 · 一般',
  870: '人机 · 入门',
  880: '人机 · 新手',
  890: '人机 · 一般',
  900: '随机无限火力',
  1200: '极限闪击',
  1300: '极限闪击',
  1020: '克隆模式',
  1700: '斗魂竞技场',
  1710: '斗魂竞技场',
  1750: '斗魂竞技场 · 三人',
  1900: '无限火力',
  1400: '终极魔典',
  2300: '神木之门',
  2400: '海克斯大乱斗',
  4210: '末日人机',
  4220: '末日人机',
  4240: '末日人机 · 试炼 1',
  4250: '末日人机 · 试炼 2',
  4260: '末日人机 · 试炼 3',
}
const lanes: Record<string, string> = {
  TOP: '上路',
  JUNGLE: '打野',
  MIDDLE: '中路',
  MID: '中路',
  BOTTOM: '下路',
  ADC: '下路',
  UTILITY: '辅助',
  SUPPORT: '辅助',
}
export function lane(match: Match) {
  return lanes[match.position ?? ''] ?? null
}
export function hero(match: Match) {
  return heroes[match.championId] ?? '英雄 #' + match.championId
}
export function mode(match: Pick<Match, 'queueId'>) {
  return modes[match.queueId ?? -1] ?? '队列 ' + (match.queueId ?? '未知')
}
type Result = Pick<Match, 'remake' | 'abort'> & { win: boolean | null }

export function outcome(match: Result) {
  if (match.abort)
    return {
      label: '中止',
      short: '止',
      style: 'neutral',
      counted: false,
    } as const
  if (match.remake)
    return {
      label: '重开',
      short: '重',
      style: 'neutral',
      counted: false,
    } as const
  if (match.win == null)
    return { label: '—', short: '—', style: 'neutral', counted: false } as const
  return match.win
    ? ({ label: '胜利', short: '胜', style: 'win', counted: true } as const)
    : ({ label: '失败', short: '负', style: 'loss', counted: true } as const)
}

export function kda(match: Match) {
  return [match.kills, match.deaths, match.assists].join(' / ')
}
export function duration(match: Match) {
  return (
    Math.floor(match.durationSec / 60) +
    ':' +
    String(match.durationSec % 60).padStart(2, '0')
  )
}
export function date(match: Match) {
  return new Date(match.creation).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
export function fixed(value: number | null, unit = '') {
  return value == null ? '—' : value.toFixed(1) + unit
}
export function demo(): Match[] {
  const samples = [
    [103, 12, 3, 8, 212, 68],
    [157, 8, 6, 9, 235, 53],
    [64, 5, 4, 16, 161, 75],
    [222, 9, 7, 6, 250, 60],
    [103, 4, 5, 14, 162, 61],
    [81, 7, 5, 5, 189, 48],
    [103, 8, 4, 11, 201, 63],
    [412, 1, 3, 22, 37, 82],
    [103, 6, 6, 7, 174, 58],
    [157, 11, 4, 8, 215, 64],
    [103, 5, 5, 13, 196, 72],
    [64, 3, 7, 4, 126, 41],
  ]
  return samples.map(
    ([championId, kills, deaths, assists, cs, percent], i) => ({
      gameId: 23081916 - i,
      creation:
        Date.UTC(2026, 11, 22, 13) - i * 3300000 - Math.floor(i / 4) * 72000000,
      championId,
      kills,
      deaths,
      assists,
      cs,
      killParticipation:
        (kills + assists) / Math.round(((kills + assists) * 100) / percent),
      position: [3, 7].includes(i)
        ? null
        : championId === 64
          ? 'JUNGLE'
          : championId === 81
            ? 'BOTTOM'
            : 'MIDDLE',
      level: 16 - (i % 3),
      goldEarned: 12740 + i * 253,
      visionScore: 26 + i,
      damageDealt: 28560 - i * 950,
      damageTaken: 18230 + i * 920,
      damageToTowers: 3450 - i * 205,
      queueId: [3, 7].includes(i) ? 450 : 420,
      win: ![1, 3, 5, 8, 11].includes(i),
      durationSec: 1712 + ((i * 89) % 450),
    }),
  )
}
