import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

export type WindowKind = 'main' | 'ongoing' | 'respawn'

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export type WorkArea = WindowBounds

export interface RestoredWindow {
  bounds: WindowBounds
  maximized: boolean
}

type SavedWindow = RestoredWindow

interface LayoutStore {
  version: 1
  windows: Partial<Record<WindowKind, SavedWindow>>
}

interface ReadStoreResult {
  status: 'missing' | 'valid' | 'invalid'
  store: LayoutStore | null
}

const CURRENT_VERSION = 1
const KINDS: readonly WindowKind[] = ['main', 'ongoing', 'respawn']
const DEFAULTS: Record<
  WindowKind,
  { width: number; height: number; minWidth: number; minHeight: number }
> = {
  main: { width: 1250, height: 830, minWidth: 920, minHeight: 660 },
  ongoing: { width: 460, height: 650, minWidth: 360, minHeight: 400 },
  respawn: { width: 370, height: 482, minWidth: 304, minHeight: 340 },
}

export function minimumSize(kind: WindowKind) {
  const { minWidth, minHeight } = DEFAULTS[kind]
  return { width: minWidth, height: minHeight }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDip(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    Math.abs(value) < 2147483647
  )
}

function isWindowKind(value: string): value is WindowKind {
  return KINDS.includes(value as WindowKind)
}

function isBounds(value: unknown): value is WindowBounds {
  if (!isRecord(value)) return false
  return (
    isDip(value.x) &&
    isDip(value.y) &&
    isDip(value.width) &&
    value.width > 0 &&
    isDip(value.height) &&
    value.height > 0
  )
}

function isSavedWindow(value: unknown): value is SavedWindow {
  return (
    isRecord(value) &&
    isBounds(value.bounds) &&
    typeof value.maximized === 'boolean'
  )
}

function isLayoutStore(value: unknown): value is LayoutStore {
  if (
    !isRecord(value) ||
    value.version !== CURRENT_VERSION ||
    !isRecord(value.windows)
  )
    return false
  for (const [kind, saved] of Object.entries(value.windows)) {
    if (!isWindowKind(kind) || !isSavedWindow(saved)) return false
  }
  return true
}

function cloneBounds(bounds: WindowBounds): WindowBounds {
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  }
}

function validWorkAreas(workAreas: readonly WorkArea[]): WorkArea[] {
  return workAreas.filter((workArea) => isBounds(workArea)).map(cloneBounds)
}

function chooseWorkArea(bounds: WindowBounds, workAreas: readonly WorkArea[]) {
  let best = workAreas[0]
  let largest = 0
  for (const area of workAreas) {
    const width =
      Math.min(area.x + area.width, bounds.x + bounds.width) -
      Math.max(area.x, bounds.x)
    const height =
      Math.min(area.y + area.height, bounds.y + bounds.height) -
      Math.max(area.y, bounds.y)
    if (width > 0 && height > 0 && width * height > largest) {
      best = area
      largest = width * height
    }
  }
  return best
}

export function fitWindow(
  kind: WindowKind,
  bounds: WindowBounds,
  workAreas: readonly WorkArea[],
) {
  const area = chooseWorkArea(bounds, workAreas)
  return area ? constrainBounds(bounds, area, kind) : bounds
}

function constrainBounds(
  bounds: WindowBounds,
  workArea: WorkArea,
  kind: WindowKind,
): WindowBounds {
  const defaults = DEFAULTS[kind]
  const width = Math.min(
    Math.max(bounds.width, defaults.minWidth),
    workArea.width,
  )
  const height = Math.min(
    Math.max(bounds.height, defaults.minHeight),
    workArea.height,
  )
  const x = Math.min(
    Math.max(bounds.x, workArea.x),
    workArea.x + workArea.width - width,
  )
  const y = Math.min(
    Math.max(bounds.y, workArea.y),
    workArea.y + workArea.height - height,
  )
  return { x, y, width, height }
}

function defaultBounds(kind: WindowKind, workArea: WorkArea): WindowBounds {
  const defaults = DEFAULTS[kind]
  const width = Math.min(defaults.width, workArea.width)
  const height = Math.min(defaults.height, workArea.height)
  return {
    x: workArea.x + Math.max(0, Math.round((workArea.width - width) / 2)),
    y: workArea.y + Math.max(0, Math.round((workArea.height - height) / 2)),
    width,
    height,
  }
}

function emptyStore(): LayoutStore {
  return { version: CURRENT_VERSION, windows: {} }
}

function readStore(path: string): ReadStoreResult {
  if (!existsSync(path)) return { status: 'missing', store: null }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (reason) {
    console.warn(
      '无法读取窗口布局',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return { status: 'invalid', store: null }
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return isLayoutStore(parsed)
      ? { status: 'valid', store: parsed }
      : { status: 'invalid', store: null }
  } catch (reason) {
    console.warn(
      '无法解析窗口布局，保留原文件',
      reason instanceof Error ? reason.name : '未知错误',
    )
    return { status: 'invalid', store: null }
  }
}

function atomicWrite(path: string, store: LayoutStore): void {
  const directory = dirname(path)
  mkdirSync(directory, { recursive: true })
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(store)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })
    renameSync(temporaryPath, path)
  } catch (error) {
    try {
      unlinkSync(temporaryPath)
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT')
        throw cleanupError
    }
    throw error
  }
}

export class WindowLayout {
  private readonly path: string

  constructor(path: string) {
    if (typeof path !== 'string' || path.trim().length === 0) {
      throw new TypeError('布局路径必须是非空字符串')
    }
    this.path = path
  }

  restore(kind: WindowKind, workAreas: readonly WorkArea[]): RestoredWindow {
    if (!isWindowKind(kind)) throw new TypeError('未知窗口类型')
    const usableWorkAreas = validWorkAreas(
      Array.isArray(workAreas) ? workAreas : [],
    )
    const primaryWorkArea = usableWorkAreas[0] ?? {
      x: 0,
      y: 0,
      width: DEFAULTS[kind].width,
      height: DEFAULTS[kind].height,
    }
    const result = readStore(this.path)
    const savedWindow = result.store?.windows[kind] ?? null
    const bounds = savedWindow
      ? fitWindow(
          kind,
          savedWindow.bounds,
          usableWorkAreas.length > 0 ? usableWorkAreas : [primaryWorkArea],
        )
      : defaultBounds(kind, primaryWorkArea)
    return { bounds, maximized: savedWindow?.maximized ?? false }
  }

  save(kind: WindowKind, bounds: WindowBounds, maximized: boolean): void {
    if (!isWindowKind(kind)) throw new TypeError('未知窗口类型')
    if (!isBounds(bounds) || typeof maximized !== 'boolean') return
    const result = readStore(this.path)
    if (result.status === 'invalid') return
    const store = result.store ?? emptyStore()
    const nextStore: LayoutStore = {
      version: CURRENT_VERSION,
      windows: {
        ...store.windows,
        [kind]: { bounds: cloneBounds(bounds), maximized },
      },
    }
    atomicWrite(this.path, nextStore)
  }
}
