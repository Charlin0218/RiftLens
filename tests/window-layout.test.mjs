import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'

const projectRoot = '/Users/charlin/orca/projects/Home/RiftLens'

async function loadWindowLayout() {
  const typescript = createRequire(import.meta.url)('typescript')
  const outputRoot = mkdtempSync(
    join(projectRoot, 'release/work-v040/backend/window-layout-'),
  )
  const sourcePath = join(projectRoot, 'desktop/window-layout.cts')
  const compilerOptions = {
    strict: true,
    skipLibCheck: true,
    target: typescript.ScriptTarget.ES2022,
    module: typescript.ModuleKind.NodeNext,
    moduleResolution: typescript.ModuleResolutionKind.NodeNext,
    outDir: outputRoot,
    rootDir: join(projectRoot, 'desktop'),
    esModuleInterop: true,
  }
  const program = typescript.createProgram([sourcePath], compilerOptions)
  const diagnostics = typescript.getPreEmitDiagnostics(program)
  assert.deepEqual(
    diagnostics,
    [],
    diagnostics
      .map((diagnostic) =>
        typescript.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      )
      .join('\n'),
  )
  const emitResult = program.emit()
  assert.equal(emitResult.emitSkipped, false)
  const modulePath = join(outputRoot, 'window-layout.cjs')
  const imported = await import(`${modulePath}?${Date.now()}-${Math.random()}`)
  return { imported, outputRoot }
}

function temporaryPath(context, fileName = 'layout.json') {
  const directoryPath = mkdtempSync(
    join(projectRoot, 'release/work-v040/backend/window-layout-data-'),
  )
  context.after(() => rmSync(directoryPath, { recursive: true, force: true }))
  return join(directoryPath, fileName)
}

function primaryWorkArea() {
  return { x: 0, y: 0, width: 1920, height: 1080 }
}

test('默认窗口按主屏居中并分别使用主窗和对局小窗尺寸', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const layout = new imported.WindowLayout(temporaryPath(context))
  assert.deepEqual(layout.restore('main', [primaryWorkArea()]), {
    bounds: { x: 335, y: 125, width: 1250, height: 830 },
    maximized: false,
  })
  assert.deepEqual(layout.restore('ongoing', [primaryWorkArea()]), {
    bounds: { x: 730, y: 215, width: 460, height: 650 },
    maximized: false,
  })
})

test('保存普通尺寸和最大化状态，两个窗口类型互不覆盖', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const path = temporaryPath(context)
  const layout = new imported.WindowLayout(path)
  layout.save('main', { x: -1400, y: 42, width: 1100, height: 700 }, true)
  layout.save('ongoing', { x: 20, y: 30, width: 400, height: 500 }, false)
  assert.deepEqual(
    layout.restore('main', [
      { x: -1600, y: 0, width: 1440, height: 900 },
      primaryWorkArea(),
    ]),
    {
      bounds: { x: -1400, y: 42, width: 1100, height: 700 },
      maximized: true,
    },
  )
  assert.deepEqual(layout.restore('ongoing', [primaryWorkArea()]), {
    bounds: { x: 20, y: 30, width: 400, height: 500 },
    maximized: false,
  })
  const stored = JSON.parse(readFileSync(path, 'utf8'))
  assert.deepEqual(stored.version, 1)
  assert.deepEqual(stored.windows.main.maximized, true)
  assert.deepEqual(stored.windows.ongoing.bounds.width, 400)
})

test('保留负坐标显示器上的窗口，拔掉该显示器后归位主屏并限制尺寸', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const path = temporaryPath(context)
  const layout = new imported.WindowLayout(path)
  layout.save('main', { x: -1800, y: -40, width: 1300, height: 800 }, false)
  assert.deepEqual(
    layout.restore('main', [
      { x: -1920, y: -100, width: 1920, height: 1080 },
      primaryWorkArea(),
    ]).bounds,
    { x: -1800, y: -40, width: 1300, height: 800 },
  )
  assert.deepEqual(
    layout.restore('main', [{ x: 0, y: 0, width: 800, height: 600 }]),
    {
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      maximized: false,
    },
  )
})

test('小于最小尺寸的工作区按工作区缩减，位置始终在工作区内', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const path = temporaryPath(context)
  const layout = new imported.WindowLayout(path)
  layout.save('ongoing', { x: 99, y: 99, width: 999, height: 999 }, false)
  assert.deepEqual(
    layout.restore('ongoing', [{ x: -20, y: -30, width: 300, height: 350 }]),
    {
      bounds: { x: -20, y: -30, width: 300, height: 350 },
      maximized: false,
    },
  )
})

test('坏 JSON、坏字段和非有限数据不会覆盖文件，恢复使用默认值', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const path = temporaryPath(context)
  const corrupted = '{"version":1,"windows":{"main":{"bounds":{"x":NaN}}}}'
  writeFileSync(path, corrupted)
  const layout = new imported.WindowLayout(path)
  layout.save('main', { x: 1, y: 2, width: 1000, height: 700 }, false)
  assert.equal(readFileSync(path, 'utf8'), corrupted)
  assert.deepEqual(layout.restore('main', [primaryWorkArea()]), {
    bounds: { x: 335, y: 125, width: 1250, height: 830 },
    maximized: false,
  })
  layout.save('main', { x: Number.NaN, y: 0, width: 1, height: 1 }, false)
  assert.equal(readFileSync(path, 'utf8'), corrupted)
})

test('未来版本只读不覆盖，旧版本和非法工作区不会抛出或泄露数据', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const path = temporaryPath(context)
  const future = JSON.stringify({
    version: 99,
    windows: {
      main: { bounds: { x: 1, y: 2, width: 3, height: 4 }, maximized: true },
    },
  })
  writeFileSync(path, future)
  const layout = new imported.WindowLayout(path)
  layout.save('ongoing', { x: 10, y: 10, width: 400, height: 500 }, false)
  assert.equal(readFileSync(path, 'utf8'), future)
  assert.deepEqual(
    layout.restore('ongoing', [
      { x: Number.POSITIVE_INFINITY, y: 0, width: 100, height: 100 },
      { x: 10, y: 20, width: 1000, height: 900 },
    ]),
    {
      bounds: { x: 280, y: 145, width: 460, height: 650 },
      maximized: false,
    },
  )
})

test('非法类型和空路径不写入临时文件', async (context) => {
  const { imported, outputRoot } = await loadWindowLayout()
  context.after(() => rmSync(outputRoot, { recursive: true, force: true }))
  const path = temporaryPath(context)
  const layout = new imported.WindowLayout(path)
  assert.throws(
    () => layout.restore('other', [primaryWorkArea()]),
    /kind|窗口类型/,
  )
  assert.throws(
    () => layout.save('other', { x: 0, y: 0, width: 1, height: 1 }, false),
    /kind|窗口类型/,
  )
  layout.save('main', { x: 0, y: 0, width: 0, height: 1 }, false)
  assert.equal(existsSync(path), false)
  assert.equal(dirname(path).startsWith(projectRoot), true)
})
