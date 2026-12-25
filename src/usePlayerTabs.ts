import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useBlockedPlayers } from './PlayerAccess.tsx'
import type { Board } from '../desktop/lobby.cts'
import {
  checkedPage,
  getPlayerBoard,
  previewPlayer,
  samplePlayers,
  type PlayerProfile,
  type PlayerTab,
} from './playerView.ts'
import type { Match } from './review.ts'
import { rosterLoader, rosterError } from './rosterLoader.ts'
import type { SourceBridge } from './sources.ts'

type Session = { scope: string; tabs: PlayerTab[]; active: string }
function initial(scope: string, isDemo: boolean): Session {
  return {
    scope,
    active: 'self',
    tabs: [
      { key: 'self', name: isDemo ? '峡谷旅人' : '本人', page: 0 },
      ...(isDemo ? samplePlayers() : []),
    ],
  }
}
function release(key: string) {
  void window.riftlens
    ?.closePlayer(key)
    .catch((error) =>
      console.warn(
        '关闭玩家页失败',
        error instanceof Error ? error.name : '未知错误',
      ),
    )
}
export function usePlayerTabs(scope: string, isDemo: boolean) {
  const [session, save] = useState(() => initial(scope, isDemo))
  const current = session.scope === scope ? session : initial(scope, isDemo)
  if (current !== session) save(current)
  // A lookup can finish after a background tab was closed, without changing active.
  const latest = useRef(current)
  useLayoutEffect(() => {
    latest.current = current
  }, [current])
  const tab =
    current.tabs.find((item) => item.key === current.active) ?? current.tabs[0]
  function open(target: PlayerTab) {
    if (latest.current.scope !== scope) return
    // Send the claim before React unmounts the roster and releases its keys.
    if (!isDemo && target.key !== 'self') {
      void window.riftlens?.retainPlayer(target.key).catch((error) =>
        console.warn(
          '玩家页接管失败',
          error instanceof Error ? error.name : '未知错误',
        ),
      )
    }
    const tabs = latest.current.tabs.slice()
    if (!tabs.some((item) => item.key === target.key)) {
      if (tabs.length >= 10) release(tabs.splice(1, 1)[0].key)
      tabs.push(target)
    }
    save({ scope, active: target.key, tabs })
    window.scrollTo(0, 0)
  }
  function close(key: string) {
    if (key === 'self') return
    const index = current.tabs.findIndex((item) => item.key === key)
    const tabs = current.tabs.filter((item) => item.key !== key)
    if (index < 0) return
    if (!isDemo) release(key)
    save({
      scope,
      tabs,
      active:
        current.active === key
          ? tabs[Math.max(0, index - 1)].key
          : current.active,
    })
  }
  function turn(page: number, previousIds?: string[]) {
    if (!Number.isInteger(page) || page < 0 || page > 99) return
    save({
      ...current,
      tabs: current.tabs.map((item) =>
        item === tab ? { ...tab, page, previousIds } : item,
      ),
    })
    window.scrollTo(0, 0)
  }
  return { tab, tabs: current.tabs, open, close, turn }
}

type View = {
  matches: Match[]
  boards: Record<string, Board>
  errors: Record<string, string>
  loader?: ReturnType<typeof rosterLoader>
  hasMore: boolean
  ids: string[]
  status: string
}
function empty(status: string): View {
  return {
    matches: [],
    boards: {},
    errors: {},
    hasMore: false,
    ids: [],
    status,
  }
}
// Mount one view per (session, target, page, revision). Both reads have their own
// status; a rejected history must invalidate in-flight profile data too.
export function usePlayerView(
  tab: PlayerTab,
  bridge: SourceBridge | undefined,
  isDemo: boolean,
  own: Match[],
) {
  const blocked = useBlockedPlayers().get(tab.key)
  const [profile, describe] = useState<PlayerProfile | null>(null)
  const [infoStatus, setInfoStatus] = useState(isDemo ? 'demo' : 'loading')
  const [view, setView] = useState<View>(() =>
    isDemo
      ? { ...empty('ready'), ...previewPlayer(tab, own) }
      : empty(bridge ? 'loading' : 'offline'),
  )
  useEffect(() => {
    if (blocked) {
      describe(null)
      setInfoStatus(blocked)
      setView(empty(blocked))
      return
    }
    if (isDemo || !bridge) return
    let live = true
    let restricted = false
    let loader: ReturnType<typeof rosterLoader> | undefined
    function rejectAccess(status: string) {
      restricted = true
      loader?.stop()
      describe(null)
      setInfoStatus(status)
      setView(empty(status))
    }
    void bridge
      .playerProfile(tab.key)
      .then((result) => {
        if (!live || restricted) return
        if (['changed', 'login', 'hidden', 'region'].includes(result.state))
          return rejectAccess(result.state)
        if (result.state === 'ready') describe(result)
        setInfoStatus(result.state)
      })
      .catch((error) => {
        console.warn(
          '资料读取失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (live && !restricted) setInfoStatus('unavailable')
      })
    void bridge
      .playerPage(tab.key, tab.page)
      .then((result) => {
        if (!live || restricted) return
        if (result.state !== 'ready') {
          if (
            ['hidden', 'region', 'changed', 'login', 'denied'].includes(
              result.state,
            )
          )
            return rejectAccess(result.state)
          setView(empty(result.state))
          return
        }
        const data = checkedPage(result, tab.previousIds)
        loader = rosterLoader(
          data.matches.map((row) => String(row.gameId)),
          (id) => getPlayerBoard(bridge, tab, id),
          (id, reply) => {
            if (!live || restricted) return
            if (reply.state === 'login' || reply.state === 'changed')
              return rejectAccess('changed')
            setView((current) => ({
              ...current,
              errors: { ...current.errors, [id]: rosterError(reply.state) },
              boards:
                reply.state === 'ready'
                  ? { ...current.boards, [id]: reply.board }
                  : current.boards,
            }))
          },
        )
        setView({ ...empty('ready'), ...data, loader })
        loader.start()
      })
      .catch((error) => {
        console.warn(
          '玩家战绩读取失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (live && !restricted) setView(empty('unavailable'))
      })
    return () => {
      live = false
      loader?.stop()
    }
  }, [bridge, isDemo, tab.key, tab.page, blocked])
  return blocked
    ? { profile: null, infoStatus: blocked, view: empty(blocked) }
    : { profile, infoStatus, view }
}
