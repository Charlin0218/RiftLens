import { contextBridge, ipcRenderer } from 'electron'

import type { ConnectionLoss } from './lobby.cjs'

function exposeReview() {
  contextBridge.exposeInMainWorld('riftlens', {
    manageTray: (command: 'status' | boolean) =>
      ipcRenderer.invoke('tray:manage', command),
    exportDiagnostics: () => ipcRenderer.invoke('diagnostics:export'),
    status: () => ipcRenderer.invoke('game:status'),
    respawnTimer: () => ipcRenderer.invoke('game:respawn'),
    teams: (gameId: string) => ipcRenderer.invoke('lobby:teams', gameId),
    timeline: (gameId: string) => ipcRenderer.invoke('lobby:timeline', gameId),
    championInfo: (account: string, championId: number) =>
      ipcRenderer.invoke('tools:champion', [account, championId]),
    rewardChoices: (account: string) =>
      ipcRenderer.invoke('tools:rewards', account),
    inventory: (account: string) =>
      ipcRenderer.invoke('tools:inventory', account),
    skinCollection: (account: string, refresh = false) =>
      ipcRenderer.invoke('tools:skins', [account, refresh === true]),
    backgrounds: (account: string) =>
      ipcRenderer.invoke('tools:backgrounds', account),
    friends: (account: string) => ipcRenderer.invoke('tools:friends', account),
    stopFriends: (account: string) => ipcRenderer.invoke('tools:stop', account),
    friendGame: (account: string, key: string) =>
      ipcRenderer.invoke('tools:friend-game', [account, key]),
    replay: (account: string, game: string) =>
      ipcRenderer.invoke('tools:replay', [account, game]),
    toolAction: (account: string, action: string, target: string | number) =>
      ipcRenderer.invoke('tools:act', [account, action, target]),
    onPlayerRevoked: (receive: (key: string, reason: string) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        key: string,
        reason: string,
      ) => receive(key, reason)
      ipcRenderer.on('players:revoked', listener)
      return () => {
        ipcRenderer.removeListener('players:revoked', listener)
      }
    },
    findPlayer: (input: string) => ipcRenderer.invoke('players:find', input),
    playerProfile: (key: string) => ipcRenderer.invoke('players:profile', key),
    playerPage: (key: string, page: number) =>
      ipcRenderer.invoke('players:page', [key, page]),
    playerDetail: (
      key: string,
      page: number | 'roster',
      id: string,
      timeline: boolean,
    ) => ipcRenderer.invoke('players:detail', [key, page, id, timeline]),
    retainPlayer: (key: string) => ipcRenderer.invoke('players:retain', key),
    closePlayer: (key: string) => ipcRenderer.invoke('players:close', key),
    playerHistory: (key: string) => ipcRenderer.invoke('lobby:player', key),
    onTagsChanged: (receive: () => void) => {
      const listener = () => receive()
      ipcRenderer.on('tags:changed', listener)
      return () => {
        ipcRenderer.removeListener('tags:changed', listener)
      }
    },
    playerTag: (key: string) => ipcRenderer.invoke('tags:get', key),
    listPlayerTags: (account: string, input: unknown) =>
      ipcRenderer.invoke('tags:list', [account, input]),
    playerTags: (keys: string[]) => ipcRenderer.invoke('tags:lookup', keys),
    savePlayerTag: (key: string, input: unknown) =>
      ipcRenderer.invoke('tags:save', [key, input]),
    removePlayerTag: (key: string) => ipcRenderer.invoke('tags:remove', key),
    clearPlayerTags: (account: string) =>
      ipcRenderer.invoke('tags:clear', account),
    managePanel: (action: string) => ipcRenderer.invoke('panel:manage', action),
    manageTimer: (action: string) =>
      ipcRenderer.invoke('respawn:manage', action),
    onTimerStatus: (receive: (status: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: unknown) =>
        receive(status)
      ipcRenderer.on('respawn:status', listener)
      return () => {
        ipcRenderer.removeListener('respawn:status', listener)
      }
    },
    onPanelStatus: (receive: (status: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: unknown) =>
        receive(status)
      ipcRenderer.on('panel:status', listener)
      return () => {
        ipcRenderer.removeListener('panel:status', listener)
      }
    },
    ongoing: () => ipcRenderer.invoke('lobby:ongoing'),
    connectLobby: () => ipcRenderer.invoke('lobby:start'),
    autoConnectLobby: () => ipcRenderer.invoke('lobby:auto'),
    chooseLobbyFolder: () => ipcRenderer.invoke('lobby:folder'),
    refreshLobby: () => ipcRenderer.invoke('lobby:refresh'),
    setPreset: (plan: unknown) => ipcRenderer.invoke('lobby:preset', plan),
    setQueue: (plan: unknown) => ipcRenderer.invoke('lobby:queue', plan),
    onOperationNotice: (receive: (notice: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, notice: unknown) =>
        receive(notice)
      ipcRenderer.on('lobby:operation-notice', listener)
      return () => {
        ipcRenderer.removeListener('lobby:operation-notice', listener)
      }
    },
    setActions: (plan: unknown) => ipcRenderer.invoke('lobby:actions', plan),
    onActionNotice: (receive: (notice: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, notice: unknown) =>
        receive(notice)
      ipcRenderer.on('lobby:action-notice', listener)
      return () => {
        ipcRenderer.removeListener('lobby:action-notice', listener)
      }
    },
    manageReply: (input: unknown) => ipcRenderer.invoke('reply:manage', input),
    onReplyNotice: (receive: (notice: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, notice: unknown) => receive(notice)
      ipcRenderer.on('reply:notice', listener)
      return () => ipcRenderer.removeListener('reply:notice', listener)
    },
    watchFlow: (options: [boolean, boolean, boolean] | null) =>
      ipcRenderer.invoke('lobby:watch-flow', options),
    onFlow: (receive: (update: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, update: unknown) =>
        receive(update)
      ipcRenderer.on('lobby:flow', listener)
      return () => {
        ipcRenderer.removeListener('lobby:flow', listener)
      }
    },
    onLobbyTick: (
      refresh: (expiredId?: string, reason?: ConnectionLoss) => void,
    ) => {
      const callback = (
        _event: Electron.IpcRendererEvent,
        expiredId?: string,
        reason?: ConnectionLoss,
      ) => refresh(expiredId, reason)
      ipcRenderer.on('lobby:tick', callback)
      return () => {
        ipcRenderer.removeListener('lobby:tick', callback)
      }
    },
    stopLobby: () => ipcRenderer.invoke('lobby:stop'),
    list: () => ipcRenderer.invoke('history:list'),
    load: (id: string) => ipcRenderer.invoke('history:load', id),
    save: (id: string, rows: unknown[]) =>
      ipcRenderer.invoke('history:save', id, rows),
    remove: (id: string) => ipcRenderer.invoke('history:remove', id),
    focus: (input: string[]) => ipcRenderer.invoke('review:focus', input),
    listPatchNotes: (refresh = false) =>
      ipcRenderer.invoke('patches:list', refresh === true),
    readPatchArticle: (id: string, refresh = false) =>
      ipcRenderer.invoke('patches:article', [id, refresh === true]),
    interpretPatchArticle: (
      articleId: string,
      profileId?: string,
      forceRefresh = false,
    ) =>
      ipcRenderer.invoke('patches:interpret', [
        articleId,
        profileId ?? '',
        forceRefresh === true,
      ]),
    listAiProfiles: () => ipcRenderer.invoke('ai:list-profiles'),
    saveAiProfile: (input: unknown) =>
      ipcRenderer.invoke('ai:save-profile', input),
    deleteAiProfile: (id: string) =>
      ipcRenderer.invoke('ai:delete-profile', id),
    activateAiProfile: (id: string) =>
      ipcRenderer.invoke('ai:activate-profile', id),
    testAiProfile: (input: unknown) =>
      ipcRenderer.invoke('ai:test-profile', input),
  })
}
exposeReview()

// Lets CSS reserve space for the native window controls of each platform.
function markPlatform() {
  const root = document.documentElement
  if (root) root.dataset.platform = process.platform
  else
    document.addEventListener(
      'readystatechange',
      () => {
        if (document.documentElement)
          document.documentElement.dataset.platform = process.platform
      },
      { once: true },
    )
}
markPlatform()

ipcRenderer.on('window:fullscreen', (_event, full: unknown) => {
  const apply = () => {
    const root = document.documentElement
    if (!root) return false
    if (full === true) root.dataset.fullscreen = 'true'
    else delete root.dataset.fullscreen
    return true
  }
  if (!apply())
    document.addEventListener('readystatechange', () => apply(), { once: true })
})
