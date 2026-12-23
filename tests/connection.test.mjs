import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Diagnostics } from '../desktop-build/diagnostics.cjs'
import {
  clientFolder,
  discoveryIssue,
  LobbyConnection,
  runningFolder,
  waitForLobby,
} from '../desktop-build/connection.cjs'

test('初次连接可等待大厅就绪，最多三次，权限及证书错误不重试', async () => {
  for (const [states, count] of [
    [['offline', 'login', 'ready'], 3],
    [['offline', 'offline', 'offline', 'ready'], 3],
    [['unreachable', 'ready'], 2],
    [['permission', 'ready'], 1],
    [['certificate', 'ready'], 1],
    [['denied', 'ready'], 1],
    [['folderInvalid', 'ready'], 1],
  ]) {
    let calls = 0
    const result = await waitForLobby(
      new AbortController().signal,
      async () => ({ state: states[calls++] }),
      async () => {},
    )
    assert.equal(calls, count)
    assert.equal(result.state, states[count - 1])
  }
})
test('等待重试时取消后不再发出请求', async () => {
  const controller = new AbortController()
  let reads = 0
  const result = await waitForLobby(
    controller.signal,
    async () => {
      reads++
      return { state: 'offline' }
    },
    async (signal) => {
      controller.abort()
      signal.throwIfAborted()
    },
  )
  assert.equal(result.state, 'timeout')
  assert.equal(reads, 1)
})

const missing = () =>
  new Error('Could not connect to the League of Legends client.', {
    cause: new Error("Could not find process 'LeagueClientUx'."),
  })
const signal = new AbortController().signal

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'riftlens-连接测试-'))
  const directory = join(root, 'LeagueClient')
  await mkdir(directory)
  await writeFile(join(directory, 'LeagueClient.exe'), 'fake')
  return { root, directory }
}

test('区分未启动、系统查询失败、权限不够、进程已存在和未知初始化异常', () => {
  assert.equal(discoveryIssue(missing()), 'offline')
  for (const [source, expected] of [
    [new Error('Could not retrieve LeagueClientUx process ids.'), 'discovery'],
    [
      new Error('Could not retrieve command line of process with PID 111.'),
      'clientAccess',
    ],
    [Object.assign(new Error('hidden'), { code: 'EACCES' }), 'permission'],
    [new Error('Lockfile does not have the expected schema.'), 'folderFormat'],
    [new Error('other'), 'connectError'],
  ])
    assert.equal(
      discoveryIssue(new Error('wrapper', { cause: source })),
      expected,
    )
})

test('仅接受两个客户端程序，支持中文路径与空格，多目录不猜测', () => {
  const root = 'D:\\腾讯游戏\\League of Legends\\LeagueClient'
  assert.equal(
    runningFolder(
      root + '\\LeagueClientUx.exe\r\n' + root + '\\LeagueClient.exe',
    ),
    root,
  )
  assert.equal(runningFolder(root + '\\Launcher.exe'), undefined)
  assert.equal(runningFolder('\\\\host\\share\\LeagueClient.exe'), undefined)
  assert.equal(runningFolder('\\LeagueClient.exe'), undefined)
  assert.throws(
    () =>
      runningFolder(root + '\\LeagueClient.exe\nC:\\other\\LeagueClientUx.exe'),
    (error) => discoveryIssue(error) === 'multiple',
  )
})

test('旧路径为空时支持同会话的 CIM、映像路径，日志只写来源', () => {
  const root = 'E:\\腾讯游戏\\英雄联盟 (WeGame)\\LeagueClient'
  for (const [marker, source] of [
    ['#cim', 'Windows CIM 路径查询'],
    ['#cimFailed\r\n#image', 'Windows 程序映像路径查询'],
  ]) {
    const log = new Diagnostics()
    const output =
      '\uFEFF' + marker + '\r\n' + root + '\\LeagueClientUx.exe\r\n'
    assert.equal(runningFolder(output, log.start('auto')), root)
    const report = log.report('0.2.7')
    assert.ok(report.includes(source))
    assert.doesNotMatch(report, /腾讯游戏|WeGame|LeagueClientUx/)
  }
})

test('只记录当前会话的大厅界面进程数量分组，不写目录或其他标记', () => {
  for (const category of ['uxNone', 'uxOne', 'uxMany']) {
    const log = new Diagnostics()
    const output =
      '#' +
      category +
      '\r\n#private-extra\r\n#image\r\nD:\\private-game\\LeagueClient.exe'
    assert.equal(runningFolder(output, log.start('auto')), 'D:\\private-game')
    const report = log.report('0.2.8')
    assert.ok(report.includes(category))
    assert.doesNotMatch(report, /private-extra|private-game|LeagueClient.exe/)
  }
})

test('未发现同会话大厅、查询异常和拒绝访问分开处理', () => {
  assert.equal(runningFolder('#noClient'), undefined)
  for (const [output, state] of [
    ['#image\n#denied', 'permission'],
    ['#hidden', 'pathUnavailable'],
    ['#moduleFailed\n#imageFailed', 'pathUnavailable'],
    ['#cimFailed\n#noClient', 'discovery'],
  ]) {
    assert.throws(
      () => runningFolder(output),
      (error) => discoveryIssue(error) === state,
    )
  }
})

test('复现 PROCESS_UNAVAILABLE，备用定位成功时本轮直接接通 SDK，不重复扫描', async () => {
  const { directory } = await fixture()
  await writeFile(join(directory, 'lockfile'), 'fixture')
  const log = new Diagnostics()
  const trace = log.start('auto')
  const connection = new LobbyConnection(undefined, async (_signal, record) => {
    const found = runningFolder('#image\nC:\\Game\\LeagueClientUx.exe', record)
    return found ? directory : undefined
  })
  const calls = []
  const client = {
    async connect(options) {
      calls.push(options.authenticationStrategy)
      if (options.authenticationStrategy === 'process')
        throw new Error('wrapper', {
          cause: new Error('Process with PID 99999 not found.'),
        })
      assert.equal(options.lockfile, join(directory, 'lockfile'))
    },
  }
  await connection.connect(client, signal, trace)
  await connection.connect(client, signal)
  assert.deepEqual(calls, ['process', 'lockfile', 'lockfile'])
  const report = log.report('0.2.7')
  assert.match(
    report,
    /PROCESS_UNAVAILABLE[\s\S]*映像路径查询  ok[\s\S]*SDK 目录识别  ok/,
  )
  assert.doesNotMatch(report, /99999|C:\\Game|riftlens-连接测试/)
})

test('游戏根目录和客户端子目录均可选，空文件夹、未启动及超大文件不连接', async () => {
  const { root, directory } = await fixture()
  await assert.rejects(
    clientFolder(join(root, 'unknown')),
    (error) => discoveryIssue(error) === 'folderInvalid',
  )
  await assert.rejects(
    clientFolder(root),
    (error) => discoveryIssue(error) === 'folderInactive',
  )
  await writeFile(join(directory, 'lockfile'), Buffer.alloc(9000))
  await assert.rejects(
    clientFolder(root),
    (error) => discoveryIssue(error) === 'folderLarge',
  )
  await writeFile(join(directory, 'lockfile'), '')
  await assert.rejects(
    clientFolder(root),
    (error) => discoveryIssue(error) === 'folderEmpty',
  )
  await writeFile(join(directory, 'lockfile'), 'fixture')
  assert.equal(await clientFolder(root), directory)
  assert.equal(await clientFolder(directory), directory)
})

test('进程发现失败后回退到 SDK 目录模式，本次连接后续请求固定使用同一目录', async () => {
  const { root, directory } = await fixture()
  await writeFile(join(directory, 'lockfile'), 'fixture')
  const calls = []
  const client = {
    connect: async (options) => {
      calls.push(options.authenticationStrategy)
      if (options.authenticationStrategy === 'process') throw missing()
      assert.equal(options.lockfile, join(directory, 'lockfile'))
      assert.equal(options.useWebSocket, false)
      assert.ok(!('certificate' in options))
    },
  }
  const connection = new LobbyConnection(undefined, async () => root)
  await connection.connect(client, signal)
  await connection.connect(client, signal)
  assert.ok(connection.viaFolder)
  assert.deepEqual(calls, ['process', 'lockfile', 'lockfile'])
})

async function dualFolder() {
  const { root, directory } = await fixture()
  await writeFile(join(root, 'LeagueClientUx.exe'), 'fixture')
  for (const folder of [root, directory])
    await writeFile(join(folder, 'lockfile'), 'fixture')
  return { root, directory }
}

test('根目录格式不支持时检查同安装的子目录，成功后固定子目录', async () => {
  const { root, directory } = await dualFolder()
  const connection = new LobbyConnection(root)
  const calls = []
  const client = {
    async connect({ lockfile }) {
      calls.push(lockfile)
      if (lockfile === join(root, 'lockfile'))
        throw new Error('Lockfile does not have the expected schema.')
    },
  }
  await connection.connect(client, signal)
  await connection.connect(client, signal)
  assert.deepEqual(calls, [
    join(root, 'lockfile'),
    join(directory, 'lockfile'),
    join(directory, 'lockfile'),
  ])
  assert.ok(connection.viaFolder)
})

test('拒绝访问、取消以及已绑定目录异常都不能自动改用另一个文件', async () => {
  const { root } = await dualFolder()
  for (const mode of ['denied', 'cancelled', 'pinned', 'empty']) {
    const connection = new LobbyConnection(root)
    const controller = new AbortController()
    if (mode === 'pinned' || mode === 'empty')
      await connection.connect({ connect: async () => {} }, signal)
    if (mode === 'empty') await writeFile(join(root, 'lockfile'), '')
    const calls = []
    await assert.rejects(
      connection.connect(
        {
          async connect({ lockfile }) {
            calls.push(lockfile)
            if (mode === 'denied')
              throw Object.assign(new Error('denied'), { code: 'EACCES' })
            if (mode === 'cancelled') controller.abort()
            throw new Error('Lockfile does not have the expected schema.')
          },
        },
        controller.signal,
      ),
      (error) => {
        if (mode === 'cancelled') return error.name === 'AbortError'
        return (
          discoveryIssue(error) ===
          {
            denied: 'permission',
            pinned: 'folderFormat',
            empty: 'folderEmpty',
          }[mode]
        )
      },
    )
    assert.deepEqual(calls, mode === 'empty' ? [] : [join(root, 'lockfile')])
  }
})

test('权限错误或取消时不会尝试其他方式，正常连接不额外查询', async () => {
  const deny = Object.assign(new Error('denied'), { code: 'EPERM' })
  const connection = new LobbyConnection(undefined, async () =>
    assert.fail('不应尝试目录定位'),
  )
  await assert.rejects(
    connection.connect(
      {
        connect: async () => {
          throw deny
        },
      },
      signal,
    ),
    { code: 'EPERM' },
  )
  await assert.rejects(
    connection.connect(
      { connect: async () => assert.fail('已取消') },
      AbortSignal.abort(),
    ),
    { name: 'AbortError' },
  )
  await connection.connect({ connect: async () => {} }, signal)
  assert.equal(connection.viaFolder, false)
  await assert.rejects(
    connection.connect(
      {
        connect: async () => {
          throw missing()
        },
      },
      signal,
    ),
    (error) => discoveryIssue(error) === 'offline',
  )
})
