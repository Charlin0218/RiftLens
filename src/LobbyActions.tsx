import { useState } from 'react'

import { candidates, profiles } from './automation.ts'
import { Priority, Switch } from './AutomationControls.tsx'
import { heroes } from './champions.ts'
import type { useAutomation } from './useAutomation.ts'

const operations = [
  ['accept', '自动接受对局', '适用于当前匹配，已接受或拒绝时不再提交。'],
  ['ban', '自动禁用英雄', '本人禁用回合，跳过队友预选和不可用英雄。'],
  ['pick', '自动选择英雄', '本人选用回合，按顺序直接锁定可用英雄。'],
  ['playAgain', '自动返回房间', '进入结算页约 3 秒后返回，不会再次排队。'],
] as const

function names(ids: number[]) {
  return ids.map((id) => heroes[id] ?? String(id)).join(' → ') || '关闭'
}

export function LobbyActions({
  automation,
  connected,
  connect,
}: {
  automation: ReturnType<typeof useAutomation>
  connected: boolean
  connect: () => void
}) {
  const { settings, save, actions } = automation
  const { plan, pending } = actions
  const [flags, setFlags] = useState({
    accept: false,
    pick: false,
    ban: false,
    playAgain: false,
  })
  const [delay, setDelay] = useState(settings.delay)
  const pool = candidates(settings)
  const pick = flags.pick ? pool.pick : []
  const ban = flags.ban ? pool.ban : []
  const hasDraft = settings.profile !== 'aram'
  const conflict = pick.find((id) => ban.includes(id))
  const error = conflict
    ? '选用和禁用中都有' + heroes[conflict] + '，请移除其中一个。'
    : flags.pick && !pick.length
      ? '请添加至少一名选用英雄。'
      : flags.ban && !ban.length
        ? '请添加至少一名禁用英雄。'
        : ''
  const canStart =
    Object.values(flags).some(Boolean) && !error && connected && !pending
  const current = plan ?? {
    pick,
    ban,
    delay,
    profile: settings.profile,
    accept: flags.accept,
    playAgain: flags.playAgain,
  }
  return (
    <div className="auto-grid live-actions">
      <section>
        <div className="line">
          <h2>{plan ? '正在执行的方案' : '本次连接'}</h2>
          <small>{profiles[current.profile]}</small>
        </div>
        {operations.map(([key, title, description]) => {
          if (!hasDraft && (key === 'pick' || key === 'ban')) return null
          const checked =
            key === 'pick' || key === 'ban'
              ? current[key].length > 0
              : current[key]
          return (
            <div className="line rule" key={key}>
              <div>
                <b>{title}</b>
                <small>{description}</small>
              </div>
              {plan ? (
                <strong>{checked ? '已开启' : '已关闭'}</strong>
              ) : (
                <Switch
                  label={title}
                  checked={flags[key]}
                  change={() => setFlags({ ...flags, [key]: !flags[key] })}
                />
              )}
            </div>
          )
        })}
        {current.accept && (
          <label className="line delay">
            接受延迟
            <select
              disabled={!!plan || pending}
              value={current.delay}
              onChange={(event) => setDelay(Number(event.target.value))}
            >
              {Array.from({ length: 11 }, (_, index) => (
                <option key={index} value={index}>
                  {index} 秒
                </option>
              ))}
            </select>
          </label>
        )}
        {plan && (
          <div className="execution-status" role="status">
            {actions.message}
          </div>
        )}
      </section>
      <section>
        <h2>{hasDraft ? '选禁优先级' : '极地大乱斗'}</h2>
        {hasDraft ? (
          plan ? (
            <div className="live-summary">
              <p>选用　{names(plan.pick)}</p>
              <p>禁用　{names(plan.ban)}</p>
              <small>如需修改，先停止大厅操作。</small>
            </div>
          ) : (
            <>
              <small>
                与演练共用候选顺序。仅在队列和分路匹配时选禁，排位默认适用所有分路。候选用尽时请手动操作。
              </small>
              <Priority kind="pick" settings={settings} save={save} />
              <Priority kind="ban" settings={settings} save={save} />
            </>
          )
        ) : (
          <p>随机英雄模式不执行常规选禁。</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="live-risk">
          <b>会直接操作已登录的大厅</b>
          <small>
            已提交的操作无法通过停止按钮撤销。请留在电脑前并确认所在大区的规则，使用自动化可能存在账号风险。
          </small>
        </div>
        {!connected ? (
          <button onClick={connect}>前往连接</button>
        ) : plan ? (
          <button disabled={pending} className="danger" onClick={actions.stop}>
            停止本次方案
          </button>
        ) : (
          <button
            className="primary"
            disabled={!canStart}
            onClick={() => actions.start(current)}
          >
            启用本次大厅操作
          </button>
        )}
      </section>
    </div>
  )
}
