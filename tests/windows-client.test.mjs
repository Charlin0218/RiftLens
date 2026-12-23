import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import test from 'node:test'

import {
  clientPathScript,
  compareElevation,
} from '../desktop-build/windows-client.cjs'

test('提升状态只接受单大厅及唯一白名单结果，不采纳未知字段和冲突标记', () => {
  for (const value of [
    'levelSame',
    'clientHigher',
    'appHigher',
    'levelUnknown',
  ])
    assert.equal(
      compareElevation('\uFEFF#uxOne\r\n#' + value + '\r\n#image'),
      value,
    )
  for (const markers of ['#uxMany', '#uxNone', '#uxOne\n#uxMany', ''])
    assert.equal(compareElevation(markers + '\n#clientHigher'), undefined)
  for (const value of [
    '#clientHigher\n#appHigher',
    '#bad',
    '#levelSame private',
  ])
    assert.equal(compareElevation('#uxOne\n' + value), 'levelUnknown')
})

function runFixture(shell, fixture) {
  return execFileSync(
    shell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      fixture + '\n' + clientPathScript,
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 10000 },
  )
    .trim()
    .toLowerCase()
    .split(/\r?\n/)
}

function windowsShell() {
  return join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
}

test(
  'Windows 原生查询使用测试进程自身验证，不依赖真实大厅',
  { skip: process.platform !== 'win32' },
  () => {
    const shell = windowsShell()
    const fixture = [
      'function Get-Process { param($Name, $Id)',
      "  [pscustomobject]@{ Id=$PID; SessionId=7; ProcessName='LeagueClientUx'; Path=$null }",
      '}',
      'function Get-CimInstance { param($ClassName, $Filter, $Property) @() }',
    ].join('\n')
    assert.deepEqual(runFixture(shell, fixture), [
      '#uxone',
      '#levelsame',
      '#image',
      shell.toLowerCase(),
    ])
  },
)

test(
  '权限状态不可用时仍查询路径，只统计当前会话的界面进程',
  { skip: process.platform !== 'win32' && !process.env.RIFTLENS_TEST_PWSH },
  () => {
    const shell =
      process.platform === 'win32'
        ? windowsShell()
        : process.env.RIFTLENS_TEST_PWSH
    const fixture = [
      'function Get-Process { param($Name, $Id)',
      '  if ($Id) { return [pscustomobject]@{ SessionId=7 } }',
      "  [pscustomobject]@{ Id=0; SessionId=7; ProcessName='LeagueClientUx'; Path='C:\\Game\\LeagueClientUx.exe' }",
      "  [pscustomobject]@{ Id=2; SessionId=6; ProcessName='LeagueClientUx'; Path='private' }",
      "  [pscustomobject]@{ Id=3; SessionId=7; ProcessName='LeagueClientUxRender'; Path='private' }",
      '}',
    ].join('\n')
    assert.deepEqual(runFixture(shell, fixture), [
      '#uxone',
      '#levelunknown',
      'c:\\game\\leagueclientux.exe',
    ])
  },
)

test(
  '只取得启动器路径时继续用 CIM 补齐大厅目录',
  { skip: process.platform !== 'win32' && !process.env.RIFTLENS_TEST_PWSH },
  () => {
    const shell =
      process.platform === 'win32'
        ? windowsShell()
        : process.env.RIFTLENS_TEST_PWSH
    const fixture = [
      'function Get-Process { param($Name, $Id)',
      '  if ($Id) { return [pscustomobject]@{ SessionId=8 } }',
      "  [pscustomobject]@{ Id=0; SessionId=8; ProcessName='LeagueClientUx'; Path=$null }",
      "  [pscustomobject]@{ Id=0; SessionId=8; ProcessName='LeagueClient'; Path='C:\\Game\\LeagueClient.exe' }",
      '}',
      'function Get-CimInstance { param($ClassName, $Filter, $Property)',
      "  [pscustomobject]@{ ExecutablePath='C:\\Game\\LeagueClient.exe' }",
      "  [pscustomobject]@{ ExecutablePath='C:\\Game\\LeagueClient\\LeagueClientUx.exe' }",
      '}',
    ].join('\n')
    assert.deepEqual(runFixture(shell, fixture), [
      '#uxone',
      '#levelunknown',
      'c:\\game\\leagueclient.exe',
      '#modulepartial',
      '#cim',
      'c:\\game\\leagueclient.exe',
      'c:\\game\\leagueclient\\leagueclientux.exe',
    ])
  },
)
