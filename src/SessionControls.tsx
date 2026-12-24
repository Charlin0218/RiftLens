import { useEffect, useState } from 'react'

import type { OperationNotice } from '../desktop/session-operations.cts'
import type { QueueSettings } from '../desktop/queue-flow.cts'
import type { Settings } from './automation.ts'
import { Switch } from './AutomationControls.tsx'
import { buildPresetPlan, operationText } from './presetPlan.ts'
import type { Operations } from './useOperations.ts'
import './session-controls.css'

const queues = [
  [420, '单双排'],
  [440, '灵活排位'],
  [450, '极地大乱斗'],
  [430, '普通匹配'],
  [400, '征召模式'],
  [490, '快速匹配'],
  [480, '快速模式'],
  [1700, '斗魂竞技场'],
  [1750, '斗魂竞技场 · 三人'],
  [1900, '无限火力'],
  [1020, '克隆模式'],
  [1400, '终极魔典'],
  [870, '人机 · 入门'],
  [880, '人机 · 新手'],
  [890, '人机 · 一般'],
] as const

function Status({ notice }: { notice: OperationNotice }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (notice.deadline == null) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [notice.deadline])
  return <span>{operationText(notice, now)}</span>
}

export function OperationNotices({ operations }: { operations: Operations }) {
  return (
    <>
      {' '}
      {(['queue', 'preset'] as const).map((kind) => {
        const notice = operations.updates[kind]
        if (!notice) return null
        const label = kind === 'preset' ? '英雄配置' : '匹配与重连'
        return (
          <div
            key={kind}
            className={
              'notice operation-summary' + (notice.active ? ' live-notice' : '')
            }
            role="status"
          >
            <b>{label}</b>
            <Status notice={notice} />
            {notice.active ? (
              <button
                className="danger"
                disabled={operations.pending[kind]}
                onClick={() => operations.stop(kind)}
              >
                停止{label}
              </button>
            ) : (
              <button
                aria-label={'关闭' + label + '提示'}
                onClick={() => operations.dismiss(kind)}
              >
                ×
              </button>
            )}
          </div>
        )
      })}
    </>
  )
}
function Flag({
  label,
  checked,
  update,
}: {
  label: string
  checked: boolean
  update: (value: boolean) => void
}) {
  return (
    <div className="operation-flag">
      <span>{label}</span>
      <Switch label={label} checked={checked} change={() => update(!checked)} />
    </div>
  )
}
export function ApplyPresets({
  operations,
  settings,
}: {
  operations: Operations
  settings: Settings
}) {
  const [runes, setRunes] = useState(false)
  const [spells, setSpells] = useState(false)
  const plan = buildPresetPlan(
    settings,
    operations.account ?? '',
    runes,
    spells,
  )
  const running = operations.updates.preset?.active
  if (running)
    return (
      <div className="operation-panel">
        <b>已授权本次选人</b>
        <small>如需编辑预设，先停止英雄配置。</small>
      </div>
    )
  const description = !operations.account
    ? '连接大厅后可单独授权符文与技能。'
    : !runes && !spells
      ? '仅用已保存的预设，按实际英雄和分路匹配。'
      : !plan
        ? runes
          ? '请先保存完整的 9 槽符文页。'
          : '请先保存两个不同的召唤师技能。'
        : plan.entries.length + ' 条已保存预设参与匹配。双开时两项均须可用。'
  return (
    <fieldset className="operation-panel" disabled={operations.pending.preset}>
      <div className="operation-info">
        <b>锁定英雄后应用</b>
        <small>{description}</small>
      </div>
      <Flag label="自动符文" checked={runes} update={setRunes} />
      <Flag label="自动技能" checked={spells} update={setSpells} />
      <button
        className="primary"
        disabled={!plan || !operations.account}
        onClick={() => plan && void operations.submit({ kind: 'preset', plan })}
      >
        授权本次选人
      </button>
    </fieldset>
  )
}

export function QueueSettingsPanel({ operations }: { operations: Operations }) {
  const [start, setStart] = useState(false)
  const [reconnect, setReconnect] = useState(false)
  const [leader, setLeader] = useState(false)
  const [queue, setQueue] = useState(420)
  const [party, setParty] = useState(false)
  const [minimum, setMinimum] = useState(2)
  const [wait, setWait] = useState(true)
  const [delay, setDelay] = useState(5)
  const [requeue, setRequeue] =
    useState<NonNullable<QueueSettings['requeue']>>('never')
  const [timeout, setTimeoutSeconds] = useState(120)
  const active = operations.updates.queue?.active
  const enabled = operations.account && (start ? leader : reconnect)
  function authorize() {
    if (!operations.account || !enabled) return
    const plan: QueueSettings = {
      account: operations.account,
      reconnect,
      start,
    }
    if (start)
      Object.assign(plan, {
        leaderConfirmed: leader,
        queueId: queue,
        mode: party ? 'party' : 'solo',
        minimumMembers: party ? minimum : 1,
        waitForInvitees: wait,
        delaySeconds: delay,
        requeue,
        ...(requeue === 'fixed-duration' ? { timeoutSeconds: timeout } : {}),
      })
    void operations.submit({ kind: 'queue', plan })
  }
  if (active)
    return (
      <div className="operation-panel">
        <b>匹配与重连已授权</b>
        <small>手动接管会停止后续操作，已发出的请求无法撤回。</small>
        <button
          className="danger"
          disabled={operations.pending.queue}
          onClick={() => operations.stop('queue')}
        >
          手动接管
        </button>
      </div>
    )
  return (
    <fieldset
      className="operation-panel queue-panel"
      disabled={operations.pending.queue}
    >
      <div className="operation-info">
        <b>匹配与重连</b>
        <small>
          {operations.account
            ? '仅限当前房间。断线持续 10 秒后尝试重连一次。'
            : '连接大厅后可授权房主开排或断局重连。'}
        </small>
      </div>
      <Flag label="自动开排" checked={start} update={setStart} />
      <Flag label="断局重连" checked={reconnect} update={setReconnect} />
      <button className="primary" disabled={!enabled} onClick={authorize}>
        授权本次流程
      </button>
      {start && (
        <div className="queue-options">
          <label>
            当前队列
            <select
              value={queue}
              onChange={(event) => setQueue(Number(event.target.value))}
            >
              {queues.map(([id, name]) => (
                <option key={id} value={id}>
                  {name} · {id}
                </option>
              ))}
            </select>
          </label>
          <label>
            房间类型
            <select
              value={party ? 'party' : 'solo'}
              onChange={(event) => setParty(event.target.value === 'party')}
            >
              <option value="solo">单人</option>
              <option value="party">组队</option>
            </select>
          </label>
          {party && (
            <label>
              最低人数
              <select
                value={minimum}
                onChange={(event) => setMinimum(Number(event.target.value))}
              >
                {[2, 3, 4, 5].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            开排延迟
            <select
              value={delay}
              onChange={(event) => setDelay(Number(event.target.value))}
            >
              {[0, 3, 5, 10, 15, 30, 60].map((value) => (
                <option key={value} value={value}>
                  {value} 秒
                </option>
              ))}
            </select>
          </label>
          <label>
            等待超时
            <select
              value={requeue}
              onChange={(event) =>
                setRequeue(event.target.value as typeof requeue)
              }
            >
              <option value="never">继续等待</option>
              <option value="fixed-duration">按固定时长提醒</option>
              <option value="estimated-duration">按预计时长提醒</option>
            </select>
          </label>
          {requeue === 'fixed-duration' && (
            <label>
              超时时长
              <select
                value={timeout}
                onChange={(event) =>
                  setTimeoutSeconds(Number(event.target.value))
                }
              >
                {[60, 90, 120, 180, 300, 600].map((value) => (
                  <option key={value} value={value}>
                    {value} 秒
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="queue-confirm">
            <label>
              <input
                type="checkbox"
                checked={wait}
                onChange={(event) => setWait(event.target.checked)}
              />
              等待受邀玩家
            </label>
            <label>
              <input
                type="checkbox"
                checked={leader}
                onChange={(event) => setLeader(event.target.checked)}
              />
              我是当前房主
            </label>
            {requeue !== 'never' && (
              <small>到时提醒，保留当前匹配。请在大厅手动取消或重排。</small>
            )}
          </div>
        </div>
      )}
    </fieldset>
  )
}
