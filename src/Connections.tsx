import type { useArchiveSync, useGame } from './sources.ts'

type Game = ReturnType<typeof useGame>
type Sync = ReturnType<typeof useArchiveSync>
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
  return (
    <div className="wide sources">
      <h1>连接与同步</h1>
      <p>本机游戏和历史战绩分别读取。游戏中的昵称不会用于匹配档案。</p>
      {!window.riftlens && (
        <p role="alert">
          浏览器预览仅支持手动导入，请使用 RiftLens 桌面版连接本机。
        </p>
      )}
      <div className="connections">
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
        <section>
          <div className="line">
            <h2>战绩同步</h2>
            <small>LEAGUEBUDDY</small>
          </div>
          <h3 className={link && !sync.error ? 'active' : ''}>
            {link
              ? sync.error
                ? '等待重试'
                : '已关联 · ' + link.id.slice(0, 8).toUpperCase()
              : '未关联汇总档'}
          </h3>
          {link ? (
            <p>
              最近读取 {clock(link.updated)}，跳过 {link.skipped} 局。每 10
              秒检查一次文件变化，自动载入最新 100 局。
            </p>
          ) : (
            <p>
              选择 LeagueBuddy 正在更新的 db 目录下的 lol-matches-*.json
              汇总档。本次运行只读跟踪该文件，不会自动写入本地档案。
            </p>
          )}
          {sync.error && <p role="alert">{sync.error}</p>}
          <small>
            {link
              ? '最近检查 ' + clock(link.checked)
              : '需先在 LeagueBuddy 中完成战绩同步'}
          </small>
          <div className="actions">
            {link ? (
              <>
                <button onClick={open} className="primary">
                  查看复盘
                </button>
                <button
                  disabled={sync.busy}
                  onClick={() => void sync.refresh(false, true)}
                >
                  立即刷新
                </button>
                <button onClick={sync.stop}>解除关联</button>
              </>
            ) : (
              <button
                disabled={sync.busy || !window.riftlens}
                className="primary"
                onClick={() => void sync.refresh(true)}
              >
                关联汇总档
              </button>
            )}
          </div>
        </section>
      </div>
      <footer>
        退出应用后自动停止。切换数据来源、打开已保存档案或保存当前快照时，将停止跟踪原文件。单次导入仍可使用右上角「导入战绩」。
      </footer>
    </div>
  )
}
