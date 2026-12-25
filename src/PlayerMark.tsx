import { useEffect, useRef, useState } from 'react'

import type { Encounter, PlayerTag } from '../desktop/player-tags.cts'
import { heroes } from './champions.ts'
import { Portrait } from './MatchIcons.tsx'
import type { SourceBridge } from './sources.ts'
import './player-mark.css'

export function Meetings({ games }: { games: Encounter[] }) {
  return (
    <div className="meetings">
      <div>
        <b>最近相遇</b>
        <small>{games.length} / 20 局</small>
      </div>
      {!games.length && <small>本人已加载的战绩中还没有共同对局。</small>}
      <ul aria-label="最近相遇">
        {games.map((game) => (
          <li key={game.gameId}>
            <time>
              {new Date(game.creation).toLocaleString('zh-CN', {
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })}
            </time>
            <Portrait id={game.selfChampionId} />
            <span>{heroes[game.selfChampionId] ?? '未知'}</span>
            <em className={game.side}>
              {game.side === 'ally' ? '队友' : '对手'}
            </em>
            <Portrait id={game.championId} />
            <span>{heroes[game.championId] ?? '未知'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PlayerMark({
  bridge,
  playerKey,
  name,
}: {
  bridge: SourceBridge
  playerKey: string
  name: string
}) {
  const [saved, setSaved] = useState<PlayerTag | null>(null)
  const [note, setNote] = useState('')
  const [labels, setLabels] = useState('')
  const [favorite, setFavorite] = useState(false)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const busy = loading || submitting
  const [remove, setRemove] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [attempt, reload] = useState(0)
  useEffect(() => {
    let revision = 0
    setLoading(true)
    setFailed(false)
    async function read() {
      const ticket = ++revision
      try {
        const mark = await bridge.playerTag(playerKey)
        if (revision !== ticket) return
        setSaved(mark)
        setFailed(false)
      } catch (error) {
        console.warn(
          '未能读取本地玩家标记',
          error instanceof Error ? error.name : '未知错误',
        )
        if (revision === ticket) setFailed(true)
      } finally {
        if (revision === ticket) setLoading(false)
      }
    }
    const unsubscribe = bridge.onTagsChanged(() => void read())
    void read()
    return () => {
      revision++
      unsubscribe()
    }
  }, [playerKey, bridge, attempt])

  function open() {
    if (failed) {
      reload(attempt + 1)
      return
    }
    setNote(saved?.note ?? '')
    setLabels(saved?.tags.join('，') ?? '')
    setFavorite(!!saved?.favorite)
    setRemove(false)
    setMessage('')
    dialog.current?.showModal()
  }
  const tags = Array.from(
    new Set(
      labels
        .split(/[，,、]/u)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  )
  const error = remove
    ? ''
    : tags.length > 6 || tags.some((tag) => Array.from(tag).length > 16)
      ? '最多 6 个标签，每个不超过 16 字。'
      : Array.from(note.trim()).length > 240
        ? '备注最多 240 字。'
        : ''
  async function submit() {
    if (busy || (!remove && error)) return
    setSubmitting(true)
    setMessage('')
    try {
      if (remove) {
        if (!(await bridge.removePlayerTag(playerKey)))
          return setMessage('标记已失效，请刷新玩家页。')
        setSaved(null)
      } else {
        const updated = await bridge.savePlayerTag(playerKey, {
          note,
          tags,
          favorite,
        })
        if (!updated) return setMessage('玩家不可用，请重新打开玩家页。')
        setSaved(updated)
      }
      dialog.current?.close()
    } catch (reason) {
      console.warn(
        '未能更新玩家标记',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setMessage(
        remove
          ? '删除失败或结果未确认，请刷新核对本地标记。'
          : '未能更新，请检查备注内容及本地存储。',
      )
    } finally {
      setSubmitting(false)
    }
  }
  return (
    <>
      <button
        className={'player-mark' + (saved ? ' marked' : '')}
        onClick={open}
        aria-haspopup="dialog"
        title={saved?.tags.join(' · ')}
        disabled={busy}
      >
        {failed
          ? '重试读取标记'
          : saved
            ? (saved.favorite ? '★ 收藏' : '已标记') +
              ' · ' +
              saved.encounters.length +
              ' 局'
            : '☆ 标记玩家'}
      </button>
      <dialog
        className="mark-dialog"
        ref={dialog}
        aria-label="本地玩家标记"
        onCancel={(event) => {
          if (busy || remove) event.preventDefault()
          setRemove(false)
        }}
      >
        <div className="mark-title">
          <div>
            <small>本地玩家标记</small>
            <h2 title={name}>{name}</h2>
          </div>
          <button
            disabled={busy || remove}
            aria-pressed={favorite}
            onClick={() => setFavorite(!favorite)}
          >
            {favorite ? '★ 已收藏' : '☆ 收藏'}
          </button>
        </div>
        <label>
          标签 <small>用逗号分隔，每个最多 16 字</small>
          <input
            aria-label="玩家标签"
            maxLength={207}
            placeholder="擅长打野，配合默契"
            value={labels}
            disabled={busy || remove}
            onChange={(event) => setLabels(event.target.value)}
          />
        </label>
        <label>
          备注 <small>{Array.from(note).length} / 240</small>
          <textarea
            aria-label="玩家备注"
            maxLength={480}
            rows={3}
            disabled={busy || remove}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="如，擅长控龙，适合一起双排"
          />
        </label>
        <Meetings games={saved?.encounters ?? []} />
        <small>
          仅在本机按账号和大区保存。备注与标签为明文，请勿填写个人信息。
        </small>
        {(error || message) && <div role="alert">{error || message}</div>}
        {remove && <div role="alert">删除标记及该玩家的全部相遇记录？</div>}
        <div className="mark-actions">
          {saved && !remove && (
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                setMessage('')
                setRemove(true)
              }}
            >
              删除标记
            </button>
          )}
          <button
            disabled={busy}
            onClick={() =>
              remove ? setRemove(false) : dialog.current?.close()
            }
          >
            取消
          </button>
          <button
            className={remove ? 'danger' : 'primary'}
            disabled={busy || (!remove && !!error)}
            onClick={() => void submit()}
          >
            {remove ? '确认删除' : '保存标记'}
          </button>
        </div>
      </dialog>
    </>
  )
}
