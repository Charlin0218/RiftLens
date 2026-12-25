import { z } from 'zod'

import { chooseBench } from './bench-choice.cjs'
import type { profile } from './history.cjs'
import type { Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

type Self = NonNullable<ReturnType<typeof profile>>
type Decision = ReturnType<typeof chooseBench>
export type BenchMove = Extract<Decision, { move: unknown }>['move']
type Plan = { champions: number[]; upgrade: boolean; delaySeconds: number }
const base = '/lol-champ-select/v1/'
const snapshot = z.object({
  gameId: z
    .union([z.int().positive(), z.string().regex(/^[1-9]\d{0,19}$/)])
    .transform(String),
  localPlayerCellId: z.int().nonnegative(),
  myTeam: z.array(z.object({ cellId: z.int(), championId: z.int() })),
  benchEnabled: z.boolean(),
  benchChampions: z.array(z.object({ championId: z.int() })),
  timer: z.object({ phase: z.string() }),
})

// Akari treats a missing ongoing-champion-swap resource as no active trade.
// Other transport errors stop this authorization via the usual lobby handler.
async function exchanging(read: Read) {
  try {
    return (await read(base + 'ongoing-champion-swap')) !== null
  } catch (reason) {
    if (reason instanceof LobbyError && reason.issue === 'missing') return false
    throw reason
  }
}

export class BenchSchedule {
  private game = ''
  private champion = 0
  private manual = false
  private submittedGame = ''
  private pending?: { move: BenchMove; at: number }
  private revision = 0
  constructor(private readonly now: () => number) {}

  submitted(move: BenchMove) {
    this.submittedGame = move.gameId
    this.reset()
  }
  reset() {
    this.pending = undefined
    this.revision++
  }
  observe(kind: 'session' | 'swap', data: unknown) {
    if (kind === 'swap') {
      this.manual = true
      this.reset()
      return
    }
    const draft = snapshot.safeParse(data).data
    if (!draft || !draft.benchEnabled) {
      this.reset()
      return
    }
    const held = draft.myTeam.find(
      (row) => row.cellId === draft.localPlayerCellId,
    )?.championId
    if (this.game !== draft.gameId) {
      this.reset()
      if (this.game) this.manual = false
      this.game = draft.gameId
      this.champion = 0
    }
    if (held && this.champion && this.champion !== held) this.manual = true
    if (held && held > 0) this.champion = held
    const waiting = this.pending
    if (
      this.manual ||
      !held ||
      draft.timer.phase !== 'FINALIZATION' ||
      (waiting &&
        (!draft.benchChampions.some(
          (row) => row.championId === waiting.move.championId,
        ) ||
          draft.localPlayerCellId !== waiting.move.cellId))
    )
      this.reset()
  }

  async propose(read: Read, self: Self, plan: Plan): Promise<Decision> {
    const draft = await read(base + 'session')
    this.observe('session', draft)
    const parsed = snapshot.safeParse(draft).data
    if (!parsed?.benchEnabled || parsed.timer.phase !== 'FINALIZATION')
      return { skip: '等待大乱斗备选阶段' }
    if (this.game === this.submittedGame)
      return { skip: '本局已提交换席，请在大厅核对' }
    if (this.manual) return { skip: '检测到手动选人或交换，本局不再换席' }
    const revision = this.revision
    const flow = await read('/lol-gameflow/v1/session')
    const available = await read(base + 'pickable-champion-ids')
    const result = chooseBench(draft, flow, self, available, {
      champions: plan.champions,
      upgrade: plan.upgrade,
    })
    if ('skip' in result) {
      this.reset()
      return result
    }
    if (await exchanging(read)) this.observe('swap', null)
    if (this.manual || revision !== this.revision)
      return { skip: '选人状态已变化，本次未换席' }
    const { move } = result
    if (!this.pending || this.pending.move.championId !== move.championId)
      this.pending = { move, at: this.now() + plan.delaySeconds * 1000 }
    const seconds = Math.ceil((this.pending.at - this.now()) / 1000)
    return seconds > 0 ? { skip: seconds + ' 秒后复核备选席' } : result
  }

  async verify(read: Read, self: Self, plan: Plan, expected: BenchMove) {
    const revision = this.revision
    const result = await this.propose(read, self, plan)
    if (!('move' in result)) return false
    // One last phase read catches a transition while checking the trade resource.
    const phase = await read('/lol-gameflow/v1/gameflow-phase')
    return (
      phase === 'ChampSelect' &&
      !this.manual &&
      revision === this.revision &&
      result.move.gameId === expected.gameId &&
      result.move.cellId === expected.cellId &&
      result.move.championId === expected.championId &&
      result.move.previousId === expected.previousId
    )
  }
}
