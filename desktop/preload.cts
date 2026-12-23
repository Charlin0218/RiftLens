import { contextBridge, ipcRenderer } from 'electron'

function exposeReview() {
  contextBridge.exposeInMainWorld('riftlens', {
    status: () => ipcRenderer.invoke('game:status'),
    chooseArchive: () => ipcRenderer.invoke('buddy:choose'),
    readArchive: (version?: string) =>
      ipcRenderer.invoke('buddy:read', version),
    onArchiveTick: (refresh: () => void) => {
      const callback = () => refresh()
      ipcRenderer.on('buddy:tick', callback)
      return () => {
        ipcRenderer.removeListener('buddy:tick', callback)
      }
    },
    stopArchive: () => ipcRenderer.invoke('buddy:stop'),
    list: () => ipcRenderer.invoke('history:list'),
    load: (id: string) => ipcRenderer.invoke('history:load', id),
    save: (id: string, rows: unknown[]) =>
      ipcRenderer.invoke('history:save', id, rows),
    remove: (id: string) => ipcRenderer.invoke('history:remove', id),
    focus: (input: string[]) => ipcRenderer.invoke('review:focus', input),
  })
}
exposeReview()
