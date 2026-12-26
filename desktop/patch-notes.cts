import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export type PatchKind = 'patch' | 'hotfix'

export type PatchListItem = {
  id: string
  title: string
  version: string | null
  publishedAt: string
  summary: string
  kind: PatchKind
  sourceUrl: string
  fetchMode: 'redirect' | 'docinfo'
}

export type PatchSection = {
  heading: string
  level: 2 | 3 | 4
  lines: string[]
}

export type PatchArticle = {
  id: string
  title: string
  version: string | null
  publishedAt: string
  kind: PatchKind
  sourceUrl: string
  text: string
  sections: PatchSection[]
  fetchedAt: string
}

export type PatchListResult =
  | { state: 'ready'; items: PatchListItem[]; fetchedAt: string; cached: boolean }
  | { state: 'error'; message: string }

export type PatchArticleResult =
  | { state: 'ready'; article: PatchArticle; cached: boolean }
  | { state: 'filtered'; message: string }
  | { state: 'error'; message: string }

export type HttpFetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  arrayBuffer(): Promise<ArrayBuffer>
}>

const LIST_URL =
  'https://apps.game.qq.com/cmc/zmMcnTargetContentList?r0=json&page=1&num=50&target=24&source=web_pc'
const DOCINFO_BASE =
  'https://apps.game.qq.com/cmc/zmMcnContentInfo?r0=json&type=0&docid='
const ALLOWED_HOSTS = new Set(['lol.qq.com', 'apps.game.qq.com'])
const FETCH_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
const LIST_CACHE_TTL_MS = 30 * 60 * 1000

const EXCLUDE_TITLE_RE =
  /云顶之弈|金铲铲|周免|外挂|处罚|环境治理|皮肤发放|皮肤即将上线|召唤活动|活动|图标|表情|赛事|LPL|冠军|严肃的26\.07|愚人节|开发者报告|官方公告.*异常/i
const INCLUDE_TITLE_RE = /版本更新公告|版本公告|不停机更新/

export function validatePatchUrl(raw: string): URL {
  const url = new URL(raw)
  if (url.protocol !== 'https:') throw new Error('仅允许 HTTPS 公告地址')
  if (url.username || url.password) throw new Error('公告地址不能包含凭据')
  if (!ALLOWED_HOSTS.has(url.hostname))
    throw new Error('不允许的公告域名: ' + url.hostname)
  return url
}

export function extractVersionFromTitle(title: string): string | null {
  const normalized = title.trim()
  const season = normalized.match(/\b(\d{2}\.S\d+\.\d+)\b/i)
  if (season) return season[1].toUpperCase()
  const numeric = normalized.match(
    /(?:^|[^\d.])(\d{1,2}\.\d{1,2}[a-z]?)(?=\s*版本|[^\d.]|$)/i,
  )
  if (numeric) return numeric[1]
  return null
}

export function isSummonersRiftPatchTitle(
  title: string,
  redirectUrl = '',
): boolean {
  const cleanTitle = title.trim()
  if (!cleanTitle) return false
  if (EXCLUDE_TITLE_RE.test(cleanTitle)) return false
  if (!INCLUDE_TITLE_RE.test(cleanTitle)) return false
  const cleanRedirect = redirectUrl.trim()
  if (cleanRedirect) {
    if (
      cleanRedirect.includes('/gicp/news/662/') ||
      cleanRedirect.includes('/act/')
    ) {
      return false
    }
    try {
      const parsed = validatePatchUrl(cleanRedirect)
      if (
        parsed.hostname === 'lol.qq.com' &&
        !parsed.pathname.startsWith('/gicp/news/410/')
      ) {
        return false
      }
    } catch {
      return false
    }
  }
  return true
}

export function isTftArticleBody(text: string): boolean {
  const head = text.slice(0, 1200)
  const tftHits =
    (
      head.match(
        /云顶之弈|弈子|羁绊|小小英雄|城邦|海克斯强化|金铲铲|弈士/g,
      ) ?? []
    ).length
  const srHits =
    (
      text.match(
        /召唤师峡谷|极地大乱斗|英雄调整|装备调整|符文调整|排位赛|防御塔|小兵|野怪|海克斯大乱斗/g,
      ) ?? []
    ).length
  if (/《云顶之弈》|云顶之弈/.test(head) && srHits === 0) return true
  if (tftHits >= 3 && srHits === 0) return true
  return false
}

export function decodeHtmlBytes(
  bytes: Uint8Array,
  contentType?: string | null,
): string {
  const ct = (contentType ?? '').toLowerCase()
  const asciiHead = new TextDecoder('latin1')
    .decode(bytes.subarray(0, 2048))
    .toLowerCase()
  const declaresGbk =
    /charset\s*=\s*["']?(gbk|gb2312|gb18030)\b/.test(ct) ||
    /charset\s*=\s*["']?(gbk|gb2312|gb18030)\b/.test(asciiHead)
  if (declaresGbk) {
    return new TextDecoder('gb18030').decode(bytes)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&bull;/gi, '•')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
}

export function extractArticleHtml(html: string): string {
  const openMatch = html.match(
    /<div\b[^>]*(?:id=["']article["']|class=["'][^"']*\barticle\b[^"']*["'])[^>]*>/i,
  )
  if (!openMatch || openMatch.index === undefined) {
    const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)
    return bodyMatch ? bodyMatch[1] : html
  }
  const start = openMatch.index + openMatch[0].length
  const tagRe = /<\/?div\b[^>]*>/gi
  tagRe.lastIndex = start
  let depth = 1
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1
      if (depth === 0) return html.slice(start, match.index)
    } else if (!match[0].endsWith('/>')) {
      depth += 1
    }
  }
  return html.slice(start)
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function parsePatchHtml(html: string): {
  text: string
  sections: PatchSection[]
} {
  const cleaned = extractArticleHtml(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')

  const sections: PatchSection[] = []
  let current: PatchSection = { heading: '公告概览', level: 2, lines: [] }

  const pushCurrent = () => {
    if (current.lines.length > 0 || sections.length > 0) {
      if (current.lines.length > 0 || current.heading !== '公告概览') {
        sections.push(current)
      }
    }
  }

  const blockRe =
    /<(h[1-4]|p|li|tr|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi
  let match: RegExpExecArray | null
  let foundBlocks = false

  while ((match = blockRe.exec(cleaned)) !== null) {
    foundBlocks = true
    const tag = match[1].toLowerCase()
    const inner = match[2]
    const plain = stripTags(inner)
    if (!plain) continue

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      pushCurrent()
      const level: 2 | 3 | 4 = tag === 'h4' ? 4 : tag === 'h3' ? 3 : 2
      current = { heading: plain, level, lines: [] }
      continue
    }

    const isStandaloneBoldHeading =
      tag === 'p' &&
      plain.length <= 36 &&
      /^\s*(?:<span[^>]*>\s*)*<(?:strong|b)\b[^>]*>[\s\S]*<\/(?:strong|b)>(?:\s*<\/span>)*\s*$/i.test(
        inner.trim(),
      ) &&
      !/[。！？.!?]/.test(plain)

    if (isStandaloneBoldHeading) {
      pushCurrent()
      current = { heading: plain, level: 3, lines: [] }
      continue
    }

    const lines = plain
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    for (const line of lines) {
      current.lines.push(tag === 'li' ? '• ' + line : line)
    }
  }

  if (!foundBlocks) {
    const fallback = stripTags(cleaned)
    if (fallback) {
      current.lines.push(
        ...fallback
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      )
    }
  }

  pushCurrent()

  const text = sections
    .map((sec) => {
      const prefix = sec.level === 2 ? '## ' : sec.level === 3 ? '### ' : '#### '
      const body = sec.lines.join('\n')
      return body ? prefix + sec.heading + '\n' + body : prefix + sec.heading
    })
    .join('\n\n')
    .trim()

  return { text, sections }
}

async function fetchBoundedBytes(
  fetcher: HttpFetchLike,
  rawUrl: string,
): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const url = validatePatchUrl(rawUrl)
  const response = await fetcher(url.toString(), {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': 'RiftLens/0.4',
      Accept: 'application/json, text/html;q=0.9, */*;q=0.5',
    },
  })
  if (!response.ok) {
    throw new Error('公告服务返回异常状态 ' + response.status)
  }
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength > MAX_RESPONSE_BYTES) {
    throw new Error('公告内容超过大小限制')
  }
  return {
    bytes: new Uint8Array(buffer),
    contentType: response.headers.get('content-type'),
  }
}

type RawListRow = {
  iDocID?: unknown
  sTitle?: unknown
  sIdxTime?: unknown
  sDesc?: unknown
  sRedirectURL?: unknown
}

export function parsePatchListPayload(payload: unknown): PatchListItem[] {
  const result = (payload as { data?: { result?: unknown } })?.data?.result
  if (!Array.isArray(result)) return []
  const items: PatchListItem[] = []
  const seen = new Set<string>()
  for (const raw of result as RawListRow[]) {
    const id =
      typeof raw.iDocID === 'string' || typeof raw.iDocID === 'number'
        ? String(raw.iDocID).trim()
        : ''
    const title = typeof raw.sTitle === 'string' ? raw.sTitle.trim() : ''
    const publishedAt =
      typeof raw.sIdxTime === 'string' ? raw.sIdxTime.trim() : ''
    const summary = typeof raw.sDesc === 'string' ? raw.sDesc.trim() : ''
    const redirect =
      typeof raw.sRedirectURL === 'string' ? raw.sRedirectURL.trim() : ''
    if (!id || !/^\d+$/.test(id) || seen.has(id)) continue
    if (!isSummonersRiftPatchTitle(title, redirect)) continue
    seen.add(id)
    const kind: PatchKind = /不停机更新/.test(title) ? 'hotfix' : 'patch'
    const fetchMode = redirect ? 'redirect' : 'docinfo'
    const sourceUrl = redirect || DOCINFO_BASE + id
    items.push({
      id,
      title,
      version: extractVersionFromTitle(title),
      publishedAt,
      summary,
      kind,
      sourceUrl,
      fetchMode,
    })
  }
  return items
}

function writeJsonAtomic(filePath: string, data: unknown) {
  const dir = join(filePath, '..')
  mkdirSync(dir, { recursive: true })
  const tmp = filePath + '.tmp.' + process.pid + '.' + Date.now()
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, filePath)
}

type CachedListFile = {
  fetchedAt: string
  items: PatchListItem[]
}

export class PatchNotesStore {
  private readonly listFile: string
  private readonly articlesDir: string
  private readonly fetcher: HttpFetchLike
  private memoryList: CachedListFile | null = null
  private readonly memoryArticles = new Map<string, PatchArticle>()

  constructor(cacheDir: string, fetcher: HttpFetchLike = fetch) {
    this.listFile = join(cacheDir, 'patch-list.json')
    this.articlesDir = join(cacheDir, 'patch-articles')
    this.fetcher = fetcher
  }

  private readCachedList(): CachedListFile | null {
    if (this.memoryList) return this.memoryList
    if (!existsSync(this.listFile)) return null
    try {
      const parsed = JSON.parse(
        readFileSync(this.listFile, 'utf8'),
      ) as CachedListFile
      if (
        parsed &&
        typeof parsed.fetchedAt === 'string' &&
        Array.isArray(parsed.items)
      ) {
        this.memoryList = parsed
        return parsed
      }
    } catch {
      return null
    }
    return null
  }

  private articlePath(id: string): string {
    if (!/^\d+$/.test(id)) throw new Error('无效的公告编号')
    return join(this.articlesDir, id + '.json')
  }

  private readCachedArticle(id: string): PatchArticle | null {
    const inMem = this.memoryArticles.get(id)
    if (inMem) return inMem
    const file = this.articlePath(id)
    if (!existsSync(file)) return null
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as PatchArticle
      if (parsed && parsed.id === id && typeof parsed.text === 'string') {
        this.memoryArticles.set(id, parsed)
        return parsed
      }
    } catch {
      return null
    }
    return null
  }

  async list(refresh = false): Promise<PatchListResult> {
    const cached = this.readCachedList()
    if (!refresh && cached) {
      const age = Date.now() - Date.parse(cached.fetchedAt)
      if (Number.isFinite(age) && age >= 0 && age < LIST_CACHE_TTL_MS) {
        return {
          state: 'ready',
          items: cached.items,
          fetchedAt: cached.fetchedAt,
          cached: true,
        }
      }
    }
    try {
      const { bytes } = await fetchBoundedBytes(this.fetcher, LIST_URL)
      const payload = JSON.parse(
        new TextDecoder('utf-8').decode(bytes),
      ) as unknown
      const items = parsePatchListPayload(payload)
      const fetchedAt = new Date().toISOString()
      const record: CachedListFile = { fetchedAt, items }
      this.memoryList = record
      writeJsonAtomic(this.listFile, record)
      return { state: 'ready', items, fetchedAt, cached: false }
    } catch (error) {
      if (cached && cached.items.length > 0 && !refresh) {
        return {
          state: 'ready',
          items: cached.items,
          fetchedAt: cached.fetchedAt,
          cached: true,
        }
      }
      return {
        state: 'error',
        message:
          error instanceof Error
            ? '拉取国服版本公告列表失败：' + error.message
            : '拉取国服版本公告列表失败',
      }
    }
  }

  async article(id: string, refresh = false): Promise<PatchArticleResult> {
    if (typeof id !== 'string' || !/^\d+$/.test(id.trim())) {
      return { state: 'error', message: '公告编号格式无效' }
    }
    const cleanId = id.trim()
    if (!refresh) {
      const cached = this.readCachedArticle(cleanId)
      if (cached) return { state: 'ready', article: cached, cached: true }
    }

    let listItems = this.readCachedList()?.items ?? []
    let item = listItems.find((entry) => entry.id === cleanId)
    if (!item) {
      const listRes = await this.list(false)
      if (listRes.state === 'ready') {
        listItems = listRes.items
        item = listItems.find((entry) => entry.id === cleanId)
      }
    }
    if (!item) {
      return {
        state: 'error',
        message: '未在公告列表中找到该条目，请先刷新列表',
      }
    }

    try {
      let rawHtml = ''
      let resolvedTitle = item.title
      if (item.fetchMode === 'redirect') {
        const { bytes, contentType } = await fetchBoundedBytes(
          this.fetcher,
          item.sourceUrl,
        )
        rawHtml = decodeHtmlBytes(bytes, contentType)
      } else {
        const { bytes } = await fetchBoundedBytes(
          this.fetcher,
          DOCINFO_BASE + cleanId,
        )
        const payload = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as {
          status?: number
          data?: { result?: { sContent?: unknown; sTitle?: unknown } }
        }
        const doc = payload?.data?.result
        if (!doc || typeof doc.sContent !== 'string' || !doc.sContent.trim()) {
          return { state: 'error', message: '该公告正文为空或暂不可读' }
        }
        rawHtml = doc.sContent
        if (typeof doc.sTitle === 'string' && doc.sTitle.trim()) {
          resolvedTitle = doc.sTitle.trim()
        }
      }

      const { text, sections } = parsePatchHtml(rawHtml)
      if (!text) {
        return { state: 'error', message: '未能从公告页面解析出有效正文' }
      }
      if (item.kind === 'hotfix' && isTftArticleBody(text)) {
        return {
          state: 'filtered',
          message: '该不停机更新公告属于《云顶之弈》，已自动过滤。',
        }
      }

      const article: PatchArticle = {
        id: cleanId,
        title: resolvedTitle,
        version: item.version,
        publishedAt: item.publishedAt,
        kind: item.kind,
        sourceUrl: item.sourceUrl,
        text,
        sections,
        fetchedAt: new Date().toISOString(),
      }
      this.memoryArticles.set(cleanId, article)
      writeJsonAtomic(this.articlePath(cleanId), article)
      return { state: 'ready', article, cached: false }
    } catch (error) {
      return {
        state: 'error',
        message:
          error instanceof Error
            ? '读取公告正文失败：' + error.message
            : '读取公告正文失败',
      }
    }
  }
}
