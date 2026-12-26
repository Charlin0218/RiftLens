import { useEffect, useRef, useState } from 'react'

import { heroes } from './champions.ts'
import { MatchCenter } from './MatchCenter.tsx'
import { Portrait, type AwardAnimation } from './MatchIcons.tsx'
import { PlayerMark } from './PlayerMark.tsx'
import { PlayerInspector } from './PlayerHistory.tsx'
import {
  playerTab,
  queryStatus,
  rankText,
  samplePlayers,
  type PlayerProfile,
  type PlayerTab,
} from './playerView.ts'
import type { Match } from './review.ts'
import type { SourceBridge } from './sources.ts'
import { centerGames } from './teamStats.ts'
import { usePlayerView, type usePlayerTabs } from './usePlayerTabs.ts'
import './players-page.css'

type Props = {
  bridge?: SourceBridge
  demoMode: boolean
  own: Match[]
  workspace: ReturnType<typeof usePlayerTabs>
  awards: Omit<AwardAnimation, 'gameId'>
  changed: () => void
  connect: () => void
}
function Rank({
  rank,
  label,
}: {
  rank?: PlayerProfile['solo']
  label: string
}) {
  const games =
    rank?.wins != null && rank?.losses != null ? rank.wins + rank.losses : null
  return (
    <div className="profile-rank">
      <small>
        {label}
        {!!games && rank?.wins != null
          ? ' · ' + Math.round((rank.wins * 100) / games) + '% 胜率'
          : ''}
      </small>
      <b>{rankText(rank ?? null)}</b>
    </div>
  )
}
function Results({
  bridge,
  workspace,
  demoMode,
  own,
  changed,
  awards,
  refresh,
}: Props & { refresh: () => void }) {
  const { tab, turn } = workspace
  const { profile, infoStatus, view } = usePlayerView(
    tab,
    bridge,
    demoMode,
    own,
  )
  const isOther = tab.key !== 'self'
  const name = profile?.name ?? tab.name
  const games = centerGames(view.matches, view.boards, isOther)
  const viewer = { key: tab.key, page: tab.page }
  return (
    <>
      <section className="player-profile" aria-label="玩家资料">
        <div className="profile-identity">
          <h2 title={name}>{name}</h2>
          <small>
            {demoMode ? '演示玩家' : isOther ? '同区玩家' : '当前账号'}
            {profile?.level != null ? ' · Lv.' + profile.level : ''}
          </small>
        </div>
        {profile ? (
          <>
            <Rank label="单双排" rank={profile.solo} />
            <Rank label="灵活组排" rank={profile.flex} />
            <div className="profile-mastery">
              <small>英雄成就</small>
              {profile.mastery?.length ? (
                <div>
                  {profile.mastery.map((row) => (
                    <span
                      key={row.championId}
                      title={
                        (heroes[row.championId] ?? '英雄') +
                        ' · ' +
                        row.points.toLocaleString('zh-CN') +
                        ' 点'
                      }
                    >
                      <Portrait id={row.championId} />
                      {row.level ?? '—'}
                    </span>
                  ))}
                </div>
              ) : (
                <b>{profile.mastery ? '暂无记录' : '—'}</b>
              )}
            </div>
          </>
        ) : (
          <span className="player-info-status">
            {demoMode
              ? '以下为合成对局，段位与成就需连接大厅。'
              : '资料 · ' + queryStatus(infoStatus)}
          </span>
        )}
        {bridge && isOther && view.status === 'ready' && (
          <PlayerMark bridge={bridge} name={name} playerKey={tab.key} />
        )}
        <div className="page-buttons">
          <button
            aria-label="上一页"
            disabled={tab.page === 0}
            onClick={() => turn(tab.page - 1)}
          >
            ‹
          </button>
          <span>第 {tab.page + 1} 页</span>
          <button
            aria-label="下一页"
            disabled={!view.hasMore}
            onClick={() => turn(tab.page + 1, view.ids)}
          >
            ›
          </button>
          <button disabled={view.status === 'loading'} onClick={refresh}>
            刷新
          </button>
        </div>
      </section>
      {games.length > 0 && (demoMode || view.loader) ? (
        <PlayerInspector
          own={games.map((game) => game.match)}
          isDemo={demoMode}
          onChanged={changed}
          openPage={(member) => {
            const target = member.isSelf ? tab : playerTab(member)
            if (target) workspace.open(target)
          }}
        >
          <MatchCenter
            awards={awards}
            games={games}
            initial={0}
            reviewLatest={false}
            source={
              demoMode
                ? { kind: 'demo', viewer }
                : {
                    kind: 'lobby',
                    viewer,
                    loader: view.loader!,
                    errors: view.errors,
                  }
            }
            sourceLabel={
              (demoMode ? '演示' : '同区') + ' · 第 ' + (tab.page + 1) + ' 页'
            }
          />
        </PlayerInspector>
      ) : (
        <section className="player-empty" role="status">
          {view.status === 'ready'
            ? '本页没有新增对局'
            : queryStatus(view.status)}
        </section>
      )}
    </>
  )
}
function TabButton({
  item,
  workspace,
  demoMode,
}: {
  item: PlayerTab
  workspace: Props['workspace']
  demoMode: boolean
}) {
  const id = item.key
  const active = workspace.tab.key === id
  return (
    <div className={'player-tab' + (active ? ' active' : '')}>
      <button
        aria-pressed={active}
        title={item.name}
        onClick={() => workspace.open(item)}
      >
        {id === 'self' ? '本人' : item.name}
      </button>
      {!demoMode && id !== 'self' && (
        <button
          aria-label={'关闭 ' + item.name}
          onClick={() => workspace.close(id)}
        >
          ×
        </button>
      )}
    </div>
  )
}
export function PlayersPage(props: Props) {
  const { bridge, demoMode, workspace, connect } = props
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [revision, refresh] = useState(0)
  const generation = useRef(0)
  const active = workspace.tab.key
  const pending = status === 'loading'
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    strip.current
      ?.querySelector('.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    setStatus('')
    return () => {
      generation.current++
    }
  }, [active])
  async function search() {
    const text = query.trim()
    if (demoMode) {
      const found = samplePlayers().find((row) => row.name === text)
      if (found) {
        workspace.open(found)
        setStatus('')
        setQuery('')
      } else setStatus('demo')
      return
    }
    if (!bridge || pending) return
    if (!/^[^#]+#[^#]+$/.test(text)) return setStatus('format')
    const request = ++generation.current
    setStatus('loading')
    try {
      const reply = await bridge.findPlayer(text)
      if (request !== generation.current) return
      if (reply.state !== 'ready') return setStatus(reply.state)
      setStatus('')
      workspace.open({ key: reply.playerKey, name: reply.name, page: 0 })
      setQuery('')
    } catch (error) {
      console.warn(
        '玩家查询失败',
        error instanceof Error ? error.name : '未知错误',
      )
      if (request === generation.current) setStatus('unavailable')
    }
  }
  return (
    <div className="players-page">
      <div className="player-search">
        <h1>玩家查询</h1>
        {demoMode || bridge ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void search()
            }}
          >
            <input
              value={query}
              maxLength={50}
              spellCheck={false}
              autoComplete="off"
              aria-label="Riot ID"
              placeholder={demoMode ? '搜索演示玩家' : '完整玩家名#标签'}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button disabled={pending}>
              {pending ? '查询中…' : '精确查询'}
            </button>
          </form>
        ) : (
          <button onClick={connect}>连接大厅</button>
        )}
      </div>
      {status && !pending && (
        <div className="query-error" role="alert">
          {queryStatus(status)}
          <button aria-label="关闭查询提示" onClick={() => setStatus('')}>
            ×
          </button>
        </div>
      )}
      {demoMode || bridge ? (
        <>
          <div className="player-tabs-frame">
            <div
              className="player-tabs"
              role="group"
              aria-label="已打开的玩家"
              ref={strip}
            >
              {workspace.tabs.map((item) => (
                <TabButton
                  item={item}
                  key={item.key}
                  workspace={workspace}
                  demoMode={demoMode}
                />
              ))}
            </div>
          </div>
          <Results
            key={[active, workspace.tab.page, revision].join(':')}
            {...props}
            refresh={() => refresh((value) => value + 1)}
          />
        </>
      ) : (
        <section className="player-empty">
          连接当前大区后，可从战绩或对局中打开已公开的玩家资料。
        </section>
      )}
    </div>
  )
}
