import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import type {
  AbilityCooldown,
  SpellCooldown,
} from '../desktop/cooldown-calc.cts'
import type { TimerRow, TimerSnapshot } from '../desktop/timer-mirror.cts'
import { heroes } from './champions.ts'
import icons from './loadout.json' with { type: 'json' }
import { Icon, Portrait } from './MatchIcons.tsx'
import './respawn.css'

type PinnedSnapshot = { pinned?: boolean }

function PinState({ pinned }: { pinned: boolean }) {
  return (
    <span
      className={'pin-state' + (pinned ? ' is-pinned' : '')}
      title={
        pinned
          ? '已置顶：小窗保持在其他窗口上方'
          : '未置顶：可在主窗「对局」页切换置顶'
      }
    >
      <svg
        aria-hidden="true"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill={pinned ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 3h6l-1 7 4 3v2H6v-2l4-3-1-7Z" />
        <path d="M12 15v6" />
      </svg>
      {pinned ? '已置顶' : '未置顶'}
    </span>
  )
}

declare global {
  interface Window {
    respawnTimer?: {
      read: () => Promise<TimerSnapshot>
      onSnapshot: (receive: (data: TimerSnapshot) => void) => () => void
    }
  }
}

const lanes = ['上路', '打野', '中路', '下路', '辅助', '对手']

function scaleAbilities(
  specs: Array<{ key: 'Q' | 'W' | 'E' | 'R'; name: string; base: number[] }>,
  level: number,
  abilityHaste: number,
): { ultimate: AbilityCooldown | null; abilities: AbilityCooldown[] } {
  const factor = 100 / (100 + abilityHaste)
  let ultimate: AbilityCooldown | null = null
  const abilities: AbilityCooldown[] = []
  for (const spec of specs) {
    const effective = spec.base.map((cd) => cd * factor)
    if (spec.key === 'R') {
      const rank = level < 6 ? 0 : level < 11 ? 1 : level < 16 ? 2 : 3
      ultimate = {
        key: 'R',
        name: spec.name,
        base: spec.base,
        effective,
        rank,
        seconds: rank > 0 ? effective[rank - 1] : null,
      }
    } else {
      abilities.push({
        key: spec.key,
        name: spec.name,
        base: spec.base,
        effective,
      })
    }
  }
  return { ultimate, abilities }
}

function demoSpell(
  id: number,
  base: number,
  itemHaste: number,
  hasInspiration: boolean,
): SpellCooldown {
  const noInsight = (base * 100) / (100 + itemHaste)
  if (!hasInspiration) {
    return { id, seconds: noInsight, baseSeconds: base }
  }
  return {
    id,
    seconds: (base * 100) / (100 + itemHaste + 18),
    baseSeconds: base,
    secondsNoInsight: noInsight,
  }
}

const DEMO_ROWS: TimerRow[] = [
  {
    championId: 86,
    position: 0,
    level: 11,
    modeHaste: 0,
    itemSummonerHaste: 0,
    summonerHasteItem: null,
    hasInspiration: false,
    hasSpellbook: false,
    abilityHaste: 20,
    spells: [demoSpell(4, 300, 0, false), demoSpell(12, 310, 0, false)],
    ...scaleAbilities(
      [
        { key: 'Q', name: '致命打击', base: [8, 8, 8, 8, 8] },
        { key: 'W', name: '勇气', base: [22, 19.5, 17, 14.5, 12] },
        { key: 'E', name: '审判', base: [9, 9, 9, 9, 9] },
        { key: 'R', name: '德玛西亚正义', base: [120, 100, 80] },
      ],
      11,
      20,
    ),
  },
  {
    championId: 64,
    position: 1,
    level: 10,
    modeHaste: 0,
    itemSummonerHaste: 0,
    summonerHasteItem: null,
    hasInspiration: true,
    hasSpellbook: false,
    abilityHaste: 15,
    spells: [demoSpell(4, 300, 0, true), demoSpell(11, 90, 0, true)],
    ...scaleAbilities(
      [
        { key: 'Q', name: '天音波', base: [10, 9, 8, 7, 6] },
        { key: 'W', name: '金钟罩', base: [12, 12, 12, 12, 12] },
        { key: 'E', name: '天雷破', base: [9, 9, 9, 9, 9] },
        { key: 'R', name: '猛龙摆尾', base: [110, 85, 60] },
      ],
      10,
      15,
    ),
  },
  {
    championId: 103,
    position: 2,
    level: 11,
    modeHaste: 0,
    itemSummonerHaste: 0,
    summonerHasteItem: null,
    hasInspiration: false,
    hasSpellbook: false,
    abilityHaste: 35,
    spells: [demoSpell(4, 300, 0, false), demoSpell(14, 180, 0, false)],
    ...scaleAbilities(
      [
        { key: 'Q', name: '欺诈宝珠', base: [7, 7, 7, 7, 7] },
        { key: 'W', name: '妖异狐火', base: [9, 8, 7, 6, 5] },
        { key: 'E', name: '魅惑妖术', base: [12, 12, 12, 12, 12] },
        { key: 'R', name: '灵魄突袭', base: [130, 115, 100] },
      ],
      11,
      35,
    ),
  },
  {
    championId: 22,
    position: 3,
    level: 9,
    modeHaste: 0,
    itemSummonerHaste: 0,
    summonerHasteItem: null,
    hasInspiration: false,
    hasSpellbook: false,
    abilityHaste: 0,
    spells: [demoSpell(4, 300, 0, false), demoSpell(7, 240, 0, false)],
    ...scaleAbilities(
      [
        { key: 'Q', name: '射手的专注', base: [4, 4, 4, 4, 4] },
        { key: 'W', name: '万箭齐发', base: [18, 14.5, 11, 7.5, 4] },
        { key: 'E', name: '鹰击长空', base: [90, 80, 70, 60, 50] },
        { key: 'R', name: '魔法水晶箭', base: [100, 80, 60] },
      ],
      9,
      0,
    ),
  },
  {
    championId: 40,
    position: 4,
    level: 8,
    modeHaste: 0,
    itemSummonerHaste: 10,
    summonerHasteItem: 3158,
    hasInspiration: true,
    hasSpellbook: false,
    abilityHaste: 25,
    spells: [demoSpell(4, 300, 10, true), demoSpell(3, 240, 10, true)],
    ...scaleAbilities(
      [
        { key: 'Q', name: '飓风呼啸', base: [14, 14, 14, 14, 14] },
        { key: 'W', name: '和风守护', base: [9, 8.5, 8, 7.5, 7] },
        { key: 'E', name: '风暴之眼', base: [16, 15, 14, 13, 12] },
        { key: 'R', name: '复苏季风', base: [130, 115, 100] },
      ],
      8,
      25,
    ),
  },
]

function rows(snapshot: TimerSnapshot): TimerRow[] {
  if (snapshot.state !== 'demo') return snapshot.players
  return DEMO_ROWS
}

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function formatSec(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

function formatRange(values: number[]): string {
  if (values.length === 0) return '-'
  const first = formatSec(values[0])
  const last = formatSec(values[values.length - 1])
  return first === last ? first + 's' : first + '~' + last + 's'
}

function bootLabel(itemId: number | null): string {
  return itemId === 3171 ? '猩红明朗鞋' : '明朗鞋'
}

function spellTooltip(
  label: string,
  spell: SpellCooldown,
  row: TimerRow,
  insightOn: boolean,
  duration: number | null,
): string {
  if (duration === null) return label + ' · 正计时'
  const parts: string[] = [label]
  if (spell.baseSeconds != null) {
    parts.push('基础 ' + Math.round(spell.baseSeconds) + 's')
  }
  if (row.modeHaste && row.modeHaste > 0) {
    parts.push('模式 +' + row.modeHaste)
  }
  if (row.itemSummonerHaste > 0) {
    parts.push(bootLabel(row.summonerHasteItem) + ' +' + row.itemSummonerHaste)
  }
  if (row.hasInspiration && insightOn) {
    parts.push('洞悉 +18')
  }
  return parts.join(' · ') + ' → ' + Math.ceil(duration) + 's'
}

function Clocks({
  snapshot,
  countdown,
}: {
  snapshot: TimerSnapshot
  countdown: boolean
}) {
  const [timers, setTimers] = useState<Record<string, number>>({})
  const [insightOff, setInsightOff] = useState<Record<number, boolean>>({})
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [now, setNow] = useState(() => performance.now())
  const sectionRef = useRef<HTMLElement>(null)
  const active = Object.keys(timers).length > 0

  // Drop timers whose spell left the snapshot (swapped away or row removed) so
  // they neither keep the ticker alive nor resume if the spell returns.
  useEffect(() => {
    const valid = new Set<string>()
    rows(snapshot).forEach((row, index) => {
      row.spells.forEach((spell, slot) => {
        valid.add(index + '-' + slot + '-' + spell.id)
      })
      if (row.ultimate) valid.add(index + '-r')
    })
    setTimers((previous) => {
      const stale = Object.keys(previous).filter((key) => !valid.has(key))
      if (stale.length === 0) return previous
      const next = { ...previous }
      for (const key of stale) delete next[key]
      return next
    })
  }, [snapshot])

  useEffect(() => {
    if (!active) return
    const interval = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(interval)
  }, [active])

  function toggle(key: string, duration: number | null) {
    const stamp = performance.now()
    setNow(stamp)
    setTimers((previous) => {
      const next = { ...previous }
      if (Object.hasOwn(next, key)) delete next[key]
      else next[key] = stamp + (duration ?? 0) * 1000
      return next
    })
  }

  function adjust(key: string, delta: number, down: boolean) {
    const stamp = performance.now()
    setNow(stamp)
    setTimers((previous) => {
      if (!Object.hasOwn(previous, key)) return previous
      const adjusted = previous[key] + delta * (down ? 1000 : -1000)
      return {
        ...previous,
        [key]: down ? Math.max(stamp, adjusted) : Math.min(stamp, adjusted),
      }
    })
  }

  const adjustFromWheel = useEffectEvent(
    (key: string, delta: number, down: boolean) => {
      adjust(key, delta, down)
    },
  )

  useEffect(() => {
    const section = sectionRef.current
    if (!section) return
    const handleWheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      const target = event.target
      if (!(target instanceof Element)) return
      const button = target.closest<HTMLButtonElement>(
        'button[data-timer-key][aria-pressed="true"]',
      )
      if (!button || !section.contains(button)) return
      const key = button.dataset.timerKey
      const down = button.dataset.timerDown === 'true'
      if (!key) return
      event.preventDefault()
      event.stopPropagation()
      adjustFromWheel(key, event.deltaY < 0 ? 5 : -5, down)
    }
    section.addEventListener('wheel', handleWheel, { passive: false })
    return () => section.removeEventListener('wheel', handleWheel)
  }, [])

  return (
    <>
      <section ref={sectionRef} aria-label="召唤师技能">
        {rows(snapshot).map((row, index) => {
          const { championId, position, spells } = row
          const name = heroes[championId] ?? '英雄 ' + championId
          const insightOn = row.hasInspiration && !insightOff[index]
          const isOpen = Boolean(expanded[index])
          const hasQwe = row.abilities && row.abilities.length > 0
          const hasUlt = Boolean(row.ultimate)
          return (
            <article key={index}>
              <div className="enemy-head">
                <div className="enemy-id">
                  <Portrait id={championId} />
                  <span className="enemy-meta">
                    <span className="enemy-name">{name}</span>
                    <small>
                      {lanes[position]}
                      {row.level != null ? ' · Lv.' + row.level : ''}
                    </small>
                  </span>
                </div>
                <div className="enemy-tags">
                  {row.itemSummonerHaste > 0 && (
                    <span
                      className="haste-pill"
                      title={
                        bootLabel(row.summonerHasteItem) +
                        ' +' +
                        row.itemSummonerHaste +
                        ' 召唤师技能急速'
                      }
                    >
                      鞋+{row.itemSummonerHaste}
                    </span>
                  )}
                  {row.hasInspiration && (
                    <button
                      type="button"
                      className="chip-toggle"
                      aria-pressed={insightOn}
                      aria-label={
                        name +
                        ' 星界洞悉 +18 ' +
                        (insightOn ? '已开启' : '已关闭')
                      }
                      title={
                        insightOn
                          ? '启迪系 · 星界洞悉 +18（默认开启，点击关闭）'
                          : '启迪系 · 星界洞悉 +18（已关闭，点击开启）'
                      }
                      onClick={() =>
                        setInsightOff((prev) => ({
                          ...prev,
                          [index]: !prev[index],
                        }))
                      }
                    >
                      洞悉+18
                    </button>
                  )}
                  {hasQwe && (
                    <button
                      type="button"
                      className="chip-toggle qwe-toggle"
                      aria-expanded={isOpen}
                      aria-label={name + ' Q/W/E 技能冷却速查'}
                      title="展开或收起 Q/W/E 冷却估算"
                      onClick={() =>
                        setExpanded((prev) => ({
                          ...prev,
                          [index]: !prev[index],
                        }))
                      }
                    >
                      QWE
                    </button>
                  )}
                </div>
              </div>
              <div
                className={
                  hasUlt ? 'enemy-clocks has-ult' : 'enemy-clocks'
                }
              >
                {spells.map((spell, slot) => {
                  // Bind the timer to the spell itself so a Spellbook swap in the
                  // same slot never inherits the previous spell's countdown.
                  const key = index + '-' + slot + '-' + spell.id
                  const effective =
                    row.hasInspiration && !insightOn
                      ? (spell.secondsNoInsight ?? spell.seconds)
                      : spell.seconds
                  const duration = countdown ? effective : null
                  const down = duration !== null
                  const start = timers[key]
                  const running = start !== undefined
                  const seconds = running
                    ? Math.max(
                        0,
                        Math.ceil((start - now) / 1000) * (down ? 1 : -1),
                      )
                    : Math.ceil(duration ?? 0)
                  const soon = running && down && seconds > 0 && seconds <= 30
                  const label = String(
                    icons.spells[
                      String(spell.id) as keyof typeof icons.spells
                    ]?.[0] ?? '技能 ' + spell.id,
                  )
                  return (
                    <button
                      type="button"
                      key={key}
                      className="clock-btn"
                      data-timer-state={
                        !running ? 'idle' : soon ? 'soon' : 'running'
                      }
                      data-timer-key={key}
                      data-timer-down={down}
                      data-timer-soon={soon ? 'true' : undefined}
                      aria-label={
                        name +
                        ' ' +
                        label +
                        ' ' +
                        (running ? '清除' : '开始') +
                        (down ? '倒计时' : '正计时')
                      }
                      aria-pressed={running}
                      title={spellTooltip(
                        label,
                        spell,
                        row,
                        insightOn,
                        duration,
                      )}
                      onClick={() => toggle(key, duration)}
                      onKeyDown={(event) => {
                        if (
                          !running ||
                          !['ArrowUp', 'ArrowDown'].includes(event.key)
                        )
                          return
                        event.preventDefault()
                        adjust(key, event.key === 'ArrowUp' ? 5 : -5, down)
                      }}
                    >
                      <Icon kind="spells" id={spell.id} />
                      <span className="clock-time">
                        {running && seconds === 0 && down
                          ? '到时'
                          : time(seconds)}
                      </span>
                    </button>
                  )
                })}
                {row.ultimate && (() => {
                  const ult = row.ultimate
                  const unlearned = ult.rank === 0
                  const key = index + '-r'
                  const duration =
                    !unlearned && countdown ? (ult.seconds ?? null) : null
                  const down = duration !== null
                  const start = timers[key]
                  const running = start !== undefined
                  const seconds = running
                    ? Math.max(
                        0,
                        Math.ceil((start - now) / 1000) * (down ? 1 : -1),
                      )
                    : Math.ceil(duration ?? 0)
                  const soon = running && down && seconds > 0 && seconds <= 30
                  const rankOneRef =
                    ult.effective.length > 0
                      ? Math.ceil(ult.effective[0])
                      : null
                  const ultTitle = unlearned
                    ? 'R ' +
                      ult.name +
                      ' · 6级学习' +
                      (rankOneRef !== null
                        ? ' · 1级预计 ' + rankOneRef + 's'
                        : '') +
                      '（按当前装备估算）'
                    : 'R ' +
                      ult.name +
                      ' · ' +
                      (ult.rank ?? 1) +
                      '级 · 装备急速 +' +
                      row.abilityHaste +
                      ' · 按当前装备估算' +
                      (duration !== null ? ' → ' + Math.ceil(duration) + 's' : '')
                  return (
                    <button
                      type="button"
                      key={key}
                      className="clock-btn ult-btn"
                      data-timer-state={
                        !running ? 'idle' : soon ? 'soon' : 'running'
                      }
                      disabled={unlearned}
                      data-timer-key={key}
                      data-timer-down={down}
                      data-timer-soon={soon ? 'true' : undefined}
                      aria-label={
                        unlearned
                          ? name + ' 大招 ' + ult.name + ' 未学习'
                          : name +
                            ' 大招 ' +
                            ult.name +
                            ' ' +
                            (running ? '清除' : '开始') +
                            (down ? '倒计时' : '正计时')
                      }
                      aria-pressed={running}
                      title={ultTitle}
                      onClick={() => {
                        if (!unlearned) toggle(key, duration)
                      }}
                      onKeyDown={(event) => {
                        if (
                          !running ||
                          !['ArrowUp', 'ArrowDown'].includes(event.key)
                        )
                          return
                        event.preventDefault()
                        adjust(key, event.key === 'ArrowUp' ? 5 : -5, down)
                      }}
                    >
                      <span className="ability-badge">R</span>
                      <span className="clock-time">
                        {unlearned
                          ? '未学'
                          : running && seconds === 0 && down
                            ? '到时'
                            : time(seconds)}
                      </span>
                    </button>
                  )
                })()}
              </div>
              {isOpen && hasQwe && (
                <div className="enemy-qwe" aria-label={name + ' Q/W/E 冷却估算'}>
                  <div className="qwe-head">
                    <span>装备急速 +{row.abilityHaste}</span>
                    <small>按当前装备估算</small>
                  </div>
                  {row.abilities.map((ab) => (
                    <div key={ab.key} className="qwe-row">
                      <span className="ability-badge">{ab.key}</span>
                      <span className="qwe-name">{ab.name}</span>
                      <span className="qwe-range">
                        {formatRange(ab.effective)}
                      </span>
                      <small className="qwe-ranks">
                        {ab.effective.map(formatSec).join('/')}s
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </article>
          )
        })}
      </section>
      <footer>
        <span>
          再次点击清除
          <br />
          滚轮或 ↑ ↓ 微调 5 秒
        </span>
        <button type="button" disabled={!active} onClick={() => setTimers({})}>
          全部清空
        </button>
      </footer>
    </>
  )
}

function TimerWindow() {
  const [snapshot, setSnapshot] = useState<TimerSnapshot & PinnedSnapshot>()
  const [failed, setFailed] = useState(false)
  const [countdown, setCountdown] = useState(true)
  useEffect(() => {
    const bridge = window.respawnTimer
    if (!bridge) {
      setFailed(true)
      return
    }
    let closed = false
    const receive = (next: TimerSnapshot) => {
      if (!closed)
        setSnapshot((previous) =>
          previous && previous.sequence > next.sequence ? previous : next,
        )
    }
    const off = bridge.onSnapshot(receive)
    void bridge
      .read()
      .then(receive)
      .catch((reason) => {
        console.warn(
          '计时小窗读取失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        if (!closed) setFailed(true)
      })
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') window.close()
    }
    window.addEventListener('keydown', escape)
    return () => {
      closed = true
      off()
      window.removeEventListener('keydown', escape)
    }
  }, [])
  if (!snapshot)
    return (
      <>
        <div className="window-drag" />
        <main role="status">
          {failed ? '暂时无法读取，请重新打开小窗' : '正在读取对局…'}
        </main>
      </>
    )
  const clock = snapshot.respawn
  const hasSpells = snapshot.state === 'demo' || snapshot.players.length > 0
  const manual =
    snapshot.state !== 'demo' &&
    !snapshot.players.some(
      (row) =>
        row.spells.some((spell) => spell.seconds !== null) ||
        (row.ultimate != null && row.ultimate.seconds != null),
    )
  return (
    <>
    <div className="window-drag">
      <PinState pinned={snapshot.pinned === true} />
    </div>
    <main>
      <header>
        <strong>敌方技能 · 智能估算</strong>
        <span className="header-state">
          <span
            role="status"
            className={
              'self-state' + (clock?.isDead ? ' is-dead' : '')
            }
          >
            {snapshot.state === 'demo'
              ? '离线演示'
              : snapshot.state === 'waiting'
                ? '等待对局'
                : clock?.isDead
                  ? '本人阵亡'
                  : clock
                    ? '本人存活'
                    : '对局中'}
          </span>
        </span>
      </header>
      {clock?.isDead && (
        <section className="self-death" aria-label="本人复活倒计时">
          <div className="self-death-readout">
            <small>本人复活倒计时 </small>
            <strong>
              {Math.ceil(clock.timeLeft)}
              <span> 秒</span>
            </strong>
          </div>
          {clock.totalTime > 0 && (
            <progress
              aria-label="复活剩余"
              max={clock.totalTime}
              value={clock.timeLeft}
            />
          )}
        </section>
      )}
      {!hasSpells ? (
        <section className="timer-empty" aria-label="召唤师技能">
          {snapshot.state === 'waiting'
            ? '进入对局后显示公开的敌方技能。'
            : '暂无可核实的敌方技能。'}
        </section>
      ) : (
        <>
          <nav>
            {[true, false].map((value) => (
              <button
                type="button"
                key={String(value)}
                disabled={manual && value}
                aria-pressed={(manual ? false : countdown) === value}
                onClick={() => setCountdown(value)}
                title="切换模式会清空本轮计时"
              >
                {value ? '倒计时' : '正计时'}
              </button>
            ))}
            <small>
              {manual
                ? '缺少基准，使用正计时'
                : countdown
                  ? '按符文/装备估算，缺值正计时'
                  : '点击后开始计时'}
            </small>
          </nav>
          <Clocks
            key={snapshot.round + '-' + countdown}
            snapshot={snapshot}
            countdown={!manual && countdown}
          />
        </>
      )}
    </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<TimerWindow />)
