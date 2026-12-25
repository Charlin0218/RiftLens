import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import type { TimerSnapshot } from '../desktop/timer-mirror.cts'
import { heroes } from './champions.ts'
import icons from './loadout.json' with { type: 'json' }
import { Icon, Portrait } from './MatchIcons.tsx'
import './respawn.css'

declare global {
  interface Window {
    respawnTimer?: {
      read: () => Promise<TimerSnapshot>
      onSnapshot: (receive: (data: TimerSnapshot) => void) => () => void
    }
  }
}

const lanes = ['上路', '打野', '中路', '下路', '辅助', '对手']
function rows(snapshot: TimerSnapshot) {
  if (snapshot.players.length) return snapshot.players
  const demo = snapshot.state === 'demo'
  return [86, 64, 103, 22, 40].map((championId, position) => ({
    position,
    championId: demo ? championId : 0,
    spells: demo
      ? [
          { id: 4, seconds: 300 },
          {
            id: [12, 11, 14, 7, 3][position],
            seconds: [360, 90, 180, 240, 240][position],
          },
        ]
      : [
          { id: 0, seconds: null },
          { id: 0, seconds: null },
        ],
  }))
}

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
function Clocks({
  snapshot,
  countdown,
}: {
  snapshot: TimerSnapshot
  countdown: boolean
}) {
  const [timers, setTimers] = useState<Record<string, number>>({})
  const [now, setNow] = useState(() => performance.now())
  const sectionRef = useRef<HTMLElement>(null)
  const active = Object.keys(timers).length > 0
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
  const adjustFromWheel = useEffectEvent((key: string, delta: number, down: boolean) => {
    adjust(key, delta, down)
  })
  useEffect(() => {
    const section = sectionRef.current
    if (!section) return
    const handleWheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      const target = event.target
      if (!(target instanceof Element)) return
      const button = target.closest<HTMLButtonElement>('button[aria-pressed="true"]')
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
        {rows(snapshot).map(({ championId, position, spells }, index) => {
          const name = championId
            ? (heroes[championId] ?? '英雄 ' + championId)
            : lanes[position]
          return (
            <article key={index}>
              <div>
                {championId ? <Portrait id={championId} /> : <i>{index + 1}</i>}
                <span>
                  {name}
                  <small>{championId ? lanes[position] : '手动记录'}</small>
                </span>
              </div>
              {spells.map((spell, slot) => {
                const key = index + '-' + slot
                const duration = countdown ? spell.seconds : null
                const down = duration !== null
                const start = timers[key]
                const running = start !== undefined
                const seconds = running
                  ? Math.max(
                      0,
                      Math.ceil((start - now) / 1000) * (down ? 1 : -1),
                    )
                  : Math.ceil(duration ?? 0)
                const label = spell.id
                  ? (icons.spells[
                      String(spell.id) as keyof typeof icons.spells
                    ]?.[0] ?? '技能 ' + spell.id)
                  : slot
                    ? 'F'
                    : 'D'
                return (
                  <button
                    key={key}
                    data-timer-key={key}
                    data-timer-down={down}
                    aria-label={
                      name +
                      ' ' +
                      label +
                      ' ' +
                      (running ? '清除' : '开始') +
                      (down ? '倒计时' : '正计时')
                    }
                    aria-pressed={running}
                    title={label + ' · ' + (down ? '按模式估算' : '正计时')}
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
                    {spell.id ? (
                      <Icon kind="spells" id={spell.id} />
                    ) : (
                      <b>{label}</b>
                    )}
                    <span>
                      {running && seconds === 0 && down
                        ? '到时'
                        : time(seconds)}
                    </span>
                  </button>
                )
              })}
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
        <button disabled={!active} onClick={() => setTimers({})}>
          全部清空
        </button>
      </footer>
    </>
  )
}

function TimerWindow() {
  const [snapshot, setSnapshot] = useState<TimerSnapshot>()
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
      <main role="status">
        {failed ? '暂时无法读取，请重新打开小窗' : '正在读取对局…'}
      </main>
    )
  const clock = snapshot.respawn
  const manual =
    snapshot.state !== 'demo' &&
    !snapshot.players.some((row) =>
      row.spells.some((spell) => spell.seconds !== null),
    )
  return (
    <main>
      <header>
        <strong>技能计时</strong>
        <span role="status">
          {snapshot.state === 'demo'
            ? '演示 · 手动计时'
            : snapshot.state === 'waiting'
              ? '等待对局'
              : clock?.isDead
                ? '复活倒计时 ' + Math.ceil(clock.timeLeft) + ' 秒'
                : clock
                  ? '本人存活'
                  : '对局中'}
        </span>
      </header>
      {clock?.isDead && clock.totalTime > 0 && (
        <progress
          aria-label="复活剩余"
          max={clock.totalTime}
          value={clock.timeLeft}
        />
      )}
      <nav>
        {[true, false].map((value) => (
          <button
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
              ? '按模式估算，缺值正计时'
              : '点击后开始计时'}
        </small>
      </nav>
      <Clocks
        key={snapshot.round + '-' + countdown}
        snapshot={snapshot}
        countdown={!manual && countdown}
      />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<TimerWindow />)
