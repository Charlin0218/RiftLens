import { contextBridge, ipcRenderer } from 'electron'

function exposeRespawn() {
  contextBridge.exposeInMainWorld('respawnTimer', {
    read: () => ipcRenderer.invoke('respawn:read'),
    onSnapshot: (receive: (snapshot: unknown) => void) => {
      const listen = (_event: Electron.IpcRendererEvent, snapshot: unknown) =>
        receive(snapshot)
      ipcRenderer.on('respawn:frame', listen)
      return () => {
        ipcRenderer.removeListener('respawn:frame', listen)
      }
    },
  })
}

exposeRespawn()
