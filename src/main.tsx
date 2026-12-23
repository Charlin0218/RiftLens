import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { date, demo, hero, kda, mode } from './matches.ts'
import { Automation } from './Automation.tsx'
import { useAutomation, type FlowBridge } from './useAutomation.ts'
import { Overview } from './Overview.tsx'
import type { readTeams } from '../desktop/lobby.cts'
import type { TeamSource } from './Teams.tsx'
import { Report } from './Report.tsx'
import { Connections, stateText } from './Connections.tsx'
import {
  readFileInBackground,
  useGame,
  useLobbySync,
  type SourceBridge,
} from './sources.ts'
import { parseSaved, type Match } from './review.ts'
import './style.css'
import './connections.css'

type Entry = { id: string; count: number }
type Source = {
  matches: Match[]
  id: string | null
  kind: '演示数据' | '临时导入' | '本地档案' | '大厅快照'
}
declare global {
  interface Window {
    riftlens?: SourceBridge &
      FlowBridge & {
        teams: (gameId: string) => ReturnType<typeof readTeams>
        focus: (input: string[]) => Promise<string>
        list: () => Promise<Entry[]>
        load: (id: string) => Promise<unknown>
        save: (id: string, matches: Match[]) => Promise<void>
        remove: (id: string) => Promise<void>
      }
  }
}

function sample(): Source {
  return { matches: demo(), id: null, kind: '演示数据' }
}
function shortId(id: string) {
  return id.slice(0, 8).toUpperCase()
}

function Workspace({
  source,
  matches,
  initial,
}: {
  matches: Match[]
  initial: number
  source: TeamSource
}) {
  const [showTeams, setShowTeams] = useState(false)
  const [champion, setChampion] = useState(initial)
  const [queue, setQueue] = useState('')
  const [result, setResult] = useState('全部')
  const [game, setGame] = useState('')
  const rows = matches.filter(
    (match) =>
      (!queue || queue === mode(match)) &&
      (!champion || match.championId === champion) &&
      (result === '全部' || match.win === (result === '胜利')),
  )
  const selected =
    rows.find((match) => String(match.gameId) === game) ?? rows[0]
  return (
    <main>
      <aside>
        <div className="line">
          <h2>最近对局</h2>
          <small>{rows.length} 场</small>
        </div>
        <div className="filters">
          <select
            aria-label="英雄筛选"
            value={champion}
            onChange={(event) => setChampion(Number(event.target.value))}
          >
            <option value={0}>全部英雄</option>
            {[
              ...new Map(
                matches.map((match) => [match.championId, hero(match)]),
              ),
            ].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="胜负筛选"
            value={result}
            onChange={(event) => setResult(event.target.value)}
          >
            <option value="全部">全部胜负</option>
            <option>胜利</option>
            <option>失败</option>
          </select>
        </div>
        <select
          className="queue"
          aria-label="模式筛选"
          value={queue}
          onChange={(event) => setQueue(event.target.value)}
        >
          <option value="">全部模式</option>
          {[...new Set(matches.map(mode))].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <div className="list">
          {rows.map((match) => (
            <button
              key={match.gameId}
              aria-pressed={match === selected}
              onClick={() => setGame(String(match.gameId))}
            >
              <em className={match.win ? 'win' : 'loss'}>
                {match.win ? '胜' : '负'}
              </em>
              <div>
                <b>{hero(match)}</b>
                <small>{mode(match)}</small>
              </div>
              <div>
                <b>{kda(match)}</b>
                <small>{date(match)}</small>
              </div>
            </button>
          ))}
        </div>
      </aside>
      {selected ? (
        <Report
          source={source}
          showTeams={showTeams}
          setShowTeams={setShowTeams}
          key={selected.gameId}
          match={selected}
          matches={matches}
        />
      ) : (
        <section className="empty">
          没有符合条件的对局。
          <button
            onClick={() => {
              setChampion(0)
              setQueue('')
              setResult('全部')
            }}
          >
            重置筛选
          </button>
        </section>
      )}
    </main>
  )
}

function App() {
  const [source, setSource] = useState(sample)
  const [entries, setEntries] = useState<Entry[]>([])
  const [page, setPage] = useState('对局复盘')
  const [initial, setInitial] = useState(0)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [removeId, setRemoveId] = useState('')
  const [problem, setProblem] = useState('')
  const bridge = window.riftlens
  const game = useGame()
  const sync = useLobbySync((data, first) => {
    setSource({ matches: data.matches, id: data.id, kind: '大厅快照' })
    if (first) {
      setRevision((value) => value + 1)
      setInitial(0)
    }
    if (first)
      setMessage(
        '已读取 ' +
          data.matches.length +
          ' 局，最新一局 ' +
          hero(data.matches[0]) +
          ' · ' +
          date(data.matches[0]) +
          '。本次仅在内存中查看。',
      )
    setProblem('')
  })
  const automation = useAutomation(sync.link?.id, source.matches[0], sync.stop)
  const visibleMessage = source.kind === '大厅快照' && !sync.link ? '' : message
  useEffect(() => {
    bridge
      ?.list()
      .then(setEntries)
      .catch((error) => {
        console.error('档案列表读取失败', error)
        setProblem('档案库不可用，可临时导入。')
      })
  }, [bridge])
  function changePage(name: string, champion = 0) {
    setInitial(champion)
    setPage(name)
    setRemoveId('')
    setMessage('')
    setProblem('')
  }
  function replace(next: Source, notice: string) {
    sync.stop()
    changePage('对局复盘')
    setSource(next)
    setRevision((value) => value + 1)
    setMessage(notice)
  }
  async function execute(failure: string, operation: () => Promise<void>) {
    setBusy(true)
    setProblem('')
    setMessage('')
    try {
      await operation()
    } catch (reason) {
      console.warn(failure, reason instanceof Error ? reason.name : '未知错误')
      setProblem(reason instanceof RangeError ? reason.message : failure)
    } finally {
      setBusy(false)
    }
  }
  function importFile(file: File) {
    return execute(
      '导入失败。请选择含本人有效战绩的 v1 JSON 文件，原列表已保留。',
      async () => {
        if (file.size > 50 * 1024 * 1024)
          throw new RangeError('文件超过 50 MB。')
        if (/^lol-matches-(mode|scan)-/i.test(file.name))
          throw new RangeError('请选择汇总档，模式档和扫描记录不支持导入。')
        const { matches, skipped, id, truncated } =
          await readFileInBackground(file)
        replace(
          { id, matches, kind: '临时导入' },
          '已载入 ' +
            matches.length +
            ' 局，跳过 ' +
            skipped +
            ' 局。' +
            (truncated ? '仅保留最新 100 局。' : '') +
            (!id ? '没有大区标识，仅可临时查看。' : '未保存时关闭即清除。'),
        )
      },
    )
  }
  function access(id: string, save = false) {
    if (!bridge) return
    return execute('档案操作未完成，请检查本地存储并重试。', async () => {
      if (save) await bridge.save(id, source.matches)
      const matches = parseSaved(await bridge.load(id))
      setEntries(await bridge.list())
      replace(
        { matches, id, kind: '本地档案' },
        (save ? '已保存并合并到' : '已打开') +
          '档案 ' +
          shortId(id) +
          '，共 ' +
          matches.length +
          ' 局。',
      )
    })
  }
  function remove(id: string) {
    if (!bridge) return
    return execute('档案删除未完成，请刷新列表。', async () => {
      await bridge.remove(id)
      if (source.id === id) {
        sync.stop()
        setSource(sample())
        setInitial(0)
      }
      setRemoveId('')
      setEntries(await bridge.list())
      setMessage('已删除本地档案，原始文件未改动。')
    })
  }
  return (
    <>
      <header>
        <div className="brand">
          <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
            <path
              d="M20 2 37 20 20 38 3 20Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M20 7 23 17 31 20 23 23 20 33 17 23 9 20 17 17Z"
              fill="currentColor"
            />
          </svg>
          RiftLens
        </div>
        <nav>
          {['对局复盘', '数据总览', '自动化', '连接与同步', '本地档案'].map(
            (name) => (
              <button
                key={name}
                aria-pressed={page === name}
                disabled={busy}
                onClick={() => changePage(name)}
              >
                {name}
              </button>
            ),
          )}
        </nav>
        <small>
          {sync.link ? sync.link.server + ' 大厅' : source.kind}
          {source.id ? ' · ' + shortId(source.id) : ''}
        </small>
        {['临时导入', '大厅快照'].includes(source.kind) &&
          source.id &&
          bridge && (
            <button disabled={busy} onClick={() => access(source.id!, true)}>
              保存到本机
            </button>
          )}
        <label
          className="primary"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.click()
          }}
        >
          {busy ? '处理中…' : '＋ 导入战绩'}
          <input
            hidden
            type="file"
            accept=".json"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importFile(file)
            }}
          />
        </label>
      </header>
      {automation.actions.plan && (
        <div className="notice live-notice" role="status">
          <b>大厅操作已启用</b>
          <span>{automation.actions.message}</span>
          <button
            className="danger"
            disabled={automation.actions.pending}
            onClick={automation.actions.stop}
          >
            停止大厅操作
          </button>
        </div>
      )}
      {automation.actions.error && (
        <div className="notice" role="alert">
          {automation.actions.error}
          <button
            aria-label="关闭操作提示"
            onClick={automation.actions.dismiss}
          >
            ×
          </button>
        </div>
      )}
      {automation.warning && (
        <div className="notice" role="alert">
          {automation.warning}
          <button aria-label="关闭提醒错误" onClick={automation.dismissWarning}>
            ×
          </button>
        </div>
      )}
      {automation.notice && (
        <div className="notice flow-notice" role="status">
          {automation.notice}
        </div>
      )}
      {automation.review && (
        <div className="notice flow-notice" role="status">
          已同步{automation.review}的新战绩
          <button
            disabled={busy}
            onClick={() => {
              automation.dismiss()
              changePage('对局复盘')
              setRevision((value) => value + 1)
            }}
          >
            复盘最新一局
          </button>
          <button aria-label="关闭赛后提醒" onClick={automation.dismiss}>
            ×
          </button>
        </div>
      )}
      {page !== '连接与同步' && (game.enabled || sync.link || sync.error) && (
        <div className="notice">
          <small className={sync.error ? 'signal problem' : 'signal'}>
            {game.enabled ? stateText(game) : ''}
            {game.current?.state === 'live' && game.current.player
              ? ' · ' + game.current.player.name
              : ''}
            {game.enabled && (sync.link || sync.error) ? '　/　' : ''}
            {sync.error ||
              (sync.link
                ? '大厅同步中 · ' + source.matches.length + ' 局'
                : '')}
          </small>
          <button disabled={busy} onClick={() => changePage('连接与同步')}>
            管理连接 →
          </button>
        </div>
      )}
      {(problem || visibleMessage) && (
        <div className="notice" role={problem ? 'alert' : 'status'}>
          {problem || visibleMessage}
          <button
            aria-label="关闭提示"
            onClick={() => {
              setMessage('')
              setProblem('')
            }}
          >
            ×
          </button>
        </div>
      )}
      {page === '对局复盘' ? (
        <Workspace
          source={
            source.kind === '演示数据'
              ? 'demo'
              : sync.link
                ? 'lobby'
                : 'offline'
          }
          key={revision}
          matches={source.matches}
          initial={initial}
        />
      ) : page === '自动化' ? (
        <Automation
          automation={automation}
          connected={!!sync.link}
          connect={() => changePage('连接与同步')}
        />
      ) : page === '连接与同步' ? (
        <Connections
          game={game}
          sync={sync}
          open={() => changePage('对局复盘')}
        />
      ) : page === '数据总览' ? (
        <Overview
          matches={source.matches}
          open={(id) => changePage('对局复盘', id)}
        />
      ) : (
        <div className="wide">
          <h1>本地档案</h1>
          <section>
            <h2>战绩来源</h2>
            <p>
              进入「连接与同步」连接国服大厅，或用右上角的「导入战绩」打开旧版
              JSON 文件。仅解析本人对局，默认只在内存中查看。
            </p>
            <p>
              {bridge
                ? '点击「保存到本机」后，按大区和账号生成档案编号。相同对局更新，保留最近 100 局。数据库未加密，请勿共享。'
                : '浏览器预览不支持持久化，请使用桌面版。'}
            </p>
            {source.kind !== '演示数据' && (
              <button
                disabled={busy}
                onClick={() =>
                  replace(sample(), '已切回演示，未删除已保存档案。')
                }
              >
                清除当前视图，返回演示
              </button>
            )}
          </section>
          <section>
            <div className="line">
              <h2>已保存档案</h2>
              {bridge && (
                <button
                  disabled={busy}
                  onClick={() =>
                    execute('本地库读取失败', async () =>
                      setEntries(await bridge.list()),
                    )
                  }
                >
                  刷新
                </button>
              )}
            </div>
            {!entries.length && <p>当前没有可显示的档案。</p>}
            {entries.map((entry) => (
              <div key={entry.id} className="entry">
                <b>
                  {shortId(entry.id)} · {entry.count} 局
                </b>
                {removeId === entry.id ? (
                  <>
                    <span>删除此档案全部战绩？</span>
                    <button disabled={busy} onClick={() => setRemoveId('')}>
                      取消
                    </button>
                    <button
                      disabled={busy}
                      className="danger"
                      onClick={() => remove(entry.id)}
                    >
                      确认删除
                    </button>
                  </>
                ) : (
                  <>
                    <button disabled={busy} onClick={() => access(entry.id)}>
                      打开
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => setRemoveId(entry.id)}
                    >
                      删除
                    </button>
                  </>
                )}
              </div>
            ))}
          </section>
          <footer>
            RiftLens v0.2.10 ·
            默认离线，可在「连接与同步」开启国服大厅同步和本机对局检测。
            <p>英雄名和默认原画来自 Riot Data Dragon。</p>RiftLens is not
            endorsed by Riot Games and does not reflect the views or opinions of
            Riot Games or anyone officially involved in producing or managing
            Riot Games properties. Riot Games and all associated properties are
            trademarks or registered trademarks of Riot Games, Inc.
          </footer>
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
