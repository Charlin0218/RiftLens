import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { PanelCommand, PanelStatus } from '../desktop/ongoing-window.cts'
import type {
  PlayerTag,
  TagInput,
  TagListInput,
  TagPage,
} from '../desktop/player-tags.cts'
import type { OperationNotice } from '../desktop/session-operations.cts'
import type { PresetPlan } from '../desktop/preset-plan.cts'
import type { QueueSettings } from '../desktop/queue-flow.cts'
import type { SessionAction, ToolSession } from '../desktop/tool-session.cts'
import type { SkinCollectionResult } from '../desktop/skin-collection.cts'
import type { TrayState } from '../desktop/tray-host.cts'
import type { TimelineReply } from '../desktop/timeline-store.cts'
import type { PlayerWorkspace } from '../desktop/player-workspace.cts'
import type { AccessLoss, PlayerDirectory } from '../desktop/players.cts'
import { rosterLoader, rosterError } from './rosterLoader.ts'
import type { Board, ConnectionLoss, readLobby } from '../desktop/lobby.cts'
import type { ExportResult } from '../desktop/diagnostics.cts'
import type { ElevationComparison } from '../desktop/windows-client.cts'
import { centerGames } from './teamStats.ts'
import { parseSaved } from './review.ts'
import type { checkGame } from '../desktop/live.cts'
import type { LiveTick } from '../desktop/live-feed.cts'
import type { ImportResult } from './import.worker.ts'
import type { ReplyNotice } from '../desktop/reply-session.cts'
import type {
  AiConfigState,
  AiProfileInput,
  AiProtocol,
} from '../desktop/ai-config.cts'
import type {
  PatchArticleResult,
  PatchListResult,
} from '../desktop/patch-notes.cts'
import type {
  AiConnectionTestResult,
  PatchInterpretResult,
} from '../desktop/patch-ai.cts'

type Check = Awaited<ReturnType<typeof checkGame>>
type LobbyResult = Awaited<ReturnType<typeof readLobby>>
type PlayerReply<Method extends 'find' | 'profile' | 'page' | 'detail'> =
  Promise<Awaited<ReturnType<PlayerWorkspace[Method]>> | { state: 'offline' }>
export type ToolBridge = {
  listPlayerTags: (
    account: string,
    input: TagListInput,
  ) => Promise<TagPage | null>
  onTagsChanged: (receive: () => void) => () => void
  championInfo: (
    account: string,
    championId: number,
  ) => ReturnType<ToolSession['championInfo']>
  rewardChoices: (account: string) => ReturnType<ToolSession['rewardChoices']>
  inventory: (account: string) => ReturnType<ToolSession['inventory']>
  skinCollection?: (
    account: string,
    refresh?: boolean,
  ) => Promise<SkinCollectionResult | { state: 'offline' }>
  backgrounds: (account: string) => ReturnType<ToolSession['backgrounds']>
  friends: (account: string) => ReturnType<ToolSession['friends']>
  stopFriends: (account: string) => Promise<void>
  friendGame: (
    account: string,
    key: string,
  ) => ReturnType<ToolSession['lastGame']>
  replay: (account: string, game: string) => ReturnType<ToolSession['replay']>
  toolAction: (
    account: string,
    action: SessionAction,
    target: number | string,
  ) => ReturnType<ToolSession['act']>
}
export type SourceBridge = ToolBridge & {
  manageReply: (
    input: { account: string; text: string } | null,
  ) => Promise<ReplyNotice>
  onReplyNotice: (receive: (notice: ReplyNotice) => void) => () => void
  manageTray: (command: 'status' | boolean) => Promise<TrayState>
  managePanel: (action: PanelCommand) => Promise<PanelStatus>
  manageTimer: (action: PanelCommand) => Promise<PanelStatus>
  onTimerStatus: (receive: (status: PanelStatus) => void) => () => void
  onPanelStatus: (receive: (status: PanelStatus) => void) => () => void
  playerTag: (key: string) => Promise<PlayerTag | null>
  playerTags: (keys: string[]) => Promise<(PlayerTag | null)[]>
  savePlayerTag: (key: string, input: TagInput) => Promise<PlayerTag | null>
  removePlayerTag: (key: string) => Promise<boolean>
  clearPlayerTags: (account: string) => Promise<number | null>
  onPlayerRevoked: (
    receive: (key: string, reason: AccessLoss) => void,
  ) => () => void
  setPreset: (plan: PresetPlan | null) => Promise<OperationNotice['state']>
  setQueue: (plan: QueueSettings | null) => Promise<OperationNotice['state']>
  onOperationNotice: (receive: (notice: OperationNotice) => void) => () => void
  findPlayer: (input: string) => PlayerReply<'find'>
  playerProfile: (key: string) => PlayerReply<'profile'>
  playerPage: (key: string, page: number) => PlayerReply<'page'>
  playerDetail: (
    key: string,
    page: number | 'roster',
    id: string,
    timeline: boolean,
  ) => PlayerReply<'detail'>
  retainPlayer: (key: string) => Promise<boolean>
  closePlayer: (key: string) => Promise<void>
  timeline: (gameId: string) => Promise<TimelineReply>
  playerHistory: (key: string) => ReturnType<PlayerDirectory['history']>
  ongoing: () => ReturnType<PlayerDirectory['roster']>
  exportDiagnostics: () => Promise<ExportResult>
  status: () => Promise<Check>
  respawnTimer: () => Promise<LiveTick>
  connectLobby: () => Promise<LobbyResult>
  autoConnectLobby: () => Promise<LobbyResult>
  chooseLobbyFolder: () => Promise<LobbyResult | { state: 'cancelled' }>
  refreshLobby: () => Promise<LobbyResult>
  onLobbyTick: (
    refresh: (expiredId?: string, reason?: ConnectionLoss) => void,
  ) => () => void
  stopLobby: () => Promise<void>
  listPatchNotes?: (refresh?: boolean) => Promise<PatchListResult>
  readPatchArticle?: (
    id: string,
    refresh?: boolean,
  ) => Promise<PatchArticleResult>
  interpretPatchArticle?: (
    articleId: string,
    profileId?: string,
    forceRefresh?: boolean,
  ) => Promise<PatchInterpretResult>
  listAiProfiles?: () => Promise<AiConfigState>
  saveAiProfile?: (
    input: AiProfileInput,
  ) => Promise<
    | { ok: true; state: AiConfigState; savedId: string }
    | { ok: false; message: string }
  >
  deleteAiProfile?: (
    id: string,
  ) => Promise<
    { ok: true; state: AiConfigState } | { ok: false; message: string }
  >
  activateAiProfile?: (
    id: string,
  ) => Promise<
    { ok: true; state: AiConfigState } | { ok: false; message: string }
  >
  testAiProfile?: (
    input:
      | string
      | {
          id?: string
          protocol: AiProtocol
          baseUrl: string
          model: string
          apiKey?: string
          clearKey?: boolean
          customHeaders?: Record<string, string>
        },
  ) => Promise<AiConnectionTestResult>
}

export async function readFileInBackground(file: File) {
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), {
    type: 'module',
  })
  try {
    return await new Promise<ImportResult>((resolve, reject) => {
      worker.onerror = () => reject(new Error('导入程序启动失败'))
      worker.onmessage = ({ data }: MessageEvent<ImportResult | null>) => {
        if (!data) reject(new Error('战绩无法解析'))
        else resolve(data)
      }
      worker.postMessage(file)
    })
  } finally {
    worker.terminate()
  }
}

export function useGame() {
  const [enabled, setEnabled] = useState(false)
  const [current, setCurrent] = useState<Check | null>(null)
  const [checked, setChecked] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let canceled = false
    let timer: number | undefined
    async function poll() {
      const bridge = window.riftlens
      if (!bridge) return
      let state: Check
      try {
        state = await bridge.status()
      } catch (error) {
        console.warn(
          '对局状态不可用',
          error instanceof Error ? error.name : '未知错误',
        )
        state = { state: 'unavailable' }
      }
      if (canceled) return
      setCurrent(state)
      setChecked(Date.now())
      timer = window.setTimeout(poll, 5000)
    }
    void poll()
    return () => {
      canceled = true
      window.clearTimeout(timer)
    }
  }, [enabled])
  return {
    enabled,
    current,
    checked,
    toggle: () => {
      setCurrent(null)
      setChecked(0)
      setEnabled((value) => !value)
    },
  }
}

const errors = {
  offline: '未找到大厅进程。若已从 WeGame 进入大区主页，请点「选择游戏目录」。',
  discovery:
    '无法核实大厅进程。请确认只打开了目标大厅，或点击「选择游戏目录」。',
  clientAccess:
    '已检测到大厅进程，但连接信息不可用。请确认大厅与 RiftLens 在同一 Windows 登录会话中，或选择游戏目录。',
  pathUnavailable:
    '已找到当前会话的大厅，但 Windows 未返回程序路径。请直接选择游戏目录，或在同一 Windows 用户下以普通权限重新启动 WeGame 和 RiftLens。',
  permission:
    'Windows 拒绝访问。请在同一 Windows 用户下以普通权限重新启动 WeGame 和 RiftLens，再进入大区主页重试。',
  folderInvalid:
    '所选目录中未找到客户端。请选择 WeGame 安装的「英雄联盟」游戏目录或其中的 LeagueClient 文件夹。',
  folderInactive:
    '已找到客户端，但目录中没有可用的大厅连接文件。请确认是当前运行的安装目录，并在大区主页重试。',
  folderEmpty:
    '已找到客户端，但连接文件仍为 0 字节。无需修改文件或重复选择此目录。可用「连接国服大厅」检查进程状态。',
  folderBusy:
    '大厅连接文件正在被占用。请等待大厅加载完成后再连接，无需修改或删除文件。',
  folderLarge:
    '客户端的连接文件大小异常，已停止读取。请确认游戏目录，或导出错误日志。',
  folderFormat:
    '大厅连接文件非空，但 SDK 无法识别其格式。请导出错误日志，无需发送原文件。',
  multiple: '发现多个客户端。请只保留目标大厅，或选择当前使用的游戏目录。',
  connectError: '初始化连接失败。可尝试「选择游戏目录」并重新连接。',
  unreachable:
    '已定位客户端，但本机大厅接口未响应。请确认大区主页已加载，重试或选择当前游戏目录。',
  login: '请登录国服并等待大厅加载完成。',
  badRequest: '大厅未接受请求（HTTP 400）。请重试或导出错误日志。',
  empty: '大厅暂未返回战绩，结算可能尚未同步。',
  invalid: '没有可核实的本人对局，请在客户端检查战绩是否已加载。',
  region: '无法确认大区，未载入战绩。',
  format: '大厅返回的数据格式不兼容，未载入战绩。',
  denied: '客户端拒绝访问，已停止同步。请检查大厅登录状态。',
  changed: '账号或大区已改变，已停止同步。原战绩保留，请确认后重新连接。',
  limited: '请求较频繁，请稍后重试。',
  missing: '当前客户端未提供近期战绩，请检查版本。',
  timeout: '大厅响应超时，请稍后重试。',
  certificate: '本机大厅证书校验失败，已停止同步。',
  unavailable: '大厅暂不可用，请检查客户端状态。',
}

const accessHelp = {
  clientHigher:
    '大厅以管理员权限运行，RiftLens 为普通权限。请在游戏结束后退出大厅和 WeGame，尝试用普通方式启动 WeGame 后再连接。',
  appHigher:
    '仅 RiftLens 以管理员权限运行。请退出 RiftLens，使用普通方式重新打开后再连接。',
  levelSame:
    '大厅与 RiftLens 的提升状态相同。当前连接方式未能取得大厅数据，无需反复选目录或更改权限。',
  levelUnknown:
    'Windows 未返回权限对比结果。无需修改文件或重复选择目录，可导出错误日志。',
} satisfies Record<ElevationComparison, string>

const autoConnectKey = 'riftlens.autoConnect'
const maxAttempts = 30
const retryDelay = 10_000
const startupAttempts = 3
type WaitReason = 'offline' | 'login' | 'starting'

function readAutoConnect() {
  try {
    return !!window.riftlens && localStorage.getItem(autoConnectKey) === '1'
  } catch (reason) {
    console.warn(
      '无法读取自动连接设置',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return false
  }
}

type Link = {
  errors: Record<string, string>
  loader: ReturnType<typeof rosterLoader>
  boards: Record<string, Board>
  viaFolder: boolean
  id: string
  server: string
  updated: number
  skipped: number
  count: number
}
export function useLobbySync(
  apply: (data: ImportResult, first: boolean) => void,
  complete: (account: string, id: string, board: Board) => void,
) {
  const [link, setLink] = useState<Link | null>(null)
  const [pendingSource, setPendingSource] = useState<
    'folder' | 'process' | null
  >(null)
  const [error, setError] = useState('')
  const [autoConnect, setAutoConnect] = useState(readAutoConnect)
  const [settingError, setSettingError] = useState('')
  const [attempt, setAttempt] = useState(autoConnect ? 1 : 0)
  const [waitingFor, setWaitingFor] = useState<WaitReason>('offline')
  const startupFailures = useRef(0)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const pendingTick = useRef(false)
  const generation = useRef(0)
  const loaderRef = useRef<ReturnType<typeof rosterLoader> | null>(null)
  useEffect(() => () => loaderRef.current?.stop(), [])
  function stop() {
    generation.current++
    pendingTick.current = false
    setAttempt(0)
    loaderRef.current?.stop()
    setLink(null)
    setPendingSource(null)
    setError('')
    void window.riftlens?.stopLobby().catch((reason) => {
      console.warn('断开大厅失败', reason.name)
      setError('断开失败，请退出应用后重试。')
    })
  }
  function startWaiting() {
    if (link || pendingSource || pending.current || !window.riftlens) return
    setError('')
    startupFailures.current = 0
    setWaitingFor('offline')
    setAttempt(1)
  }
  function changeAutoConnect(enabled: boolean) {
    if (!enabled && attempt) stop()
    try {
      if (enabled) localStorage.setItem(autoConnectKey, '1')
      else localStorage.removeItem(autoConnectKey)
      setSettingError('')
      setAutoConnect(enabled)
      if (enabled) startWaiting()
    } catch (reason) {
      console.warn(
        '自动连接设置保存失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setSettingError('无法保存设置，下次启动仍沿用原设置。请检查本机存储。')
    }
  }
  async function refresh(
    mode: 'manual' | 'tick' | 'folder' | 'auto' = 'manual',
  ) {
    const bridge = window.riftlens
    if (!bridge || pending.current || (!link && mode === 'tick')) return
    const isAutomatic = mode === 'auto'
    if (isAutomatic && (!attempt || link || pendingSource)) return
    if (!isAutomatic) setAttempt(0)
    const pickFolder = mode === 'folder'
    pending.current = true
    setBusy(true)
    const request = generation.current
    try {
      const result = await (isAutomatic
        ? bridge.autoConnectLobby()
        : link || pendingSource
          ? bridge.refreshLobby()
          : pickFolder
            ? bridge.chooseLobbyFolder()
            : bridge.connectLobby())
      if (request !== generation.current || result.state === 'cancelled') return
      if (isAutomatic) {
        // The UX process can appear before its local service is listening.
        const isStarting =
          result.state === 'clientAccess' || result.state === 'unreachable'
        startupFailures.current = isStarting ? startupFailures.current + 1 : 0
        if (
          attempt < maxAttempts &&
          (result.state === 'offline' ||
            result.state === 'login' ||
            (isStarting && startupFailures.current < startupAttempts)) &&
          !('historyPending' in result && result.historyPending)
        ) {
          setWaitingFor(isStarting ? 'starting' : result.state)
          setAttempt(attempt + 1)
          return
        }
        setAttempt(0)
      }
      if (result.state !== 'ready') {
        pendingTick.current = false
        const canRetryHistory =
          'historyPending' in result && result.historyPending
        if (
          result.state === 'changed' ||
          ('disconnect' in result && result.disconnect) ||
          (pendingSource && !canRetryHistory)
        )
          stop()
        else if (!link && canRetryHistory)
          setPendingSource(result.viaFolder ? 'folder' : 'process')
        if (
          isAutomatic &&
          attempt === maxAttempts &&
          !canRetryHistory &&
          (result.state === 'offline' || result.state === 'login')
        ) {
          setError(
            '已检查 ' +
              maxAttempts +
              ' 次，大厅仍未就绪。请登录后点击「重新等待」。',
          )
        } else if (canRetryHistory && result.state === 'badRequest') {
          setError(
            '战绩请求返回 HTTP 400。可先在游戏大厅查看最近对局，再重试战绩。无需重新选择目录。',
          )
        } else if (
          !link &&
          !pickFolder &&
          'elevation' in result &&
          result.elevation
        ) {
          const status =
            result.state === 'folderEmpty'
              ? '连接文件仍为 0 字节。'
              : '没有可用的连接文件。'
          setError(
            '已检测到大厅，但进程连接未成功。' +
              status +
              accessHelp[result.elevation],
          )
        } else if (result.state === 'folderEmpty' && !link && !pickFolder)
          setError(
            '进程连接未成功，连接文件复核后仍为 0 字节。无需重复选择目录，可导出错误日志。',
          )
        else setError(errors[result.state])
        return
      }
      if (link && (result.id !== link.id || result.server !== link.server)) {
        stop()
        setError(errors.changed)
        return
      }
      const matches = centerGames(
        parseSaved(result.matches),
        result.boards,
      ).map((game) => game.match)
      setPendingSource(null)
      apply(
        { matches, id: result.id, skipped: result.skipped, truncated: false },
        !link,
      )
      loaderRef.current?.stop()
      const missing = matches
        .map((match) => String(match.gameId))
        .filter((id) => !result.boards[id])
      const loader = rosterLoader(
        missing,
        (id) => bridge.teams(id),
        (id, reply) => {
          if (request !== generation.current || loaderRef.current !== loader)
            return
          if (reply.state === 'changed' || reply.state === 'login') {
            stop()
            setError(errors[reply.state])
            return
          }
          if (reply.state === 'ready') complete(result.id, id, reply.board)
          setLink((current) => {
            if (!current || current.loader !== loader) return current
            const boards =
              reply.state === 'ready'
                ? { ...current.boards, [id]: reply.board }
                : current.boards
            return {
              ...current,
              boards,
              errors: { ...current.errors, [id]: rosterError(reply.state) },
            }
          })
        },
      )
      loaderRef.current = loader
      setLink({
        loader,
        errors: {},
        boards: result.boards,
        viaFolder: result.viaFolder,
        id: result.id,
        server: result.server,
        updated: Date.now(),
        skipped: result.skipped,
        count: matches.length,
      })
      loader.start()
      setError('')
    } catch (reason) {
      if (request !== generation.current) return
      console.warn(
        '大厅同步失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      stop()
      setError('战绩校验或通信失败，已停止同步。原战绩保留。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const autoAttempt = useEffectEvent((request: number) => {
    if (request === generation.current) void refresh('auto')
  })
  useEffect(() => {
    if (!attempt) return
    const request = generation.current
    const timer = window.setTimeout(
      () => autoAttempt(request),
      attempt === 1 ? 0 : retryDelay,
    )
    return () => window.clearTimeout(timer)
  }, [attempt])
  const onTick = useEffectEvent(
    (expiredId?: string, reason: ConnectionLoss = 'changed') => {
      if (!expiredId) {
        if (pending.current && link) pendingTick.current = true
        else void refresh('tick')
        return
      }
      if (expiredId === link?.id) {
        stop()
        setError(errors[reason] ?? errors.changed)
      }
    },
  )
  useEffect(() => {
    if (busy || !link || !pendingTick.current) return
    pendingTick.current = false
    onTick()
  }, [busy, link])
  useEffect(() => {
    if (!link?.id) return
    return window.riftlens?.onLobbyTick((expiredId, reason) =>
      onTick(expiredId, reason),
    )
  }, [link?.id])
  return {
    link,
    pendingSource,
    autoConnect,
    changeAutoConnect,
    settingError,
    startWaiting,
    isWaiting: attempt > 0,
    waitingFor,
    attempt,
    maxAttempts,
    retrySeconds: retryDelay / 1000,
    error,
    changed: () => {
      stop()
      setError(errors.changed)
    },
    busy,
    stop,
    refresh,
    chooseFolder: () => refresh('folder'),
  }
}
