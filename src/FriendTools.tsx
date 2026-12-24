import { useEffect, useRef, useState } from 'react'

import { useBlockedPlayers } from './PlayerAccess.tsx'
import { heroes } from './champions.ts'
import { Portrait } from './MatchIcons.tsx'
import { Kda } from './MatchNumbers.tsx'
import { mode } from './matches.ts'
import {
  availability,
  friendKeys,
  readSelected,
  toolText,
  type FriendGame,
  type ToolAccess,
} from './toolQueries.ts'
import { useToolRead } from './useTools.ts'
import './friend-tools.css'

function RecentGame({ result }: { result?: FriendGame }) {
  if (result?.state !== 'ready')
    return (
      <small className="friend-inactive">
        {result ? toolText(result.state) : '未查询'}
      </small>
    )
  const game = result.lastGame
  return (
    <div className="friend-result">
      <Portrait id={game.championId} />
      <span>
        {heroes[game.championId ?? 0] ?? '未知英雄'}
        <small>{mode(game)}</small>
      </span>
      <strong className={game.win === null ? '' : game.win ? 'win' : 'loss'}>
        {game.win === null ? '—' : game.win ? '胜利' : '失败'}
      </strong>
      <Kda stats={game} />
      <small>
        {game.creation
          ? new Date(game.creation).toLocaleDateString('zh-CN')
          : '—'}
        {game.duration !== null && (
          <small>
            {Math.floor(game.duration / 60)}:
            {String(game.duration % 60).padStart(2, '0')}
          </small>
        )}
      </small>
    </div>
  )
}
export function FriendTools({
  access,
  open,
}: {
  access: ToolAccess
  open: (key: string, name: string) => void
}) {
  const { account, bridge } = access
  const [filter, setFilter] = useState('')
  const [group, setGroup] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [games, setGames] = useState<Record<string, FriendGame>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const batch = useRef<AbortController | null>(null)
  const { result, reload } = useToolRead(() => bridge.friends(account))
  function stop() {
    if (batch.current) {
      batch.current.abort()
      batch.current = null
    }
    void bridge
      .stopFriends(account)
      .catch((error) =>
        console.error(
          '停止好友读取失败',
          error instanceof Error ? error.name : '未知错误',
        ),
      )
  }
  useEffect(() => stop, [account, bridge])
  const blocked = useBlockedPlayers()
  const rows =
    result?.state === 'ready'
      ? result.friends.map((row) =>
          row.playerKey && blocked.has(row.playerKey)
            ? { name: null, group: null, playerKey: null, availability: null }
            : row,
        )
      : []
  const visible = rows.filter(
    (row) =>
      (!group || row.group === group) &&
      (!filter.trim() ||
        row.name?.toLowerCase().includes(filter.trim().toLowerCase())),
  )
  const groups = [
    ...new Set(rows.flatMap((row) => (row.group ? [row.group] : []))),
  ]
  const allowed = visible.flatMap((row) =>
    row.playerKey ? [row.playerKey] : [],
  )
  const keys = friendKeys(visible, selected)
  function toggle(keys: string[], value: boolean) {
    const next = new Set(selected)
    for (const key of keys)
      if (value) next.add(key)
      else next.delete(key)
    setSelected(next)
  }
  async function load(keys: string[]) {
    if (!keys.length || batch.current) return
    const request = new AbortController()
    batch.current = request
    setBusy(true)
    setGames((previous) => {
      const next = { ...previous }
      for (const key of keys) delete next[key]
      return next
    })
    let completed = 0
    setMessage('已返回 0 / ' + keys.length)
    const state = await readSelected(
      keys,
      (key) => bridge.friendGame(account, key),
      (key, game) => {
        setGames((previous) => ({ ...previous, [key]: game }))
        setMessage('已返回 ' + ++completed + ' / ' + keys.length)
      },
      request.signal,
    )
    if (batch.current !== request) return
    if (state !== 'complete')
      setMessage(
        toolText(state) + ' · 已返回 ' + completed + ' / ' + keys.length,
      )
    batch.current = null
    setBusy(false)
  }
  return (
    <>
      <div className="tool-line">
        <h2>好友近况</h2>
        <small>仅查询所选好友的最近一局</small>
        <button
          className="tool-push"
          disabled={busy || !result}
          onClick={() => {
            setGames({})
            setSelected(new Set())
            setGroup('')
            setMessage('')
            reload()
          }}
        >
          刷新好友
        </button>
      </div>
      {result?.state !== 'ready' ? (
        <p role="status">{toolText(result?.state ?? 'loading')}</p>
      ) : (
        <>
          <div className="tool-line tool-filter">
            <input
              type="search"
              aria-label="查找好友"
              placeholder="查找好友"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              disabled={busy}
            />
            <select
              aria-label="好友分组"
              value={group}
              onChange={(event) => setGroup(event.target.value)}
              disabled={busy}
            >
              <option value="">全部分组</option>
              {groups.map((group) => (
                <option key={group}>{group}</option>
              ))}
            </select>
            <small role="status" className="tool-push">
              {message}
            </small>
            {busy ? (
              <button
                onClick={() => {
                  stop()
                  setBusy(false)
                  setMessage('已停止，保留已返回的结果')
                }}
              >
                停止查询
              </button>
            ) : (
              <button
                className="primary"
                disabled={!keys.length}
                onClick={() => void load(keys)}
              >
                查询选中 · {keys.length}
              </button>
            )}
          </div>
          <div className="friend-table">
            <div className="friend-head">
              <label>
                <input
                  type="checkbox"
                  aria-label="选择可见好友"
                  checked={!!keys.length && keys.length === allowed.length}
                  disabled={busy || !allowed.length}
                  onChange={(event) => toggle(allowed, event.target.checked)}
                />{' '}
                好友 · {visible.length}
              </label>
              <span>最近一局</span>
              <span>操作</span>
            </div>
            {visible.map(
              ({ playerKey, name, availability: status, group }, index) =>
                playerKey ? (
                  <div key={playerKey}>
                    <div className="friend-name">
                      <input
                        type="checkbox"
                        aria-label={'选择 ' + (name ?? '好友 ' + (index + 1))}
                        checked={selected.has(playerKey)}
                        disabled={busy}
                        onChange={(event) =>
                          toggle([playerKey], event.target.checked)
                        }
                      />
                      <button
                        title={name ?? '查看玩家页'}
                        onClick={() => open(playerKey, name ?? '公开好友')}
                      >
                        <b>{name ?? '未提供昵称'}</b>
                        <small>
                          {[group, availability[status ?? '']]
                            .filter(Boolean)
                            .join(' · ') || '未提供分组'}
                        </small>
                      </button>
                    </div>
                    <RecentGame result={games[playerKey]} />
                    <button
                      disabled={busy}
                      onClick={() => void load([playerKey])}
                    >
                      {games[playerKey] ? '重查' : '查询'}
                    </button>
                  </div>
                ) : (
                  <div key={index}>
                    <small>受限好友</small>
                    <small>未公开或无法确认同区</small>
                    <small>—</small>
                  </div>
                ),
            )}
            {!visible.length && (
              <p>{rows.length ? '没有符合条件的好友' : '好友列表为空'}</p>
            )}
          </div>
        </>
      )}
    </>
  )
}
