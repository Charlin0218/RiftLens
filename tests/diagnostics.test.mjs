import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { HasagiClient } from '@hasagi/core'

import {
  LobbyConnection,
  discoveryIssue,
} from '../desktop-build/connection.cjs'
import { Diagnostics, saveReport } from '../desktop-build/diagnostics.cjs'

test('记录两类连接失败和重试，不写原始错误、命令行、目录、身份和请求信息', async () => {
  const log = new Diagnostics()
  const privateMarker = 'PRIVATE_SAMPLE_5821'
  const reason = new Error('C:\\Users\\' + privateMarker + ' --private-flag', {
    cause: Object.assign(
      new Error(
        'Found process with PID 88888888, but could not retrieve port and password.',
      ),
      {
        code: 'EPERM',
        errorCode: privateMarker,
        statusCode: 403,
        headers: { Authorization: privateMarker },
      },
    ),
  })
  const trace = log.start('auto')
  trace('attempt', 'begin')
  trace('process', 'clientAccess', reason)
  trace('attempt', 'begin')
  trace('profile', privateMarker, reason)
  trace(privateMarker, privateMarker)
  const folder = log.start('folder')
  folder(
    'sdkFile',
    'folderFormat',
    new Error('Lockfile does not have the expected schema.' + privateMarker),
  )
  const report = log.report('1.2.3')
  assert.match(report, /#1 自动连接 \/ 第2次/)
  assert.match(report, /#2 目录连接/)
  for (const value of [
    'EPERM',
    'HTTP_403',
    'PROCESS_INFO_UNRECOGNIZED',
    'FILE_SCHEMA_UNSUPPORTED',
    'unknown',
  ])
    assert.ok(report.includes(value))
  assert.doesNotMatch(
    report,
    /PRIVATE_SAMPLE|private-flag|88888888|Users|Authorization|password|at Object/,
  )
  assert.ok(!log.report(privateMarker).includes(privateMarker))
})

test('实际 SDK 对合成无效文件的格式错误和 0 字节文件分别归类', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rl-diagnostic-'))
  await mkdir(join(root, 'LeagueClient'))
  const client = join(root, 'LeagueClient')
  await writeFile(join(client, 'LeagueClient.exe'), 'fixture')
  const log = new Diagnostics()
  const sdk = new HasagiClient()
  try {
    for (const [value, code] of [
      ['', 'folderEmpty'],
      ['synthetic-invalid-data', 'folderFormat'],
    ]) {
      await writeFile(join(client, 'lockfile'), value)
      await assert.rejects(
        new LobbyConnection(root).connect(
          sdk,
          new AbortController().signal,
          log.start('folder'),
        ),
        (error) => discoveryIssue(error) === code,
      )
    }
    const report = log.report('1.0.0')
    assert.match(report, /folderEmpty/)
    assert.match(report, /FILE_SCHEMA_UNSUPPORTED/)
    assert.ok(!report.includes(root))
    assert.ok(!report.includes('synthetic-invalid-data'))
  } finally {
    sdk.disconnect()
  }
})

test('活动日志有界，不跨应用实例；空记录和取消不会创建文件', async () => {
  const log = new Diagnostics()
  assert.equal(
    await saveReport(log, '1.0.0', async () => assert.fail()),
    'empty',
  )
  for (let i = 0; i < 205; i++) log.failure('game', 'timeout')
  assert.equal(log.size, 200)
  assert.match(log.report('1.0.0'), /已省略 5 条/)
  assert.equal(new Diagnostics().size, 0)
  assert.equal(
    await saveReport(log, '1.0.0', async () => undefined),
    'cancelled',
  )
})

test('仅写 UTF-8 文本，已有同名文件不覆盖，失败可重试', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rl-report-'))
  const filename = join(root, '连接.txt')
  const log = new Diagnostics()
  log.failure('auto', 'timeout')
  const save = (path) => saveReport(log, '1.2.3', async () => path)
  assert.equal(await save(filename + '.exe'), 'invalid')
  assert.equal(await save(join(root, 'missing', 'a.txt')), 'failed')
  assert.equal(await save(filename), 'saved')
  const report = await readFile(filename, 'utf8')
  assert.ok(report.startsWith('\uFEFFRiftLens v1.2.3'))
  assert.ok(report.includes('ENOENT'))
  assert.ok(!report.includes(root))
  assert.equal(await save(filename), 'exists')
  assert.equal(await readFile(filename, 'utf8'), report)
})
