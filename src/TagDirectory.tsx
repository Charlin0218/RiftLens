import { useEffect, useMemo, useState } from 'react'

import type {
  Encounter,
  PlayerTag,
  TagListInput,
  TagPage,
} from '../desktop/player-tags.cts'
import { heroes } from './champions.ts'
import { toolText, type ToolAccess } from './toolQueries.ts'

function encounterDate(value: number) {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function EncounterList({ games }: { games: Encounter[] }) {
  if (!games.length) return <small>暂无共同对局</small>
  return (
    <ul className="tag-encounters" aria-label="最近相遇">
      {games.map((game) => (
        <li key={game.gameId}>
          <time>{encounterDate(game.creation)}</time>
          <span>
            {game.side === 'ally' ? '队友' : '对手'} ·{' '}
            {heroes[game.championId] ?? '英雄 #' + game.championId}
          </span>
          <small>
            本人 {heroes[game.selfChampionId] ?? '英雄 #' + game.selfChampionId}
          </small>
        </li>
      ))}
    </ul>
  )
}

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
          <strong>本地标记 #{index + 1}</strong>
          {tag.favorite && <span aria-label="已收藏">★</span>}
          <small>{tag.encounters.length} / 20 次相遇</small>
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
          <EncounterList games={tag.encounters} />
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
  const [result, setResult] = useState<TagPage>()
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [expanded, setExpanded] = useState<number>()

  useEffect(() => {
    let active = true
    setLoading(true)
    setMessage('')
    const input: TagListInput = {
      query: query.trim(),
      favoritesOnly,
      sort,
      page,
    }
    bridge
      .listPlayerTags(account, input)
      .then((next) => {
        if (!active) return
        if (!next) {
          setResult(undefined)
          setMessage('标记目录暂不可用，请重新连接大厅。')
        } else {
          setResult(next)
        }
      })
      .catch((error) => {
        if (!active) return
        console.error(
          '读取玩家标记目录失败',
          error instanceof Error ? error.name : '未知错误',
        )
        setResult(undefined)
        setMessage(toolText('unavailable'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [account, bridge, favoritesOnly, page, query, revision, sort])

  useEffect(() => {
    setPage(0)
    setExpanded(undefined)
    return bridge.onTagsChanged(() => {
      setPage(0)
      setRevision((current) => current + 1)
    })
  }, [account, bridge])

  const total = result?.total ?? 0
  const pages = Math.ceil(total / 20)
  const rows = useMemo(() => result?.items ?? [], [result])
  return (
    <div className="tag-directory" aria-label="玩家标记目录">
      <div className="tool-line">
        <h2>玩家标记</h2>
        <small>当前账号的本地备注、标签和已核验相遇</small>
        <button
          className="tool-push"
          disabled={loading}
          onClick={() => setRevision((current) => current + 1)}
        >
          刷新目录
        </button>
      </div>
      <div className="tool-line tool-filter">
        <input
          type="search"
          aria-label="搜索标记"
          placeholder="搜索备注或标签"
          value={query}
          disabled={loading}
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
            disabled={loading}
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
          disabled={loading}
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
          {total ? '这一页没有标记。' : '当前账号还没有本地玩家标记。'}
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
            onClick={() => setPage((current) => current - 1)}
          >
            上一页
          </button>
          <span>
            第 {page + 1} / {pages} 页
          </span>
          <button
            disabled={loading || page + 1 >= pages}
            onClick={() => setPage((current) => current + 1)}
          >
            下一页
          </button>
        </nav>
      )}
    </div>
  )
}
