import { useState } from 'react'

import {
  draftMode,
  draftModes,
  liveSelection,
  type LiveOptions,
} from './automation.ts'
import { Switch } from './AutomationControls.tsx'
import { heroes } from './champions.ts'
import {
  banStrategies,
  DelayControl,
  DraftEditor,
  lockStrategies,
} from './DraftEditor.tsx'
import type { useAutomation } from './useAutomation.ts'

const operations = [
  ['accept', '自动接受对局', '提交前复核匹配状态，接受和回房不限制模式。'],
  ['pick', '自动选择英雄', '按实际分路或默认设置选用首个可用英雄。'],
  ['ban', '自动禁用英雄', '本人禁用回合，跳过队友预选和不可用英雄。'],
  ['playAgain', '自动返回房间', '进入结算页约 3 秒后返回，不会再次排队。'],
] as const

function names(ids: number[]) {
  return ids.map((id) => heroes[id] ?? String(id)).join(' → ') || '手动'
}

export function LobbyActions({
  automation,
  connected,
  connect,
  editing,
  edit,
}: {
  automation: ReturnType<typeof useAutomation>
  connected: boolean
  connect: () => void
  editing: boolean
  edit: () => void
}) {
  const { settings, save, actions } = automation
  const { plan, pending } = actions
  const [flags, setFlags] = useState<LiveOptions>({
    accept: false,
    pick: false,
    ban: false,
    playAgain: false,
    delay: settings.delay,
  })
  const mode = draftMode(settings.profile)
  const current = plan
    ? {
        accept: plan.accept,
        playAgain: plan.playAgain,
        pick: Boolean(
          plan.bench ||
          plan.pick.length ||
          Object.values(plan.lanes ?? {}).some((pool) => pool.pick.length),
        ),
        ban: Boolean(
          plan.ban.length ||
          Object.values(plan.lanes ?? {}).some((pool) => pool.ban.length),
        ),
        delay: plan.delay,
      }
    : flags
  const { request, error, rows } = liveSelection(settings, current)
  function toggle(key: Exclude<keyof LiveOptions, 'delay'>) {
    setFlags({ ...flags, [key]: !flags[key] })
  }
  const hasDraft = mode !== 'aram'
  const enabled = operations
    .filter(([key]) => current[key])
    .map(([key, label]) => (!hasDraft && key === 'pick' ? '自动换席' : label))
  const canStart = enabled.length > 0 && !error && connected && !pending

  return (
    <div className="live-actions">
      <fieldset disabled={pending}>
        {editing && !plan ? (
          <DraftEditor
            settings={settings}
            save={save}
            flags={flags}
            toggle={toggle}
          />
        ) : (
          <div className="auto-grid">
            <section>
              <div className="line">
                <h2>{plan ? '正在执行的方案' : '本次连接'}</h2>
                <small>{draftModes[mode]}</small>
              </div>
              {operations.map(([key, name, help]) => {
                if (!hasDraft && key === 'ban') return null
                const swapping = !hasDraft && key === 'pick'
                const title = swapping ? '自动换席' : name
                const description = swapping
                  ? '按备选席优先级换人，每局最多一次。'
                  : help
                return (
                  <div className="line rule" key={key}>
                    <div>
                      <b>{title}</b>
                      <small>{description}</small>
                    </div>
                    {plan ? (
                      <strong>{current[key] ? '已开启' : '已关闭'}</strong>
                    ) : (
                      <Switch
                        label={title}
                        checked={current[key]}
                        change={() => toggle(key)}
                      />
                    )}
                  </div>
                )
              })}
              {current.accept &&
                (plan ? (
                  <p>接受延迟 {current.delay} 秒</p>
                ) : (
                  <DelayControl
                    label="接受延迟"
                    value={flags.delay}
                    change={(delay) => setFlags({ ...flags, delay })}
                  />
                ))}
            </section>
            <section>
              <div className="line">
                <h2>选禁优先级</h2>
                {!plan && <button onClick={edit}>编辑选禁</button>}
              </div>
              {hasDraft ? (
                <div className="draft-summary">
                  {current.pick && (
                    <p>
                      选择 · {lockStrategies[request.lockMode]}
                      {request.lockMode === 'delay'
                        ? ' ' + request.lockDelay + ' 秒'
                        : ''}
                      {request.preselect ? ' · 提前预选' : ''}
                      {request.ignoreAllyIntent ? ' · 忽略队友预选' : ''}
                    </p>
                  )}
                  {current.ban && (
                    <p>
                      禁用 · {banStrategies[request.banLockMode ?? 'instant']}
                      {request.banLockMode !== 'hover' && request.banDelay > 0
                        ? ' · 延迟 ' + request.banDelay + ' 秒'
                        : ''}
                    </p>
                  )}
                  {current.pick || current.ban ? (
                    rows.map((row) => (
                      <div className="draft-summary-row" key={row.name}>
                        <b>{row.name}</b>
                        <div>
                          {current.pick && <div>选用　{names(row.pick)}</div>}
                          {current.ban && <div>禁用　{names(row.ban)}</div>}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p>打开自动选择或禁用后，可核对各分路的实际候选顺序。</p>
                  )}
                  <small>
                    {plan
                      ? '如需修改，先停止大厅操作。'
                      : mode === 'custom'
                        ? '仅在已确认的自定义选禁回合生效，不自动配置符文和技能。'
                        : '选禁仅在当前模式匹配时生效。没有可用候选时，请手动操作。'}
                  </small>
                </div>
              ) : (
                <div className="draft-summary">
                  <p>
                    备选席　
                    {names(
                      request.bench?.champions ??
                        settings.choices.aram?.pick ??
                        [],
                    )}
                  </p>
                  {request.bench && (
                    <p>
                      等待 {request.bench.delaySeconds} 秒 ·{' '}
                      {request.bench.upgrade
                        ? '可换到更高优先级'
                        : '保留已命中的英雄'}
                    </p>
                  )}
                  <small>检测到手动换人或交换请求时，本局停止换席。</small>
                </div>
              )}
              {plan && (
                <div className="execution-status" role="status">
                  {actions.message}
                </div>
              )}
            </section>
          </div>
        )}
      </fieldset>
      <div className="draft-launch line">
        <div>
          {error ? (
            <b role="alert">{error}</b>
          ) : (
            <b>{enabled.length ? enabled.join(' · ') : '未勾选大厅操作'}</b>
          )}
          <small>
            {plan
              ? '停止后，已提交的操作无法撤销。'
              : '启用后会直接操作大厅，提交后无法撤销。自动化可能存在账号风险，请核对大区规则并留在电脑前。'}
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
            onClick={() => actions.start(request)}
          >
            启用本次大厅操作
          </button>
        )}
      </div>
    </div>
  )
}
