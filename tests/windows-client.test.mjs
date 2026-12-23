import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import test from 'node:test'

import { clientPathScript } from '../desktop-build/windows-client.cjs'

test(
  'Windows 原生查询使用测试进程自身验证，不依赖真实大厅',
  { skip: process.platform !== 'win32' },
  () => {
    const shell = join(
      process.env.SystemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    )
    const fixture = [
      'function Get-Process { param($Name, $Id)',
      "  [pscustomobject]@{ Id=$PID; SessionId=7; ProcessName='LeagueClientUx'; Path=$null }",
      '}',
      'function Get-CimInstance { param($ClassName, $Filter, $Property) @() }',
    ].join('\n')
    const output = execFileSync(
      shell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        fixture + '\n' + clientPathScript,
      ],
      { windowsHide: true, encoding: 'utf8', timeout: 10000 },
    )
    assert.deepEqual(output.trim().toLowerCase().split(/\r?\n/), [
      '#uxone',
      '#image',
      shell.toLowerCase(),
    ])
  },
)
