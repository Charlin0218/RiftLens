import { contextBridge, ipcRenderer } from 'electron'

function exposeReview() {
  contextBridge.exposeInMainWorld('riftlens', {
    status: () => ipcRenderer.invoke('game:status'),
    teams: (gameId: string) => ipcRenderer.invoke('lobby:teams', gameId),
    connectLobby: () => ipcRenderer.invoke('lobby:start'),
    refreshLobby: () => ipcRenderer.invoke('lobby:refresh'),
    onLobbyTick: (refresh: () => void) => {
      const callback = () => refresh()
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
  })
}
exposeReview()
