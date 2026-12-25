import { useEffect, useState } from 'react'

import type { PlayerTag, TagListInput } from '../desktop/player-tags.cts'
import { Meetings } from './PlayerMark.tsx'
import type { ToolAccess } from './toolQueries.ts'
import { useToolRead } from './useTools.ts'

function TagRow({
  tag,
  index,
  expanded,
  toggle,
}: {
  tag: PlayerTag
  index: number
  expanded: boolean
  toggle: () => void
}) {
  return (
    <li className="tag-directory-row">
      <div className="tag-directory-main">
        <div className="tag-directory-title">
          <strong>第 {index + 1} 条</strong>
          {tag.favorite && <span aria-label="已收藏">★</span>}
          <small>相遇 {tag.encounters.length} 局</small>
        </div>
        <p>{tag.note || '没有备注'}</p>
        {tag.tags.length ? (
          <div className="tag-chips" aria-label="标签">
            {tag.tags.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        ) : (
          <small>没有短标签</small>
        )}
      </div>
      <button
        className="tag-directory-toggle"
        aria-expanded={expanded}
        onClick={toggle}
      >
        {expanded ? '收起相遇' : '查看相遇'}
      </button>
      {expanded && (
        <div className="tag-directory-encounters">
          <Meetings games={tag.encounters} />
        </div>
      )}
    </li>
  )
}

export function TagDirectory({ access }: { access: ToolAccess }) {
  const { account, bridge } = access
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [sort, setSort] = useState<TagListInput['sort']>('recent')
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [expanded, setExpanded] = useState<number>()
  const input = { query: query.trim(), favoritesOnly, sort, page }
  const { result } = useToolRead(
    async () => {
      const data = await bridge.listPlayerTags(account, input)
      return data
        ? { state: 'ready' as const, ...data }
        : { state: 'failed' as const }
    },
    JSON.stringify([account, input, revision]),
  )

  function refresh() {
    setExpanded(undefined)
    setRevision((current) => current + 1)
  }

  useEffect(
    () =>
      bridge.onTagsChanged(() => {
        setPage(0)
        refresh()
      }),
    [account, bridge],
  )

  const loading = !result
  const message =
    result && result.state !== 'ready'
      ? '无法读取标记，请检查筛选内容和本地存储。'
      : ''
  const total = result?.state === 'ready' ? result.total : 0
  const pages = Math.ceil(total / 20)
  const rows = result?.state === 'ready' ? result.items : []
  return (
    <div
      className="tag-directory"
      role="region"
      aria-label="玩家标记目录"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded !== undefined) {
          event.currentTarget
            .querySelector<HTMLButtonElement>('button[aria-expanded="true"]')
            ?.focus()
          setExpanded(undefined)
        }
      }}
    >
      <div className="tool-line">
        <h2>玩家标记</h2>
        <small>仅当前账号和大区 · 每人保留最近 20 局 · 编辑请前往玩家页</small>
        <button className="tool-push" disabled={loading} onClick={refresh}>
          刷新目录
        </button>
      </div>
      <div className="tool-line tool-filter">
        <input
          type="search"
          aria-label="搜索标记"
          placeholder="搜索备注或标签"
          value={query}
          maxLength={240}
          onChange={(event) => {
            setQuery(event.target.value)
            setPage(0)
            setExpanded(undefined)
          }}
        />
        <label className="tag-directory-check">
          <input
            type="checkbox"
            checked={favoritesOnly}
            onChange={(event) => {
              setFavoritesOnly(event.target.checked)
              setPage(0)
              setExpanded(undefined)
            }}
          />
          只看收藏
        </label>
        <select
          aria-label="标记排序"
          value={sort}
          onChange={(event) => {
            setSort(event.target.value as TagListInput['sort'])
            setPage(0)
            setExpanded(undefined)
          }}
        >
          <option value="recent">最近相遇</option>
          <option value="encounters">相遇次数</option>
        </select>
        <small className="tool-push" role="status">
          {loading ? '正在读取…' : message || '共 ' + total + ' 条标记'}
        </small>
      </div>
      {!loading && !message && !rows.length && (
        <p role="status">
          {query.trim() || favoritesOnly
            ? '没有符合筛选条件的标记。'
            : '当前账号还没有本地玩家标记。'}
        </p>
      )}
      {!message && rows.length > 0 && (
        <ul className="tag-directory-list">
          {rows.map((tag, index) => {
            const rowIndex = page * 20 + index
            return (
              <TagRow
                key={rowIndex}
                tag={tag}
                index={rowIndex}
                expanded={expanded === rowIndex}
                toggle={() =>
                  setExpanded((current) =>
                    current === rowIndex ? undefined : rowIndex,
                  )
                }
              />
            )
          })}
        </ul>
      )}
      {pages > 1 && (
        <nav className="tag-directory-pages" aria-label="标记目录分页">
          <button
            disabled={loading || page === 0}
            onClick={() => {
              setExpanded(undefined)
              setPage(page - 1)
            }}
          >
            上一页
          </button>
          <span>
            第 {page + 1} / {pages} 页
          </span>
          <button
            disabled={loading || page + 1 >= pages}
            onClick={() => {
              setExpanded(undefined)
              setPage(page + 1)
            }}
          >
            下一页
          </button>
        </nav>
      )}
    </div>
  )
}
