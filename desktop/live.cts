import { get } from 'node:https'

const limits = {
  gamestats: 128,
  activeplayer: 128,
  playerlist: 256,
  allgamedata: 1024,
  eventdata: 512,
} as const
export type LiveResource = keyof typeof limits
export type ReadResource = (resource: LiveResource) => Promise<unknown>

export function gameReader(certificate: string): ReadResource {
  return (resource) =>
    new Promise((resolve, reject) => {
      if (!Object.hasOwn(limits, resource)) {
        reject(new Error('不支持的对局资源'))
        return
      }
      const request = get(
        {
          hostname: '127.0.0.1',
          port: 2999,
          path: '/liveclientdata/' + resource,
          agent: false,
          ca: certificate,
          rejectUnauthorized: true,
          signal: AbortSignal.timeout(2500),
        },
        (response) => {
          response.on('error', reject)
          if (response.statusCode !== 200) {
            response.resume()
            reject(
              Object.assign(new Error('本机对局接口暂未就绪'), {
                code: response.statusCode === 404 ? 'NOT_FOUND' : 'HTTP_ERROR',
              }),
            )
            return
          }
          const chunks: Buffer[] = []
          let bytes = 0
          response.on('data', (chunk: Buffer) => {
            bytes += chunk.length
            if (bytes > limits[resource] * 1024) {
              response.destroy(new Error('本机对局数据超过限制'))
              return
            }
            chunks.push(chunk)
          })
          response.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
            } catch {
              reject(new Error('对局数据格式无效'))
            }
          })
        },
      )
      request.on('error', reject)
    })
}

export function describeError(reason: unknown) {
  const code = (reason as NodeJS.ErrnoException)?.code ?? ''
  if (code === 'ECONNREFUSED') return 'idle'
  if (code === 'ABORT_ERR' || code === 'ETIMEDOUT') return 'timeout'
  if (/CERT|SELF_SIGNED|ISSUER|VERIFY|TLS|SSL/.test(code)) return 'certificate'
  return 'unavailable'
}

function activeProfile(raw: unknown) {
  const player = raw as Record<string, unknown> | null
  const name = player?.riotId || player?.summonerName
  if (typeof name !== 'string' || !name.trim() || name.length > 100) return null
  const level = player?.level
  return {
    name: name.trim(),
    level:
      typeof level === 'number' && Number.isSafeInteger(level) && level > 0
        ? level
        : null,
  }
}

export async function checkGame(read: ReadResource) {
  try {
    const stats = (await read('gamestats')) as Record<string, unknown> | null
    if (
      !stats ||
      typeof stats.gameTime !== 'number' ||
      !Number.isFinite(stats.gameTime) ||
      stats.gameTime < 0 ||
      typeof stats.gameMode !== 'string' ||
      !stats.gameMode ||
      stats.gameMode.length > 64
    ) {
      return { state: 'unavailable' as const }
    }
    const player = await read('activeplayer').then(activeProfile, (reason) => {
      console.warn('本人资料暂不可用', describeError(reason))
      return null
    })
    return {
      state: 'live' as const,
      seconds: Math.floor(stats.gameTime),
      mode: stats.gameMode,
      player,
    }
  } catch (reason) {
    const state = describeError(reason)
    if (state !== 'idle') console.warn('本机对局状态读取失败', state)
    return { state } as const
  }
}
