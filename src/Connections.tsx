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

function lobbyStatus({ link, busy, pendingSource, error }: Sync) {
  if (busy)
    return link || pendingSource
      ? '正在同步战绩…'
      : '正在识别大厅，未就绪时将自动重试…'
  if (link)
    return error
      ? '战绩刷新失败'
      : link.server + ' · 已同步 ' + link.count + ' 局'
  return pendingSource ? '已识别大厅 · 战绩未同步' : '未连接大厅'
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
  const hasLobby = !!link || !!sync.pendingSource
  const loaded = link ? Object.keys(link.boards).length : 0
  const failed = link ? Object.values(link.errors).filter(Boolean).length : 0
  return (
    <div className="wide sources">
      <div className="line sources-heading">
        <h1>连接与同步</h1>
        {window.riftlens && (
          <DiagnosticExport isSyncing={sync.busy} bridge={window.riftlens} />
        )}
      </div>
      <p>先在本机登录英雄联盟国服。大厅战绩和对局检测可分别开启。</p>
      {!window.riftlens && (
        <p role="alert">
          浏览器预览仅支持手动导入，请使用 RiftLens 桌面版连接本机。
        </p>
      )}
      <div className="connections">
        <section>
          <div className="line">
            <h2>国服大厅</h2>
            <small>LEAGUE CLIENT</small>
          </div>
          <h3 className={link && !sync.error ? 'active' : ''}>
            {lobbyStatus(sync)}
          </h3>
          {link ? (
            <p>
              {link.viaFolder ? '游戏目录连接' : '进程连接'} · 上次成功{' '}
              {clock(link.updated)}，跳过 {link.skipped}{' '}
              局。每分钟自动刷新，切换账号或大区后需重新连接。
            </p>
          ) : sync.pendingSource ? (
            <p>
              {sync.pendingSource === 'folder' ? '游戏目录连接' : '进程连接'} ·
              已读取本人资料。 同步成功前不会启用大厅自动操作。
            </p>
          ) : !sync.error && !sync.busy ? (
            <p>
              进入大区主页后连接，读取当前账号最近 20 局。
              自动连接会检查正在运行的大厅和对应的游戏目录，无需预先绑定文件夹。
            </p>
          ) : null}
          {link && (
            <p>
              双方阵容 {loaded} / {link.count} 局
              {loaded + failed < link.count ? ' · 正在自动补齐' : ''}
              {failed > 0 ? ' · ' + failed + ' 局未取得，可在计分板重试' : ''}
            </p>
          )}
          {sync.error && !sync.busy && <p role="alert">{sync.error}</p>}
          <small>
            {link
              ? '档案 ' + link.id.slice(0, 8).toUpperCase() + ' · 暂存于内存'
              : '仅访问本机大厅 · 不保存登录凭据'}
          </small>
          <div className="actions">
            {link && (
              <button onClick={open} className="primary">
                查看复盘
              </button>
            )}
            <button
              disabled={sync.busy || !window.riftlens}
              className={link ? '' : 'primary'}
              onClick={() => void sync.refresh()}
            >
              {link
                ? '立即刷新'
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
            {(hasLobby || sync.busy) && (
              <button onClick={sync.stop}>断开连接</button>
            )}
          </div>
        </section>
        <section>
          <div className="line">
            <h2>本机对局</h2>
            <small>LIVE CLIENT</small>
          </div>
          <h3 className={live ? 'active' : ''}>{stateText(game)}</h3>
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
              秒检查本机游戏接口。进入实际对局后显示本人名称、等级、游戏模式和时间。大厅、选人阶段可能显示等待。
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
        关闭应用、切换数据源或保存当前快照后停止大厅同步。断开连接会保留已读取的列表，可在「本地档案」清除。
      </footer>
    </div>
  )
}
