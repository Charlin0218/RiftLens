import type { BrowserWindow } from 'electron'

import { RosterMirror } from './roster-mirror.cjs'
import { SnapshotWindow } from './snapshot-window.cjs'
import type { WindowLayout } from './window-layout.cjs'

export type { PanelCommand, PanelStatus } from './snapshot-window.cjs'

export class OngoingWindow {
  private readonly window: SnapshotWindow
  readonly mirror = new RosterMirror(() => this.window.refresh())

  constructor(owner: BrowserWindow, layout: WindowLayout) {
    this.window = new SnapshotWindow(
      owner,
      layout,
      'ongoing',
      (demo) => this.mirror.snapshot(demo),
      () => this.mirror.clear(),
    )
  }
  stop() {
    this.window.stop()
  }
  connected() {
    this.window.connected()
  }
  command(action: unknown, connected: boolean, release: () => void) {
    return this.window.command(action, connected, release)
  }
}
