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
