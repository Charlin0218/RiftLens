import type { Board, LobbySelection } from './lobby.cjs'
import { PlayerDirectory } from './players.cjs'
import { PlayerTags, type PlayerTag, type TagInput } from './player-tags.cjs'

type Current = () => LobbySelection | undefined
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

  save(key: unknown, input: TagInput): PlayerTag | null {
    const context = this.context()
    if (!context) return null
    const player = this.player(key, context.allowed)
    return player ? this.store.save(context.selection, player, input) : null
  }

  remove(key: unknown): boolean {
    const context = this.context()
    if (!context) return false
    const player = this.player(key, context.allowed)
    return player ? this.store.remove(context.selection, player) : false
  }

  record(board: Board): number {
    const selection = this.current()
    if (!selection) return 0
    const allowed = this.allowed()
    return this.store.record(selection, board, (key) =>
      this.player(key, allowed),
    )
  }

  recordRecent(): number {
    let added = 0
    for (const board of this.boards()) added += this.record(board)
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
