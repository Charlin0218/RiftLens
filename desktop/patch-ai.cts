import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import {
  redactSecret,
  sanitizeCustomHeaders,
  validateBaseUrl,
  type AiProtocol,
  type AiResolvedProfile,
} from './ai-config.cjs'
import type { PatchArticle } from './patch-notes.cjs'

export const PATCH_AI_PROMPT_VERSION = 'v1'

export type PatchInterpretation = {
  articleId: string
  articleTitle: string
  profileId: string
  profileName: string
  protocol: AiProtocol
  model: string
  promptVersion: string
  content: string
  createdAt: string
  cached: boolean
}

export type PatchInterpretResult =
  | { state: 'ready'; result: PatchInterpretation }
  | { state: 'error'; message: string }

export type AiConnectionTestResult = {
  ok: boolean
  latencyMs: number
  message: string
  status?: number
}

export type AiFetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<{
  ok: boolean
  status: number
  text(): Promise<string>
}>

export type ProviderRequestSpec = {
  url: string
  headers: Record<string, string>
  body: string
}

const INTERPRET_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = 12_000
const MAX_AI_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_ARTICLE_CHARS = 24_000

const SYSTEM_PROMPT = [
  '你是资深《英雄联盟》国服版本分析师，面向召唤师峡谷与排位玩家做简明、实战向的版本解读。',
  '请严格基于提供的国服官方版本公告正文输出中文 Markdown，不要编造公告中未提及的改动；若公告中某类改动未出现，明确写「本版本无明显相关改动」。',
  '请按以下四个二级标题组织内容：',
  '## 版本核心改动速览',
  '## 英雄加强 / 削弱 / 调整清单',
  '## 装备、符文与系统影响',
  '## 排位上分推荐与避坑建议',
  '要求：重点突出数值方向与对线/团战体感影响，条理清晰，使用短句与无序列表，便于玩家 1 分钟快速看完。',
].join('\n')

function buildUserPrompt(article: PatchArticle): string {
  const truncated =
    article.text.length > MAX_ARTICLE_CHARS
      ? article.text.slice(0, MAX_ARTICLE_CHARS) + '\n\n（后文因篇幅限制已截断）'
      : article.text
  return [
    '公告标题：' + article.title,
    article.version ? '版本号：' + article.version : '',
    article.publishedAt ? '发布时间：' + article.publishedAt : '',
    '',
    '公告正文：',
    truncated,
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildProviderRequest(
  profile: Pick<
    AiResolvedProfile,
    'protocol' | 'baseUrl' | 'model' | 'apiKey' | 'customHeaders'
  >,
  prompt: { system: string; user: string },
  options: { maxTokens?: number; temperature?: number } = {},
): ProviderRequestSpec {
  const urlCheck = validateBaseUrl(profile.baseUrl)
  if (!urlCheck.ok) throw new Error(urlCheck.message)
  const base = urlCheck.normalized
  const custom = sanitizeCustomHeaders(profile.customHeaders)
  const maxTokens = options.maxTokens ?? 2048
  const temperature = options.temperature ?? 0.3

  if (profile.protocol === 'openai_chat') {
    const url = /\/chat\/completions$/i.test(base)
      ? base
      : base + '/chat/completions'
    const headers: Record<string, string> = {
      ...custom,
      'Content-Type': 'application/json',
      ...(profile.apiKey ? { Authorization: 'Bearer ' + profile.apiKey } : {}),
    }
    return {
      url,
      headers,
      body: JSON.stringify({
        model: profile.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      }),
    }
  }

  if (profile.protocol === 'openai_responses') {
    const url = /\/responses$/i.test(base) ? base : base + '/responses'
    const headers: Record<string, string> = {
      ...custom,
      'Content-Type': 'application/json',
      ...(profile.apiKey ? { Authorization: 'Bearer ' + profile.apiKey } : {}),
    }
    return {
      url,
      headers,
      body: JSON.stringify({
        model: profile.model,
        instructions: prompt.system,
        input: prompt.user,
        max_output_tokens: maxTokens,
      }),
    }
  }

  if (profile.protocol === 'anthropic') {
    let url: string
    if (/\/messages$/i.test(base)) url = base
    else if (/\/v1$/i.test(base)) url = base + '/messages'
    else url = base + '/v1/messages'
    const headers: Record<string, string> = {
      ...custom,
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...(profile.apiKey ? { 'x-api-key': profile.apiKey } : {}),
    }
    return {
      url,
      headers,
      body: JSON.stringify({
        model: profile.model,
        max_tokens: maxTokens,
        temperature,
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
      }),
    }
  }

  // gemini_native
  const encodedModel = encodeURIComponent(profile.model)
  let url: string
  if (/:generateContent$/i.test(base)) {
    url = base
  } else if (/\/v1(?:beta)?$/i.test(base)) {
    url = base + '/models/' + encodedModel + ':generateContent'
  } else {
    url = base + '/v1beta/models/' + encodedModel + ':generateContent'
  }
  const headers: Record<string, string> = {
    ...custom,
    'Content-Type': 'application/json',
    ...(profile.apiKey ? { 'x-goog-api-key': profile.apiKey } : {}),
  }
  return {
    url,
    headers,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt.system }] },
      contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
      },
    }),
  }
}

export function parseProviderResponse(
  protocol: AiProtocol,
  payload: unknown,
): string {
  if (!payload || typeof payload !== 'object') {
    throw new Error('模型返回格式无效')
  }
  if (protocol === 'openai_chat') {
    const content = (
      payload as {
        choices?: { message?: { content?: unknown } }[]
      }
    ).choices?.[0]?.message?.content
    if (typeof content === 'string' && content.trim()) return content.trim()
    if (Array.isArray(content)) {
      const joined = content
        .map((part) =>
          part &&
          typeof part === 'object' &&
          typeof (part as { text?: unknown }).text === 'string'
            ? (part as { text: string }).text
            : '',
        )
        .join('')
        .trim()
      if (joined) return joined
    }
    throw new Error('OpenAI Chat 响应缺少有效文本内容')
  }

  if (protocol === 'openai_responses') {
    const obj = payload as {
      output_text?: unknown
      output?: { content?: { type?: unknown; text?: unknown }[] }[]
    }
    if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
      return obj.output_text.trim()
    }
    if (Array.isArray(obj.output)) {
      const parts: string[] = []
      for (const item of obj.output) {
        if (!Array.isArray(item?.content)) continue
        for (const block of item.content) {
          if (typeof block?.text === 'string' && block.text) {
            parts.push(block.text)
          }
        }
      }
      const joined = parts.join('').trim()
      if (joined) return joined
    }
    throw new Error('OpenAI Responses 响应缺少有效文本内容')
  }

  if (protocol === 'anthropic') {
    const blocks = (
      payload as { content?: { type?: unknown; text?: unknown }[] }
    ).content
    if (Array.isArray(blocks)) {
      const joined = blocks
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('\n')
        .trim()
      if (joined) return joined
    }
    throw new Error('Anthropic 响应缺少有效文本内容')
  }

  // gemini_native
  const parts = (
    payload as {
      candidates?: { content?: { parts?: { text?: unknown }[] } }[]
    }
  ).candidates?.[0]?.content?.parts
  if (Array.isArray(parts)) {
    const joined = parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim()
    if (joined) return joined
  }
  throw new Error('Gemini 响应缺少有效文本内容')
}

export function interpretationCacheKey(input: {
  articleId: string
  profileId: string
  model: string
  promptVersion?: string
}): string {
  const version = input.promptVersion ?? PATCH_AI_PROMPT_VERSION
  return createHash('sha256')
    .update(
      [input.articleId, input.profileId, input.model, version].join('\u0000'),
    )
    .digest('hex')
}

async function sendProviderRequest(
  fetcher: AiFetchLike,
  spec: ProviderRequestSpec,
  apiKey: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ ok: boolean; status: number; text: string }> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetcher(spec.url, {
    method: 'POST',
    redirect: 'error',
    signal: combinedSignal,
    headers: spec.headers,
    body: spec.body,
  })
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_AI_RESPONSE_BYTES) {
    throw new Error('AI 响应内容超过大小上限')
  }
  return {
    ok: response.ok,
    status: response.status,
    text: redactSecret(text, apiKey),
  }
}

export async function testAiProviderConnection(
  profile: Pick<
    AiResolvedProfile,
    'protocol' | 'baseUrl' | 'model' | 'apiKey' | 'customHeaders'
  >,
  fetcher: AiFetchLike = fetch,
): Promise<AiConnectionTestResult> {
  const start = Date.now()
  try {
    const spec = buildProviderRequest(
      profile,
      { system: 'You are a connectivity test.', user: 'Reply OK.' },
      { maxTokens: 16, temperature: 0 },
    )
    const res = await sendProviderRequest(
      fetcher,
      spec,
      profile.apiKey,
      TEST_TIMEOUT_MS,
    )
    const latencyMs = Math.max(1, Date.now() - start)
    if (!res.ok) {
      const detail = res.text.replace(/\s+/g, ' ').slice(0, 140)
      return {
        ok: false,
        latencyMs,
        status: res.status,
        message:
          '请求失败（HTTP ' +
          res.status +
          '）' +
          (detail ? '：' + detail : ''),
      }
    }
    const parsed = JSON.parse(res.text) as unknown
    parseProviderResponse(profile.protocol, parsed)
    return {
      ok: true,
      latencyMs,
      status: res.status,
      message: '连接成功（' + latencyMs + ' ms）',
    }
  } catch (error) {
    const latencyMs = Math.max(1, Date.now() - start)
    const raw =
      error instanceof Error ? error.message : '连接检测失败，请检查配置'
    return {
      ok: false,
      latencyMs,
      message: redactSecret(raw, profile.apiKey),
    }
  }
}

export class PatchAiService {
  private readonly cacheDir: string
  private readonly fetcher: AiFetchLike

  constructor(cacheDir: string, fetcher: AiFetchLike = fetch) {
    this.cacheDir = cacheDir
    this.fetcher = fetcher
  }

  private cacheFile(key: string): string {
    return join(this.cacheDir, key + '.json')
  }

  getCached(input: {
    articleId: string
    profileId: string
    model: string
  }): PatchInterpretation | null {
    const file = this.cacheFile(interpretationCacheKey(input))
    if (!existsSync(file)) return null
    try {
      const parsed = JSON.parse(
        readFileSync(file, 'utf8'),
      ) as PatchInterpretation
      if (
        parsed &&
        parsed.articleId === input.articleId &&
        parsed.profileId === input.profileId &&
        parsed.model === input.model &&
        parsed.promptVersion === PATCH_AI_PROMPT_VERSION &&
        typeof parsed.content === 'string' &&
        parsed.content.trim()
      ) {
        return { ...parsed, cached: true }
      }
    } catch {
      return null
    }
    return null
  }

  private saveCache(key: string, record: PatchInterpretation) {
    mkdirSync(this.cacheDir, { recursive: true })
    const file = this.cacheFile(key)
    const tmp = file + '.tmp.' + process.pid + '.' + Date.now()
    writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8')
    renameSync(tmp, file)
  }

  async interpret(
    article: PatchArticle,
    profile: AiResolvedProfile,
    options: { forceRefresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<PatchInterpretResult> {
    const key = interpretationCacheKey({
      articleId: article.id,
      profileId: profile.id,
      model: profile.model,
    })
    if (!options.forceRefresh) {
      const cached = this.getCached({
        articleId: article.id,
        profileId: profile.id,
        model: profile.model,
      })
      if (cached) return { state: 'ready', result: cached }
    }

    try {
      const spec = buildProviderRequest(profile, {
        system: SYSTEM_PROMPT,
        user: buildUserPrompt(article),
      })
      const res = await sendProviderRequest(
        this.fetcher,
        spec,
        profile.apiKey,
        INTERPRET_TIMEOUT_MS,
        options.signal,
      )
      if (!res.ok) {
        const detail = res.text.replace(/\s+/g, ' ').slice(0, 180)
        return {
          state: 'error',
          message:
            'AI 解读失败（HTTP ' +
            res.status +
            '）' +
            (detail ? '：' + detail : ''),
        }
      }
      const parsed = JSON.parse(res.text) as unknown
      const content = parseProviderResponse(profile.protocol, parsed)
      const result: PatchInterpretation = {
        articleId: article.id,
        articleTitle: article.title,
        profileId: profile.id,
        profileName: profile.name,
        protocol: profile.protocol,
        model: profile.model,
        promptVersion: PATCH_AI_PROMPT_VERSION,
        content,
        createdAt: new Date().toISOString(),
        cached: false,
      }
      this.saveCache(key, result)
      return { state: 'ready', result }
    } catch (error) {
      const raw = error instanceof Error ? error.message : 'AI 解读请求失败'
      return {
        state: 'error',
        message: redactSecret(raw, profile.apiKey),
      }
    }
  }
}
