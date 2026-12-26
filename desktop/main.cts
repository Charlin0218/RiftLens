import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage } from 'electron'

import { createAutoHasagiProvider, createHasagiProvider } from './hasagi.cjs'
import { OngoingWindow } from './ongoing-window.cjs'
import { SessionOperations } from './session-operations.cjs'
import { operationQuestion } from './operation-question.cjs'
import { ToolSession } from './tool-session.cjs'
import { TimelineStore, type TimelineReply } from './timeline-store.cjs'
import { PlayerWorkspace } from './player-workspace.cjs'
import { PlayerDirectory } from './players.cjs'
import { TagSession } from './tag-session.cjs'
import { sameMatch } from './history.cjs'
import { scheduleHistoryRefresh } from './history-refresh.cjs'
import {
  waitForLobby,
  type LobbyProvider,
  type LobbyProviderFactory,
} from './lobby-provider.cjs'
import {
  linkedProvider,
  readLobby,
  readTeams,
  type Board,
  type ConnectionLoss,
  type LobbySelection,
} from './lobby.cjs'
import { checkGame, gameReader } from './live.cjs'
import { SnapshotWindow } from './snapshot-window.cjs'
import { TimerMirror } from './timer-mirror.cjs'
import { observeFlow } from './flow.cjs'
import { parsePlan } from './decisions.cjs'
import { startActions } from './execute.cjs'
import { Diagnostics, saveReport } from './diagnostics.cjs'
import { createWindow, useDarkChrome } from './window-host.cjs'
import { WindowLayout } from './window-layout.cjs'
import { registerTray } from './tray-host.cjs'
import { ReplySession } from './reply-session.cjs'
import { AiConfigStore, type AiProfileInput, type AiProtocol } from './ai-config.cjs'
import { PatchNotesStore } from './patch-notes.cjs'
import { PatchAiService, testAiProviderConnection } from './patch-ai.cjs'

function registerSources(
  window: BrowserWindow,
  log: Diagnostics,
  createProvider: LobbyProviderFactory,
  panel: OngoingWindow,
  layout: WindowLayout,
) {
  const timer = new TimerMirror(() => timerWindow.refresh())
  const timerWindow: SnapshotWindow = new SnapshotWindow(
    window,
    layout,
    'respawn',
    (demo) => timer.snapshot(demo),
    () => timer.clear(),
  )
  let active: AbortController | undefined
  let linkedId: string | undefined
  let isHistoryVerified = false
  let connection: LobbyProvider | undefined
  let guarded: LobbyProvider | undefined
  let recent = new Map<string, LobbySelection>()
  const boards = new Map<string, { board: Board; until: number }>()
  function remember(gameId: string, board: Board) {
    boards.set(gameId, { board, until: Date.now() + 600000 })
  }
  const timelines = new TimelineStore()
  function createDirectory() {
    return new PlayerDirectory((key, reason) => {
      players.forget(key)
      panel.mirror.revoke(key)
      timer.revoke(key)
      if (
        linkedId &&
        !window.isDestroyed() &&
        !window.webContents.isDestroyed()
      )
        window.webContents.send('players:revoked', key, reason)
    })
  }
  let directory = createDirectory()
  const details = new Map<
    string,
    { controller: AbortController; request: Promise<unknown> }
  >()
  function currentSelection(game?: string) {
    const selected =
      game === undefined ? recent.values().next().value : recent.get(game)
    return selected &&
      selected.id === linkedId &&
      selected.connection === guarded
      ? selected
      : undefined
  }
  // A retry still needs the previous identity, but cannot reuse its grants.
  function verifiedSelection(game?: string) {
    return isHistoryVerified ? currentSelection(game) : undefined
  }
  function createTools() {
    return new ToolSession(
      directory,
      verifiedSelection,
      async (action, label) => {
        const title = {
          room: '发送房间消息',
          background: '更换生涯背景',
          prepare: '创建录像索引',
          watch: '播放录像',
          download: '下载录像',
        }[action]
        if (window.isDestroyed()) return false
        const decision = await dialog.showMessageBox(window, {
          type: 'question',
          title: 'RiftLens · ' + title,
          message:
            action === 'room'
              ? '向当前聊天房间发送一条消息？'
              : title + ' · ' + label,
          detail:
            action === 'room'
              ? label
              : action === 'background'
                ? '将修改当前大厅账号的公开生涯背景。'
                : '将由当前游戏客户端处理这局录像。',
          buttons: ['取消', '确认' + title],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        return decision.response === 1
      },
      stopForChange,
      (account) => recentLibrary().load(account),
    )
  }
  let tools = createTools()
  const replies = new ReplySession(
    verifiedSelection,
    async (text) => {
      if (window.isDestroyed()) return false
      const decision = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'RiftLens · 离开自动回复',
        message: '本人离开时自动回复好友私聊？',
        detail:
          '仅当前连接，最长 30 分钟。每位好友一次，最多 5 人，间隔至少 30 秒。忙时及间隔内的消息跳过。\n将发送以下内容\n' +
          text,
        buttons: ['取消', '确认启用'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return decision.response === 1
    },
    (notice) => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send('reply:notice', notice)
    },
  )
  let players = new PlayerWorkspace(directory, listedPlayers)
  function tagSelection(gameId?: string) {
    const active = currentSelection(gameId)
    if (active || !gameId) return active
    const scope = currentSelection()
    const entry = players.ownDetail(gameId)
    return scope && entry ? { ...scope, match: entry.match } : undefined
  }
  function* tagBoards() {
    const processed = new Set<string>()
    for (const { board, until } of boards.values()) {
      if (until <= Date.now()) continue
      processed.add(board.gameId)
      yield board
    }
    for (const board of players.ownBoards())
      if (!processed.has(board.gameId)) yield board
  }
  function createTags() {
    return new TagSession(
      join(app.getPath('userData'), 'player-tags.sqlite'),
      tagSelection,
      directory,
      listedPlayers,
      tagBoards,
      (reason) => log.failure('tags', 'failed', reason),
    )
  }
  let tags = createTags()
  function tagsChanged(changed: unknown) {
    if (
      changed &&
      linkedId &&
      !window.isDestroyed() &&
      !window.webContents.isDestroyed()
    )
      window.webContents.send('tags:changed')
  }
  function updateTags<Result>(change: () => Result): Result {
    const result = tagRequest(change)
    tagsChanged(result)
    return result
  }
  function listedPlayers(): Set<string> {
    const allowed = players.publicKeys()
    for (const key of tools.keys()) allowed.add(key)
    for (const { board } of boards.values())
      for (const member of board.members)
        if (member.playerKey) allowed.add(member.playerKey)
    return allowed
  }
  const operations = new SessionOperations(
    verifiedSelection,
    async (input) => {
      if (window.isDestroyed()) return false
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'RiftLens · 本次授权',
        ...operationQuestion(input),
        buttons: ['取消', '确认启用'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return response === 1
    },
    (notice) => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send('lobby:operation-notice', notice)
    },
    stopForChange,
  )
  let stopHistory: (() => void) | undefined
  let isAutomatic = false
  let stopFlow: (() => void) | undefined
  let cancelActions: (() => void) | undefined
  function stopActions() {
    cancelActions?.()
    cancelActions = undefined
  }
  let isFlashing = false
  function clearFlash() {
    if (isFlashing && !window.isDestroyed()) window.flashFrame(false)
    isFlashing = false
  }
  window.on('focus', clearFlash)
  function stopReminders() {
    stopFlow?.()
    stopFlow = undefined
    clearFlash()
  }
  function revokeOperations() {
    isHistoryVerified = false
    replies.stop()
    operations.close()
    stopActions()
    stopReminders()
    tools.close()
  }
  function stop() {
    revokeOperations()
    timerWindow.stop()
    panel.stop()
    stopHistory?.()
    stopHistory = undefined
    isAutomatic = false
    linkedId = undefined
    connection = undefined
    guarded = undefined
    timelines.clear()
    recent.clear()
    boards.clear()
    for (const pending of details.values()) pending.controller.abort()
    details.clear()
    tags.close()
    players.close()
    directory.close()
    directory = createDirectory()
    tools = createTools()
    players = new PlayerWorkspace(directory, listedPlayers)
    tags = createTags()
    active?.abort()
    active = undefined
  }
  function stopForChange(reason: ConnectionLoss = 'changed') {
    const previous = linkedId
    if (previous) log.failure('verify', reason)
    stop()
    if (previous && !window.isDestroyed() && !window.webContents.isDestroyed())
      window.webContents.send('lobby:tick', previous, reason)
  }
  let read: ReturnType<typeof gameReader> | undefined
  function liveRead() {
    read ??= gameReader(
      readFileSync(join(app.getAppPath(), 'assets', 'riotgames.crt'), 'utf8'),
    )
    return read
  }
  function handle(channel: string, action: (input: unknown) => unknown) {
    ipcMain.handle(channel, (event, input) => {
      if (event.senderFrame !== window.webContents.mainFrame)
        throw new Error('非法窗口')
      return action(input)
    })
  }
  handle('panel:manage', (action) =>
    panel.command(action, !!linkedId, () => {
      if (!timerWindow.status().open) {
        timer.clear()
        directory.releaseRoster(listedPlayers())
      }
    }),
  )
  handle('respawn:manage', (action) => {
    if (action === 'show' && linkedId && !timerWindow.status().open) {
      // The main window may still own this roster. Drop stale reads only.
      directory.invalidateRosterPoll()
      timer.awaitFreshRoster()
    }
    return timerWindow.command(
      action === 'release' ? 'status' : action,
      !!linkedId,
    )
  })
  handle('diagnostics:export', () =>
    saveReport(log, app.getVersion(), async () => {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const { canceled, filePath } = await dialog.showSaveDialog(window, {
        title: '导出错误日志',
        defaultPath: join(
          app.getPath('documents'),
          'RiftLens-' + stamp + '.txt',
        ),
        filters: [{ name: '文本文件', extensions: ['txt'] }],
        buttonLabel: '保存日志',
      })
      return canceled ? undefined : filePath
    }),
  )
  handle('game:status', async () => {
    const game = await checkGame(liveRead())
    if (game.state !== 'live' && game.state !== 'idle')
      log.failure('game', game.state)
    return game
  })
  handle('game:respawn', async () => {
    if (!linkedId) return { state: 'idle' }
    const result = await timer.tick(liveRead())
    if (result.state !== 'ready' && result.state !== 'idle')
      log.failure('respawn', result.state)
    return result
  })
  handle('lobby:preset', (input) => operations.change('preset', input))
  handle('lobby:queue', (input) => operations.change('queue', input))
  handle('lobby:actions', (input) => {
    if (input === null) {
      stopActions()
      return true
    }
    const selection = verifiedSelection()
    if (cancelActions || !selection) return false
    const plan = parsePlan(input, selection.id)
    if (!plan) return false
    cancelActions = startActions(selection, plan, (notice) => {
      if (
        window.isDestroyed() ||
        window.webContents.isDestroyed() ||
        linkedId !== selection.id
      )
        return
      if (notice.stopped) {
        log.failure('action', 'failed')
        stopActions()
      }
      if (notice.disconnect) stop()
      window.webContents.send('lobby:action-notice', notice)
    })
    return true
  })
  handle('lobby:watch-flow', (input) => {
    stopReminders()
    if (input === null) return true
    const selection = verifiedSelection()
    if (
      !selection ||
      !Array.isArray(input) ||
      input.length !== 3 ||
      !input.every((flag) => typeof flag === 'boolean') ||
      !input.some(Boolean)
    )
      return false
    const [ready, select, reconnect] = input
    stopFlow = observeFlow(
      selection,
      { ready, select, reconnect },
      (update, flash) => {
        if (window.isDestroyed() || linkedId !== selection.id) return
        if (update.state !== 'ready') log.failure('flow', update.state)
        window.webContents.send('lobby:flow', update)
        if (update.state !== 'ready' || update.phase === 'other') clearFlash()
        if (flash && !window.isFocused()) {
          isFlashing = true
          window.flashFrame(true)
        }
        if (
          update.state === 'changed' ||
          update.state === 'login' ||
          ('disconnect' in update && update.disconnect)
        )
          stopForChange(update.state)
      },
    )
    return true
  })
  async function sync(mode: 'manual' | 'folder' | 'auto' | 'refresh') {
    const start = mode !== 'refresh'
    const pickDirectory = mode === 'folder'
    if (active || (start ? !!connection : !connection))
      return { state: 'unavailable' }
    const controller = new AbortController()
    active = controller
    const trace = log.start(mode)
    let isSynced = false
    let deadline: NodeJS.Timeout | undefined
    try {
      const signal = controller.signal
      let folder: string | undefined
      if (pickDirectory) {
        trace('picker', 'begin')
        const result = await dialog.showOpenDialog(window, {
          title: '选择 WeGame 中英雄联盟的安装目录或 LeagueClient 文件夹',
          properties: ['openDirectory'],
          buttonLabel: '连接此目录',
        })
        if (
          result.canceled ||
          !result.filePaths[0] ||
          signal.aborted ||
          active !== controller
        ) {
          trace('picker', 'cancelled')
          return { state: 'cancelled' }
        }
        trace('picker', 'ok')
        folder = result.filePaths[0]
      }
      const target =
        mode === 'auto'
          ? createAutoHasagiProvider()
          : (connection ?? createProvider(folder))
      const syncTimeoutMs = 16000
      deadline = setTimeout(() => controller.abort(), syncTimeoutMs)
      const readHistory = () =>
        readLobby(
          signal,
          target,
          trace,
          directory.register,
          currentSelection(),
          directory.restrictions,
        )
      const result = await Promise.race([
        // Automatic discovery is scheduled by the renderer, once per round.
        mode === 'manual' || pickDirectory
          ? waitForLobby(signal, readHistory)
          : readHistory(),
        new Promise<{ state: 'timeout' }>((resolve) => {
          signal.addEventListener(
            'abort',
            () => resolve({ state: 'timeout' }),
            { once: true },
          )
        }),
      ])
      if (active !== controller || signal.aborted) {
        trace('finish', active !== controller ? 'cancelled' : 'timeout')
        return { state: 'timeout' }
      }
      if (
        result.state === 'changed' ||
        (result.state === 'ready' && linkedId && linkedId !== result.id)
      ) {
        trace('finish', 'changed')
        stop()
        return { state: 'changed' }
      }
      trace('finish', result.state)
      if ('disconnect' in result && result.disconnect) stop()
      // A verified profile allows a manual history retry. Do not start a
      // timer, expose any match or enable actions before the first sync.
      if (
        result.state === 'ready' ||
        ('historyPending' in result && result.historyPending)
      ) {
        if (start) isAutomatic = mode === 'auto'
        connection = target
      }
      if (result.state === 'ready') {
        if (!guarded) {
          const bound = linkedProvider(
            target,
            { id: result.id, server: result.server, match: result.matches[0] },
            (reason) => {
              if (guarded === bound) stopForChange(reason)
            },
          )
          guarded = bound
        }
        const linked = guarded
        for (const match of result.matches) {
          const previous = recent.get(match.gameId)?.match
          if (!previous || !sameMatch(previous, match)) {
            boards.delete(match.gameId)
            details.get(match.gameId)?.controller.abort()
            details.delete(match.gameId)
          }
          const board = result.boards[match.gameId]
          if (board) remember(match.gameId, board)
        }
        recent = new Map(
          result.matches.map((match) => [
            match.gameId,
            { match, id: result.id, server: result.server, connection: linked },
          ]),
        )
      }
      for (const [key, entry] of boards) {
        if (!recent.has(key) || entry.until <= Date.now()) boards.delete(key)
        // Preserve a verified on-demand result across a partial list refresh.
        // Reusing the entry must not extend its expiry time.
        else if (result.state === 'ready') {
          entry.board = directory.restrictions.visible(
            result.server,
            entry.board,
          )
          result.boards[key] = entry.board
        }
      }
      if (result.state === 'ready') {
        for (const [id, task] of details)
          if (!recent.has(id)) {
            task.controller.abort()
            details.delete(id)
          }
        timelines.retain(recent)
        directory.retain(listedPlayers())
      }
      if (result.state === 'ready' && !linkedId) {
        panel.connected()
        timerWindow.connected()
        linkedId = result.id
        stopHistory = scheduleHistoryRefresh(
          () => {
            if (!window.isDestroyed() && !window.webContents.isDestroyed())
              window.webContents.send('lobby:tick')
          },
          isAutomatic ? target : undefined,
        )
      }
      if (result.state === 'ready') {
        tagsChanged(tags.recordRecent())
        isHistoryVerified = true
        isSynced = true
      }
      return result
    } catch (reason) {
      trace('finish', 'failed', reason)
      console.warn('大厅连接异常，详细状态已记入诊断')
      return { state: 'unavailable' }
    } finally {
      clearTimeout(deadline)
      if (active === controller) {
        if (!isSynced && isHistoryVerified) {
          revokeOperations()
          tools = createTools()
        }
        active = undefined
      }
    }
  }
  handle('lobby:teams', async (gameId) => {
    const selection =
      typeof gameId === 'string' ? recent.get(gameId) : undefined
    if (!selection || selection.id !== linkedId) return { state: 'missing' }
    const key = selection.match.gameId
    const cached = boards.get(key)
    if (cached && cached.until > Date.now())
      return {
        state: 'ready',
        board: directory.restrictions.visible(selection.server, cached.board),
      }
    const pending = details.get(key)
    if (pending) return pending.request
    if (details.size >= 3) return { state: 'limited' }
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ])
    const request = Promise.race([
      readTeams(signal, selection, directory.register, directory.restrictions),
      new Promise<{ state: 'timeout' }>((resolve) =>
        signal.addEventListener('abort', () => resolve({ state: 'timeout' }), {
          once: true,
        }),
      ),
    ]).then((result) => {
      const current = recent.get(key)
      if (
        signal.aborted ||
        selection.id !== linkedId ||
        !current ||
        !sameMatch(current.match, selection.match)
      )
        return { state: 'timeout' }
      if (result.state === 'ready') {
        remember(key, result.board)
        tagsChanged(tags.record(result.board))
      } else {
        log.failure('detail', result.state)
        if (result.state === 'changed' || result.state === 'login')
          stopForChange(result.state)
      }
      return result
    })
    details.set(key, { controller, request })
    try {
      return await request
    } finally {
      if (details.get(key)?.controller === controller) details.delete(key)
    }
  })
  handle('lobby:timeline', async (gameId): Promise<TimelineReply> => {
    const selection =
      typeof gameId === 'string' ? recent.get(gameId) : undefined
    if (!selection || selection.id !== linkedId) return { state: 'missing' }
    const result = await timelines.get(selection)
    if (selection.connection !== guarded || selection.id !== linkedId)
      return { state: 'cancelled' }
    if (result.state === 'changed') stopForChange()
    if (result.state !== 'ready' && result.state !== 'cancelled')
      log.failure('detail', result.state)
    return result
  })
  handle('lobby:ongoing', async () => {
    const selection = recent.values().next().value
    if (!selection || selection.id !== linkedId) return { state: 'offline' }
    const current = directory
    const result = await current.roster(
      selection,
      timer,
      timerWindow.status().open,
    )
    if (current !== directory) return { state: 'offline' }
    if (result.state === 'changed' || result.state === 'login')
      stopForChange(result.state)
    else if (result.state !== 'cancelled') {
      current.retain(listedPlayers())
      panel.mirror.roster(
        result,
        Array.from(recent.values(), (entry) => entry.match),
      )
    }
    return result
  })
  async function playerRequest<Result extends { state: string }>(
    query: (
      workspace: PlayerWorkspace,
      selection: LobbySelection,
    ) => Promise<Result>,
  ) {
    const selection = recent.values().next().value
    if (!selection || selection.id !== linkedId) return { state: 'offline' }
    const current = players
    const reply = await query(current, selection)
    if (players !== current) return { state: 'offline' }
    if (reply.state === 'changed' || reply.state === 'login')
      stopForChange(reply.state)
    return reply
  }
  handle('tools:champion', (input) =>
    Array.isArray(input) && input.length === 2
      ? tools.championInfo(input[0], input[1])
      : { state: 'invalid' },
  )
  handle('tools:rewards', (account) => tools.rewardChoices(account))
  handle('tools:inventory', (account) => tools.inventory(account))
  handle('tools:skins', (input) =>
    Array.isArray(input) && input.length === 2
      ? tools.skinCollection(input[0], input[1])
      : { state: 'invalid' },
  )
  handle('tools:backgrounds', (account) => tools.backgrounds(account))
  handle('tools:friends', async (account) => {
    const result = await tools.friends(account)
    directory.retain(listedPlayers())
    return result
  })
  handle('tools:stop', (account) => {
    if (linkedId && account === linkedId) tools.stopBatch()
  })
  handle('tools:friend-game', (input) =>
    Array.isArray(input) && input.length === 2
      ? tools.lastGame(input[0], input[1])
      : { state: 'invalid' },
  )
  handle('tools:replay', (input) =>
    Array.isArray(input) && input.length === 2
      ? tools.replay(input[0], input[1])
      : { state: 'invalid' },
  )
  handle('tools:act', (input) =>
    Array.isArray(input) && input.length === 3
      ? tools.act(input[0], input[1], input[2])
      : { state: 'invalid' },
  )
  handle('reply:manage', (input) => replies.change(input))
  handle('players:find', (input) =>
    playerRequest((workspace, selection) => workspace.find(selection, input)),
  )
  handle('players:profile', (key) =>
    playerRequest((workspace, selection) => workspace.profile(selection, key)),
  )
  handle('players:page', (input) =>
    Array.isArray(input) && input.length === 2
      ? playerRequest((workspace, selection) =>
          workspace.page(selection, input[0], input[1]),
        )
      : { state: 'invalid' },
  )
  handle('players:detail', (input) =>
    Array.isArray(input) && input.length === 4 && typeof input[3] === 'boolean'
      ? playerRequest(async (workspace, selection) => {
          const result = await workspace.detail(
            selection,
            input[0],
            input[1],
            input[2],
            input[3],
          )
          if (
            workspace === players &&
            input[0] === 'self' &&
            result.state === 'ready' &&
            'board' in result &&
            result.board
          )
            tagsChanged(tags.record(result.board))
          return result
        })
      : { state: 'invalid' },
  )
  handle('players:retain', (key) => !!linkedId && players.retainTarget(key))
  handle('players:close', (key) => {
    if (typeof key === 'string' && players.publicKeys().has(key)) {
      players.forget(key)
      directory.retain(listedPlayers())
    }
  })
  function tagRequest<Result>(read: () => Result) {
    try {
      return read()
    } catch (reason) {
      log.failure('tags', 'failed', reason)
      throw new Error('无法读写本地标记，请检查输入或本地存储。')
    }
  }
  handle('tags:get', (key) => tagRequest(() => tags.get(key)))
  handle('tags:list', (input) =>
    linkedId &&
    Array.isArray(input) &&
    input.length === 2 &&
    input[0] === linkedId
      ? tagRequest(() => tags.list(input[1]))
      : null,
  )
  handle('tags:lookup', (keys) =>
    Array.isArray(keys) &&
    keys.length <= 100 &&
    keys.every((key) => typeof key === 'string')
      ? tagRequest(() => tags.lookup(keys))
      : [],
  )
  handle('tags:save', (input) =>
    Array.isArray(input) && input.length === 2 && typeof input[0] === 'string'
      ? updateTags(() => tags.save(input[0], input[1]))
      : null,
  )
  handle('tags:remove', (key) => updateTags(() => tags.remove(key)))
  handle('tags:clear', async (account) => {
    const session = tags
    if (!linkedId || account !== linkedId || window.isDestroyed()) return null
    const decision = await dialog.showMessageBox(window, {
      type: 'warning',
      title: '清除玩家标记',
      message: '清除当前账号的本地玩家标记和相遇记录？',
      buttons: ['取消', '清除'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    return decision.response === 1 &&
      tags === session &&
      account === linkedId &&
      !window.isDestroyed()
      ? updateTags(() => session.clear())
      : null
  })
  handle('lobby:player', async (key) => {
    const selection = recent.values().next().value
    if (!selection || selection.id !== linkedId) return { state: 'offline' }
    const current = directory
    const revision = panel.mirror.revision
    const result = await current.history(selection, key, listedPlayers())
    if (current !== directory) return { state: 'offline' }
    if (result.state === 'changed' || result.state === 'login')
      stopForChange(result.state)
    else panel.mirror.history(revision, key, result)
    return result
  })
  handle('lobby:start', () => sync('manual'))
  handle('lobby:auto', () => sync('auto'))
  handle('lobby:folder', () => sync('folder'))
  handle('lobby:refresh', () => sync('refresh'))
  handle('lobby:stop', stop)
  window.on('closed', stop)
  window.webContents.on('render-process-gone', stop)
  window.webContents.on('did-start-loading', () => {
    stopActions()
    operations.close()
  })
  window.webContents.on('did-navigate', stop)
  return stop
}

async function chooseFocus(input: unknown) {
  if (
    !Array.isArray(input) ||
    input.length !== 4 ||
    !input.every((value) => typeof value === 'string' && value.length <= 512)
  )
    throw new Error('参数错误')
  const [endpoint, model, key, facts] = input
  const url = new URL(endpoint)
  if (url.username || url.password || !model.trim())
    throw new Error('请检查模型配置')
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && url.hostname === '127.0.0.1')
  )
    throw new Error('远程地址必须使用 HTTPS')
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'user',
          content:
            '你是英雄联盟赛后教练。结合本局与已有同英雄同队列样本，选最值得回看的两项，按优先级返回编号 JSON 数组，例如 [1,0]。只有一项则返回 [0]。禁止任何其他文本。' +
            facts,
        },
      ],
    }),
  })
  if (!response.ok) throw new Error('模型请求失败 ' + response.status)
  const body = (await response.json()) as {
    choices?: { message?: { content?: unknown } }[]
  }
  const answer = body.choices?.[0]?.message?.content
  if (typeof answer !== 'string') throw new Error('模型响应格式无效')
  return answer
}

let library: import('./library.cjs').MatchLibrary | undefined
function recentLibrary() {
  if (!library) {
    const {
      MatchLibrary,
    }: typeof import('./library.cjs') = require('./library.cjs')
    library = new MatchLibrary(
      join(app.getPath('userData'), 'history.sqlite'),
    )
  }
  return library
}

function registerPatchNotes(window: BrowserWindow, log: Diagnostics) {
  const userData = app.getPath('userData')
  const patches = new PatchNotesStore(join(userData, 'patch-notes'))
  const aiConfig = new AiConfigStore(
    join(userData, 'ai-profiles.json'),
    safeStorage,
  )
  const patchAi = new PatchAiService(join(userData, 'patch-ai-cache'))
  let activeInterpret: AbortController | undefined

  const stopInterpret = () => {
    activeInterpret?.abort()
    activeInterpret = undefined
  }
  window.on('closed', stopInterpret)
  window.webContents.on('did-start-loading', stopInterpret)

  const handle = <Input, Output>(
    channel: string,
    run: (input: Input) => Promise<Output> | Output,
  ) => {
    ipcMain.handle(channel, (event, input: Input) => {
      if (event.senderFrame !== window.webContents.mainFrame)
        throw new Error('非法窗口')
      return run(input)
    })
  }

  handle('patches:list', (refresh: unknown) => patches.list(refresh === true))
  handle('patches:article', (input: unknown) => {
    if (!Array.isArray(input) || typeof input[0] !== 'string')
      return { state: 'error' as const, message: '公告参数无效' }
    return patches.article(input[0], input[1] === true)
  })
  handle('patches:interpret', async (input: unknown) => {
    if (!Array.isArray(input) || typeof input[0] !== 'string')
      return { state: 'error' as const, message: '解读参数无效' }
    const [articleId, profileId, forceRefresh] = input as [
      string,
      unknown,
      unknown,
    ]
    const loaded = await patches.article(articleId, false)
    if (loaded.state !== 'ready') {
      return { state: 'error' as const, message: loaded.message }
    }
    let profile
    try {
      profile = aiConfig.resolveSecretProfile(
        typeof profileId === 'string' ? profileId : undefined,
      )
    } catch (error) {
      return {
        state: 'error' as const,
        message: error instanceof Error ? error.message : 'AI 配置不可用',
      }
    }
    stopInterpret()
    const controller = new AbortController()
    activeInterpret = controller
    try {
      return await patchAi.interpret(loaded.article, profile, {
        forceRefresh: forceRefresh === true,
        signal: controller.signal,
      })
    } catch (error) {
      log.failure('ai', 'failed', error)
      return {
        state: 'error' as const,
        message: error instanceof Error ? error.message : 'AI 解读失败',
      }
    } finally {
      if (activeInterpret === controller) activeInterpret = undefined
    }
  })

  handle('ai:list-profiles', () => aiConfig.getPublicState())
  handle('ai:save-profile', (input: unknown) => {
    try {
      const saved = aiConfig.saveProfile(input as AiProfileInput)
      return { ok: true as const, ...saved }
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : '保存配置失败',
      }
    }
  })
  handle('ai:delete-profile', (id: unknown) => {
    try {
      return {
        ok: true as const,
        state: aiConfig.deleteProfile(typeof id === 'string' ? id : ''),
      }
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : '删除配置失败',
      }
    }
  })
  handle('ai:activate-profile', (id: unknown) => {
    try {
      return {
        ok: true as const,
        state: aiConfig.activateProfile(typeof id === 'string' ? id : ''),
      }
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : '切换配置失败',
      }
    }
  })
  handle('ai:test-profile', async (input: unknown) => {
    try {
      if (typeof input === 'string') {
        const resolved = aiConfig.resolveSecretProfile(input)
        return await testAiProviderConnection(resolved)
      }
      if (!input || typeof input !== 'object') {
        return { ok: false, latencyMs: 0, message: '测试参数无效' }
      }
      const draft = input as {
        id?: unknown
        protocol?: unknown
        baseUrl?: unknown
        model?: unknown
        apiKey?: unknown
        clearKey?: unknown
        customHeaders?: unknown
      }
      let apiKey = typeof draft.apiKey === 'string' ? draft.apiKey.trim() : ''
      if (
        !apiKey &&
        draft.clearKey !== true &&
        typeof draft.id === 'string' &&
        draft.id.trim()
      ) {
        apiKey = aiConfig.resolveSecretProfile(draft.id.trim()).apiKey
      }
      const protocol = draft.protocol as AiProtocol
      const baseUrl = typeof draft.baseUrl === 'string' ? draft.baseUrl : ''
      const model = typeof draft.model === 'string' ? draft.model.trim() : ''
      if (!model) {
        return { ok: false, latencyMs: 0, message: '请先填写模型名称' }
      }
      return await testAiProviderConnection({
        protocol,
        baseUrl,
        model,
        apiKey,
        customHeaders:
          (draft.customHeaders as Record<string, string> | undefined) ?? {},
      })
    } catch (error) {
      return {
        ok: false,
        latencyMs: 0,
        message: error instanceof Error ? error.message : '连接检测失败',
      }
    }
  })
}

function registerLibrary(window: BrowserWindow, log: Diagnostics) {
  const open = recentLibrary
  const handlers: Record<string, (id: string, rows: unknown[]) => unknown> = {
    list: () => open().list(),
    load: (id) => open().load(id),
    save: (id, rows) => open().save(id, rows),
    remove: (id) => open().remove(id),
  }
  for (const [action, handler] of Object.entries(handlers)) {
    ipcMain.handle('history:' + action, (event, id, rows) => {
      if (event.senderFrame !== window.webContents.mainFrame)
        throw new Error('非法窗口')
      try {
        return handler(id, rows)
      } catch (error) {
        log.failure('library', 'failed', error)
        console.error('本地战绩库操作失败', action)
        throw new Error('本地战绩库操作失败，请检查磁盘和应用版本')
      }
    })
  }
  app.on('will-quit', () => library?.close())
}

function launch() {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app
    .whenReady()
    .then(() => {
      useDarkChrome()
      if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
      const layout = new WindowLayout(
        join(app.getPath('userData'), 'window-layout.json'),
      )
      const mainWindow = createWindow(layout, 'main')
      const diagnostics = new Diagnostics()
      registerLibrary(mainWindow, diagnostics)
      registerPatchNotes(mainWindow, diagnostics)
      const panel = new OngoingWindow(mainWindow, layout)
      const stop = registerSources(
        mainWindow,
        diagnostics,
        createHasagiProvider,
        panel,
        layout,
      )
      registerTray(mainWindow, stop)
      ipcMain.handle('review:focus', (event, input) => {
        if (event.senderFrame !== mainWindow.webContents.mainFrame)
          throw new Error('非法窗口')
        return chooseFocus(input).catch((reason) => {
          diagnostics.failure('ai', 'failed', reason)
          throw new Error('复盘请求失败，请检查模型服务。')
        })
      })
      return mainWindow.loadFile(join(__dirname, '../dist/index.html'))
    })
    .catch((error) => {
      console.error('RiftLens 启动失败', error)
      app.quit()
    })
  app.on('window-all-closed', () => app.quit())
}
launch()
