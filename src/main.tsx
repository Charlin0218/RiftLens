import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { version } from '../package.json'
import { date, demo, hero, outcome } from './matches.ts'
import { OperationNotices } from './SessionControls.tsx'
import { Automation } from './Automation.tsx'
import { useAutomation, type FlowBridge } from './useAutomation.ts'
import { Toolkit } from './Toolkit.tsx'
import { Navigation } from './Navigation.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import { Ongoing } from './Ongoing.tsx'
import { usePanel } from './usePanel.ts'
import type { Target } from './playerHistory.ts'
import { PlayerAccess } from './PlayerAccess.tsx'
import { PlayerInspector } from './PlayerHistory.tsx'
import { PlayersPage } from './PlayersPage.tsx'
import { playerTab } from './playerView.ts'
import { usePlayerTabs } from './usePlayerTabs.ts'
import { Overview } from './Overview.tsx'
import { MatchCenter } from './MatchCenter.tsx'
import type { Board, readTeams } from '../desktop/lobby.cts'
import { demoBoard } from './demoBoard.ts'
import { Connections, stateText } from './Connections.tsx'
import {
  readFileInBackground,
  useGame,
  useLobbySync,
  type SourceBridge,
} from './sources.ts'
import { parseSaved, type Match } from './review.ts'
import {
  centerGames,
  enrichMatch,
  refreshMatches,
  summarizeBoard,
} from './teamStats.ts'
import './style.css'
import './connections.css'

type Entry = { id: string; count: number }
type Source = {
  matches: Match[]
  id: string | null
} & (
  | { kind: '演示数据'; boards: Record<string, Board> }
  | { kind: '临时导入' | '本地档案' | '大厅快照' }
)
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
  const matches = demo()
  const boards = Object.fromEntries(
    matches.map((match) => [match.gameId, demoBoard(match)]),
  )
  return { matches, boards, id: null, kind: '演示数据' }
}
function shortId(id: string) {
  return id.slice(0, 8).toUpperCase()
}

function App() {
  const [source, setSource] = useState(sample)
  const fileInput = useRef<HTMLInputElement>(null)
  const playedAwards = useRef(new Set<string>())
  const [entries, setEntries] = useState<Entry[]>([])
  const [replayId, setReplayId] = useState<string>()
  const [page, setPage] = useState('战绩中心')
  const [reviewLatest, setReviewLatest] = useState(false)
  const [initial, setInitial] = useState(0)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [removeId, setRemoveId] = useState('')
  const [problem, setProblem] = useState('')
  const bridge = window.riftlens
  const panel = usePanel(bridge)
  const timer = usePanel(bridge, 'timer')
  const game = useGame()
  const sync = useLobbySync(
    (data, first) => {
      setSource((current) => ({
        matches:
          !first && current.kind === '大厅快照' && current.id === data.id
            ? refreshMatches(current.matches, data.matches)
            : data.matches,
        id: data.id,
        kind: '大厅快照',
      }))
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
    },
    (account, id, board) => {
      setSource((current) => {
        if (current.kind !== '大厅快照' || current.id !== account)
          return current
        const matches = current.matches.map((match) =>
          String(match.gameId) === id
            ? enrichMatch(match, summarizeBoard(board, match.win, false, match))
            : match,
        )
        return { ...current, matches }
      })
    },
  )
  const playerTabs = usePlayerTabs(
    revision + '-' + (sync.link?.id ?? source.kind),
    source.kind === '演示数据',
  )
  const verifiedAccount = sync.error ? undefined : sync.link?.id
  const automation = useAutomation(
    verifiedAccount,
    source.matches.find((row) => outcome(row).counted),
    sync.stop,
  )
  const games = centerGames(
    source.matches,
    source.kind === '演示数据' ? source.boards : sync.link?.boards,
  )
  const visibleMessage =
    source.kind === '大厅快照' && !verifiedAccount ? '' : message
  useEffect(() => {
    bridge
      ?.list()
      .then(setEntries)
      .catch((error) => {
        console.error('档案列表读取失败', error)
        setProblem('档案库不可用，可临时导入。')
      })
  }, [bridge])
  function changePage(name: string, champion = 0, review = false) {
    if (name !== '工具集') setReplayId(undefined)
    setReviewLatest(review)
    setInitial(champion)
    if (page !== name) window.scrollTo(0, 0)
    setPage(name)
    setRemoveId('')
    setMessage('')
    setProblem('')
  }
  function replace(next: Source, notice: string) {
    sync.stop()
    changePage('战绩中心')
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
      if (save)
        await bridge.save(
          id,
          games.map((game) => game.match),
        )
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
  const inspector = {
    own: games.map((game) => game.match),
    isDemo: source.kind === '演示数据',
    onChanged: sync.changed,
    openPage(player: Target) {
      const target = playerTab(player)
      if (target) {
        playerTabs.open(target)
        changePage('玩家查询')
      }
    },
  }
  const sessionKey = revision + '-' + (sync.link?.id ?? source.kind)
  const { isWaiting } = sync
  const region = sync.link?.server?.trim() || '区服待确认'
  const isStale = !!sync.link && !!sync.error
  const connection = isStale
    ? '待复核'
    : verifiedAccount
      ? '已连接'
      : isWaiting
        ? '等待大厅'
        : sync.pendingSource
          ? '已识别'
          : '未连接'
  const syncResult =
    sync.busy && !isWaiting
      ? '同步中'
      : isStale
        ? '刷新失败'
        : verifiedAccount
          ? '已同步'
          : sync.pendingSource
            ? '同步失败'
            : '未同步'
  const sourceText = verifiedAccount
    ? region + ' · 本人 ' + shortId(verifiedAccount)
    : isStale
      ? '旧快照'
      : source.kind === '大厅快照'
        ? '离线快照'
        : source.kind + (source.id ? ' · ' + shortId(source.id) : '')
  return (
    <PlayerAccess account={sync.link?.id}>
      <Navigation
        current={page}
        busy={busy}
        select={changePage}
        version={version}
      />
      <header>
        <b>{page}</b>
        <div className="source-indicator" role="status">
          <button
            type="button"
            className="source-state"
            title="查看连接状态与诊断"
            aria-label="查看连接状态与诊断"
            disabled={busy}
            onClick={() => changePage('连接与同步')}
          >
            <span
              className={
                verifiedAccount
                  ? 'connected'
                  : isWaiting || isStale
                    ? 'waiting'
                    : ''
              }
            >
              {connection}
            </span>
            <small title={sourceText}>{sourceText}</small>
            <small className={isStale ? 'waiting' : ''}>{syncResult}</small>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="m4 2 4 4-4 4"
                stroke="currentColor"
                strokeWidth="1.5"
                fill="none"
              />
            </svg>
          </button>
        </div>
        {isWaiting && (
          <button type="button" onClick={sync.stop}>
            取消等待
          </button>
        )}
        {['临时导入', '大厅快照'].includes(source.kind) &&
          source.id &&
          bridge && (
            <button disabled={busy} onClick={() => access(source.id!, true)}>
              {page === '玩家查询' ? '保存本人战绩' : '保存到本机'}
            </button>
          )}
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
          </svg>
          {busy ? '处理中…' : '导入战绩'}
        </button>
        <input
          ref={fileInput}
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
      </header>
      <OperationNotices operations={automation.operations} />
      {automation.replies.warning && (
        <div className="notice" role="alert">
          {automation.replies.warning}
        </div>
      )}
      {(automation.actions.plan ||
        automation.replies.active ||
        automation.replies.pending) && (
        <div className="notice live-notice" role="status">
          <b>
            {automation.actions.plan || automation.replies.active
              ? '大厅操作已启用'
              : '等待确认'}
          </b>
          <span>
            {[
              automation.actions.plan && automation.actions.message,
              (automation.replies.active || automation.replies.pending) &&
                '好友离开回复 · ' + automation.replies.message,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <button
            className="danger"
            disabled={automation.actions.pending}
            onClick={() => {
              automation.operations.stopAll()
              automation.replies.stop()
              if (automation.actions.plan) automation.actions.stop()
            }}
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
              changePage('战绩中心', 0, true)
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
            {isStale
              ? '正在显示旧快照。大厅操作已停止，刷新成功后需重新授权。'
              : sync.error ||
                (sync.link
                  ? '大厅同步中 · ' + source.matches.length + ' 局'
                  : '')}
          </small>
          <button disabled={busy} onClick={() => changePage('连接与同步')}>
            {isStale ? '查看并重试 →' : '管理连接 →'}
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
      {(page === '对局' || ((panel.open || timer.open) && !!sync.link)) && (
        <PlayerInspector key={'ongoing-' + sessionKey} {...inspector}>
          <Ongoing
            active={page === '对局'}
            panel={panel}
            timer={timer}
            connected={!!sync.link}
            isDemo={inspector.isDemo}
            own={inspector.own}
            onChanged={sync.changed}
            connect={() => changePage('连接与同步')}
          />
        </PlayerInspector>
      )}
      {page === '对局' ? null : page === '战绩中心' ? (
        <PlayerInspector key={'history-' + sessionKey} {...inspector}>
          <MatchCenter
            key={revision + '-' + (sync.link?.id ?? source.kind)}
            awards={{
              scope: sync.link?.id ?? source.kind,
              played: playedAwards,
            }}
            source={
              source.kind === '演示数据'
                ? { kind: 'demo' }
                : sync.link
                  ? {
                      kind: 'lobby',
                      openReplay: (id) => {
                        setReplayId(id)
                        changePage('工具集')
                      },
                      loader: sync.link.loader,
                      errors: sync.link.errors,
                    }
                  : { kind: 'offline' }
            }
            sourceLabel={
              isStale ? '旧快照' : sync.link ? region + ' · 大厅' : source.kind
            }
            games={games}
            initial={initial}
            reviewLatest={reviewLatest}
          />
        </PlayerInspector>
      ) : page === '自动化' ? (
        <Automation
          automation={automation}
          connected={!!verifiedAccount}
          connect={() => changePage('连接与同步')}
        />
      ) : page === '工具集' ? (
        <Toolkit
          key={revision + '-' + (verifiedAccount ?? source.kind)}
          access={
            verifiedAccount && bridge
              ? { bridge, account: verifiedAccount }
              : undefined
          }
          matches={source.matches}
          initial={replayId}
          connect={() => changePage('连接与同步')}
          open={(key, name) => {
            playerTabs.open({ key, name, page: 0 })
            changePage('玩家查询')
          }}
        />
      ) : page === '连接与同步' ? (
        <Connections
          game={game}
          sync={sync}
          open={() => changePage('战绩中心')}
        />
      ) : page === '玩家查询' ? (
        <PlayersPage
          key={revision + '-' + (sync.link?.id ?? source.kind)}
          bridge={sync.link ? bridge : undefined}
          workspace={playerTabs}
          awards={{ scope: sync.link?.id ?? source.kind, played: playedAwards }}
          connect={() => changePage('连接与同步')}
          changed={sync.changed}
          demoMode={source.kind === '演示数据'}
          own={games.map((game) => game.match)}
        />
      ) : page === '设置' ? (
        <SettingsPage
          key={sessionKey}
          account={sync.link?.id}
          bridge={bridge}
          automation={automation}
          open={changePage}
        />
      ) : page === '数据总览' ? (
        <Overview
          key={revision + '-' + (sync.link?.id ?? source.kind)}
          matches={games.map((game) => game.match)}
          open={(id) => changePage('战绩中心', id)}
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
            RiftLens v{version} ·
            默认离线，可在「连接与同步」开启国服大厅同步和本机对局检测。
            <p>
              英雄名、原画、头像、装备、技能与符文图标来自 Riot Data Dragon。
            </p>
            RiftLens is not endorsed by Riot Games and does not reflect the
            views or opinions of Riot Games or anyone officially involved in
            producing or managing Riot Games properties. Riot Games and all
            associated properties are trademarks or registered trademarks of
            Riot Games, Inc.
          </footer>
        </div>
      )}
    </PlayerAccess>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
