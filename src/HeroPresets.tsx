import { useLayoutEffect, useRef, useState } from 'react'

import {
  describePreset,
  draftMode,
  laneKeys,
  laneProfile,
  lanes,
  matchPreset,
  profiles,
  spells,
  updatedPreset,
  type DraftMode,
  type Preset,
  type Profile,
  type Settings,
} from './automation.ts'
import { heroes } from './champions.ts'
import { Icon, Portrait } from './MatchIcons.tsx'
import { PresetRunes } from './PresetRunes.tsx'
import { pageFromPreset, presetFromPage, type RunePage } from './runePage.ts'
import './hero-presets.css'

const modeLabels: Record<DraftMode, string> = {
  'ranked-default': '排位',
  normal: '普通',
  aram: '大乱斗',
  urf: '无限火力',
  arena: '斗魂竞技场',
  'one-for-all': '克隆',
  ultimate: '终极魔典',
  bot: '人机',
}
const spellIds: Record<Preset['first'], number> = {
  闪现: 4,
  点燃: 14,
  传送: 12,
  惩戒: 11,
  治疗术: 7,
  屏障: 21,
  净化: 1,
  疾跑: 6,
  虚弱: 3,
  标记: 32,
}
type Props = {
  settings: Settings
  save: (next: Settings) => void
  initialHero?: number
}
type Target = { id: number; profile: Profile }
type Draft = { config: Preset; page: RunePage }
const fallback: Preset = { first: '闪现', second: '点燃', rune: '电刑' }

function HeroList({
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

function SpellEditor({
  config,
  change,
}: {
  config: Preset
  change: (config: Preset) => void
}) {
  const [slot, setSlot] = useState<'first' | 'second'>('first')
  function slotButton(key: 'first' | 'second') {
    const hotkey = key === 'first' ? 'D' : 'F'
    return (
      <button
        type="button"
        aria-label={'更改 ' + hotkey + ' 技能'}
        aria-pressed={slot === key}
        onClick={() => setSlot(key)}
      >
        <kbd>{hotkey}</kbd>
        <Icon kind="spells" id={spellIds[config[key]]} />
        {config[key]}
      </button>
    )
  }
  return (
    <div className="preset-spells">
      <div className="preset-hotkeys">
        {slotButton('first')}
        <button
          type="button"
          aria-label="互换技能"
          title="互换技能"
          onClick={() =>
            change({ ...config, first: config.second, second: config.first })
          }
        >
          ⇄
        </button>
        {slotButton('second')}
      </div>
      <div
        className="preset-spell-grid"
        role="group"
        aria-label={slot === 'first' ? '选择 D 技能' : '选择 F 技能'}
      >
        {spells.map((name) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={name === config[slot]}
            onClick={() => change({ ...config, [slot]: name })}
          >
            <Icon kind="spells" id={spellIds[name]} />
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

function sameDraft(left: Draft, right: Draft) {
  return (
    left.config.first === right.config.first &&
    left.config.second === right.config.second &&
    left.page.primary === right.page.primary &&
    left.page.secondary === right.page.secondary &&
    left.page.slots.every((slot, index) => slot === right.page.slots[index])
  )
}

export function HeroPresets({ settings, save, initialHero = 103 }: Props) {
  const [target, setTarget] = useState<Target>({
    id: initialHero,
    profile: settings.profile,
  })
  const [tab, setTab] = useState<'符文' | '技能'>('符文')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [isClearing, setClearing] = useState(false)
  const [pending, setPending] = useState<Target | null>(null)
  const confirmSwitch = useRef<HTMLDialogElement>(null)
  const { id, profile } = target
  const mode = draftMode(profile)
  const scoped = { ...settings, profile }
  const saved = matchPreset(scoped, id)
  const hasOwn = saved?.key === profile
  const original = saved?.config ?? fallback
  const baseline = { config: original, page: pageFromPreset(original) }
  const value = draft ?? baseline
  const isDirty = isClearing || !sameDraft(value, baseline)
  const error =
    value.config.first === value.config.second
      ? '两个召唤师技能不能相同。'
      : !value.page.slots[0]
        ? '请先选择基石符文。'
        : ''
  const status = isClearing
    ? '保存后移除当前预设。'
    : error ||
      (isDirty
        ? '有未保存的修改。'
        : saved
          ? (hasOwn ? '当前预设' : '沿用' + modeLabels[mode] + '默认') +
            '　' +
            describePreset(saved.config)
          : '未保存预设。')
  function restore() {
    setDraft(null)
    setClearing(false)
  }
  function select(next: Target) {
    if (next.id === id && next.profile === profile) return
    if (isDirty) {
      setPending(next)
      confirmSwitch.current?.showModal()
    } else {
      restore()
      setTarget(next)
    }
  }
  function edit(next: Draft) {
    setClearing(false)
    setDraft(next)
  }
  function clear() {
    const next =
      matchPreset(updatedPreset(scoped, id, null), id)?.config ?? fallback
    setDraft({ config: next, page: pageFromPreset(next) })
    setClearing(hasOwn)
  }
  function commit() {
    const preset = isClearing ? null : presetFromPage(value.config, value.page)
    const next = updatedPreset(scoped, id, preset)
    save({ ...settings, presets: next.presets })
    restore()
  }
  function selectProfile(key: Profile, label: string, active: boolean) {
    return (
      <button
        key={key}
        type="button"
        aria-pressed={active}
        onClick={() => select({ id, profile: key })}
      >
        {label}
      </button>
    )
  }
  return (
    <div className="hero-presets">
      <HeroList
        selected={id}
        select={(hero) => select({ id: hero, profile })}
      />
      <div className="preset-controls">
        <div>
          <small>目标模式</small>
          <div className="preset-segments" role="group" aria-label="目标模式">
            {(Object.keys(modeLabels) as DraftMode[]).map((key) =>
              selectProfile(
                mode === key ? profile : key,
                modeLabels[key],
                mode === key,
              ),
            )}
          </div>
        </div>
        <div className="preset-options">
          <div>
            <small>配置</small>
            <div className="preset-segments" role="group" aria-label="配置">
              {(['符文', '技能'] as const).map((name) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={tab === name}
                  onClick={() => setTab(name)}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
          {(mode === 'ranked-default' || mode === 'normal') && (
            <div>
              <small>位置</small>
              <div className="preset-segments" role="group" aria-label="位置">
                {selectProfile(mode, '默认', profile === mode)}
                {laneKeys.map((lane) => {
                  const key = laneProfile(mode, lane)
                  return selectProfile(key, lanes[lane], profile === key)
                })}
              </div>
            </div>
          )}
        </div>
        {tab === '符文' ? (
          <PresetRunes
            page={value.page}
            change={(page) => edit({ ...value, page })}
          />
        ) : (
          <SpellEditor
            config={value.config}
            change={(config) => edit({ ...value, config })}
          />
        )}
        <div className="preset-actions">
          <small role={error ? 'alert' : 'status'}>{status}</small>
          <button
            type="button"
            onClick={clear}
            disabled={isClearing || (!hasOwn && !isDirty)}
          >
            清空
          </button>
          <button type="button" onClick={restore} disabled={!isDirty}>
            还原
          </button>
          <button
            type="button"
            aria-label="保存预设"
            className="primary"
            onClick={commit}
            disabled={!!error || (!isDirty && hasOwn)}
          >
            保存
          </button>
        </div>
      </div>
      <dialog
        ref={confirmSwitch}
        className="preset-discard"
        onClose={() => setPending(null)}
        aria-label="未保存的修改"
      >
        <h2>
          {heroes[id]} · {profiles[profile]}
        </h2>
        <p>切换后将放弃当前未保存的修改。</p>
        <div className="preset-actions">
          <button type="button" onClick={() => confirmSwitch.current?.close()}>
            取消
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (pending) setTarget(pending)
              restore()
              confirmSwitch.current?.close()
            }}
          >
            放弃修改
          </button>
        </div>
      </dialog>
    </div>
  )
}
