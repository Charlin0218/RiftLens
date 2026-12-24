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
