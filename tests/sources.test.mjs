import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readArchive } from '../desktop-build/archive.cjs'
import { checkGame } from '../desktop-build/live.cjs'

test('Riot 对局接口使用指定根证书', async () => {
  const root = new X509Certificate(await readFile('assets/riotgames.crt'))
  // Riot 提供的 X.509 v1 根证书早于 v3 Basic Constraints，校验自签名和已核对的指纹。
  assert.equal(root.issuer, root.subject)
  assert.equal(root.verify(root.publicKey), true)
  assert.equal(
    root.fingerprint256,
    'CA:8C:9D:32:5B:4C:DC:46:4C:6C:94:A5:85:C8:5E:91:EC:23:D4:0B:A5:BF:3A:E2:82:2B:95:1A:4A:50:4E:A3',
  )
})
test('本机对局仅返回状态、时间、模式、本人显示名及等级', async () => {
  const replies = {
    gamestats: { gameTime: 127.8, gameMode: 'CLASSIC' },
    activeplayer: {
      riotId: '测试#001',
      level: 14,
      puuid: 'private',
      currentGold: 1800,
    },
  }
  const result = await checkGame(async (name) => replies[name])
  assert.deepEqual(result, {
    state: 'live',
    seconds: 127,
    mode: 'CLASSIC',
    player: { name: '测试#001', level: 14 },
  })
})
test('接口错误和未启动分别提示，个人资料缺失仍显示有效对局', async () => {
  for (const [code, state] of [
    ['ECONNREFUSED', 'idle'],
    ['ETIMEDOUT', 'timeout'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'certificate'],
    ['ECONNRESET', 'unavailable'],
  ]) {
    assert.deepEqual(
      await checkGame(async () => {
        throw Object.assign(new Error('模拟错误'), { code })
      }),
      { state },
    )
  }
  assert.equal(
    (await checkGame(async () => ({ gameTime: NaN }))).state,
    'unavailable',
  )
  const result = await checkGame(async (name) =>
    name === 'gamestats' ? { gameMode: 'ARAM', gameTime: 0 } : null,
  )
  assert.equal(result.state, 'live')
  assert.equal(result.player, null)
})
test('只读汇总档支持原子替换、重复检测、异常文件及恢复', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'riftlens-archive-'))
  context.after(() => rm(dir, { recursive: true }))
  const path = join(dir, 'lol-matches-self.json')
  await writeFile(path, '{"version":1}')
  const first = await readArchive(path)
  assert.equal(first.text, '{"version":1}')
  assert.equal(await readArchive(path, first.version), null)
  const replacement = join(dir, 'new.json')
  await writeFile(replacement, '{"version":1,"games":{}}')
  await rename(replacement, path)
  const second = await readArchive(path, first.version)
  assert.notEqual(second.version, first.version)
  assert.equal(second.text, await readFile(path, 'utf8'))
  await assert.rejects(
    readArchive(join(dir, 'lol-matches-mode-self.json')),
    /汇总档/,
  )
  await writeFile(path, '')
  await assert.rejects(readArchive(path), /大小/)
  await writeFile(path, '{}')
  assert.equal((await readArchive(path, second.version)).text, '{}')
})
