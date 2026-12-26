import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

export type AiPreset =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'openrouter'
  | 'siliconflow'
  | 'ollama'
  | 'custom'

export type AiProtocol =
  | 'openai_chat'
  | 'openai_responses'
  | 'anthropic'
  | 'gemini_native'

export type AiProfilePublic = {
  id: string
  name: string
  preset: AiPreset
  protocol: AiProtocol
  baseUrl: string
  model: string
  customHeaders: Record<string, string>
  hasKey: boolean
  keySuffix: string
  updatedAt: string
}

export type AiProfileInput = {
  id?: string
  name: string
  preset: AiPreset
  protocol: AiProtocol
  baseUrl: string
  model: string
  apiKey?: string
  clearKey?: boolean
  customHeaders?: Record<string, string>
}

export type AiConfigState = {
  encryptionAvailable: boolean
  activeProfileId: string | null
  profiles: AiProfilePublic[]
}

export type AiResolvedProfile = {
  id: string
  name: string
  preset: AiPreset
  protocol: AiProtocol
  baseUrl: string
  model: string
  customHeaders: Record<string, string>
  apiKey: string
}

export type SecretCipher = {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

type StoredProfile = {
  id: string
  name: string
  preset: AiPreset
  protocol: AiProtocol
  baseUrl: string
  model: string
  customHeaders: Record<string, string>
  encryptedKey?: string
  keySuffix: string
  updatedAt: string
}

type StoredConfigFile = {
  version: 1
  activeProfileId: string | null
  profiles: StoredProfile[]
}

const VALID_PRESETS = new Set<AiPreset>([
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'openrouter',
  'siliconflow',
  'ollama',
  'custom',
])

const VALID_PROTOCOLS = new Set<AiProtocol>([
  'openai_chat',
  'openai_responses',
  'anthropic',
  'gemini_native',
])

const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
])

export function validateBaseUrl(
  raw: string,
): { ok: true; normalized: string } | { ok: false; message: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return { ok: false, message: '请输入 Base URL' }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, message: 'Base URL 格式无效' }
  }
  if (url.username || url.password) {
    return { ok: false, message: 'Base URL 不能包含用户名或密码' }
  }
  const host = url.hostname.toLowerCase()
  const isLocalHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  if (url.protocol === 'https:') {
    // Allowed
  } else if (url.protocol === 'http:' && isLocalHost) {
    // Allowed for local models
  } else {
    return {
      ok: false,
      message:
        '远程地址必须使用 HTTPS，本地模型仅允许 http://localhost、127.0.0.1 或 [::1]',
    }
  }
  const normalized = url.toString().replace(/\/+$/, '')
  return { ok: true, normalized }
}

export function sanitizeCustomHeaders(
  input: unknown,
): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const clean: Record<string, string> = {}
  let count = 0
  for (const [rawKey, rawVal] of Object.entries(input)) {
    if (count >= 16) break
    const key = rawKey.trim()
    if (!key || !/^[!#$%&'*+\-.^_|\x60~0-9a-zA-Z]{1,64}$/.test(key)) continue
    if (FORBIDDEN_HEADERS.has(key.toLowerCase())) continue
    if (typeof rawVal !== 'string') continue
    const val = rawVal.replace(/[\r\n]+/g, ' ').trim()
    if (!val || val.length > 512) continue
    clean[key] = val
    count += 1
  }
  return clean
}

export function computeKeySuffix(apiKey: string): string {
  const trimmed = apiKey.trim()
  if (trimmed.length <= 4) return ''
  return trimmed.slice(-4)
}

export function redactSecret(text: string, secret: string): string {
  const trimmed = secret.trim()
  if (!trimmed || trimmed.length < 4) return text
  return text.split(trimmed).join('[REDACTED]')
}

function toPublic(profile: StoredProfile): AiProfilePublic {
  return {
    id: profile.id,
    name: profile.name,
    preset: profile.preset,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    customHeaders: { ...profile.customHeaders },
    hasKey: Boolean(profile.encryptedKey),
    keySuffix: profile.encryptedKey ? profile.keySuffix : '',
    updatedAt: profile.updatedAt,
  }
}

export class AiConfigStore {
  private readonly filePath: string
  private readonly cipher: SecretCipher
  private state: StoredConfigFile

  constructor(filePath: string, cipher: SecretCipher) {
    this.filePath = filePath
    this.cipher = cipher
    this.state = this.load()
  }

  private load(): StoredConfigFile {
    if (!existsSync(this.filePath)) {
      return { version: 1, activeProfileId: null, profiles: [] }
    }
    try {
      const parsed = JSON.parse(
        readFileSync(this.filePath, 'utf8'),
      ) as Partial<StoredConfigFile>
      const profiles = Array.isArray(parsed.profiles)
        ? parsed.profiles.filter(
            (p): p is StoredProfile =>
              Boolean(p) &&
              typeof p.id === 'string' &&
              typeof p.name === 'string' &&
              VALID_PRESETS.has(p.preset as AiPreset) &&
              VALID_PROTOCOLS.has(p.protocol as AiProtocol) &&
              typeof p.baseUrl === 'string' &&
              typeof p.model === 'string',
          )
        : []
      const activeProfileId =
        typeof parsed.activeProfileId === 'string' &&
        profiles.some((p) => p.id === parsed.activeProfileId)
          ? parsed.activeProfileId
          : (profiles[0]?.id ?? null)
      return { version: 1, activeProfileId, profiles }
    } catch {
      return { version: 1, activeProfileId: null, profiles: [] }
    }
  }

  private persist() {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = this.filePath + '.tmp.' + process.pid + '.' + Date.now()
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    })
    renameSync(tmp, this.filePath)
  }

  getPublicState(): AiConfigState {
    return {
      encryptionAvailable: this.cipher.isEncryptionAvailable(),
      activeProfileId: this.state.activeProfileId,
      profiles: this.state.profiles.map(toPublic),
    }
  }

  saveProfile(input: AiProfileInput): {
    state: AiConfigState
    savedId: string
  } {
    if (!input || typeof input !== 'object') {
      throw new Error('配置参数无效')
    }
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name || name.length > 64) {
      throw new Error('配置名称不能为空且不超过 64 字')
    }
    if (!VALID_PRESETS.has(input.preset)) {
      throw new Error('不支持的服务商预设')
    }
    if (!VALID_PROTOCOLS.has(input.protocol)) {
      throw new Error('不支持的接口协议')
    }
    const urlCheck = validateBaseUrl(input.baseUrl)
    if (!urlCheck.ok) throw new Error(urlCheck.message)
    const model = typeof input.model === 'string' ? input.model.trim() : ''
    if (!model || model.length > 128) {
      throw new Error('模型名称不能为空且不超过 128 字')
    }

    const existing =
      typeof input.id === 'string' && input.id.trim()
        ? this.state.profiles.find((p) => p.id === input.id!.trim())
        : undefined
    const id = existing ? existing.id : randomUUID()
    const customHeaders = sanitizeCustomHeaders(input.customHeaders)
    const incomingKey =
      typeof input.apiKey === 'string' ? input.apiKey.trim() : ''

    let encryptedKey = existing?.encryptedKey
    let keySuffix = existing?.keySuffix ?? ''

    if (input.clearKey === true) {
      encryptedKey = undefined
      keySuffix = ''
    } else if (incomingKey) {
      if (!this.cipher.isEncryptionAvailable()) {
        throw new Error(
          '当前系统安全加密存储（safeStorage）不可用，已拒绝明文保存 API Key。',
        )
      }
      encryptedKey = this.cipher.encryptString(incomingKey).toString('base64')
      keySuffix = computeKeySuffix(incomingKey)
    }

    const record: StoredProfile = {
      id,
      name,
      preset: input.preset,
      protocol: input.protocol,
      baseUrl: urlCheck.normalized,
      model,
      customHeaders,
      ...(encryptedKey ? { encryptedKey } : {}),
      keySuffix,
      updatedAt: new Date().toISOString(),
    }

    if (existing) {
      const idx = this.state.profiles.findIndex((p) => p.id === id)
      this.state.profiles[idx] = record
    } else {
      this.state.profiles.push(record)
    }
    if (!this.state.activeProfileId) {
      this.state.activeProfileId = id
    }
    this.persist()
    return { state: this.getPublicState(), savedId: id }
  }

  deleteProfile(id: string): AiConfigState {
    if (typeof id !== 'string' || !id.trim()) {
      throw new Error('无效的配置 ID')
    }
    this.state.profiles = this.state.profiles.filter((p) => p.id !== id)
    if (this.state.activeProfileId === id) {
      this.state.activeProfileId = this.state.profiles[0]?.id ?? null
    }
    this.persist()
    return this.getPublicState()
  }

  activateProfile(id: string): AiConfigState {
    if (
      typeof id !== 'string' ||
      !this.state.profiles.some((p) => p.id === id)
    ) {
      throw new Error('未找到对应的 AI 配置')
    }
    this.state.activeProfileId = id
    this.persist()
    return this.getPublicState()
  }

  resolveSecretProfile(id?: string): AiResolvedProfile {
    const targetId =
      typeof id === 'string' && id.trim()
        ? id.trim()
        : this.state.activeProfileId
    const found = targetId
      ? this.state.profiles.find((p) => p.id === targetId)
      : undefined
    if (!found) {
      throw new Error('请先在「API 配置」中添加并启用一个 AI 服务商配置')
    }
    let apiKey = ''
    if (found.encryptedKey) {
      if (!this.cipher.isEncryptionAvailable()) {
        throw new Error('当前系统安全加密存储不可用，无法解密已保存的 API Key')
      }
      apiKey = this.cipher.decryptString(
        Buffer.from(found.encryptedKey, 'base64'),
      )
    }
    return {
      id: found.id,
      name: found.name,
      preset: found.preset,
      protocol: found.protocol,
      baseUrl: found.baseUrl,
      model: found.model,
      customHeaders: { ...found.customHeaders },
      apiKey,
    }
  }
}
