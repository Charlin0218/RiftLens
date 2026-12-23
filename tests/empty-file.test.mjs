import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  clientFolder,
  clientLocation,
  DetectionError,
  discoveryIssue,
  LobbyConnection,
  runningFolder,
} from '../desktop-build/connection.cjs'
import { waitForLobby } from '../desktop-build/lobby-provider.cjs'
import { Diagnostics } from '../desktop-build/diagnostics.cjs'

async function fixture(context, content = '') {
  const directory = await mkdtemp(join(tmpdir(), 'riftlens-empty-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'LeagueClientUx.exe'), 'fixture')
  await writeFile(join(directory, 'lockfile'), content)
  return directory
}

async function simulate(connection, connect) {
  const signal = new AbortController().signal
  const log = new Diagnostics()
  const trace = log.start('auto')
  const result = await waitForLobby(
    signal,
    async () => {
      trace('attempt', 'begin')
      try {
        await connection.connect({ connect }, signal, trace)
        return { state: 'ready' }
      } catch (reason) {
        return { state: discoveryIssue(reason) }
      }
    },
    async () => {},
  )
  return { result, report: log.report('0.2.8') }
}

function unavailable() {
  return new Error('Process with PID 12345678 not found.')
}

test('复现自动、手选、再自动三次失败，提升状态按轮隔离且不记录路径', async (context) => {
  const directory = await fixture(context)
  const log = new Diagnostics()
  const signal = new AbortController().signal
  const client = {
    connect: async () => {
      throw unavailable()
    },
  }
  const groups = ['clientHigher', undefined, 'levelSame']
  for (const level of groups) {
    const trace = log.start(level ? 'auto' : 'folder')
    let lookups = 0
    const connection = new LobbyConnection(
      level ? undefined : directory,
      async () => {
        lookups++
        const output =
          '#uxOne\n#' + level + '\n#image\nD:\\private\\LeagueClientUx.exe'
        const location = clientLocation(output, trace)
        return { ...location, directory }
      },
    )
    const result = await waitForLobby(
      signal,
      async () => {
        trace('attempt', 'begin')
        await assert.rejects(
          connection.connect(client, signal, trace),
          (error) => {
            assert.ok(error instanceof DetectionError)
            assert.equal(error.elevation, level)
            assert.equal(error.issue, 'folderEmpty')
            return true
          },
        )
        return { state: 'folderEmpty' }
      },
      async () => {},
    )
    assert.equal(result.state, 'folderEmpty')
    assert.equal(lookups, level ? 3 : 0)
  }
  const report = log.report('0.2.10')
  assert.equal(report.match(/PROCESS_UNAVAILABLE/g)?.length, 6)
  assert.equal(report.match(/zeroReported/g)?.length, 9)
  assert.equal(report.match(/#1 .*clientHigher/g)?.length, 3)
  assert.equal(report.match(/#3 .*levelSame/g)?.length, 3)
  assert.doesNotMatch(
    report,
    /#2 .*提升状态|SDK 目录识别|12345678|private|riftlens-empty-/,
  )
})

async function splitInstall(context, content = '') {
  const parent = await fixture(context, 'fixture')
  await writeFile(join(parent, 'LeagueClient.exe'), 'fixture')
  const child = join(parent, 'LeagueClient')
  await mkdir(child)
  await writeFile(join(child, 'LeagueClientUx.exe'), 'fixture')
  if (content !== null) await writeFile(join(child, 'lockfile'), content)
  return { parent, child }
}

test('大厅在子目录，空文件或缺失时自动检查同安装根目录，成功后固定', async (context) => {
  for (const value of ['', null]) {
    const { parent, child } = await splitInstall(context, value)
    const connection = new LobbyConnection(undefined, async () => ({
      directory: child,
    }))
    const calls = []
    const connect = async ({ kind, path }) => {
      calls.push(kind)
      if (kind === 'process') throw unavailable()
      assert.equal(path, join(parent, 'lockfile'))
    }
    const { result, report } = await simulate(connection, connect)
    assert.equal(result.state, 'ready')
    assert.equal(connection.viaFolder, true)
    assert.match(
      report,
      /clientDir[\s\S]*同安装根目录检查  ok[\s\S]*SDK 目录识别  ok/,
    )
    assert.doesNotMatch(report, /riftlens-empty-|12345678|fixture/)
    await writeFile(join(child, 'lockfile'), 'new fixture')
    assert.equal((await simulate(connection, connect)).result.state, 'ready')
    assert.deepEqual(calls, ['process', 'file', 'file'])
  }
})

test('手选子目录、已绑定子目录和无客户端主程序的父目录都不会向上连接', async (context) => {
  const { parent, child } = await splitInstall(context, 'fixture')
  const pinned = new LobbyConnection(undefined, async () => ({
    directory: child,
  }))
  let fileCalls = 0
  const connect = async ({ kind, path }) => {
    if (kind === 'process') throw unavailable()
    fileCalls++
    assert.equal(path, join(child, 'lockfile'))
  }
  assert.equal((await simulate(pinned, connect)).result.state, 'ready')
  await writeFile(join(child, 'lockfile'), '')
  for (const source of [pinned, new LobbyConnection(child)]) {
    const { result, report } = await simulate(source, connect)
    assert.equal(result.state, 'folderEmpty')
    assert.doesNotMatch(report, /同安装根目录检查/)
  }
  await rm(join(parent, 'LeagueClient.exe'))
  const automatic = new LobbyConnection(undefined, async () => ({
    directory: child,
  }))
  const { result, report } = await simulate(automatic, connect)
  assert.equal(result.state, 'folderEmpty')
  assert.match(report, /同安装根目录检查  unconfirmed/)
  assert.equal(fileCalls, 1)
})

test('SDK 拒绝子目录文件格式后，仅自动识别可检查同一安装的根目录', async (context) => {
  const { parent, child } = await splitInstall(context, 'unsupported fixture')
  const automatic = new LobbyConnection(undefined, async () => ({
    directory: child,
  }))
  const calls = []
  const connect = async ({ kind, path }) => {
    if (kind === 'process') throw unavailable()
    calls.push(path)
    if (path === join(child, 'lockfile'))
      throw new Error('Lockfile does not have the expected schema.')
  }
  const manual = await simulate(new LobbyConnection(child), connect)
  assert.equal(manual.result.state, 'folderFormat')
  assert.doesNotMatch(manual.report, /同安装根目录检查/)
  const { result, report } = await simulate(automatic, connect)
  assert.equal(result.state, 'ready')
  assert.match(
    report,
    /FILE_SCHEMA_UNSUPPORTED[\s\S]*同安装根目录检查  ok[\s\S]*SDK 目录识别  ok/,
  )
  assert.doesNotMatch(report, /riftlens-empty-|unsupported fixture/)
  assert.equal((await simulate(automatic, connect)).result.state, 'ready')
  assert.deepEqual(calls, [
    join(child, 'lockfile'),
    join(child, 'lockfile'),
    join(parent, 'lockfile'),
    join(parent, 'lockfile'),
  ])
})

test('SDK 报拒绝访问时不换目录', async (context) => {
  const { child } = await splitInstall(context, 'fixture')
  const automatic = new LobbyConnection(undefined, async () => ({
    directory: child,
  }))
  const { result, report } = await simulate(automatic, async ({ kind }) => {
    if (kind === 'process') throw unavailable()
    throw Object.assign(new Error('denied'), { code: 'EACCES' })
  })
  assert.equal(result.state, 'permission')
  assert.doesNotMatch(report, /同安装根目录检查/)
})

test('拒绝跨目录链接回退，取消连接时不调用父目录的 SDK', async (context) => {
  const { child } = await splitInstall(context)
  const controller = new AbortController()
  const automatic = new LobbyConnection(undefined, async () => ({
    directory: child,
  }))
  let calls = 0
  const connect = async ({ kind }) => {
    if (kind === 'process') throw unavailable()
    calls++
  }
  await assert.rejects(
    automatic.connect({ connect }, controller.signal, (stage, state) => {
      if (stage === 'file' && state === 'folderEmpty') controller.abort()
    }),
    { name: 'AbortError' },
  )
  const unrelated = await fixture(context)
  await rm(child, { recursive: true })
  await symlink(unrelated, child, 'junction')
  assert.equal((await simulate(automatic, connect)).result.state, 'folderEmpty')
  assert.equal(calls, 0)
})

test('根目录文件过大或格式不兼容不阻断下一次进程重试', async (context) => {
  for (const isLarge of [false, true]) {
    const { parent, child } = await splitInstall(context)
    if (isLarge) await writeFile(join(parent, 'lockfile'), Buffer.alloc(8193))
    const automatic = new LobbyConnection(undefined, async () => ({
      directory: child,
    }))
    const calls = []
    const { result } = await simulate(automatic, async ({ kind }) => {
      calls.push(kind)
      if (calls.length === 1) throw unavailable()
      if (kind === 'file')
        throw new Error('Lockfile does not have the expected schema.')
    })
    assert.equal(result.state, 'ready')
    assert.deepEqual(
      calls,
      isLarge ? ['process', 'process'] : ['process', 'file', 'process'],
    )
  }
})

test('只合并同一安装下的单个界面和主程序目录', () => {
  const game = 'D:\\腾讯游戏\\英雄联盟'
  const client = game + '\\LeagueClient'
  const listing =
    game + '\\LeagueClient.exe\n' + client + '\\LeagueClientUx.exe'
  assert.equal(runningFolder('#uxOne\n' + listing), client)
  const log = new Diagnostics()
  const trace = log.start('auto')
  assert.equal(
    runningFolder('#uxOne\n#modulePartial\n#cim\n' + listing, trace),
    client,
  )
  assert.match(
    log.report('0.2.10'),
    /进程路径查询  partial[\s\S]*CIM 路径查询  ok/,
  )
  assert.equal(
    runningFolder(
      '#uxOne\n#cimPartial\n#imageFailed\n' + game + '\\LeagueClient.exe',
      trace,
    ),
    game,
  )
  assert.match(
    log.report('0.2.10'),
    /CIM 路径查询  partial[\s\S]*映像路径查询  failed/,
  )
  for (const output of [
    '#uxMany\n' + listing,
    '#uxOne\n' + listing.replace('Client.exe', 'ClientUx.exe'),
    '#uxOne\n' + listing.replace('腾讯游戏', '其他'),
    '#uxOne\n' + listing + '\nE:\\other\\LeagueClient.exe',
  ])
    assert.throws(
      () => runningFolder(output),
      (error) => discoveryIssue(error) === 'multiple',
    )
})

test('手选名为 LeagueClient 的安装根仍然能连接其下的同名子目录', async (context) => {
  const { child } = await splitInstall(context)
  const nested = join(child, 'LeagueClient')
  await mkdir(nested)
  await writeFile(join(nested, 'LeagueClient.exe'), 'fixture')
  await writeFile(join(nested, 'lockfile'), 'fixture')
  assert.equal(await clientFolder(child), nested)
  const connection = new LobbyConnection(child)
  const { result } = await simulate(connection, async ({ path }) => {
    assert.equal(path, join(nested, 'lockfile'))
  })
  assert.equal(result.state, 'ready')
})

test('文件占用可以重试，相同的系统错误在进程阶段不误报为文件问题', async (context) => {
  const directory = await fixture(context, 'fixture')
  const busy = new Error('wrapper', {
    cause: Object.assign(new Error('busy'), { code: 'EBUSY' }),
  })
  assert.equal(discoveryIssue(busy), 'connectError')
  let attempts = 0
  const { result, report } = await simulate(
    new LobbyConnection(directory),
    async () => {
      if (++attempts === 1) throw busy
    },
  )
  assert.equal(result.state, 'ready')
  assert.equal(attempts, 2)
  assert.match(report, /folderBusy.*EBUSY/)
})

test('目录空文件不锁定自动连接，第二次可由进程连接恢复', async (context) => {
  const empty = await fixture(context)
  const connection = new LobbyConnection(undefined, async () => ({
    directory: empty,
  }))
  const calls = []
  const { result } = await simulate(connection, async ({ kind }) => {
    calls.push(kind)
    if (calls.length === 1) throw unavailable()
  })
  assert.equal(result.state, 'ready')
  assert.deepEqual(calls, ['process', 'process'])
  assert.equal(connection.viaFolder, false)
})

test('三轮进程不可用且文件始终为空，每轮都重新检查，不交给 SDK 解析', async (context) => {
  const empty = await fixture(context)
  let lookups = 0
  const connection = new LobbyConnection(undefined, async () => {
    lookups++
    return { directory: empty }
  })
  const { result, report } = await simulate(connection, async () => {
    throw unavailable()
  })
  assert.equal(result.state, 'folderEmpty')
  assert.equal(lookups, 3)
  assert.equal(report.match(/PROCESS_UNAVAILABLE/g)?.length, 3)
  assert.doesNotMatch(report, /SDK 目录识别|12345678|riftlens-empty-/)
})

test('重试能找到新目录，手动选择始终只检查本人选择的目录', async (context) => {
  const empty = await fixture(context)
  const ready = await fixture(context, 'fixture')
  let lookups = 0
  const locate = async () => ({ directory: ++lookups === 1 ? empty : ready })
  const calls = []
  const connect = async (options) => {
    calls.push(options.kind)
    if (options.kind === 'process') throw unavailable()
    assert.equal(options.path, join(ready, 'lockfile'))
  }
  const auto = new LobbyConnection(undefined, locate)
  assert.equal((await simulate(auto, connect)).result.state, 'ready')
  assert.equal((await simulate(auto, connect)).result.state, 'ready')
  const manual = new LobbyConnection(empty, locate)
  assert.equal((await simulate(manual, connect)).result.state, 'folderEmpty')
  assert.equal(lookups, 2)
  assert.deepEqual(calls, ['process', 'process', 'file', 'file'])
})

test('首次为零后文件刚好写入，复核仍执行大小限制', async (context) => {
  for (const size of [7, 9000]) {
    const directory = await fixture(context)
    const result = clientFolder(directory, (_stage, state) => {
      if (state === 'zeroReported')
        writeFileSync(join(directory, 'lockfile'), Buffer.alloc(size))
    })
    if (size === 7) assert.equal(await result, directory)
    else
      await assert.rejects(
        result,
        (error) => discoveryIssue(error) === 'folderLarge',
      )
  }
})
