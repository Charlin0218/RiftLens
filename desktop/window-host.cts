import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { BrowserWindow, screen } from 'electron'

import {
  fitWindow,
  type WindowLayout,
  type WindowKind,
} from './window-layout.cjs'

function workAreas() {
  const primary = screen.getPrimaryDisplay()
  return [
    primary,
    ...screen.getAllDisplays().filter((display) => display.id !== primary.id),
  ].map((display) => display.workArea)
}

export function createWindow(layout: WindowLayout, kind: WindowKind) {
  const main = kind === 'main'
  const restored = layout.restore(kind, workAreas())
  const minimum = { width: main ? 920 : 360, height: main ? 660 : 400 }
  const window = new BrowserWindow({
    ...restored.bounds,
    minWidth: Math.min(restored.bounds.width, minimum.width),
    minHeight: Math.min(restored.bounds.height, minimum.height),
    backgroundColor: '#0c131b',
    show: main,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, main ? 'preload.cjs' : 'ongoing-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  if (restored.maximized) window.maximize()
  const relocate = () => {
    if (
      window.isDestroyed() ||
      window.isFullScreen() ||
      window.isMinimized() ||
      window.isMaximized()
    )
      return
    const normal = window.getNormalBounds()
    const bounds = fitWindow(kind, normal, workAreas())
    window.setMinimumSize(
      Math.min(minimum.width, bounds.width),
      Math.min(minimum.height, bounds.height),
    )
    if (!isDeepStrictEqual(normal, bounds)) window.setBounds(bounds)
  }
  screen.on('display-removed', relocate)
  screen.on('display-metrics-changed', relocate)
  window.on('unmaximize', relocate)
  window.on('restore', relocate)
  window.on('leave-full-screen', relocate)
  window.on('close', () => {
    if (window.isDestroyed()) return
    try {
      layout.save(kind, window.getNormalBounds(), window.isMaximized())
    } catch (reason) {
      console.warn(
        '保存窗口位置失败',
        kind,
        reason instanceof Error ? reason.name : '未知错误',
      )
    }
  })
  window.once('closed', () => {
    screen.removeListener('display-removed', relocate)
    screen.removeListener('display-metrics-changed', relocate)
  })
  return window
}
