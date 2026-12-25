import { useEffect, useState } from 'react'

import { ChampionArt } from './ChampionArt.tsx'
import { Portrait } from './MatchIcons.tsx'
import { date, duration, hero, kda, mode, outcome } from './matches.ts'
import type { Match } from './review.ts'
import { toolText, type ToolAccess } from './toolQueries.ts'
import { useToolAction, useToolRead } from './useTools.ts'

const statusText = {
  checking: '大厅正在检查录像',
  found: '已找到录像',
  download: '可申请下载',
  downloading: '下载中',
  watch: '录像已下载',
  incompatible: '版本不兼容',
}
function ReplayStatus({ match, access }: { match: Match; access: ToolAccess }) {
  const gameId = String(match.gameId)
  const { result, loadedRevision, reload } = useToolRead(
    () => access.bridge.replay(access.account, gameId),
    gameId,
    (data) =>
      data.state === 'ready' &&
      ['checking', 'found', 'downloading'].includes(data.status),
  )
  const [expectedRevision, setExpectedRevision] = useState<number>()
  const refresh = () => {
    setExpectedRevision((loadedRevision ?? 0) + 1)
    reload()
  }
  const { notice, actionState, clearNotice, pending, submit } = useToolAction(
    access,
    refresh,
  )
  useEffect(() => {
    if (
      actionState === 'replayPlaying' &&
      loadedRevision !== undefined &&
      (expectedRevision === undefined || loadedRevision >= expectedRevision)
    ) {
      clearNotice()
      setExpectedRevision(undefined)
    }
  }, [actionState, clearNotice, expectedRevision, loadedRevision])
  const replay = result?.state === 'ready' ? result : null
  return (
    <div className="replay-info">
      <div className="replay-hero hero">
        <ChampionArt key={match.championId} championId={match.championId} />
        <small>
          {mode(match)} · {date(match)}
        </small>
        <h2>
          {hero(match)}{' '}
          <span className={outcome(match).style}>{outcome(match).label}</span>
        </h2>
        <span>
          {kda(match)}　·　{duration(match)}
        </span>
      </div>
      <div className="tool-line">
        <h2>对局录像</h2>
        <small>#{gameId}</small>
        <button
          className="tool-push"
          onClick={refresh}
          disabled={!result || pending}
        >
          刷新状态
        </button>
      </div>
      <div className="replay-state" role="status">
        {replay ? (
          <>
            <b>{statusText[replay.status]}</b>
            {replay.downloadProgress !== null && (
              <div className="tool-line">
                <progress max="100" value={replay.downloadProgress} />
                {replay.downloadProgress}%
              </div>
            )}
            <div>
              <small>对局版本　{replay.gameVersion ?? '—'}</small>
              <small>客户端版本　{replay.clientVersion ?? '—'}</small>
            </div>
            {!replay.canDownload &&
              !replay.canWatch &&
              ['watch', 'download'].includes(replay.status) && (
                <p>
                  请检查客户端是否空闲、录像功能是否开启，以及对局和当前版本是否一致。
                </p>
              )}
          </>
        ) : result?.state === 'missing' ? (
          <>
            这局没有可用的录像记录。可尝试让客户端创建索引，再检查录像是否可用。
          </>
        ) : (
          toolText(result?.state ?? 'loading')
        )}
      </div>
      <div className="tool-line">
        {result?.state === 'missing' && (
          <button
            className="primary"
            disabled={pending}
            onClick={() => void submit('prepare', gameId)}
          >
            创建录像索引
          </button>
        )}
        {replay?.canDownload && (
          <button
            className="primary"
            disabled={pending}
            onClick={() => void submit('download', gameId)}
          >
            下载录像
          </button>
        )}
        {replay?.canWatch && (
          <button
            className="primary"
            disabled={pending}
            onClick={() => void submit('watch', gameId)}
          >
            播放录像
          </button>
        )}
        <small role="status">{pending ? '等待大厅确认…' : notice}</small>
      </div>
    </div>
  )
}
export function ReplayTools({
  access,
  matches,
  initial,
}: {
  access: ToolAccess
  matches: Match[]
  initial?: string
}) {
  const [selected, setSelected] = useState(
    initial ?? String(matches[0]?.gameId ?? ''),
  )
  const match = matches.find((game) => String(game.gameId) === selected)
  return (
    <div className="replay-layout">
      <div className="tool-rail" aria-label="选择录像对局">
        <strong>近期对局 · {matches.length}</strong>
        <div className="tool-scroll">
          {matches.map((game) => (
            <button
              key={game.gameId}
              aria-pressed={game === match}
              onClick={() => setSelected(String(game.gameId))}
            >
              <Portrait id={game.championId} />
              <span>
                {hero(game)}
                <small>
                  {date(game)} · {mode(game)}
                </small>
              </span>
              <small className={outcome(game).style}>
                {outcome(game).label}
              </small>
            </button>
          ))}
        </div>
      </div>
      {match ? (
        <ReplayStatus key={selected} access={access} match={match} />
      ) : (
        <p>请选择当前列表中的对局。</p>
      )}
    </div>
  )
}
