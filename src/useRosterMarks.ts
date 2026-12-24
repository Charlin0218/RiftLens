import { useEffect, useState } from 'react'

import type { Game } from './rosterView.ts'

export type RosterMark = {
  favorite: boolean
  tags: string[]
  meetings: number
}

export function useRosterMarks(game: Game, enabled: boolean) {
  const keys = game.players.flatMap((player) =>
    player.playerKey && !player.isSelf ? [player.playerKey] : [],
  )
  const signature = JSON.stringify(keys)
  const [marks, setMarks] = useState<Map<string, RosterMark>>(new Map())

  useEffect(() => {
    const bridge = window.riftlens
    if (!enabled || !bridge || !keys.length) {
      setMarks(new Map())
      return
    }
    let revision = 0
    async function update() {
      if (!bridge) return
      const ticket = ++revision
      try {
        const entries = await bridge.playerTags(keys)
        if (revision !== ticket) return
        const next = new Map<string, RosterMark>()
        keys.forEach((key, index) => {
          const mark = entries[index]
          if (mark)
            next.set(key, {
              favorite: mark.favorite,
              tags: mark.tags,
              meetings: mark.encounters.length,
            })
        })
        setMarks(next)
      } catch (error) {
        console.warn(
          '对局标记读取失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (revision === ticket) setMarks(new Map())
      }
    }
    const unsubscribe = bridge.onTagsChanged(() => void update())
    void update()
    return () => {
      revision++
      unsubscribe()
    }
  }, [enabled, signature, game.gameId])

  return marks
}
