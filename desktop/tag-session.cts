import { z } from 'zod'

import type { Board, LobbySelection } from './lobby.cjs'
import type { PlayerDirectory } from './players.cjs'
import { PlayerTags, type PlayerTag } from './player-tags.cjs'

const draftSchema = z.strictObject({
  note: z.string().max(480),
  tags: z.array(z.string().max(32)).max(6),
  favorite: z.boolean(),
})

type Current = (gameId?: string) => LobbySelection | undefined
type Boards = () => Iterable<Board>
type Allowed = () => Set<string>

/** 主进程中的本地玩家标记边界。渲染端只传短键，原始身份始终由当前连接解析。 */
export class TagSession {
  private readonly store: PlayerTags

  constructor(
    path: string,
    private readonly current: Current,
    private readonly directory: PlayerDirectory,
    private readonly allowed: Allowed,
    private readonly boards: Boards = () => [],
    private readonly onError: (reason: unknown) => void = (reason) =>
      console.warn(
        '相遇记录未保存',
        reason instanceof Error ? reason.name : '未知错误',
      ),
  ) {
    this.store = new PlayerTags(path)
  }

  private context() {
    const selection = this.current()
    if (!selection) return undefined
    return { selection, allowed: this.allowed() }
  }

  private player(key: unknown, allowed: Set<string>) {
    return this.directory.resolve(key, allowed)
  }

  get(key: unknown): PlayerTag | null {
    const context = this.context()
    if (!context) return null
    const player = this.player(key, context.allowed)
    return player ? this.store.get(context.selection, player) : null
  }

  lookup(keys: readonly unknown[]): (PlayerTag | null)[] {
    if (!Array.isArray(keys) || keys.length > 100) return []
    const context = this.context()
    if (!context) return keys.map(() => null)
    const players = keys.map((key) => this.player(key, context.allowed))
    return this.store.lookup(context.selection, players)
  }

  save(key: unknown, input: unknown): PlayerTag | null {
    const context = this.context()
    if (!context) return null
    const player = this.player(key, context.allowed)
    const data = draftSchema.safeParse(input).data
    if (!data || !player) return null
    this.store.save(context.selection, player, data)
    this.recordRecent(key, context.allowed)
    return this.store.get(context.selection, player)
  }

  remove(key: unknown): boolean {
    const context = this.context()
    if (!context) return false
    const player = this.player(key, context.allowed)
    return player ? this.store.remove(context.selection, player) : false
  }

  record(board: Board, allowed = this.allowed()): number {
    const selection = this.current(board.gameId)
    if (!selection) return 0
    try {
      const visible = this.directory.restrictions.visible(
        selection.server,
        board,
      )
      return this.store.record(selection, visible, (key) =>
        this.player(key, allowed),
      )
    } catch (reason) {
      this.onError(reason)
      return 0
    }
  }

  recordRecent(target?: unknown, allowed = this.allowed()): number {
    let added = 0
    for (const board of this.boards()) {
      if (
        target !== undefined &&
        !board.members.some((member) => member.playerKey === target)
      )
        continue
      added += this.record(board, allowed)
    }
    return added
  }

  clear(): number {
    const selection = this.current()
    return selection ? this.store.clear(selection.id) : 0
  }

  close() {
    this.store.close()
  }
}
