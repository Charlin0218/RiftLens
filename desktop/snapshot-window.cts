import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ipcMain, type BrowserWindow } from 'electron'

import { createWindow } from './window-host.cjs'
import type { WindowLayout } from './window-layout.cjs'

export type PanelCommand =
  'demo' | 'show' | 'close' | 'pin' | 'unpin' | 'status' | 'release'
export type PanelStatus = { open: boolean; pinned: boolean; failed: boolean }

function alive(window: BrowserWindow | undefined): window is BrowserWindow {
  return !!window && !window.isDestroyed() && !window.webContents.isDestroyed()
}

export class SnapshotWindow {
  private panel?: BrowserWindow
  private readonly page: string
  private readonly channel: 'panel' | 'respawn'
  private demo = false
  private failed = false

  constructor(
    private readonly owner: BrowserWindow,
    private readonly layout: WindowLayout,
    private readonly kind: 'ongoing' | 'respawn',
    private readonly snapshot: (demo: boolean) => unknown,
    private readonly release: () => void,
  ) {
    this.page = join(__dirname, '../dist/' + kind + '.html')
    this.channel = kind === 'ongoing' ? 'panel' : 'respawn'
    ipcMain.handle(this.channel + ':read', (event) => {
      const panel = this.panel
      if (
        !alive(panel) ||
        event.sender !== panel.webContents ||
        event.senderFrame !== panel.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(this.page).href
      )
        throw new Error('非法窗口')
      return this.frame()
    })
    owner.once('closed', () => {
      this.stop()
      ipcMain.removeHandler(this.channel + ':read')
    })
    owner.webContents.on('did-start-loading', () => this.stop())
  }

  status(): PanelStatus {
    const panel = this.panel
    return {
      open: alive(panel),
      pinned: alive(panel) && panel.isAlwaysOnTop(),
      failed: this.failed,
    }
  }
  private notice() {
    if (alive(this.owner))
      this.owner.webContents.send(this.channel + ':status', this.status())
  }
  /** Adds the window's own always-on-top state for the in-window indicator. */
  private frame() {
    const snapshot = this.snapshot(this.demo)
    const pinned = alive(this.panel) && this.panel.isAlwaysOnTop()
    return snapshot && typeof snapshot === 'object'
      ? { ...snapshot, pinned }
      : snapshot
  }
  refresh() {
    if (
      alive(this.panel) &&
      !this.panel.webContents.isLoadingMainFrame() &&
      this.panel.webContents.getURL() === pathToFileURL(this.page).href
    )
      this.panel.webContents.send(this.channel + ':frame', this.frame())
  }
  private close() {
    const previous = this.panel
    this.panel = undefined
    if (alive(previous)) previous.close()
    this.notice()
  }
  stop() {
    if (this.panel) this.close()
    this.release()
  }
  connected() {
    if (this.demo && this.panel) this.close()
  }

  private async show(isDemo: boolean) {
    if (alive(this.panel) && this.demo === isDemo) {
      if (this.panel.isMinimized()) this.panel.restore()
      this.panel.show()
      this.panel.focus()
      return
    }
    if (this.panel) this.close()
    this.demo = isDemo
    this.failed = false
    const panel = createWindow(this.layout, this.kind)
    this.panel = panel
    panel.once('closed', () => {
      if (this.panel !== panel) return
      this.panel = undefined
      this.notice()
    })
    panel.webContents.on('render-process-gone', () => {
      if (this.panel !== panel) return
      this.failed = true
      this.close()
    })
    panel.webContents.on('did-finish-load', () => {
      if (this.panel === panel) this.refresh()
    })
    this.notice()
    try {
      await panel.loadFile(this.page)
      if (this.panel === panel && alive(panel)) panel.show()
    } catch (error) {
      if (this.panel !== panel) return
      console.error(
        '加载小窗失败',
        this.kind,
        error instanceof Error ? error.name : '未知错误',
      )
      this.failed = true
      this.close()
    }
  }

  async command(action: unknown, connected: boolean, release?: () => void) {
    if (action === 'release' && !alive(this.panel)) {
      this.release()
      release?.()
    }
    if (action === 'show' && connected) await this.show(false)
    else if (action === 'demo' && !connected) await this.show(true)
    else if (action === 'close') this.close()
    else if ((action === 'pin' || action === 'unpin') && alive(this.panel)) {
      this.panel.setAlwaysOnTop(action === 'pin')
      this.notice()
      this.refresh()
    }
    return this.status()
  }
}
