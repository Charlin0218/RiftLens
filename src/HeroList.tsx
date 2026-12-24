import { useLayoutEffect, useRef, useState } from 'react'

import { heroes } from './champions.ts'
import { Portrait } from './MatchIcons.tsx'
import './hero-presets.css'

export function HeroList({
  selected,
  select,
}: {
  selected: number
  select: (id: number) => void
}) {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState(selected)
  const [ordered] = useState(() =>
    Object.keys(heroes)
      .map(Number)
      .sort((left, right) =>
        heroes[left].localeCompare(heroes[right], 'zh-CN'),
      ),
  )
  const options = ordered.filter(
    (id) => heroes[id].includes(query.trim()) || String(id) === query.trim(),
  )
  const keyboardTarget = options.includes(focused) ? focused : options[0]
  useLayoutEffect(() => {
    const panel = list.current
    if (!panel) return
    const active = panel.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    )
    panel.scrollTop = active ? active.offsetTop - panel.clientHeight / 2 : 0
  }, [query])
  function focusOption(index: number) {
    const button = list.current?.children.item(index)
    if (button instanceof HTMLButtonElement) button.focus()
  }
  return (
    <div className="preset-heroes">
      <h2>
        <Portrait id={selected} />
        {heroes[selected]}
      </h2>
      <input
        type="search"
        value={query}
        placeholder="查找英雄"
        aria-label="查找英雄"
        onChange={(event) => {
          setQuery(event.target.value)
          setFocused(selected)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !options.length) return
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            focusOption(0)
          } else if (event.key === 'Enter' && options.length === 1)
            select(options[0])
        }}
      />
      <div
        ref={list}
        className="preset-hero-list"
        role="group"
        aria-label="英雄列表"
      >
        {options.map((id, index) => (
          <button
            key={id}
            type="button"
            aria-label={heroes[id]}
            aria-pressed={id === selected}
            tabIndex={id === keyboardTarget ? 0 : -1}
            onFocus={() => setFocused(id)}
            onKeyDown={(event) => {
              const end = options.length - 1
              const targets: Record<string, number> = {
                ArrowUp: Math.max(0, index - 1),
                ArrowDown: Math.min(end, index + 1),
                Home: 0,
                End: end,
              }
              if (!Object.hasOwn(targets, event.key)) return
              event.preventDefault()
              focusOption(targets[event.key])
            }}
            onClick={() => select(id)}
          >
            <Portrait id={id} />
            {heroes[id]}
          </button>
        ))}
        {!options.length && <small role="status">没有匹配的英雄</small>}
      </div>
    </div>
  )
}
