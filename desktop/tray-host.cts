import { randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import {
  app,
  ipcMain,
  Menu,
  nativeImage,
  Tray,
  type BrowserWindow,
} from 'electron'

export type TrayState = { enabled: boolean; error: boolean }

function save(path: string, enabled: boolean) {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify({ version: 1, enabled }), {
      mode: 0o600,
      flag: 'wx',
    })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

function createIcon(show: () => void) {
  const source = nativeImage.createFromPath(join(__dirname, '../dist/lens.png'))
  if (source.isEmpty()) throw new Error('托盘图标不可用')
  const size = process.platform === 'darwin' ? 18 : 32
  const tray = new Tray(
    source.resize({ width: size, height: size, quality: 'best' }),
  )
  try {
    tray.setToolTip('RiftLens · 显示主窗口')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示 RiftLens', click: show },
        { type: 'separator' },
        { label: '停止大厅任务并退出', click: () => app.quit() },
      ]),
    )
    tray.on('click', show)
    return tray
  } catch (error) {
    tray.destroy()
    throw error
  }
}

export function registerTray(owner: BrowserWindow, stop: () => void) {
  const path = join(app.getPath('userData'), 'tray-preference.json')
  let tray: Tray | undefined
  let quitting = false
  let error = false
  function show() {
    if (quitting || owner.isDestroyed()) return
    if (owner.isMinimized()) owner.restore()
    owner.show()
    owner.focus()
  }
  function report(reason: unknown) {
    error = true
    console.warn(
      '托盘设置不可用',
      reason instanceof Error ? reason.name : '未知错误',
    )
  }
  function update(enabled: boolean) {
    let next: Tray | undefined
    try {
      if (enabled && !tray) next = createIcon(show)
      save(path, enabled)
      if (!enabled) tray?.destroy()
      tray = enabled ? (tray ?? next) : undefined
      error = false
    } catch (reason) {
      next?.destroy()
      report(reason)
    }
  }
  if (existsSync(path)) {
    try {
      const preference = JSON.parse(readFileSync(path, 'utf8'))
      if (preference?.version !== 1 || typeof preference.enabled !== 'boolean')
        throw new Error('托盘配置版本不兼容')
      if (preference.enabled) tray = createIcon(show)
    } catch (reason) {
      report(reason)
    }
  }
  ipcMain.handle('tray:manage', (event, command: unknown): TrayState => {
    if (
      quitting ||
      owner.isDestroyed() ||
      event.sender !== owner.webContents ||
      event.senderFrame !== owner.webContents.mainFrame
    )
      throw new Error('非法窗口')
    if (typeof command === 'boolean') update(command)
    else if (command !== 'status') throw new Error('非法托盘操作')
    return { enabled: !!tray, error }
  })
  owner.on('close', (event) => {
    if (
      quitting ||
      !tray ||
      tray.isDestroyed() ||
      owner.webContents.isCrashed()
    )
      return
    event.preventDefault()
    owner.hide()
  })
  owner.webContents.on('render-process-gone', show)
  const beforeQuit = () => {
    if (quitting) return
    quitting = true
    stop()
  }
  app.on('before-quit', beforeQuit)
  app.on('second-instance', show)
  app.on('activate', show)
  owner.once('closed', () => {
    app.removeListener('second-instance', show)
    app.removeListener('activate', show)
    app.removeListener('before-quit', beforeQuit)
    ipcMain.removeHandler('tray:manage')
    tray?.destroy()
    tray = undefined
  })
}
