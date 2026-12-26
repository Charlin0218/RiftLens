import { useEffect, useState } from 'react'

import {
  describePreset,
  draftMode,
  matchPreset,
  profiles,
  rehearsal,
  type Profile,
  type Settings,
} from './automation.ts'
import { Switch, ChampionSelect, Priority } from './AutomationControls.tsx'
import { ChampionArt } from './ChampionArt.tsx'
import { heroes } from './champions.ts'
import { HeroPresets } from './HeroPresets.tsx'
import { ApplyPresets, QueueSettingsPanel } from './SessionControls.tsx'
import { LobbyActions } from './LobbyActions.tsx'
import type { useAutomation } from './useAutomation.ts'
import './automation.css'

type Options = Pick<ReturnType<typeof useAutomation>, 'settings' | 'save'>
const reminders = [
  ['ready', '匹配确认', '匹配成功时提醒你返回大厅确认。'],
  ['select', '选人和英雄预设', '进入选人后，按当前方案显示本人英雄的预设。'],
  ['reconnect', '重新连接', '对局可重新连接时提醒你返回大厅。'],
  ['review', '赛后复盘', '同步到新战绩后，提供本局复盘入口。'],
] as const

function PresetSummary({
  settings,
  hero,
  setHero,
  edit,
}: {
  settings: Settings
  hero: number
  setHero: (id: number) => void
  edit: () => void
}) {
  const selected = matchPreset(settings, hero)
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
      <p>{selected ? describePreset(selected.config) : '未保存预设。'}</p>
      <small>
        选人提醒仅展示预设，自动应用需在「自动英雄配置」里单独授权。
      </small>
      <div className="actions">
        <button onClick={edit}>管理英雄预设</button>
      </div>
    </section>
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

const tabs = {
  live: '自动游戏流程',
  draft: '自动选择 / 禁用',
  presets: '自动英雄配置',
  reminders: '大厅提醒',
  practice: '流程演练',
} as const

function AuthorizationStatus({
  automation,
  practice,
}: {
  automation: ReturnType<typeof useAutomation>
  practice: boolean
}) {
  const { actions, operations, replies, isSaved, error } = automation
  const enabled = [
    actions.plan && '大厅操作',
    operations.updates.queue?.active && '队列',
    operations.updates.preset?.active && '英雄配置',
    replies.active && '离开回复',
  ].filter(Boolean)
  const pending =
    actions.pending ||
    replies.pending ||
    Object.values(operations.pending).some(Boolean)
  const connected = !!operations.account
  const armed = connected && enabled.length > 0
  return (
    <div role="status" aria-label="方案与授权" className="automation-status">
      <span>{error ? '偏好未保存' : isSaved ? '偏好已保存' : '默认偏好'}</span>
      <span data-active={armed}>
        {!connected
          ? '未连接大厅'
          : pending
            ? '正在核对授权'
            : armed
              ? '已启用 · ' + enabled.join('、')
              : '本次未授权'}
      </span>
      <span>
        {practice
          ? '演练仅在本机运行'
          : !connected
            ? '仅可编辑方案'
            : pending
              ? '请等待确认'
              : armed
                ? '满足条件后执行'
                : '不会自动操作大厅'}
      </span>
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
  const { settings, save, error, operations } = automation
  const [tab, setTab] = useState<keyof typeof tabs>('live')
  const [hero, setHero] = useState(103)
  const active = automation.actions.plan
  const visibleTab = active && tab === 'draft' ? 'live' : tab
  const locked = !!active || automation.actions.pending
  const count = Object.values(settings.reminders).filter(Boolean).length
  return (
    <div className="wide automation">
      <div className="line automation-heading">
        <h1>自动化</h1>
        {(tab === 'reminders' || tab === 'practice') && (
          <label className="profile-label">
            当前方案
            <select
              disabled={locked}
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
        )}
        <AuthorizationStatus
          automation={automation}
          practice={tab === 'practice'}
        />
      </div>
      <nav className="review-tabs" aria-label="自动化设置">
        {(Object.keys(tabs) as Array<keyof typeof tabs>).map((key) => (
          <button
            key={key}
            disabled={locked && (key === 'practice' || key === 'draft')}
            aria-pressed={visibleTab === key}
            onClick={() => setTab(key)}
          >
            {tabs[key]}
          </button>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {tab === 'live' || tab === 'draft' ? (
        <LobbyActions
          key={draftMode(settings.profile) + '-' + connected + '-' + !!active}
          automation={automation}
          connected={connected}
          connect={connect}
          editing={tab === 'draft'}
          edit={() => setTab('draft')}
        />
      ) : tab === 'presets' ? (
        <>
          <ApplyPresets settings={settings} operations={operations} />
          <fieldset
            className="preset-area"
            disabled={
              operations.updates.preset?.active || operations.pending.preset
            }
          >
            <HeroPresets settings={settings} save={save} initialHero={hero} />
          </fieldset>
        </>
      ) : tab === 'practice' ? (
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
          <PresetSummary
            settings={settings}
            hero={hero}
            setHero={setHero}
            edit={() => setTab('presets')}
          />
        </div>
      )}
      {visibleTab === 'live' && <QueueSettingsPanel operations={operations} />}
      <footer>
        {tab === 'presets'
          ? '预设保存在本机，各账号共用。确认后仅对本人锁定的英雄应用，专页空间不足时不会覆盖个人符文页。'
          : '本机方案各账号共用。大厅操作需单独启用，断开即停。请在场确认客户端状态。'}
      </footer>
    </div>
  )
}
