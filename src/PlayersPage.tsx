import { useEffect, useMemo, useState } from 'react'

import type { SourceBridge } from './sources.ts'
import { demo } from './matches.ts'
import { demoBoard } from './demoBoard.ts'
import { date, duration, hero, kda, mode } from './matches.ts'
import type { Match } from './review.ts'
import './players-page.css'

type Profile = {
  state: string
  name?: string
  level?: number | null
  iconId?: number | null
  solo?: {
    tier: string
    division: string
    lp: number
    wins: number
    losses: number
  } | null
  flex?: {
    tier: string
    division: string
    lp: number
    wins: number
    losses: number
  } | null
  mastery?: { championId: number; level: number; points: number }[] | null
}
type Target = {
  key: string
  name: string
  isSelf: boolean
  championId?: number | null
}
type Props = {
  bridge?: SourceBridge
  demoMode: boolean
  own: Match[]
  onOpenMatch?: (gameId: string) => void
}

function stateText(state: string) {
  return (
    (
      {
        loading: '正在查询…',
        offline: '桌面桥接不可用',
        invalid: '请输入完整的 Riot ID，例如 玩家名#1234',
        format: 'Riot ID 格式不正确',
        hidden: '该玩家未公开资料',
        denied: '客户端拒绝查询该玩家',
        region: '当前区服不支持该查询',
        unsupported: '当前客户端不支持精确查询',
        changed: '登录账号或区服已变化',
        unavailable: '大厅暂不可用',
        limited: '请求较频繁，请稍后重试',
      } as Record<string, string>
    )[state] ?? '暂时无法查询'
  )
}

function DemoPage({ target, matches }: { target: Target; matches: Match[] }) {
  return (
    <MatchList
      target={target}
      matches={matches}
      hasMore={false}
      loading={false}
    />
  )
}

function MatchList({
  target,
  matches,
  hasMore,
  loading,
  next,
}: {
  target: Target
  matches: Match[]
  hasMore: boolean
  loading: boolean
  next?: () => void
}) {
  return (
    <section className="player-matches" aria-label={target.name + '的战绩'}>
      <div className="player-section-heading">
        <h2>近期战绩</h2>
        <small>只展示当前查询范围，缺失字段显示为 —</small>
      </div>
      {matches.length ? (
        matches.map((match) => (
          <article
            className={'player-match ' + (match.win ? 'win' : 'loss')}
            key={String(match.gameId)}
          >
            <div>
              <b>{match.win ? '胜利' : '失败'}</b>
              <small>
                {mode(match)} · {date(match)} · {duration(match)}
              </small>
            </div>
            <strong>{hero(match)}</strong>
            <span className="player-kda">{kda(match)}</span>
            <span>补刀 {match.cs ?? '—'}</span>
            <span>
              参团{' '}
              {match.killParticipation == null
                ? '—'
                : Math.round(match.killParticipation * 100) + '%'}
            </span>
          </article>
        ))
      ) : (
        <p className="player-empty">没有可显示的公开战绩。</p>
      )}
      {hasMore && (
        <button disabled={loading} onClick={next}>
          {loading ? '读取中…' : '加载更多'}
        </button>
      )}
    </section>
  )
}

export function PlayersPage({ bridge, demoMode, own }: Props) {
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<Target | null>(
    demoMode ? { key: 'self', name: '峡谷旅人', isSelf: true } : null,
  )
  const [profile, setProfile] = useState<Profile | null>(null)
  const [matches, setMatches] = useState<Match[]>(demoMode ? own : [])
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const demoTargets = useMemo(() => {
    if (!demoMode) return []
    const board = demoBoard(demo()[0])
    return board.members
      .filter((member) => member.name)
      .slice(0, 5)
      .map((member) => ({
        key: member.playerKey!,
        name: member.name!,
        isSelf: false,
        championId: member.championId,
      }))
  }, [demoMode])

  async function open(next: Target, reset = true) {
    setTarget(next)
    setStatus('')
    if (reset) {
      setPage(0)
      setMatches([])
    }
    if (demoMode) {
      const source = demo()
      const nextMatches: Match[] = next.isSelf
        ? own
        : (source
            .map((match) => {
              const member = demoBoard(match).members.find(
                (row) => row.playerKey === next.key || row.name === next.name,
              )
              return member
                ? {
                    ...match,
                    championId: member.championId,
                    kills: member.kills ?? 0,
                    deaths: member.deaths ?? 0,
                    assists: member.assists ?? 0,
                    win: match.win,
                    cs: member.cs ?? null,
                    goldEarned: member.gold ?? null,
                    damageDealt: member.damage ?? null,
                    damageTaken: member.damageTaken ?? null,
                  }
                : null
            })
            .filter((match) => match !== null) as Match[])
      setMatches(nextMatches)
      setProfile({
        state: 'ready',
        name: next.name,
        level: null,
        solo: null,
        flex: null,
        mastery: null,
      })
      return
    }
    if (!bridge) {
      setStatus('offline')
      return
    }
    setLoading(true)
    try {
      const [info, pageResult] = await Promise.all([
        bridge.playerProfile(next.key),
        bridge.playerPage(next.key, 0),
      ])
      if (info.state !== 'ready' || pageResult.state !== 'ready') {
        setStatus(info.state !== 'ready' ? info.state : pageResult.state)
        return
      }
      setProfile(info as Profile)
      setMatches(pageResult.matches as Match[])
      setHasMore(pageResult.hasMore)
    } catch (error) {
      console.warn(
        '玩家页读取失败',
        error instanceof Error ? error.name : '未知错误',
      )
      setStatus('unavailable')
    } finally {
      setLoading(false)
    }
  }

  async function search() {
    if (demoMode) {
      const found = demoTargets.find((item) => item.name.includes(query.trim()))
      if (found) return open(found)
      setStatus('invalid')
      return
    }
    if (!bridge || !query.includes('#')) {
      setStatus('format')
      return
    }
    setLoading(true)
    try {
      const result = await bridge.findPlayer(query.trim())
      if (result.state !== 'ready') {
        setStatus(result.state)
        return
      }
      await open({ key: result.playerKey, name: result.name, isSelf: false })
    } catch (error) {
      console.warn(
        '玩家精确查询失败',
        error instanceof Error ? error.name : '未知错误',
      )
      setStatus('unavailable')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (demoMode && target) void open(target)
  }, [demoMode])

  return (
    <main className="players-page wide">
      <section className="player-search">
        <div>
          <h1>玩家查询</h1>
          <p>按 Riot ID 精确查询同区公开资料。不会退回到本人数据。</p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void search()
          }}
        >
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={demoMode ? '搜索演示玩家' : '玩家名#标签'}
            aria-label="Riot ID"
          />
          <button disabled={loading}>{loading ? '查询中…' : '精确查询'}</button>
        </form>
        {status && (
          <p role="alert">
            {stateText(status)}{' '}
            <button onClick={() => setStatus('')}>关闭</button>
          </p>
        )}
      </section>
      {demoMode && demoTargets.length > 0 && (
        <nav className="player-tabs" aria-label="演示玩家">
          <button
            className={target?.isSelf ? 'active' : ''}
            onClick={() =>
              void open({ key: 'self', name: '峡谷旅人', isSelf: true })
            }
          >
            本人
          </button>
          {demoTargets.map((item) => (
            <button
              className={target?.key === item.key ? 'active' : ''}
              key={item.key}
              onClick={() => void open(item)}
            >
              {item.name}
            </button>
          ))}
        </nav>
      )}
      {target && (
        <section className="player-profile">
          <div className="player-profile-title">
            <div>
              <h2>{profile?.name ?? target.name}</h2>
              <small>
                {target.isSelf ? '当前登录账号' : '同区公开资料'} ·{' '}
                {profile?.level ? '等级 ' + profile.level : '等级未提供'}
              </small>
            </div>
            <span>{profile?.state === 'ready' ? '已核对' : ''}</span>
          </div>
          <div className="player-profile-stats">
            <div>
              <small>单双排</small>
              <b>
                {profile?.solo
                  ? profile.solo.tier +
                    ' ' +
                    profile.solo.division +
                    ' · ' +
                    profile.solo.lp +
                    ' LP'
                  : '—'}
              </b>
            </div>
            <div>
              <small>灵活组排</small>
              <b>
                {profile?.flex
                  ? profile.flex.tier +
                    ' ' +
                    profile.flex.division +
                    ' · ' +
                    profile.flex.lp +
                    ' LP'
                  : '—'}
              </b>
            </div>
            <div>
              <small>英雄熟练度</small>
              <b>
                {profile?.mastery?.length
                  ? profile.mastery
                      .map(
                        (item) =>
                          hero({ championId: item.championId } as Match) +
                          ' ' +
                          item.points,
                      )
                      .join(' · ')
                  : '—'}
              </b>
            </div>
          </div>
        </section>
      )}
      {target &&
        (demoMode ? (
          <DemoPage target={target} matches={matches} />
        ) : (
          <MatchList
            target={target}
            matches={matches}
            hasMore={hasMore}
            loading={loading}
            next={async () => {
              if (!bridge || !target) return
              setLoading(true)
              try {
                const result = await bridge.playerPage(target.key, page + 1)
                if (result.state === 'ready') {
                  setPage((value) => value + 1)
                  setMatches((current) => [
                    ...current,
                    ...(result.matches as Match[]).filter(
                      (item) =>
                        !current.some(
                          (row) => String(row.gameId) === String(item.gameId),
                        ),
                    ),
                  ])
                  setHasMore(result.hasMore)
                } else setStatus(result.state)
              } finally {
                setLoading(false)
              }
            }}
          />
        ))}
    </main>
  )
}
