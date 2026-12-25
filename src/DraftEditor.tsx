import { useRef, useState } from 'react'

import {
  draftMode,
  draftModes,
  laneKeys,
  lanes,
  laneProfile,
  strategyFor,
  type DraftMode,
  type DraftStrategy,
  type Lane,
  type LiveOptions,
  type Profile,
  type Settings,
} from './automation.ts'
import { Switch } from './AutomationControls.tsx'
import { heroes } from './champions.ts'
import { Portrait } from './MatchIcons.tsx'

type Kind = 'pick' | 'ban'
type Row = { key: Profile; role: Lane | 'default'; name: string }
type Props = {
  settings: Settings
  save: (next: Settings) => void
  flags: LiveOptions
  toggle: (key: Kind) => void
}
const rolePaths = {
  default: 'M4 4H20V20H4ZM9 9H15V15H9Z',
  top: 'M3 3H21L17 7H7V17L3 21ZM10 10H15V15H10Z',
  jungle: 'M2 6L8 10L6 2L12 8L14 16L19 2L18 12L22 8L17 18L12 22L8 17Z',
  middle: 'M3 3H14L10 7H7V10L3 14ZM3 21L21 3V9L9 21ZM21 14V21H14Z',
  bottom: 'M3 21L7 17H17V7L21 3V21ZM9 9H14V14H9Z',
  utility:
    'M7 4H17L12 10ZM2 7L9 10L7 14L1 9ZM22 7L15 10L17 14L23 9ZM12 11L16 20L12 22L8 20Z',
}
const modePaths: Record<DraftMode, string> = {
  'ranked-default': 'M12 2L20 5V13L12 22L4 13V5ZM12 8L9 12L12 16L15 12Z',
  normal: 'M3 3H21V21H3ZM5 5V17L17 5ZM19 7L7 19H19Z',
  aram: 'M2 12L12 2L22 12L12 22ZM6 12L12 18L18 12L12 6Z',
  arena:
    'M12 2L21 7V17L12 22L3 17V7ZM12 5L6 8V16L12 19L18 16V8ZM12 8L16 12L12 16L8 12Z',
  urf: 'M14 2H19L14 10H21L6 23L10 14H4Z',
  'one-for-all': 'M3 3H15V7H8V15H3ZM10 9H22V21H10ZM13 12V18H19V12Z',
  ultimate: 'M2 4L11 7V21L2 18ZM22 4L13 7V21L22 18Z',
  custom: 'M4 3H20V21H4ZM6 5V19H18V5ZM7 11H11V7H13V11H17V13H13V17H11V13H7Z',
  bot: 'M11 2H13V6H21V20H3V6H11ZM7 10V14H10V10ZM14 10V14H17V10Z',
}
function Glyph({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17">
      <path d={path} fillRule="evenodd" fill="currentColor" />
    </svg>
  )
}

function CandidateRow({
  row,
  kind,
  settings,
  save,
}: { row: Row; kind: Kind } & Pick<Props, 'settings' | 'save'>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const current = settings.choices[row.key] ?? { pick: [], ban: [] }
  const chosen = current[kind]
  const [order, setOrder] = useState<number[]>([])
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(false)
  const title =
    row.key === 'aram'
      ? '备选席优先级'
      : row.name + (kind === 'pick' ? '选用' : '禁用') + '优先级'
  const fallback =
    row.role !== 'default'
      ? settings.choices[draftMode(settings.profile)]?.[kind]
      : undefined
  const names = editing
    ? Object.keys(heroes)
        .map(Number)
        .filter(
          (id) =>
            heroes[id].includes(search.trim()) || String(id) === search.trim(),
        )
        .sort((left, right) =>
          heroes[left].localeCompare(heroes[right], 'zh-CN'),
        )
    : []
  function open() {
    setSearch('')
    setOrder(chosen)
    setEditing(true)
    dialog.current?.showModal()
  }
  function commit() {
    save({
      ...settings,
      choices: {
        ...settings.choices,
        [row.key]: { ...current, [kind]: order },
      },
    })
    dialog.current?.close()
  }
  return (
    <>
      <button
        type="button"
        className="draft-lane"
        aria-label={'编辑' + title}
        aria-haspopup="dialog"
        onClick={open}
      >
        <Glyph path={rolePaths[row.role]} />
        <span>{row.name}</span>
        <span className="draft-portraits">
          {chosen.length ? (
            chosen.map((id) => <Portrait id={id} key={id} />)
          ) : (
            <small>{fallback?.length ? '沿用默认' : '未选择'}</small>
          )}
        </span>
        {chosen.length > 0 && (
          <span className="draft-names">
            {chosen.map((id) => heroes[id]).join(' → ')}
          </span>
        )}
        <Glyph path="M4 16L16 4L20 8L8 20L3 21ZM17 3L19 1L23 5L21 7Z" />
      </button>
      <dialog
        className="draft-picker"
        ref={dialog}
        onClose={() => setEditing(false)}
        aria-label={title}
      >
        {editing && (
          <>
            <div className="line">
              <h2>{title}</h2>
              <small>{order.length} / 5</small>
            </div>
            <div className="draft-order">
              {order.length === 0 ? (
                <small>依次添加英雄，排在前面的英雄优先。</small>
              ) : (
                order.map((id, index) => (
                  <span key={id}>
                    <Portrait id={id} />
                    {heroes[id]}
                    {index > 0 && (
                      <button
                        aria-label={'前移' + heroes[id]}
                        onClick={() => {
                          const next = order.slice()
                          next.splice(index, 1)
                          next.splice(index - 1, 0, id)
                          setOrder(next)
                        }}
                      >
                        ←
                      </button>
                    )}
                    <button
                      aria-label={'移除' + heroes[id]}
                      onClick={() =>
                        setOrder(order.filter((value) => value !== id))
                      }
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>
            <input
              autoFocus
              type="search"
              placeholder="搜索英雄名称或编号"
              aria-label="搜索候选英雄"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="draft-options">
              {names.map((id) => (
                <button
                  key={id}
                  aria-label={heroes[id]}
                  aria-pressed={order.includes(id)}
                  disabled={!order.includes(id) && order.length === 5}
                  onClick={() =>
                    setOrder(
                      order.includes(id)
                        ? order.filter((value) => value !== id)
                        : [...order, id],
                    )
                  }
                >
                  <Portrait id={id} />
                  {heroes[id]}
                </button>
              ))}
              {!names.length && <small>没有匹配的英雄</small>}
            </div>
            <div className="line">
              <button onClick={() => setOrder([])}>清空</button>
              <button onClick={() => dialog.current?.close()}>取消</button>
              <button className="primary" onClick={commit}>
                保存优先级
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  )
}

export function DelayControl({
  label,
  value,
  change,
}: {
  label: string
  value: number
  change: (seconds: number) => void
}) {
  return (
    <label className="line draft-delay">
      {label}
      <select
        value={value}
        onChange={(event) => change(Number(event.target.value))}
      >
        {Array.from({ length: 11 }, (_, index) => (
          <option key={index} value={index}>
            {index} 秒
          </option>
        ))}
      </select>
    </label>
  )
}

export const lockStrategies = {
  hover: '仅亮出',
  delay: '亮出后延迟锁定',
  instant: '立即锁定',
}
export const banStrategies = {
  hover: '仅亮出',
  delay: '亮出后延迟禁用',
  instant: '直接禁用',
}
export function DraftEditor({ settings, save, flags, toggle }: Props) {
  const [kind, setKind] = useState<Kind>('pick')
  const mode = draftMode(settings.profile)
  const rows: Row[] = [{ key: mode, role: 'default', name: '默认' }]
  if (mode === 'ranked-default' || mode === 'normal') {
    for (const lane of laneKeys)
      rows.push({ key: laneProfile(mode, lane), role: lane, name: lanes[lane] })
  }
  const strategy = strategyFor(settings)
  function update(patch: Partial<DraftStrategy>) {
    save({
      ...settings,
      strategies: { ...settings.strategies, [mode]: { ...strategy, ...patch } },
    })
  }
  const isPick = kind === 'pick'
  const lock = isPick ? strategy.lockMode : (strategy.banLockMode ?? 'instant')
  const labels = isPick ? lockStrategies : banStrategies
  const title = isPick ? '锁定策略' : '禁用策略'
  return (
    <section className="draft-editor">
      <div className="draft-modes">
        <small>生效模式</small>
        {(Object.keys(draftModes) as DraftMode[]).map((key) => (
          <button
            key={key}
            aria-pressed={mode === key}
            onClick={() => {
              if (key !== mode) save({ ...settings, profile: key })
            }}
          >
            <Glyph path={modePaths[key]} />
            {draftModes[key]}
          </button>
        ))}
      </div>
      <div className="draft-config">
        {mode === 'aram' ? (
          <>
            <h2>大乱斗备选席</h2>
            <div className="line draft-rule">
              <div>
                <b>自动换席</b>
                <small>
                  仅在大乱斗和海克斯大乱斗的备选阶段生效，每局最多换一次。
                </small>
              </div>
              <Switch
                label="自动换席"
                checked={flags.pick}
                change={() => toggle('pick')}
              />
            </div>
            <div className="draft-rule">
              <b>意向英雄</b>
              <small>优先选择排在前面的可用英雄，最多 5 名。</small>
              <div className="draft-lanes">
                <CandidateRow
                  row={{ ...rows[0], name: '备选席' }}
                  kind="pick"
                  settings={settings}
                  save={save}
                />
              </div>
            </div>
            <div className="line draft-rule">
              <div>
                <b>换到更高优先级</b>
                <small>关闭时，当前英雄已在意向列表中就会保留。</small>
              </div>
              <Switch
                label="换到更高优先级"
                checked={!!strategy.benchUpgrade}
                change={() => update({ benchUpgrade: !strategy.benchUpgrade })}
              />
            </div>
            <DelayControl
              label="换席延迟"
              value={strategy.benchDelay ?? 3}
              change={(benchDelay) => update({ benchDelay })}
            />
            <small>
              候选离席后重新计时。检测到手动换人或交换请求时，本局停止换席。
            </small>
          </>
        ) : (
          <>
            <nav className="review-tabs" aria-label="选禁配置">
              <button aria-pressed={isPick} onClick={() => setKind('pick')}>
                英雄选择
              </button>
              <button aria-pressed={!isPick} onClick={() => setKind('ban')}>
                英雄禁用
              </button>
            </nav>
            <div className="line draft-rule">
              <div>
                <b>{isPick ? '启用选择' : '启用禁用'}</b>
                <small>
                  {mode === 'custom'
                    ? '仅在大厅与选人信息均确认自定义对局时生效。'
                    : mode === 'urf'
                      ? '仅在自选无限火力中生效。'
                      : mode === 'arena'
                        ? '仅在标准选禁回合生效。'
                        : '启用本次大厅操作后，仅在该模式生效。'}
                </small>
              </div>
              <Switch
                label={isPick ? '自动选择英雄' : '自动禁用英雄'}
                checked={flags[kind]}
                change={() => toggle(kind)}
              />
            </div>
            <div className="draft-rule">
              <b>{isPick ? '意向英雄' : '禁用英雄'}</b>
              <small>
                按顺序使用首个可用英雄。
                {rows.length > 1
                  ? '分路留空时沿用默认列表。'
                  : '没有可用候选时请手动操作。'}
              </small>
              <div className="draft-lanes">
                {rows.map((row) => (
                  <CandidateRow
                    key={row.key + kind}
                    row={row}
                    kind={kind}
                    settings={settings}
                    save={save}
                  />
                ))}
              </div>
            </div>
            {isPick ? (
              <>
                <div className="line draft-rule">
                  <div>
                    <b>提前预选</b>
                    <small>在大厅允许预选时亮出意向英雄。</small>
                  </div>
                  <Switch
                    label="提前预选"
                    checked={strategy.preselect}
                    change={() => update({ preselect: !strategy.preselect })}
                  />
                </div>
                <div className="line draft-rule">
                  <div>
                    <b>忽略队友预选</b>
                    <small>仅影响选用。禁用时始终避开队友预选。</small>
                  </div>
                  <Switch
                    label="忽略队友预选"
                    checked={strategy.ignoreAllyIntent}
                    change={() =>
                      update({ ignoreAllyIntent: !strategy.ignoreAllyIntent })
                    }
                  />
                </div>
              </>
            ) : null}
            <div className="line draft-rule draft-lock">
              <div>
                <b>{title}</b>
                <small>
                  {isPick
                    ? '手动改选时交由你操作。'
                    : '始终避开队友预选。直接禁用可设置提交前等待时间。'}
                </small>
              </div>
              <div role="radiogroup" aria-label={title}>
                {(Object.keys(labels) as DraftStrategy['lockMode'][]).map(
                  (key) => (
                    <label key={key}>
                      <input
                        type="radio"
                        name={kind + '-lock'}
                        value={key}
                        checked={lock === key}
                        onChange={() =>
                          update(
                            isPick ? { lockMode: key } : { banLockMode: key },
                          )
                        }
                      />
                      {labels[key]}
                    </label>
                  ),
                )}
              </div>
            </div>
            {isPick && lock === 'delay' && (
              <DelayControl
                label="锁定延迟"
                value={strategy.lockDelay}
                change={(lockDelay) => update({ lockDelay })}
              />
            )}
            {!isPick && lock !== 'hover' && (
              <DelayControl
                label="禁用延迟"
                value={strategy.banDelay}
                change={(banDelay) => update({ banDelay })}
              />
            )}
          </>
        )}
      </div>
    </section>
  )
}
