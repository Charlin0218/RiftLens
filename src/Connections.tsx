import { useEffect, useState } from 'react'

import type { ExportResult } from '../desktop/diagnostics.cts'
import type { SourceBridge, useLobbySync, useGame } from './sources.ts'

const exportMessages = {
  saved: '错误日志已保存到本机。',
  empty: '暂无日志，请先尝试连接大厅。',
  cancelled: '已取消导出，记录仍保留。',
  exists: '文件已存在，请换个文件名再导出。',
  failed: '导出失败，请检查目录权限和磁盘空间后重试。',
  invalid: '请使用 .txt 扩展名保存日志。',
  saving: '正在导出…',
  idle: '本次运行最近 200 条 · 脱敏 TXT · 不自动上传',
} satisfies Record<ExportResult | 'saving' | 'idle', string>

function DiagnosticExport({
  bridge,
  isSyncing,
}: {
  bridge: SourceBridge
  isSyncing: boolean
}) {
  const [status, setStatus] = useState<keyof typeof exportMessages>('idle')
  useEffect(() => {
    if (isSyncing)
      setStatus((previous) => (previous === 'saving' ? previous : 'idle'))
  }, [isSyncing])
  async function save() {
    setStatus('saving')
    try {
      setStatus(await bridge.exportDiagnostics())
    } catch (reason) {
      console.warn(
        '导出日志通信失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setStatus('failed')
    }
  }
  return (
    <div className="line diagnostic-export">
      <small role="status" data-result={status}>
        {exportMessages[status]}
      </small>
      <button onClick={() => void save()} disabled={status === 'saving'}>
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
        导出错误日志
      </button>
    </div>
  )
}

type Game = ReturnType<typeof useGame>
type Sync = ReturnType<typeof useLobbySync>
const labels = {
  idle: '等待对局开始',
  live: '游戏进行中',
  timeout: '连接超时',
  certificate: '证书校验失败',
  unavailable: '对局接口暂不可用',
}
const modes: Record<string, string> = {
  CLASSIC: '召唤师峡谷',
  ARAM: '极地大乱斗',
  CHERRY: '斗魂竞技场',
}
function clock(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false })
}
export function stateText(game: Game) {
  if (!game.enabled) return '检测未开启'
  return game.current ? labels[game.current.state] : '检测中…'
}

function lobbyStatus({
  link,
  busy,
  pendingSource,
  error,
  isWaiting,
  waitingFor,
  attempt,
}: Sync) {
  if (isWaiting) {
    if (busy || attempt === 1) return '正在检查本机大厅…'
    if (waitingFor === 'starting') return '等待大厅初始化'
    return waitingFor === 'login' ? '等待账号登录' : '等待客户端启动'
  }
  if (busy)
    return link || pendingSource
      ? '正在同步战绩…'
      : '正在识别大厅，未就绪时将自动重试…'
  if (link)
    return error
      ? '待复核 · 战绩刷新失败'
      : (link.server.trim() || '区服待确认') + ' · 已同步 ' + link.count + ' 局'
  return pendingSource ? '已识别大厅 · 战绩未同步' : '未连接大厅'
}

function SourceTitle({ isLive = false }: { isLive?: boolean }) {
  return (
    <div className="source-title">
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      >
        <path
          d={
            isLive
              ? 'M1 12h5l3-9 5 18 3-9h6'
              : 'M3 4h18v13H3zM8 21h8m-4-4v4M3 13h18'
          }
        />
      </svg>
      <h2>{isLive ? '本机对局' : '国服大厅'}</h2>
      <small>{isLive ? 'LIVE CLIENT' : 'LEAGUE CLIENT'}</small>
    </div>
  )
}

function AutoConnect({ sync }: { sync: Sync }) {
  return (
    <div className="auto-connect">
      <label>
        启动时自动连接大厅
        <input
          type="checkbox"
          role="switch"
          checked={sync.autoConnect}
          disabled={!window.riftlens || (sync.busy && !sync.isWaiting)}
          onChange={(event) => sync.changeAutoConnect(event.target.checked)}
          aria-describedby="auto-connect-note"
        />
      </label>
      <small id="auto-connect-note">
        {sync.autoConnect
          ? '取消等待或断开后，本次不再自动连接。下次启动仍会尝试。'
          : '开启后立即尝试，今后启动时也会连接。仅同步战绩，不启用大厅操作。'}
      </small>
      {sync.settingError && <p role="alert">{sync.settingError}</p>}
    </div>
  )
}

export function Connections({
  game,
  sync,
  open,
}: {
  game: Game
  sync: Sync
  open: () => void
}) {
  const current = game.current
  const live = current?.state === 'live' ? current : null
  const link = sync.link
  const isStale = !!link && !!sync.error
  const checking = sync.busy || sync.attempt === 1
  const hasLobby = !!link || !!sync.pendingSource
  const loaded = link ? Object.keys(link.boards).length : 0
  const failed = link ? Object.values(link.errors).filter(Boolean).length : 0
  return (
    <div className="wide sources">
      <div className="line sources-heading">
        <h1>本机数据源</h1>
        {window.riftlens && (
          <DiagnosticExport isSyncing={sync.busy} bridge={window.riftlens} />
        )}
      </div>
      <p>登录英雄联盟国服后即可同步战绩。对局检测可单独开启。</p>
      {!window.riftlens && (
        <p role="alert">
          浏览器预览仅支持手动导入，请使用 RiftLens 桌面版连接本机。
        </p>
      )}
      <div className="connections">
        <section aria-label="国服大厅">
          <SourceTitle />
          <h3
            role="status"
            className={
              sync.isWaiting || isStale ? 'waiting' : link ? 'active' : ''
            }
          >
            {lobbyStatus(sync)}
          </h3>
          {sync.isWaiting ? (
            <p>
              {checking
                ? '正在核对客户端和登录状态。'
                : '请保持大厅开启并进入大区主页。'}
              每轮结束后间隔 {sync.retrySeconds} 秒，
              {checking ? '当前' : '下次'}为第 {sync.attempt} /{' '}
              {sync.maxAttempts} 次检查。
            </p>
          ) : link && isStale ? (
            <p>
              当前为 {clock(link.updated)}{' '}
              的旧快照。大厅操作已停止，刷新成功后需重新授权。
            </p>
          ) : link ? (
            <p>
              {link.viaFolder ? '游戏目录连接' : '进程连接'} · 上次成功{' '}
              {clock(link.updated)}，跳过 {link.skipped}{' '}
              局。每分钟自动刷新，切换账号或大区后需重新连接。
            </p>
          ) : sync.pendingSource ? (
            <p>
              {sync.pendingSource === 'folder' ? '游戏目录连接' : '进程连接'} ·
              已读取本人资料，战绩和大区尚未完成核对。
            </p>
          ) : !sync.error && !sync.busy ? (
            <p>
              进入大区主页后连接，读取本人最近 20 局，自动补齐双方阵容。
              如未找到大厅，可选择游戏目录。
            </p>
          ) : null}
          {link && !isStale && (
            <div className="roster-progress">
              双方阵容 {loaded} / {link.count} 局
              {loaded + failed < link.count ? ' · 正在自动补齐' : ''}
              {failed > 0 ? ' · ' + failed + ' 局未取得，可在计分板重试' : ''}
              <progress
                aria-label="双方阵容加载进度"
                value={loaded}
                max={link.count}
              />
            </div>
          )}
          {sync.error && !sync.busy && <p role="alert">{sync.error}</p>}
          <small>
            {link
              ? '档案 ' + link.id.slice(0, 8).toUpperCase() + ' · 暂存于内存'
              : '仅访问本机大厅 · 不保存登录凭据'}
          </small>
          <div className="actions">
            {link && (
              <button onClick={open} className={isStale ? '' : 'primary'}>
                查看复盘
              </button>
            )}
            <button
              disabled={sync.busy || !window.riftlens}
              className={link && !isStale ? '' : 'primary'}
              onClick={() => void sync.refresh()}
            >
              {link
                ? isStale
                  ? '重试刷新'
                  : '立即刷新'
                : sync.pendingSource
                  ? '重试战绩'
                  : '连接国服大厅'}
            </button>
            {!hasLobby && (
              <button
                disabled={sync.busy || !window.riftlens}
                onClick={() => void sync.chooseFolder()}
              >
                选择游戏目录
              </button>
            )}
            {(hasLobby || (sync.busy && !sync.isWaiting)) && (
              <button onClick={sync.stop}>断开连接</button>
            )}
            {sync.autoConnect && !hasLobby && !sync.isWaiting && (
              <button onClick={sync.startWaiting} disabled={sync.busy}>
                重新等待
              </button>
            )}
          </div>
          <AutoConnect sync={sync} />
        </section>
        <section aria-label="本机对局">
          <SourceTitle isLive />
          <h3 role="status" className={live ? 'active' : ''}>
            {stateText(game)}
          </h3>
          {live ? (
            <div>
              <b>
                {live.player?.name ?? '本人资料暂不可用'}
                {live.player?.level ? ' · 等级 ' + live.player.level : ''}
              </b>
              <p>
                {modes[live.mode] ?? live.mode}　{Math.floor(live.seconds / 60)}
                :{String(live.seconds % 60).padStart(2, '0')}
              </p>
            </div>
          ) : (
            <p>
              每 5
              秒检查一次。进入游戏后显示本人名称、等级、模式和对局时间。匹配和选人时会保持等待。
            </p>
          )}
          <small>
            {game.checked
              ? '最近检查 ' + clock(game.checked)
              : '仅访问本机 · 不读取登录凭据'}
          </small>
          <button disabled={!window.riftlens} onClick={game.toggle}>
            {game.enabled ? '关闭检测' : '开启对局检测'}
          </button>
        </section>
      </div>
      <footer>
        退出应用、切换数据源或保存快照后，大厅同步会停止。断开后保留离线快照，可在「本地档案」清除。
      </footer>
    </div>
  )
}
