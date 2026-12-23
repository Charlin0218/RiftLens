import { useEffect, useRef, useState } from 'react'

import type { checkGame } from '../desktop/live.cts'
import type { ImportResult } from './import.worker.ts'

type Check = Awaited<ReturnType<typeof checkGame>>
type Snapshot = { version: string; text: string }
export type SourceBridge = {
  status: () => Promise<Check>
  chooseArchive: () => Promise<Snapshot | null>
  readArchive: (version?: string) => Promise<Snapshot | null>
  onArchiveTick: (refresh: () => void) => () => void
  stopArchive: () => Promise<void>
}

export async function readFileInBackground(file: File) {
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), {
    type: 'module',
  })
  try {
    return await new Promise<ImportResult>((resolve, reject) => {
      worker.onerror = () => reject(new Error('导入程序启动失败'))
      worker.onmessage = ({ data }: MessageEvent<ImportResult | null>) => {
        if (!data) reject(new Error('战绩无法解析'))
        else resolve(data)
      }
      worker.postMessage(file)
    })
  } finally {
    worker.terminate()
  }
}

export function useGame() {
  const [enabled, setEnabled] = useState(false)
  const [current, setCurrent] = useState<Check | null>(null)
  const [checked, setChecked] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let canceled = false
    let timer: number | undefined
    async function poll() {
      const bridge = window.riftlens
      if (!bridge) return
      let state: Check
      try {
        state = await bridge.status()
      } catch (error) {
        console.warn(
          '对局状态不可用',
          error instanceof Error ? error.name : '未知错误',
        )
        state = { state: 'unavailable' }
      }
      if (canceled) return
      setCurrent(state)
      setChecked(Date.now())
      timer = window.setTimeout(poll, 5000)
    }
    void poll()
    return () => {
      canceled = true
      window.clearTimeout(timer)
    }
  }, [enabled])
  return {
    enabled,
    current,
    checked,
    toggle: () => {
      setCurrent(null)
      setChecked(0)
      setEnabled((value) => !value)
    },
  }
}

type Link = {
  id: string
  version: string
  updated: number
  checked: number
  skipped: number
}

export function useArchiveSync(
  apply: (data: ImportResult, first: boolean) => void,
) {
  const [link, setLink] = useState<Link | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const generation = useRef(0)
  function stop() {
    generation.current++
    setLink(null)
    setError('')
    void window.riftlens
      ?.stopArchive()
      .catch((reason) => console.warn('解除文件关联失败', reason.name))
  }
  async function refresh(first = false, force = false) {
    const bridge = window.riftlens
    if (!bridge || pending.current || (!first && !link)) return
    pending.current = true
    setBusy(true)
    const request = generation.current
    try {
      const file = first
        ? await bridge.chooseArchive()
        : await bridge.readArchive(force ? undefined : link?.version)
      if (request !== generation.current) return
      if (!file) {
        if (!first && link) {
          setLink({ ...link, checked: Date.now() })
          setError('')
        }
        return
      }
      const data = await readFileInBackground(
        new File([file.text], 'archive.json'),
      )
      if (request !== generation.current) return
      if (!data.id || (link && link.id !== data.id)) {
        stop()
        setError('大区或账号不匹配，已解除关联。请核对汇总档，原战绩保留。')
        return
      }
      const now = Date.now()
      apply(data, first)
      setLink({
        id: data.id,
        version: file.version,
        updated: now,
        checked: now,
        skipped: data.skipped,
      })
      setError('')
    } catch (reason) {
      if (request !== generation.current) return
      console.warn(
        '战绩同步失败',
        reason instanceof Error ? reason.name : '未知错误',
      )
      if (first) stop()
      setError(
        first
          ? '无法载入。请选择 50 MB 内、包含大区和本人战绩的 Buddy v1 汇总档。'
          : '文件暂不可用或数据不完整，已保留上次结果。稍后自动重试。',
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!link || busy) return
    return window.riftlens?.onArchiveTick(() => void refresh())
  }, [link, busy])
  return { link, error, busy, stop, refresh }
}
