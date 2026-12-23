import { candidates } from './automation.ts'
import { heroes } from './champions.ts'
import type { useAutomation } from './useAutomation.ts'

type Options = Pick<ReturnType<typeof useAutomation>, 'settings' | 'save'>

export function Switch({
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

export function ChampionSelect({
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

export function Priority({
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
