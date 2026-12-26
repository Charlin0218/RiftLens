import { Fragment, useEffect, useMemo, useState } from 'react'

import type {
  AiConfigState,
  AiPreset,
  AiProfilePublic,
  AiProtocol,
} from '../desktop/ai-config.cts'
import type {
  AiConnectionTestResult,
  PatchInterpretation,
} from '../desktop/patch-ai.cts'
import type { PatchArticle, PatchListItem } from '../desktop/patch-notes.cts'
import './patch-notes.css'

type PresetTemplate = {
  id: AiPreset
  label: string
  protocol: AiProtocol
  baseUrl: string
  model: string
}

const PRESETS: PresetTemplate[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai_chat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-3-7-sonnet-latest',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    protocol: 'gemini_native',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai_chat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai_chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4.1-mini',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    protocol: 'openai_chat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-72B-Instruct',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    protocol: 'openai_chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
  },
  {
    id: 'custom',
    label: '自定义',
    protocol: 'openai_chat',
    baseUrl: '',
    model: '',
  },
]

const PROTOCOL_LABELS: Record<AiProtocol, string> = {
  openai_chat: 'OpenAI Chat (/chat/completions)',
  openai_responses: 'OpenAI Responses (/responses)',
  anthropic: 'Anthropic Messages (/v1/messages)',
  gemini_native: 'Gemini Native (:generateContent)',
}

type HeaderRow = { key: string; value: string }

type EditorDraft = {
  id?: string
  name: string
  preset: AiPreset
  protocol: AiProtocol
  baseUrl: string
  model: string
  apiKey: string
  clearKey: boolean
  hasExistingKey: boolean
  existingKeySuffix: string
  headers: HeaderRow[]
}

function emptyDraft(presetId: AiPreset = 'deepseek'): EditorDraft {
  const tpl = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0]
  return {
    name: tpl.label === '自定义' ? '' : tpl.label,
    preset: tpl.id,
    protocol: tpl.protocol,
    baseUrl: tpl.baseUrl,
    model: tpl.model,
    apiKey: '',
    clearKey: false,
    hasExistingKey: false,
    existingKeySuffix: '',
    headers: [],
  }
}

function draftFromProfile(profile: AiProfilePublic): EditorDraft {
  return {
    id: profile.id,
    name: profile.name,
    preset: profile.preset,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: '',
    clearKey: false,
    hasExistingKey: profile.hasKey,
    existingKeySuffix: profile.keySuffix,
    headers: Object.entries(profile.customHeaders).map(([key, value]) => ({
      key,
      value,
    })),
  }
}

function formatDate(raw: string): string {
  if (!raw) return ''
  const datePart = raw.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : raw
}

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>
    }
    return <Fragment key={i}>{part}</Fragment>
  })
}

function MarkdownBlocks({ content }: { content: string }) {
  const lines = content.split(/\r?\n/)
  const nodes: React.ReactNode[] = []
  let listItems: string[] = []

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return
    nodes.push(
      <ul key={keyPrefix} className="patch-ai-list">
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineBold(item)}</li>
        ))}
      </ul>,
    )
    listItems = []
  }

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim()
    if (!line) {
      flushList('ul-blank-' + index)
      return
    }
    if (line.startsWith('### ')) {
      flushList('ul-h3-' + index)
      nodes.push(<h4 key={'h3-' + index}>{line.slice(4).trim()}</h4>)
      return
    }
    if (line.startsWith('## ')) {
      flushList('ul-h2-' + index)
      nodes.push(<h3 key={'h2-' + index}>{line.slice(3).trim()}</h3>)
      return
    }
    if (line.startsWith('# ')) {
      flushList('ul-h1-' + index)
      nodes.push(<h3 key={'h1-' + index}>{line.slice(2).trim()}</h3>)
      return
    }
    const bullet = line.match(/^(?:[-*•]|\d+\.)\s+(.*)$/)
    if (bullet) {
      listItems.push(bullet[1])
      return
    }
    flushList('ul-p-' + index)
    nodes.push(<p key={'p-' + index}>{renderInlineBold(line)}</p>)
  })
  flushList('ul-end')

  return <div className="patch-ai-markdown">{nodes}</div>
}

export function PatchNotes() {
  const bridge = window.riftlens
  const [items, setItems] = useState<PatchListItem[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [article, setArticle] = useState<PatchArticle | null>(null)
  const [articleLoading, setArticleLoading] = useState(false)
  const [articleMessage, setArticleMessage] = useState<string | null>(null)

  const [aiState, setAiState] = useState<AiConfigState>({
    encryptionAvailable: true,
    activeProfileId: null,
    profiles: [],
  })
  const [configOpen, setConfigOpen] = useState(false)
  const [draft, setDraft] = useState<EditorDraft>(() => emptyDraft('deepseek'))
  const [editorMode, setEditorMode] = useState<'list' | 'form'>('list')
  const [configNotice, setConfigNotice] = useState<{
    kind: 'ok' | 'err'
    text: string
  } | null>(null)
  const [savingProfile, setSavingProfile] = useState(false)
  const [testingConn, setTestingConn] = useState(false)
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(
    null,
  )

  const [interpreting, setInterpreting] = useState(false)
  const [interpretation, setInterpretation] =
    useState<PatchInterpretation | null>(null)
  const [interpretError, setInterpretError] = useState<string | null>(null)

  const activeProfile = useMemo(
    () =>
      aiState.profiles.find((p) => p.id === aiState.activeProfileId) ??
      aiState.profiles[0] ??
      null,
    [aiState],
  )

  const loadList = async (refresh = false) => {
    if (!bridge?.listPatchNotes) {
      setListLoading(false)
      setListError('当前预览环境不支持主进程公告拉取，请在桌面端中使用。')
      return
    }
    setListLoading(true)
    setListError(null)
    try {
      const res = await bridge.listPatchNotes(refresh)
      if (res.state === 'ready') {
        setItems(res.items)
        if (res.items.length > 0) {
          setSelectedId((prev) =>
            prev && res.items.some((x) => x.id === prev)
              ? prev
              : res.items[0].id,
          )
        }
      } else {
        setListError(res.message)
      }
    } catch (error) {
      setListError(
        error instanceof Error ? error.message : '加载版本公告列表失败',
      )
    } finally {
      setListLoading(false)
    }
  }

  const loadProfiles = async () => {
    if (!bridge?.listAiProfiles) return
    try {
      const state = await bridge.listAiProfiles()
      setAiState(state)
    } catch {
      // Ignore initial load failure
    }
  }

  const loadArticle = async (id: string, refresh = false) => {
    if (!bridge?.readPatchArticle) return
    setArticleLoading(true)
    setArticleMessage(null)
    setInterpretation(null)
    setInterpretError(null)
    try {
      const res = await bridge.readPatchArticle(id, refresh)
      if (res.state === 'ready') {
        setArticle(res.article)
      } else {
        setArticle(null)
        setArticleMessage(res.message)
      }
    } catch (error) {
      setArticle(null)
      setArticleMessage(
        error instanceof Error ? error.message : '读取公告正文失败',
      )
    } finally {
      setArticleLoading(false)
    }
  }

  useEffect(() => {
    void loadList(false)
    void loadProfiles()
  }, [])

  useEffect(() => {
    if (selectedId) void loadArticle(selectedId, false)
  }, [selectedId])

  useEffect(() => {
    if (!configOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfigOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [configOpen])

  const handleActivateProfile = async (id: string) => {
    if (!bridge?.activateAiProfile || !id) return
    const res = await bridge.activateAiProfile(id)
    if (res.ok) {
      setAiState(res.state)
      setConfigNotice({ kind: 'ok', text: '已切换当前启用的 AI 服务商。' })
    } else {
      setConfigNotice({ kind: 'err', text: res.message })
    }
  }

  const handleInterpret = async (forceRefresh = false) => {
    if (!article || !bridge?.interpretPatchArticle) return
    if (!activeProfile) {
      setConfigNotice({
        kind: 'err',
        text: '请先添加一个 AI 服务商配置后再使用「AI 一键解读」。',
      })
      setEditorMode('form')
      setDraft(emptyDraft('deepseek'))
      setConfigOpen(true)
      return
    }
    setInterpreting(true)
    setInterpretError(null)
    try {
      const res = await bridge.interpretPatchArticle(
        article.id,
        activeProfile.id,
        forceRefresh,
      )
      if (res.state === 'ready') {
        setInterpretation(res.result)
      } else {
        setInterpretError(res.message)
      }
    } catch (error) {
      setInterpretError(
        error instanceof Error ? error.message : 'AI 解读失败，请稍后重试',
      )
    } finally {
      setInterpreting(false)
    }
  }

  const applyPreset = (presetId: AiPreset) => {
    const tpl = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0]
    const isPresetDefaultName =
      !draft.name.trim() || PRESETS.some((p) => p.label === draft.name.trim())
    setDraft((prev) => ({
      ...prev,
      preset: tpl.id,
      name: isPresetDefaultName
        ? tpl.id === 'custom'
          ? ''
          : tpl.label
        : prev.name,
      protocol: tpl.protocol,
      baseUrl: tpl.id === 'custom' ? prev.baseUrl : tpl.baseUrl,
      model: tpl.id === 'custom' ? prev.model : tpl.model,
    }))
    setTestResult(null)
  }

  const headersObject = () => {
    const out: Record<string, string> = {}
    for (const row of draft.headers) {
      const k = row.key.trim()
      const v = row.value.trim()
      if (k && v) out[k] = v
    }
    return out
  }

  const handleSaveProfile = async () => {
    if (!bridge?.saveAiProfile) return
    setSavingProfile(true)
    setConfigNotice(null)
    try {
      const res = await bridge.saveAiProfile({
        id: draft.id,
        name: draft.name,
        preset: draft.preset,
        protocol: draft.protocol,
        baseUrl: draft.baseUrl,
        model: draft.model,
        apiKey: draft.apiKey || undefined,
        clearKey: draft.clearKey,
        customHeaders: headersObject(),
      })
      if (res.ok) {
        setAiState(res.state)
        setEditorMode('list')
        setTestResult(null)
        setConfigNotice({ kind: 'ok', text: 'API 配置已安全保存。' })
      } else {
        setConfigNotice({ kind: 'err', text: res.message })
      }
    } finally {
      setSavingProfile(false)
    }
  }

  const handleDeleteProfile = async (id: string) => {
    if (!bridge?.deleteAiProfile) return
    const res = await bridge.deleteAiProfile(id)
    if (res.ok) {
      setAiState(res.state)
      setConfigNotice({ kind: 'ok', text: '已删除该服务商配置。' })
    } else {
      setConfigNotice({ kind: 'err', text: res.message })
    }
  }

  const handleTestConnection = async () => {
    if (!bridge?.testAiProfile) return
    setTestingConn(true)
    setTestResult(null)
    try {
      const res = await bridge.testAiProfile({
        id: draft.id,
        protocol: draft.protocol,
        baseUrl: draft.baseUrl,
        model: draft.model,
        apiKey: draft.apiKey || undefined,
        clearKey: draft.clearKey,
        customHeaders: headersObject(),
      })
      setTestResult(res)
    } catch (error) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: error instanceof Error ? error.message : '连接检测失败',
      })
    } finally {
      setTestingConn(false)
    }
  }

  return (
    <div className="patch-notes">
      <div className="patch-toolbar">
        <div className="patch-toolbar-left">
          <div className="patch-provider-switch">
            <label htmlFor="patch-active-provider">当前 AI</label>
            {aiState.profiles.length > 0 ? (
              <select
                id="patch-active-provider"
                value={activeProfile?.id ?? ''}
                onChange={(e) => void handleActivateProfile(e.target.value)}
                aria-label="切换当前启用的 AI 服务商"
              >
                {aiState.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.model}
                  </option>
                ))}
              </select>
            ) : (
              <span className="patch-provider-empty">未配置服务商</span>
            )}
          </div>
          <button
            type="button"
            className="patch-btn-config"
            onClick={() => {
              setConfigNotice(null)
              setTestResult(null)
              setEditorMode(aiState.profiles.length === 0 ? 'form' : 'list')
              if (aiState.profiles.length === 0) setDraft(emptyDraft('deepseek'))
              setConfigOpen(true)
            }}
          >
            API 配置
          </button>
        </div>
        <div className="patch-toolbar-right">
          <button
            type="button"
            disabled={listLoading}
            onClick={() => void loadList(true)}
          >
            {listLoading ? '刷新中…' : '刷新公告'}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!article || interpreting}
            aria-busy={interpreting}
            onClick={() => void handleInterpret(false)}
          >
            {interpreting ? 'AI 解读中…' : 'AI 一键解读'}
          </button>
        </div>
      </div>

      {listError && (
        <div className="patch-banner is-error" role="alert">
          {listError}
        </div>
      )}

      <div className="patch-layout">
        <aside className="patch-list-pane" aria-label="国服版本更新公告列表">
          <div className="patch-pane-head">
            <span>召唤师峡谷公告</span>
            <small>{items.length} 篇</small>
          </div>
          {listLoading && items.length === 0 ? (
            <div className="patch-placeholder">正在拉取国服官方版本公告…</div>
          ) : items.length === 0 ? (
            <div className="patch-placeholder">暂无可显示的版本公告</div>
          ) : (
            <ul className="patch-list">
              {items.map((item) => {
                const selected = item.id === selectedId
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={
                        selected ? 'patch-list-item is-active' : 'patch-list-item'
                      }
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="patch-item-badges">
                        {item.version && (
                          <span className="patch-ver-badge">{item.version}</span>
                        )}
                        <span
                          className={
                            item.kind === 'hotfix'
                              ? 'patch-kind-badge is-hotfix'
                              : 'patch-kind-badge'
                          }
                        >
                          {item.kind === 'hotfix' ? '不停机' : '版本更新'}
                        </span>
                        <span className="patch-item-date">
                          {formatDate(item.publishedAt)}
                        </span>
                      </div>
                      <span className="patch-item-title">{item.title}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>

        <div className="patch-detail-pane">
          {(interpreting || interpretation || interpretError) && (
            <section className="patch-ai-card" aria-label="AI 版本解读">
              <div className="patch-ai-head">
                <div className="patch-ai-title">
                  <strong>AI 版本解读</strong>
                  {interpretation && (
                    <span className="patch-ai-meta">
                      {interpretation.profileName} · {interpretation.model}
                      {interpretation.cached ? ' · 已缓存' : ''}
                    </span>
                  )}
                </div>
                {article && (
                  <button
                    type="button"
                    disabled={interpreting}
                    onClick={() => void handleInterpret(true)}
                  >
                    重新解读
                  </button>
                )}
              </div>
              {interpreting ? (
                <div className="patch-placeholder">
                  正在通过 {activeProfile?.name}（{activeProfile?.model}
                  ）分析版本改动…
                </div>
              ) : interpretError ? (
                <div className="patch-banner is-error" role="alert">
                  {interpretError}
                </div>
              ) : interpretation ? (
                <MarkdownBlocks content={interpretation.content} />
              ) : null}
            </section>
          )}

          <article className="patch-article-card">
            {articleLoading ? (
              <div className="patch-placeholder">正在加载公告正文…</div>
            ) : articleMessage ? (
              <div className="patch-placeholder">{articleMessage}</div>
            ) : article ? (
              <>
                <header className="patch-article-head">
                  <div className="patch-article-meta">
                    {article.version && (
                      <span className="patch-ver-badge">{article.version}</span>
                    )}
                    <span className="patch-item-date">
                      {formatDate(article.publishedAt)}
                    </span>
                    <button
                      type="button"
                      className="patch-refresh-article"
                      onClick={() => void loadArticle(article.id, true)}
                    >
                      重新拉取正文
                    </button>
                  </div>
                  <h2>{article.title}</h2>
                </header>
                <div className="patch-article-body">
                  {article.sections.map((sec, idx) => (
                    <div key={idx} className="patch-section">
                      {sec.level === 4 ? (
                        <h4>{sec.heading}</h4>
                      ) : (
                        <h3>{sec.heading}</h3>
                      )}
                      {sec.lines.map((line, lineIdx) => (
                        <p key={lineIdx}>{line}</p>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="patch-placeholder">
                请从左侧选择一篇国服版本更新公告查看详情。
              </div>
            )}
          </article>
        </div>
      </div>

      {configOpen && (
        <div
          className="patch-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfigOpen(false)
          }}
        >
          <div
            className="patch-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-config-title"
          >
            <div className="patch-modal-head">
              <div>
                <h2 id="ai-config-title">AI 服务商配置（CC Switch 风格）</h2>
                <p>
                  所有请求均由主进程发出，API Key 经系统 safeStorage
                  加密存储，不向页面暴露明文。
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭 API 配置"
                onClick={() => setConfigOpen(false)}
              >
                关闭
              </button>
            </div>

            {!aiState.encryptionAvailable && (
              <div className="patch-banner is-warn" role="alert">
                当前系统 safeStorage 加密不可用：已禁止保存新的 API
                Key，可使用无需密钥的本地 Ollama 服务。
              </div>
            )}

            {configNotice && (
              <div
                className={
                  configNotice.kind === 'ok'
                    ? 'patch-banner is-ok'
                    : 'patch-banner is-error'
                }
                role="status"
              >
                {configNotice.text}
              </div>
            )}

            {editorMode === 'list' ? (
              <div className="patch-provider-manager">
                <div className="patch-manager-actions">
                  <span>已保存服务商（{aiState.profiles.length}）</span>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setDraft(emptyDraft('deepseek'))
                      setTestResult(null)
                      setConfigNotice(null)
                      setEditorMode('form')
                    }}
                  >
                    + 新建服务商
                  </button>
                </div>

                {aiState.profiles.length === 0 ? (
                  <div className="patch-placeholder">
                    还没有配置任何 AI 服务商，点击上方「+ 新建服务商」开始配置。
                  </div>
                ) : (
                  <div className="patch-provider-grid">
                    {aiState.profiles.map((profile) => {
                      const isActive = profile.id === aiState.activeProfileId
                      return (
                        <div
                          key={profile.id}
                          className={
                            isActive
                              ? 'patch-provider-card is-active'
                              : 'patch-provider-card'
                          }
                        >
                          <div className="patch-card-top">
                            <strong>{profile.name}</strong>
                            {isActive && (
                              <span className="patch-active-pill">当前启用</span>
                            )}
                          </div>
                          <div className="patch-card-meta">
                            <span>模型：{profile.model}</span>
                            <span>协议：{PROTOCOL_LABELS[profile.protocol]}</span>
                            <span className="patch-card-url">
                              {profile.baseUrl}
                            </span>
                            <span>
                              密钥：
                              {profile.hasKey
                                ? profile.keySuffix
                                  ? '已加密（末位 ' + profile.keySuffix + '）'
                                  : '已加密'
                                : '未设置'}
                            </span>
                          </div>
                          <div className="patch-card-actions">
                            {!isActive && (
                              <button
                                type="button"
                                className="primary"
                                onClick={() =>
                                  void handleActivateProfile(profile.id)
                                }
                              >
                                切换启用
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setDraft(draftFromProfile(profile))
                                setTestResult(null)
                                setConfigNotice(null)
                                setEditorMode('form')
                              }}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="patch-btn-danger"
                              onClick={() => void handleDeleteProfile(profile.id)}
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="patch-provider-form">
                <div className="patch-preset-strip" aria-label="常用服务商预设">
                  {PRESETS.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      aria-pressed={draft.preset === tpl.id}
                      onClick={() => applyPreset(tpl.id)}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>

                <div className="patch-form-grid">
                  <label>
                    <span>配置名称</span>
                    <input
                      type="text"
                      value={draft.name}
                      placeholder="例如：DeepSeek 常用"
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, name: e.target.value }))
                      }
                    />
                  </label>
                  <label>
                    <span>接口协议</span>
                    <select
                      value={draft.protocol}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          protocol: e.target.value as AiProtocol,
                        }))
                      }
                    >
                      {(Object.keys(PROTOCOL_LABELS) as AiProtocol[]).map(
                        (proto) => (
                          <option key={proto} value={proto}>
                            {PROTOCOL_LABELS[proto]}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <label className="patch-form-wide">
                    <span>Base URL（远程仅 HTTPS，本地允许 localhost/127.0.0.1）</span>
                    <input
                      type="url"
                      value={draft.baseUrl}
                      placeholder="https://api.openai.com/v1"
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          baseUrl: e.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    <span>模型名称</span>
                    <input
                      type="text"
                      value={draft.model}
                      placeholder="例如：deepseek-chat / gpt-4.1-mini"
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, model: e.target.value }))
                      }
                    />
                  </label>
                  <label>
                    <span>API Key</span>
                    <input
                      type="password"
                      autoComplete="off"
                      value={draft.apiKey}
                      disabled={draft.clearKey}
                      placeholder={
                        draft.hasExistingKey
                          ? draft.existingKeySuffix
                            ? '已保存（末位 ' +
                              draft.existingKeySuffix +
                              '），留空保持不变'
                            : '已加密保存，留空保持不变'
                          : '本地 Ollama 可留空'
                      }
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          apiKey: e.target.value,
                        }))
                      }
                    />
                  </label>
                </div>

                {draft.hasExistingKey && (
                  <label className="patch-clear-key">
                    <input
                      type="checkbox"
                      checked={draft.clearKey}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          clearKey: e.target.checked,
                          apiKey: e.target.checked ? '' : prev.apiKey,
                        }))
                      }
                    />
                    <span>保存时清除已存储的 API Key</span>
                  </label>
                )}

                <div className="patch-headers-editor">
                  <div className="patch-headers-head">
                    <span>自定义请求头（可选）</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          headers: [...prev.headers, { key: '', value: '' }],
                        }))
                      }
                    >
                      + 添加请求头
                    </button>
                  </div>
                  {draft.headers.map((row, idx) => (
                    <div key={idx} className="patch-header-row">
                      <input
                        type="text"
                        placeholder="Header 名称，如 HTTP-Referer"
                        value={row.key}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            headers: prev.headers.map((r, i) =>
                              i === idx ? { ...r, key: e.target.value } : r,
                            ),
                          }))
                        }
                      />
                      <input
                        type="text"
                        placeholder="Header 值"
                        value={row.value}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            headers: prev.headers.map((r, i) =>
                              i === idx ? { ...r, value: e.target.value } : r,
                            ),
                          }))
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            headers: prev.headers.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        移除
                      </button>
                    </div>
                  ))}
                </div>

                {testResult && (
                  <div
                    className={
                      testResult.ok
                        ? 'patch-banner is-ok'
                        : 'patch-banner is-error'
                    }
                    role="status"
                  >
                    {testResult.message}
                  </div>
                )}

                <div className="patch-form-footer">
                  <button
                    type="button"
                    disabled={testingConn}
                    aria-busy={testingConn}
                    onClick={() => void handleTestConnection()}
                  >
                    {testingConn ? '检测中…' : '检测连通'}
                  </button>
                  <div className="patch-form-footer-right">
                    <button
                      type="button"
                      onClick={() => {
                        setTestResult(null)
                        setConfigNotice(null)
                        setEditorMode('list')
                      }}
                    >
                      返回列表
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={savingProfile}
                      aria-busy={savingProfile}
                      onClick={() => void handleSaveProfile()}
                    >
                      {savingProfile ? '保存中…' : '保存配置'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
