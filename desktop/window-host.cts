import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { BrowserWindow, nativeTheme, screen } from 'electron'

import {
  fitWindow,
  minimumSize,
  type WindowLayout,
  type WindowKind,
} from './window-layout.cjs'

/** Keeps native chrome, menus and scrollbars dark before any window exists. */
export function useDarkChrome() {
  nativeTheme.themeSource = 'dark'
}

/**
 * Native immersive title bar: the page paints the title area itself, so the
 * system never draws a light title strip above the dark UI. Other platforms
 * keep their default frame.
 */
function immersiveTitleBar(main: boolean): Electron.BrowserWindowConstructorOptions {
  const small = main ? {} : { maximizable: false }
  if (process.platform === 'darwin')
    return {
      ...small,
      titleBarStyle: 'hidden',
      trafficLightPosition: main ? { x: 14, y: 14 } : { x: 10, y: 8 },
    }
  if (process.platform === 'win32')
    return {
      ...small,
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: '#0e1a26',
        symbolColor: '#a8bccb',
        height: main ? 36 : 30,
      },
    }
  return {}
}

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
  const minimum = minimumSize(kind)
  const window = new BrowserWindow({
    ...restored.bounds,
    minWidth: Math.min(restored.bounds.width, minimum.width),
    minHeight: Math.min(restored.bounds.height, minimum.height),
    backgroundColor: '#0c141e',
    ...immersiveTitleBar(main),
    show: main,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, main ? 'preload.cjs' : kind + '-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Captured while alive: the 'closed' event fires after the window is destroyed.
  const contents = window.webContents
  if (!main && (process.platform === 'darwin' || process.platform === 'win32'))
    window.setMaximizable(false)
  let syncFullScreen: (() => void) | undefined
  if (main) {
    // Full screen hides the macOS traffic lights; the page drops their inset.
    syncFullScreen = () => {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return
      window.webContents.send('window:fullscreen', window.isFullScreen())
    }
    window.on('enter-full-screen', syncFullScreen)
    window.on('leave-full-screen', syncFullScreen)
    window.webContents.on('did-finish-load', syncFullScreen)
  }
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
    if (syncFullScreen) {
      if (!window.isDestroyed()) {
        window.removeListener('enter-full-screen', syncFullScreen)
        window.removeListener('leave-full-screen', syncFullScreen)
      }
      if (!contents.isDestroyed())
        contents.removeListener('did-finish-load', syncFullScreen)
    }
    screen.removeListener('display-removed', relocate)
    screen.removeListener('display-metrics-changed', relocate)
  })
  return window
}
