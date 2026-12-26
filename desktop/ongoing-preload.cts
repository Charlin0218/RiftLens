import { contextBridge, ipcRenderer } from 'electron'

import type { RosterSnapshot } from './roster-mirror.cjs'

function exposeRoster() {
  contextBridge.exposeInMainWorld('rosterView', {
    read: () => ipcRenderer.invoke('panel:read'),
    onSnapshot: (receive: (snapshot: RosterSnapshot) => void) => {
      const listen = (
        _event: Electron.IpcRendererEvent,
        snapshot: RosterSnapshot,
      ) => receive(snapshot)
      ipcRenderer.on('panel:frame', listen)
      return () => {
        ipcRenderer.removeListener('panel:frame', listen)
      }
    },
  })
}
exposeRoster()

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
