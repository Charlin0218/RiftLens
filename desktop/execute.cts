import { BenchSchedule } from './bench-schedule.cjs'
import {
  chooseDraft,
  currentGame,
  draftKind,
  hasCandidates,
  isPending,
  type ActionPlan,
  type DraftMove,
  type Move,
} from './decisions.cjs'
import { matchesAccount, profile, type Selection } from './history.cjs'
import {
  withLobby,
  type LobbySelection,
  type Read,
  type Submit,
} from './lobby.cjs'

const phasePath = '/lol-gameflow/v1/gameflow-phase'
const gamePath = '/lol-gameflow/v1/session'
const current = '/lol-summoner/v1/current-summoner'
const ready = '/lol-matchmaking/v1/ready-check'
const draftPath = '/lol-champ-select/v1/'
export type ActionNotice = {
  message: string
  championId?: number
  stopped?: boolean
  disconnect?: boolean
}
type Self = NonNullable<ReturnType<typeof profile>>
type Proposal = { move: Move } | { skip: string } | null

async function selectMove(
  read: Read,
  plan: ActionPlan,
  self: Self,
  preview: (kind: 'pick' | 'ban') => DraftMove | undefined,
): Promise<Proposal> {
  const raw = await read(draftPath + 'session')
  const turn = draftKind(raw, plan.preselect)
  if (!turn) return null
  if (!hasCandidates(plan, turn.kind)) return { skip: '当前回合由你手动操作' }
  const game =
    turn.needsQueue || plan.profile === 'custom'
      ? currentGame(await read(gamePath), 'ChampSelect')
      : undefined
  const ids = await read(
    draftPath +
      (turn.kind === 'ban' ? 'bannable-champion-ids' : 'pickable-champion-ids'),
  )
  return chooseDraft(raw, plan, self, ids, game, preview(turn.kind))
}

function moveKey(move: Move) {
  if (move.kind === 'bench') return 'bench:' + move.gameId
  if (move.kind === 'accept') return 'accept'
  if (move.kind === 'playAgain') return 'return:' + move.gameId
  return [
    move.gameId,
    move.id,
    move.cellId,
    move.kind,
    move.stage ?? 'confirm',
  ].join(':')
}
function success(move: Move): ActionNotice {
  switch (move.kind) {
    case 'bench':
      return {
        message: '已提交换席，请在大厅核对',
        championId: move.championId,
      }
    case 'accept':
      return { message: '已提交接受对局' }
    case 'playAgain':
      return { message: '已提交返回房间' }
    case 'ban':
      return {
        message: move.stage === 'hover' ? '已亮出禁用候选' : '已提交禁用',
        championId: move.championId,
      }
    case 'pick': {
      const message =
        move.stage === 'intent'
          ? '已提交提前预选'
          : move.stage === 'hover'
            ? '已提交亮出'
            : '已提交选用'
      return { message, championId: move.championId }
    }
  }
}
function draftSchedule(plan: ActionPlan, now: () => number) {
  let preview: DraftMove | undefined
  let shownBan: DraftMove | undefined
  let lockAt: number | undefined
  let ban: { key: string; at: number } | undefined
  function reset() {
    preview = undefined
    shownBan = undefined
    lockAt = undefined
    ban = undefined
  }
  // Only a planning intent can survive intervening turns. A hover cannot
  // authorize a later lock once its original action is no longer active.
  function observe(proposal: Proposal) {
    const move = proposal && 'move' in proposal ? proposal.move : null
    if (move?.kind !== 'ban') ban = undefined
    if (
      shownBan &&
      (move?.kind !== 'ban' ||
        shownBan.gameId !== move.gameId ||
        shownBan.id !== move.id ||
        shownBan.cellId !== move.cellId)
    )
      shownBan = undefined
    if (
      preview?.stage === 'hover' &&
      (move?.kind !== 'pick' ||
        move.gameId !== preview.gameId ||
        move.id !== preview.id ||
        move.cellId !== preview.cellId)
    )
      reset()
  }
  function submitted(move: Move) {
    ban = undefined
    if (move.kind === 'ban') {
      shownBan = move.stage === 'hover' ? move : undefined
      if (shownBan && plan.banLockMode === 'delay') {
        const key =
          moveKey({ ...move, stage: undefined }) + ':' + move.championId
        ban = { key, at: now() + (plan.banDelay ?? 0) * 1000 }
      }
    }
    if (move.kind !== 'pick') return
    preview = move.stage ? move : undefined
    if (move.stage === 'hover' && plan.lockMode === 'delay')
      lockAt = now() + (plan.lockDelay ?? 0) * 1000
  }
  function countdown(move: Move): ActionNotice | undefined {
    if (move.kind === 'ban' && plan.banDelay && !move.stage) {
      const key = moveKey(move) + ':' + move.championId
      if (ban?.key !== key) ban = { key, at: now() + plan.banDelay * 1000 }
      const remaining = Math.ceil((ban.at - now()) / 1000)
      if (remaining > 0)
        return { message: remaining + ' 秒后禁用', championId: move.championId }
    }
    if (move.kind === 'pick' && !move.stage && plan.lockMode === 'delay') {
      if (lockAt === undefined) return { message: '未确认亮出，请手动锁定' }
      const remaining = Math.ceil((lockAt - now()) / 1000)
      if (remaining > 0)
        return { message: remaining + ' 秒后锁定', championId: move.championId }
    }
  }
  return {
    preview: (kind: 'pick' | 'ban') => (kind === 'ban' ? shownBan : preview),
    reset,
    observe,
    submitted,
    countdown,
  }
}
const changed = { state: 'changed' } as const
function next(notice?: ActionNotice, delayMs = 1000) {
  return { state: 'ready', notice, delayMs } as const
}

export function actionCycle(
  selection: Selection,
  plan: ActionPlan,
  now = Date.now,
  currentRound: () => number = () => 0,
  bench = new BenchSchedule(now),
) {
  const sent = new Set<string>()
  const schedule = draftSchedule(plan, now)
  const hasDraft = hasCandidates(plan, 'pick') || hasCandidates(plan, 'ban')
  let round = currentRound()
  let acceptAt: number | undefined
  let end: { gameId: string; at: number } | undefined
  async function propose(
    read: Read,
    phase: string,
    self: Self,
  ): Promise<Proposal> {
    if (phase === 'ReadyCheck' && plan.accept && !sent.has('accept')) {
      if (!isPending(await read(ready))) {
        acceptAt = undefined
        return null
      }
      acceptAt ??= now() + plan.delay * 1000
      const seconds = Math.ceil((acceptAt - now()) / 1000)
      if (seconds > 0) return { skip: seconds + ' 秒后接受对局' }
      return { move: { kind: 'accept' } }
    }
    if (phase === 'ChampSelect' && plan.bench)
      return bench.propose(read, self, plan.bench)
    if (phase === 'ChampSelect' && hasDraft)
      return selectMove(read, plan, self, schedule.preview)
    if (phase === 'EndOfGame' && plan.playAgain) {
      const game = currentGame(await read(gamePath), phase)
      if (!game) return { skip: '无法确认结算局号，请手动回房' }
      if (sent.has('return:' + game.gameId)) return null
      if (end?.gameId !== game.gameId)
        end = { gameId: game.gameId, at: now() + 3000 }
      if (now() < end.at) return { skip: '结算完成，准备返回房间' }
      return { move: { kind: 'playAgain', gameId: game.gameId } }
    }
    return null
  }
  return async (read: Read, submit: Submit) => {
    // Phase transitions can fall entirely between two HTTP snapshots.
    const self = profile(await read(current))
    if (
      !self ||
      !matchesAccount(self, selection) ||
      plan.account !== selection.id
    )
      return changed
    const phase = await read(phasePath)
    if (typeof phase !== 'string' || !phase) return { state: 'format' } as const
    const waiting = acceptAt !== undefined || end !== undefined
    const observed = currentRound()
    if (observed !== round) {
      round = observed
      sent.delete('accept')
      acceptAt = undefined
    }
    if (phase !== 'ReadyCheck') acceptAt = undefined
    if (phase === 'Matchmaking' || phase === 'Lobby' || phase === 'ChampSelect')
      sent.delete('accept')
    if (phase !== 'EndOfGame') end = undefined
    if (phase !== 'ChampSelect') {
      schedule.reset()
      bench.reset()
    }
    const first = await propose(read, phase, self)
    schedule.observe(first)
    if (!first) {
      const message = waiting
        ? { message: '倒计时已取消，等待大厅阶段变化' }
        : undefined
      return next(message, phase === 'InProgress' ? 8000 : 1000)
    }
    if ('skip' in first) return next({ message: first.skip })
    const key = moveKey(first.move)
    if (sent.has(key)) return next()
    const waitingForDraft = schedule.countdown(first.move)
    if (waitingForDraft) return next(waitingForDraft)
    // Bench candidates receive their second snapshot after the owner/phase recheck.
    const verify =
      first.move.kind === 'bench' ? first : await propose(read, phase, self)
    if (
      !verify ||
      'skip' in verify ||
      moveKey(verify.move) !== key ||
      ('championId' in first.move &&
        (!('championId' in verify.move) ||
          first.move.championId !== verify.move.championId))
    ) {
      schedule.reset()
      return next({ message: '大厅状态已变，本次未提交' })
    }
    if ((await read(phasePath)) !== phase) {
      schedule.reset()
      acceptAt = undefined
      end = undefined
      return next({ message: '阶段已切换，本次未提交' })
    }
    const after = profile(await read(current))
    if (
      !after ||
      !matchesAccount(after, selection) ||
      self.summoner !== after.summoner ||
      self.account !== after.account
    )
      return changed
    if (first.move.kind === 'accept' && observed !== currentRound()) {
      acceptAt = undefined
      return next({ message: '确认轮次已变，本次未提交' })
    }
    if (
      first.move.kind === 'bench' &&
      (!plan.bench ||
        !(await bench.verify(read, after, plan.bench, first.move)))
    ) {
      bench.reset()
      return next({ message: '备选席或当前英雄已变化，本次未换席' })
    }
    if (sent.has(key)) return next()
    sent.add(key)
    if (first.move.kind === 'bench') bench.submitted(first.move)
    acceptAt = undefined
    end = undefined
    await submit(first.move)
    schedule.submitted(first.move)
    return next(success(first.move))
  }
}

export function startActions(
  selection: LobbySelection,
  plan: ActionPlan,
  publish: (status: ActionNotice) => void,
) {
  const controller = new AbortController()
  let round = 0
  const bench = new BenchSchedule(Date.now)
  const run = actionCycle(selection, plan, Date.now, () => round, bench)
  let timer: NodeJS.Timeout | undefined
  let previous = ''
  function shutdown() {
    controller.abort()
    clearTimeout(timer)
  }
  async function poll() {
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(5500),
    ])
    const result = await withLobby(signal, run, selection.connection)
    if (controller.signal.aborted) return
    if (result.state !== 'ready' || signal.aborted) {
      const disconnect =
        result.state === 'changed' ||
        result.state === 'login' ||
        ('disconnect' in result && result.disconnect)
      shutdown()
      publish({
        stopped: true,
        disconnect,
        message: disconnect
          ? '登录状态或连接已变更，已停止大厅操作，请重新连接。'
          : '大厅请求失败，已停止自动操作。请在客户端核对结果，未自动重试。',
      })
      return
    }
    if (result.notice && JSON.stringify(result.notice) !== previous) {
      previous = JSON.stringify(result.notice)
      publish(result.notice)
    }
    if (!controller.signal.aborted)
      timer = setTimeout(() => void check(), result.delayMs)
  }
  async function check() {
    try {
      await poll()
    } catch (reason) {
      if (controller.signal.aborted) return
      console.warn(
        '自动操作异常，已停止',
        reason instanceof Error ? reason.name : '未知错误',
      )
      shutdown()
      publish({
        stopped: true,
        message: '自动操作异常，已停止，请手动检查大厅。',
      })
    }
  }
  function lostPhaseFeed() {
    if (controller.signal.aborted) return
    shutdown()
    publish({
      stopped: true,
      message: '阶段监听已断开，已停止自动操作。请手动确认对局。',
    })
  }
  async function start() {
    if (plan.bench && !selection.connection.observePhases)
      return lostPhaseFeed()
    if ((plan.accept || plan.bench) && selection.connection.observePhases) {
      try {
        await selection.connection.observePhases(
          controller.signal,
          (phase) => {
            if (phase !== 'ReadyCheck') round++
            if (phase !== 'ChampSelect') bench.reset()
          },
          lostPhaseFeed,
          plan.bench ? (kind, data) => bench.observe(kind, data) : undefined,
        )
      } catch (reason) {
        if (controller.signal.aborted) return
        console.warn(
          '启动阶段监听失败',
          reason instanceof Error ? reason.name : '未知错误',
        )
        lostPhaseFeed()
        return
      }
    }
    if (!controller.signal.aborted) await check()
  }
  void start()
  return shutdown
}
