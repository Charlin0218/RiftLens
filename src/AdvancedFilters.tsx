import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { heroes } from './champions.ts'
import {
  fields,
  filtersKey,
  initialRule,
  maxNameLength,
  maxPresets,
  operations,
  parsePresets,
  presetName,
  positions,
  savePresets,
  type Preset,
} from './filterPresets.ts'
import {
  matchesFilter,
  parseFilter,
  type HistoryFilter,
  type HistoryRule,
} from './historyFilters.ts'
import { mode } from './matches.ts'
import type { Match } from './review.ts'
import './advanced-filters.css'

type Props = {
  matches: Match[]
  filter: HistoryFilter
  apply: (filter: HistoryFilter) => void
}

function presetLabel(item: Preset, index: number, presets: Preset[]) {
  const visible = (name: string) =>
    name.replace(/\s{2,}/gu, (spaces) => '·'.repeat(spaces.length))
  const label = visible(item.name)
  if (!presets.some((other) => other !== item && visible(other.name) === label))
    return label
  const [first] = item.filter.rules
  const summary = first
    ? fields[first.field] + operations[first.op] + first.value
    : '不限'
  return index + 1 + ' · ' + label + '（' + summary + '）'
}

function choices(
  field: HistoryRule['field'],
  matches: Match[],
  value: number | string,
) {
  if (field === 'position') return Object.entries(positions)
  if (field === 'win')
    return [
      ['1', '胜利'],
      ['0', '失败'],
    ]
  if (field === 'champion' || field === 'queue') {
    const isHero = field === 'champion'
    const ids = new Set(
      matches.flatMap((row) => {
        const id = isHero ? row.championId : row.queueId
        return id == null ? [] : [id]
      }),
    )
    ids.add(Number(value))
    return Array.from(ids, (id) => [
      String(id),
      isHero
        ? (heroes[id] ?? '英雄 #' + id)
        : mode({ queueId: id }) + ' · ' + id,
    ])
  }
}

function localPresets() {
  try {
    return {
      presets: parsePresets(localStorage.getItem(filtersKey)),
      error: '',
    }
  } catch (error) {
    console.warn(
      '读取战绩筛选预设失败',
      error instanceof Error ? error.name : '未知错误',
    )
    return {
      presets: [],
      error: '预设无法读取，原数据已保留。本次仍可临时筛选。',
    }
  }
}

function FilterDialog({
  matches,
  filter,
  apply,
  close,
}: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(filter)
  const [{ presets, error }, update] = useState(localPresets)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [selectedName, selectPreset] = useState('')
  const current = presets.find((item) => item.name === selectedName)
  const duplicate = presets.some(
    (item) => presetName(item.name) === presetName(name),
  )
  const valid = parseFilter(draft)
  const count = valid
    ? matches.filter((match) => matchesFilter(match, valid)).length
    : 0
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  function ruleFor(field: HistoryRule['field']) {
    return initialRule(
      field,
      matches[0]?.championId ?? 103,
      matches[0]?.queueId ?? 420,
    )
  }
  function edit(index: number, change: Partial<HistoryRule>) {
    setDraft({
      ...draft,
      rules: draft.rules.map((row, position) =>
        position === index ? { ...row, ...change } : row,
      ),
    })
  }
  function store(next: Preset[], note: string) {
    try {
      update({ presets: savePresets(localStorage, presets, next), error: '' })
      setMessage(note)
      setDeleting(false)
      selectPreset('')
      setName('')
    } catch (reason) {
      console.warn(
        '保存筛选预设失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setMessage(
        reason instanceof RangeError
          ? reason.message
          : '无法写入本机，请检查存储空间。',
      )
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="filter-dialog"
      aria-labelledby="filter-title"
      onClose={close}
    >
      <div className="filter-heading">
        <div>
          <h2 id="filter-title">高级筛选</h2>
          <small>在当前页基础筛选的 {matches.length} 局中查找</small>
        </div>
        <button aria-label="关闭高级筛选" onClick={close}>
          ×
        </button>
      </div>
      <div className="filter-body">
        <div className="rule-toolbar">
          <select
            aria-label="组合方式"
            value={draft.combine}
            onChange={(event) =>
              setDraft({
                ...draft,
                combine: event.target.value === 'all' ? 'all' : 'any',
              })
            }
          >
            <option value="all">符合全部条件</option>
            <option value="any">符合任一条件</option>
          </select>
          <button
            disabled={draft.rules.length >= 8}
            onClick={() =>
              setDraft({
                ...draft,
                rules: [...draft.rules, ruleFor('position')],
              })
            }
          >
            ＋ 添加条件
          </button>
        </div>
        {!draft.rules.length && (
          <button
            className="empty-filter"
            onClick={() =>
              setDraft({
                ...draft,
                rules: [ruleFor('position'), ruleFor('participation')],
              })
            }
          >
            试试「中路」和「参团率至少 50%」
          </button>
        )}
        {draft.rules.map((rule, index) => {
          const options = choices(rule.field, matches, rule.value)
          const prefix = '条件 ' + (index + 1)
          return (
            <div className="advanced-rule" key={index}>
              <b>{index + 1}</b>
              <select
                aria-label={prefix + ' 指标'}
                value={rule.field}
                onChange={(event) =>
                  edit(
                    index,
                    ruleFor(event.target.value as HistoryRule['field']),
                  )
                }
              >
                {Object.entries(fields).map(([field, label]) => (
                  <option key={field} value={field}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label={prefix + ' 比较'}
                value={rule.op}
                onChange={(event) =>
                  edit(index, { op: event.target.value as HistoryRule['op'] })
                }
              >
                {Object.entries(operations)
                  .filter(([op]) => !options || op === 'eq' || op === 'ne')
                  .map(([op, label]) => (
                    <option key={op} value={op}>
                      {label}
                    </option>
                  ))}
              </select>
              {options ? (
                <select
                  aria-label={prefix + ' 取值'}
                  value={rule.value}
                  onChange={(event) =>
                    edit(index, {
                      value:
                        rule.field === 'position'
                          ? event.target.value
                          : Number(event.target.value),
                    })
                  }
                >
                  {options.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min="0"
                  max={rule.field === 'participation' ? 100 : undefined}
                  step={
                    ['kda', 'duration', 'participation'].includes(rule.field)
                      ? 'any'
                      : 1
                  }
                  aria-label={prefix + ' 取值'}
                  value={rule.value}
                  onChange={(event) =>
                    edit(index, {
                      value:
                        event.target.value === ''
                          ? ''
                          : event.target.valueAsNumber,
                    })
                  }
                />
              )}
              <button
                aria-label={'移除' + prefix}
                onClick={() =>
                  setDraft({
                    ...draft,
                    rules: draft.rules.filter(
                      (_, position) => position !== index,
                    ),
                  })
                }
              >
                ×
              </button>
            </div>
          )
        })}
        <small>缺失值不参与比较。查找零死亡对局时，请选「死亡等于 0」。</small>
        <div className="filter-save">
          <b>本机预设</b>
          <select
            aria-label="选择筛选预设"
            value={current?.name ?? ''}
            onChange={(event) => {
              const selected = presets.find(
                (item) => item.name === event.target.value,
              )
              if (selected) setDraft(selected.filter)
              selectPreset(selected?.name ?? '')
              setName(selected?.name ?? '')
              setMessage('')
              setDeleting(false)
            }}
          >
            <option value="">选择已保存的条件</option>
            {presets.map((item, index) => (
              <option key={item.name} value={item.name}>
                {presetLabel(item, index, presets)}
              </option>
            ))}
          </select>
          {current && (
            <button
              className="danger"
              onClick={() =>
                deleting
                  ? store(
                      presets.filter((item) => item !== current),
                      '预设已删除。',
                    )
                  : setDeleting(true)
              }
            >
              {deleting ? '确认删除' : '删除预设'}
            </button>
          )}
        </div>
        <div className="filter-save-row">
          <input
            placeholder="为这组条件命名"
            aria-label="筛选预设名称"
            maxLength={maxNameLength}
            value={name}
            onChange={(event) => {
              selectPreset('')
              setName(event.target.value)
              setMessage('')
              setDeleting(false)
            }}
          />
          <button
            disabled={
              !valid?.rules.length ||
              !name.trim() ||
              duplicate ||
              !!error ||
              presets.length >= maxPresets
            }
            onClick={() =>
              valid &&
              store(
                [...presets, { name: presetName(name), filter: valid }],
                '已保存到本机。',
              )
            }
          >
            保存为预设
          </button>
        </div>
        <small role="status">
          {error ||
            message ||
            (presets.length >= maxPresets
              ? '预设已满，请先删除不再使用的预设。'
              : duplicate
                ? '已存在同名预设，如需另存请更换名称。'
                : '只保存条件，可在其他玩家页面复用。')}
        </small>
      </div>
      <div className="filter-confirm">
        <button onClick={() => setDraft({ combine: 'all', rules: [] })}>
          清空条件
        </button>
        <span>{valid ? '匹配 ' + count + ' 局' : '请检查输入的数值'}</span>
        <button
          className="primary"
          disabled={!valid}
          onClick={() => {
            if (valid) {
              apply(valid)
              close()
            }
          }}
        >
          应用筛选
        </button>
      </div>
    </dialog>,
    document.body,
  )
}

export function AdvancedFilters(props: Props) {
  const [open, setOpen] = useState(false)
  const active = props.filter.rules.length
  return (
    <>
      <button
        className="open-filters"
        aria-haspopup="dialog"
        aria-pressed={!!active}
        onClick={() => setOpen(true)}
      >
        高级筛选{active ? ' · ' + active : ''}
      </button>
      {open && <FilterDialog {...props} close={() => setOpen(false)} />}
    </>
  )
}
