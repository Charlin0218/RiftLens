import { useEffect, useState } from 'react'

import {
  candidates,
  describePreset,
  matchPreset,
  profiles,
  rehearsal,
  runes,
  spells,
  updatedPreset,
  type Preset,
  type Profile,
  type Settings,
} from './automation.ts'
import { ChampionArt } from './ChampionArt.tsx'
import { heroes } from './champions.ts'
import type { useAutomation } from './useAutomation.ts'
import './automation.css'

type Options = Pick<ReturnType<typeof useAutomation>, 'settings' | 'save'>
const reminders = [
  ['ready', '匹配确认', '匹配成功时提醒你返回大厅确认。'],
  ['select', '选人和英雄预设', '进入选人后，按当前方案显示本人英雄的预设。'],
  ['reconnect', '重新连接', '对局可重新连接时提醒你返回大厅。'],
  ['review', '赛后复盘', '同步到新战绩后，提供本局复盘入口。'],
] as const

function Switch({
  label,
  checked,
  change,
}: {
  label: string
  checked: boolean
  change: () => void
}) {
  return (
    <button
      type="button"
      className="toggle"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={change}
    >
      <span />
    </button>
  )
}

function ChampionSelect({
  label,
  value,
  update,
  empty,
  exclude = [],
}: {
  label: string
  value: number
  update: (id: number) => void
  empty?: string
  exclude?: number[]
}) {
  const ids = Object.keys(heroes)
    .map(Number)
    .filter((id) => !exclude.includes(id))
    .sort((left, right) => heroes[left].localeCompare(heroes[right], 'zh-CN'))
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => update(Number(event.target.value))}
    >
      {empty && <option value={0}>{empty}</option>}
      {ids.map((id) => (
        <option key={id} value={id}>
          {heroes[id]}
        </option>
      ))}
    </select>
  )
}

function PresetForm({ settings, save, id }: { id: number } & Options) {
  const selected = matchPreset(settings, id)
  const [value, setValue] = useState<Preset>(
    selected?.config ?? { rune: '电刑', first: '闪现', second: '点燃' },
  )
  const isSame = value.first === value.second
  const hasOwn = selected?.key === settings.profile
  const isSaved =
    hasOwn &&
    value.rune === selected.config.rune &&
    value.first === selected.config.first &&
    value.second === selected.config.second
  function remove() {
    const next = updatedPreset(settings, id, null)
    save(next)
    setValue(
      matchPreset(next, id)?.config ?? {
        rune: '电刑',
        first: '闪现',
        second: '点燃',
      },
    )
  }
  return (
    <>
      <div className="preset-fields">
        {(
          [
            ['rune', '基石符文', runes],
            ['first', '召唤师技能 D', spells],
            ['second', '召唤师技能 F', spells],
          ] as const
        ).map(([key, label, values]) => (
          <label key={key}>
            {label}
            <select
              value={value[key]}
              onChange={(event) =>
                setValue({ ...value, [key]: event.target.value })
              }
            >
              {values.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <small role={isSame ? 'alert' : 'status'}>
        {isSame
          ? '两个召唤师技能不能相同。'
          : selected
            ? (hasOwn ? '当前预设' : '沿用排位默认') +
              '　' +
              describePreset(selected.config)
            : '未保存预设。保存后才能用于提醒与演练。'}
      </small>
      <div className="actions">
        {hasOwn && (
          <button className="danger" onClick={remove}>
            移除当前预设
          </button>
        )}
        <button
          disabled={isSame || isSaved}
          onClick={() => save(updatedPreset(settings, id, value))}
          className="primary"
        >
          {isSaved ? '已保存' : '保存预设'}
        </button>
      </div>
    </>
  )
}

function PresetEditor({ settings, save }: Options) {
  const [hero, setHero] = useState(103)
  return (
    <section className="preset">
      <div className="hero" key={hero}>
        <ChampionArt championId={hero} />
        <small>英雄预设　/　{profiles[settings.profile]}</small>
        <h2>{heroes[hero]}</h2>
      </div>
      <div className="line">
        <h2>英雄预设</h2>
        <ChampionSelect label="选择预设英雄" value={hero} update={setHero} />
      </div>
      <PresetForm
        key={settings.profile + '-' + hero}
        id={hero}
        settings={settings}
        save={save}
      />
    </section>
  )
}

function Priority({
  kind,
  settings,
  save,
}: Options & { kind: 'pick' | 'ban' }) {
  const label = kind === 'pick' ? '选用' : '禁用'
  const current = candidates(settings)
  const list = current[kind]
  function set(ids: number[]) {
    save({
      ...settings,
      choices: {
        ...settings.choices,
        [settings.profile]: { ...current, [kind]: ids },
      },
    })
  }
  return (
    <div className="priority">
      <div className="line">
        <b>{label}优先级</b>
        {list.length < 5 && (
          <ChampionSelect
            label={'添加' + label + '英雄'}
            value={0}
            update={(id) => {
              if (id) set([...list, id])
            }}
            exclude={list}
            empty="＋ 添加英雄"
          />
        )}
      </div>
      <div className="choices">
        {list.length === 0 ? (
          <small>未配置候选，保留手动操作。</small>
        ) : (
          list.map((id, index) => (
            <span key={id}>
              {index + 1}. {heroes[id]}
              {index > 0 && (
                <button
                  aria-label={'前移' + heroes[id]}
                  onClick={() => {
                    const next = list.slice()
                    next.splice(index, 1)
                    next.splice(index - 1, 0, id)
                    set(next)
                  }}
                >
                  ←
                </button>
              )}
              <button
                aria-label={'移除' + label + heroes[id]}
                onClick={() => set(list.filter((value) => value !== id))}
              >
                ×
              </button>
            </span>
          ))
        )}
      </div>
    </div>
  )
}

function Rehearsal({ settings, save: update }: Options) {
  const [blocked, setBlocked] = useState(0)
  const [intent, setIntent] = useState(0)
  const [log, setLog] = useState<ReturnType<typeof rehearsal>>([])
  const [running, setRunning] = useState(false)
  const [canceled, setCanceled] = useState(false)
  const enabled =
    settings.accept || settings.ban || settings.pick || settings.playAgain
  useEffect(() => {
    if (!running) return
    const steps = rehearsal(settings, blocked, intent)
    let timer: number
    function run(index: number) {
      if (index === steps.length) {
        setRunning(false)
        return
      }
      const step = steps[index]
      timer = window.setTimeout(() => {
        setLog((previous) => [...previous, step])
        run(index + 1)
      }, step.delayMs)
    }
    run(0)
    return () => window.clearTimeout(timer)
  }, [running, settings, blocked, intent])
  function reset() {
    setLog([])
    setCanceled(false)
  }
  function save(next: Settings) {
    setRunning(false)
    reset()
    update(next)
  }
  return (
    <div className="auto-grid">
      <section>
        <h2>模拟操作</h2>
        <small>演练只在本页运行。修改规则或离开页面即停止。</small>
        {(
          [
            ['accept', '自动接受对局'],
            ['ban', '自动禁用英雄'],
            ['pick', '自动选择英雄'],
            ['playAgain', '自动返回房间'],
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="line rule">
            <b>{label}</b>
            {key === 'accept' && settings.accept && (
              <select
                aria-label="模拟接受延迟"
                value={settings.delay}
                onChange={(event) =>
                  save({ ...settings, delay: Number(event.target.value) })
                }
              >
                {Array.from({ length: 11 }, (_, index) => (
                  <option key={index} value={index}>
                    {index} 秒后
                  </option>
                ))}
              </select>
            )}
            <Switch
              label={label}
              checked={settings[key]}
              change={() => save({ ...settings, [key]: !settings[key] })}
            />
          </div>
        ))}
        {settings.profile === 'aram' ? (
          <p>极地大乱斗将跳过常规选禁。</p>
        ) : (
          <>
            <Priority settings={settings} save={save} kind="pick" />
            <Priority settings={settings} save={save} kind="ban" />
          </>
        )}
      </section>
      <section>
        <div className="line">
          <h2>演练记录</h2>
          <small>{profiles[settings.profile]}</small>
        </div>
        <div className="preset-fields">
          <label>
            已被禁用
            <ChampionSelect
              label="已被禁用"
              value={blocked}
              empty="无"
              update={(id) => {
                setRunning(false)
                reset()
                setBlocked(id)
              }}
            />
          </label>
          <label>
            队友预选
            <ChampionSelect
              label="队友预选"
              value={intent}
              empty="无"
              update={(id) => {
                setRunning(false)
                reset()
                setIntent(id)
              }}
            />
          </label>
        </div>
        <button
          className={running ? 'danger' : 'primary'}
          disabled={!enabled}
          onClick={() => {
            if (running) {
              setRunning(false)
              setCanceled(true)
            } else {
              reset()
              setRunning(true)
            }
          }}
        >
          {running ? '停止演练' : '开始演练'}
        </button>
        <div className="runlog" aria-live="polite">
          <small>
            {canceled
              ? '已停止'
              : running
                ? '演练中…'
                : log.length
                  ? '演练完成'
                  : enabled
                    ? '准备就绪，开始后会逐步显示结果。'
                    : '请先开启至少一项模拟操作。'}
          </small>
          {log.map((step, index) => (
            <div key={index}>
              <small>{step.label}</small>
              {step.result}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

export function Automation({
  automation,
  connected,
  connect,
}: {
  automation: ReturnType<typeof useAutomation>
  connected: boolean
  connect: () => void
}) {
  const { settings, save, error } = automation
  const [practice, setPractice] = useState(false)
  const count = Object.values(settings.reminders).filter(Boolean).length
  return (
    <div className="wide automation">
      <div className="line">
        <h1>自动化</h1>
        <label className="profile-label">
          当前方案
          <select
            value={settings.profile}
            onChange={(event) =>
              save({ ...settings, profile: event.target.value as Profile })
            }
          >
            {Object.entries(profiles).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <nav className="review-tabs" aria-label="自动化设置">
        <button aria-pressed={!practice} onClick={() => setPractice(false)}>
          大厅提醒
        </button>
        <button aria-pressed={practice} onClick={() => setPractice(true)}>
          流程演练
        </button>
        <small>
          {practice
            ? '本地模拟 · 不会操作游戏客户端'
            : connected
              ? '已连接 · 只读大厅'
              : '未连接大厅'}
        </small>
      </nav>
      {error && <p role="alert">{error}</p>}
      {practice ? (
        <Rehearsal key={settings.profile} settings={settings} save={save} />
      ) : (
        <div className="auto-grid">
          <section>
            <div className="line">
              <h2>游戏流程</h2>
              <small>已开启 {count} / 4</small>
            </div>
            {reminders.map(([key, label, description]) => (
              <div className="line rule" key={key}>
                <div>
                  <b>{label}</b>
                  <small>{description}</small>
                </div>
                <Switch
                  label={label}
                  checked={settings.reminders[key]}
                  change={() =>
                    save({
                      ...settings,
                      reminders: {
                        ...settings.reminders,
                        [key]: !settings.reminders[key],
                      },
                    })
                  }
                />
              </div>
            ))}
            <div className="line link-status">
              <small>
                {connected
                  ? '连接期间自动检测已开启的提醒。'
                  : '连接大厅后提醒生效。'}
              </small>
              <button onClick={connect}>
                {connected ? '管理连接' : '前往连接'}
              </button>
            </div>
          </section>
          <PresetEditor settings={settings} save={save} />
        </div>
      )}
      <footer>
        提醒和演练开关、当前方案与候选顺序自动保存到本机，所有账号共用。英雄预设需点保存，模式与位置请手动选择。不会替你确认、选禁或修改符文。
      </footer>
    </div>
  )
}
