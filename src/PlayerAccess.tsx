import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react'

import type { AccessLoss } from '../desktop/players.cts'

const Access = createContext<ReadonlyMap<string, AccessLoss>>(new Map())

export function PlayerAccess({
  account,
  children,
}: {
  account?: string
  children: ReactNode
}) {
  const [blocked, setBlocked] = useState(() => new Map<string, AccessLoss>())
  useLayoutEffect(() => {
    setBlocked(new Map())
    if (!account) return
    return window.riftlens?.onPlayerRevoked((key, reason) => {
      setBlocked((previous) => new Map(previous).set(key, reason))
    })
  }, [account])
  return <Access.Provider value={blocked}>{children}</Access.Provider>
}
export function useBlockedPlayers() {
  return useContext(Access)
}
