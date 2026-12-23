import { archiveId, readBuddy, type Match } from './review.ts'

export type ImportResult = {
  id: string | null
  matches: Match[]
  skipped: number
  truncated: boolean
}

async function loadArchive(file: File): Promise<ImportResult> {
  const input: unknown = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
  const { matches, skipped } = readBuddy(input)
  return {
    id: await archiveId(input),
    matches: matches.slice(0, 100),
    skipped,
    truncated: matches.length > 100,
  }
}

function startWorker() {
  self.onmessage = async ({ data }: MessageEvent<File>) => {
    try {
      self.postMessage(await loadArchive(data))
    } catch (error) {
      console.warn('战绩解析失败', error instanceof Error ? error.name : '未知错误')
      self.postMessage(null)
    }
  }
}
startWorker()
