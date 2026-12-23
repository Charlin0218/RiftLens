import { HasagiClient } from '@hasagi/core'

import { addParticipation, historyFor, profile } from './history.cjs'

const CURRENT = '/lol-summoner/v1/current-summoner'
const HISTORY = '/lol-match-history/v1/products/lol/'
type Read = (url: string) => Promise<unknown>
function failure(reason: unknown) {
  const { errorCode, statusCode } = (reason ?? {}) as {
    errorCode?: string
    statusCode?: number
  }
  if (/TIMEOUT|TIMEDOUT|ECONNABORTED/.test(errorCode ?? '')) return 'timeout'
  if (/CERT|TLS|SSL|ISSUER|VERIFY/.test(errorCode ?? '')) return 'certificate'
  if (statusCode === 401 || statusCode === 403) return 'denied'
  if (statusCode === 429) return 'limited'
  if (statusCode === 404) return 'missing'
  return 'unavailable'
}

export async function loadHistory(read: Read) {
  const self = profile(await read(CURRENT))
  if (!self) return { state: 'login' } as const
  let raw: unknown
  try {
    raw = await read(
      HISTORY + 'current-summoner/matches?begIndex=0&endIndex=19',
    )
  } catch (reason) {
    if (failure(reason) !== 'missing') throw reason
    raw = await read(HISTORY + self.puuid + '/matches?begIndex=0&endIndex=19')
  }
  const result = historyFor(raw, self)
  if (
    result.state === 'ready' &&
    result.matches[0].killParticipation === null
  ) {
    try {
      const detail = await read(
        '/lol-match-history/v1/games/' + result.matches[0].gameId,
      )
      addParticipation(result, detail, self)
    } catch (reason) {
      console.warn('单局详情不可用，保留战绩摘要', failure(reason))
    }
  }
  const after = profile(await read(CURRENT))
  if (
    !after ||
    self.puuid !== after.puuid ||
    self.summoner !== after.summoner ||
    self.account !== after.account
  ) {
    return { state: 'changed' } as const
  }
  return result
}

export async function readLobby(signal: AbortSignal) {
  const client = new HasagiClient()
  const disconnect = () => client.disconnect()
  signal.throwIfAborted()
  signal.addEventListener('abort', disconnect, { once: true })
  let phase: 'connect' | 'profile' | 'history' = 'connect'
  try {
    await client.connect({
      authenticationStrategy: 'process',
      useWebSocket: false,
      readinessCheck: false,
      maxConnectionAttempts: 1,
    })
    phase = 'profile'
    return await loadHistory(async (url) => {
      signal.throwIfAborted()
      if (url !== CURRENT) phase = 'history'
      return client.request({
        method: 'get',
        url,
        signal,
        proxy: false,
        maxRedirects: 0,
        timeout: 6000,
        maxContentLength: 8 * 1024 * 1024,
      })
    })
  } catch (reason) {
    const state = failure(reason)
    console.warn('大厅读取失败', phase, state)
    if (signal.aborted) return { state: 'timeout' } as const
    if (phase === 'connect') return { state: 'offline' } as const
    if (phase === 'profile' && state === 'missing')
      return { state: 'login' } as const
    return { state } as const
  } finally {
    signal.removeEventListener('abort', disconnect)
    disconnect()
  }
}
