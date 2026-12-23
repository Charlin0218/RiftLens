import { lstat, open } from 'node:fs/promises'
import { basename } from 'node:path'

const LIMIT = 50 * 1024 * 1024

export async function readArchive(path: string, previous?: string) {
  if (
    !/^lol-matches-(?!(?:mode|scan)-)[a-z0-9_-]+\.json$/i.test(basename(path))
  )
    throw new Error('请选择 Buddy 汇总档')
  const info = await lstat(path, { bigint: true })
  if (!info.isFile() || info.size < 1 || info.size > LIMIT)
    throw new Error('战绩文件类型或大小无效')
  const version = [info.ino, info.size, info.mtimeNs, info.ctimeNs].join('-')
  if (previous === version) return null
  const handle = await open(path, 'r')
  try {
    const bytes = Buffer.alloc(Number(info.size))
    const result = await handle.read(bytes, 0, bytes.length, 0)
    const end = await handle.stat({ bigint: true })
    if (
      result.bytesRead !== bytes.length ||
      info.ino !== end.ino ||
      info.dev !== end.dev ||
      info.mtimeNs !== end.mtimeNs ||
      info.size !== end.size ||
      info.ctimeNs !== end.ctimeNs
    )
      throw new Error('战绩文件正在更新')
    return { version, text: bytes.toString('utf8') }
  } finally {
    await handle.close()
  }
}
