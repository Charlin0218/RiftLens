import { contextBridge, ipcRenderer } from 'electron'

function exposeReview() {
  contextBridge.exposeInMainWorld('riftlens', {
    list: () => ipcRenderer.invoke('history:list'),
    load: (id: string) => ipcRenderer.invoke('history:load', id),
    save: (id: string, rows: unknown[]) =>
      ipcRenderer.invoke('history:save', id, rows),
    remove: (id: string) => ipcRenderer.invoke('history:remove', id),
    focus: (input: string[]) => ipcRenderer.invoke('review:focus', input),
  })
}
exposeReview()
