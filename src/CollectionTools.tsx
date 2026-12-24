import { useState } from 'react'

import { heroes } from './champions.ts'
import { Portrait } from './MatchIcons.tsx'
import { RewardTools } from './RewardTools.tsx'
import { toolText, type ToolAccess } from './toolQueries.ts'
import { useToolAction, useToolRead } from './useTools.ts'

export function BackgroundTools({ access }: { access: ToolAccess }) {
  const { result, reload } = useToolRead(() =>
    access.bridge.backgrounds(access.account),
  )
  const { submit, pending, notice } = useToolAction(access, reload)
  const [search, setSearch] = useState('')
  const [selected, select] = useState<number>()
  const skins = result?.state === 'ready' ? result.skins : []
  const current = result?.state === 'ready' ? result.current : null
  const visible = skins.filter((skin) =>
    (skin.name + ' ' + (heroes[skin.championId] ?? ''))
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  const chosen = visible.find((skin) => skin.skinId === selected)
  return (
    <>
      <div className="tool-line">
        <h2>生涯背景</h2>
        <small>已拥有的背景候选 · {skins.length}</small>
        <button
          className="tool-push"
          disabled={!result || pending}
          onClick={reload}
        >
          刷新库存
        </button>
      </div>
      {result?.state !== 'ready' ? (
        <p role="status">{toolText(result?.state ?? 'loading')}</p>
      ) : (
        <>
          <div className="tool-line tool-filter">
            <input
              type="search"
              aria-label="搜索背景"
              placeholder="搜索英雄或皮肤"
              value={search}
              disabled={pending}
              onChange={(event) => setSearch(event.target.value)}
            />
            <small role="status">
              {pending
                ? '等待确认…'
                : notice ||
                  (current === null
                    ? '暂时无法核对当前背景，已停用更换。'
                    : '头像仅用于识别英雄，具体效果以大厅为准。')}
            </small>
            <button
              className="primary tool-push"
              disabled={
                pending || current === null || !chosen || current === selected
              }
              onClick={() => chosen && void submit('background', chosen.skinId)}
            >
              应用背景
            </button>
          </div>
          <div className="skin-grid">
            {visible.map((skin) => (
              <button
                key={skin.skinId}
                disabled={pending}
                aria-pressed={skin.skinId === selected}
                onClick={() => select(skin.skinId)}
                title={skin.name}
              >
                <Portrait id={skin.championId} />
                <span>
                  {skin.name}
                  <small>
                    {skin.skinId === current
                      ? '当前背景'
                      : (heroes[skin.championId] ?? '英雄 #' + skin.championId)}
                  </small>
                </span>
              </button>
            ))}
          </div>
          {!visible.length && (
            <p>
              {skins.length
                ? '没有匹配的英雄或皮肤。'
                : '暂无可确认归属的背景。'}
            </p>
          )}
        </>
      )}
    </>
  )
}

export function InventoryTools({ access }: { access: ToolAccess }) {
  const [rewards, setRewards] = useState(false)
  return (
    <>
      <div className="collection-mode" role="group" aria-label="库存与奖励">
        <button aria-pressed={!rewards} onClick={() => setRewards(false)}>
          战利品清单
        </button>
        <button aria-pressed={rewards} onClick={() => setRewards(true)}>
          待选奖励明细
        </button>
      </div>
      {rewards ? (
        <RewardTools access={access} />
      ) : (
        <Inventory access={access} />
      )}
    </>
  )
}

function Inventory({ access }: { access: ToolAccess }) {
  const { result, reload } = useToolRead(() =>
    access.bridge.inventory(access.account),
  )
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const [redeem, setRedeem] = useState(false)
  const items = result?.state === 'ready' ? result.items : []
  const groups = [...new Set(items.map((item) => item.category))]
  const visible = items.filter(
    (item) =>
      (!group || item.category === group) &&
      (!redeem || item.actionable) &&
      item.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <>
      <div className="tool-line">
        <h2>战利品</h2>
        <small>需要兑换或选择奖励时，请前往游戏客户端。</small>
        <button
          className="tool-push"
          disabled={!result}
          onClick={() => {
            setGroup('')
            reload()
          }}
        >
          刷新战利品
        </button>
      </div>
      {result?.state !== 'ready' ? (
        <p role="status">{toolText(result?.state ?? 'loading')}</p>
      ) : (
        <>
          <div className="tool-totals">
            <span>
              战利品种类 <b>{items.length}</b>
            </span>
            <span>
              待选奖励组 <b>{result.rewards.grants ?? '—'}</b>
            </span>
            <span>
              待选奖励任务 <b>{result.rewards.missions ?? '—'}</b>
            </span>
          </div>
          <div className="tool-line tool-filter">
            <input
              type="search"
              aria-label="搜索战利品"
              placeholder="搜索战利品"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <select
              aria-label="战利品类别"
              value={group}
              onChange={(event) => setGroup(event.target.value)}
            >
              <option value="">全部类别</option>
              {groups.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={redeem}
                onChange={(event) => setRedeem(event.target.checked)}
              />{' '}
              仅看可兑换
            </label>
            <small className="tool-push">共 {visible.length} 种</small>
          </div>
          <div className="loot-table">
            <div>
              <span>名称</span>
              <span>类别</span>
              <span>数量</span>
              <span>状态</span>
            </div>
            {visible.map((item, index) => (
              <div key={index}>
                <strong>{item.name}</strong>
                <small>{item.category}</small>
                <span>{item.count}</span>
                <span className={item.actionable ? 'can-redeem' : ''}>
                  {item.actionable === null
                    ? '—'
                    : item.actionable
                      ? '可兑换'
                      : '不可兑换'}
                </span>
              </div>
            ))}
            {!visible.length && (
              <p>
                {items.length
                  ? '没有符合条件的战利品。'
                  : '库存中暂时没有战利品。'}
              </p>
            )}
          </div>
        </>
      )}
    </>
  )
}
