import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  clientFolder,
  discoveryIssue,
  LobbyConnection,
  waitForLobby,
} from '../desktop-build/connection.cjs'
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
  const connection = new LobbyConnection(undefined, async () => empty)
  const calls = []
  const { result } = await simulate(
    connection,
    async ({ authenticationStrategy }) => {
      calls.push(authenticationStrategy)
      if (calls.length === 1) throw unavailable()
    },
  )
  assert.equal(result.state, 'ready')
  assert.deepEqual(calls, ['process', 'process'])
  assert.equal(connection.viaFolder, false)
})

test('三轮进程不可用且文件始终为空，每轮都重新检查，不交给 SDK 解析', async (context) => {
  const empty = await fixture(context)
  let lookups = 0
  const connection = new LobbyConnection(undefined, async () => {
    lookups++
    return empty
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
  const locate = async () => (++lookups === 1 ? empty : ready)
  const calls = []
  const connect = async (options) => {
    calls.push(options.authenticationStrategy)
    if (options.authenticationStrategy === 'process') throw unavailable()
    assert.equal(options.lockfile, join(ready, 'lockfile'))
  }
  const auto = new LobbyConnection(undefined, locate)
  assert.equal((await simulate(auto, connect)).result.state, 'ready')
  assert.equal((await simulate(auto, connect)).result.state, 'ready')
  const manual = new LobbyConnection(empty, locate)
  assert.equal((await simulate(manual, connect)).result.state, 'folderEmpty')
  assert.equal(lookups, 2)
  assert.deepEqual(calls, ['process', 'process', 'lockfile', 'lockfile'])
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
