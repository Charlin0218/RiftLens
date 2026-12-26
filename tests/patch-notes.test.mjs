import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  AiConfigStore,
  sanitizeCustomHeaders,
  validateBaseUrl,
} from '../desktop-build/ai-config.cjs'
import {
  PATCH_AI_PROMPT_VERSION,
  PatchAiService,
  buildProviderRequest,
  interpretationCacheKey,
  parseProviderResponse,
  testAiProviderConnection,
} from '../desktop-build/patch-ai.cjs'
import {
  PatchNotesStore,
  decodeHtmlBytes,
  extractVersionFromTitle,
  isSummonersRiftPatchTitle,
  isTftArticleBody,
  parsePatchHtml,
  parsePatchListPayload,
} from '../desktop-build/patch-notes.cjs'

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function makeFakeCipher(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from('ENC::' + plain, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8')
      if (!text.startsWith('ENC::')) throw new Error('corrupt cipher')
      return text.slice(5)
    },
  }
}

test('CN patch list filtering keeps Summoner Rift updates and excludes TFT, channel 662, April Fools and promos', () => {
  const payload = {
    status: 1,
    data: {
      result: [
        {
          iDocID: '5992640048234350535',
          sTitle: '26.24版本更新公告',
          sIdxTime: '2026-12-09 18:32:38',
          sDesc: '召唤师峡谷更新',
          sRedirectURL: 'https://lol.qq.com/gicp/news/410/37104441.html',
        },
        {
          iDocID: '2478659564120779864',
          sTitle: '19.2云顶之弈版本更新公告',
          sIdxTime: '2026-12-15 21:21:36',
          sRedirectURL: 'https://lol.qq.com/gicp/news/662/37104917.html',
        },
        {
          iDocID: '9000000001',
          sTitle: '26.23版本更新公告',
          sIdxTime: '2026-11-25 18:00:00',
          sRedirectURL: 'https://lol.qq.com/gicp/news/662/99999999.html',
        },
        {
          iDocID: '9000000002',
          sTitle: '严肃的26.07版本更新公告',
          sIdxTime: '2026-04-01 10:00:00',
          sRedirectURL: 'https://lol.qq.com/gicp/news/410/37000001.html',
        },
        {
          iDocID: '1510424071069995128',
          sTitle: '12月25日周免英雄更新公告',
          sIdxTime: '2026-12-25 13:28:53',
          sRedirectURL: 'https://lol.qq.com/act/a20200421weekfree/index.html',
        },
        {
          iDocID: '1228742056498266157',
          sTitle: '2026年12月10日 不停机更新公告',
          sIdxTime: '2026-12-10 16:26:44',
          sRedirectURL: '',
        },
        {
          iDocID: '11473013488136685476',
          sTitle: '12月21日云顶之弈不停机更新',
          sIdxTime: '2026-12-21 16:27:14',
          sRedirectURL: '',
        },
      ],
    },
  }

  const items = parsePatchListPayload(payload)
  assert.equal(items.length, 2)
  assert.equal(items[0].id, '5992640048234350535')
  assert.equal(items[0].version, '26.24')
  assert.equal(items[0].kind, 'patch')
  assert.equal(items[0].fetchMode, 'redirect')
  assert.equal(items[1].id, '1228742056498266157')
  assert.equal(items[1].kind, 'hotfix')
  assert.equal(items[1].fetchMode, 'docinfo')

  assert.equal(extractVersionFromTitle('25.S1.3版本更新公告'), '25.S1.3')
  assert.equal(
    isSummonersRiftPatchTitle(
      '26.24版本更新公告',
      'https://evil.example.com/gicp/news/410/1.html',
    ),
    false,
  )
})

test('GBK HTML decoding and structured article extraction ignore chrome and preserve headings', () => {
  // GBK bytes: 英雄 = D3 A2 D0 DB, 调整 = B5 F7 D5 FB
  const head = Buffer.from(
    '<!DOCTYPE html><html><head><meta charset="gbk"></head><body><div class="comm-head">NAV</div><div class="article" id="article"><h3>',
    'ascii',
  )
  const gbkTitle = Buffer.from([0xd3, 0xa2, 0xd0, 0xdb, 0xb5, 0xf7, 0xd5, 0xfb])
  const tail = Buffer.from(
    '</h3><script>alert(1)<\/script><p><img src="a.jpg"/>Q cooldown 10s -&gt; 8s</p></div><footer>FOOT</footer></body></html>',
    'ascii',
  )
  const decoded = decodeHtmlBytes(
    Uint8Array.from(Buffer.concat([head, gbkTitle, tail])),
    'text/html',
  )
  assert.match(decoded, /英雄调整/)

  const parsed = parsePatchHtml(decoded)
  assert.equal(parsed.sections.length, 1)
  assert.equal(parsed.sections[0].heading, '英雄调整')
  assert.deepEqual(parsed.sections[0].lines, ['Q cooldown 10s -> 8s'])
  assert.doesNotMatch(parsed.text, /NAV|FOOT|alert/)
})

test('PatchNotesStore filters TFT hotfix body and never caches failed fetches', async () => {
  const dir = makeTempDir('riftlens-patch-')
  try {
    let listCalls = 0
    let failFirst = true
    const fetcher = async (url) => {
      if (url.includes('zmMcnTargetContentList')) {
        listCalls++
        if (failFirst) {
          failFirst = false
          return {
            ok: false,
            status: 503,
            headers: { get: () => 'application/json' },
            arrayBuffer: async () => new ArrayBuffer(0),
          }
        }
        const body = JSON.stringify({
          status: 1,
          data: {
            result: [
              {
                iDocID: '1228742056498266157',
                sTitle: '2026年12月10日 不停机更新公告',
                sIdxTime: '2026-12-10 16:26:44',
                sRedirectURL: '',
              },
            ],
          },
        })
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          arrayBuffer: async () => Buffer.from(body, 'utf8'),
        }
      }
      const docBody = JSON.stringify({
        status: 1,
        data: {
          result: {
            sTitle: '2026年12月10日 不停机更新公告',
            sContent:
              '<p>团队已进行《云顶之弈》的平衡性调整。</p><p><strong>羁绊</strong></p><p>弈子技能调整。</p>',
          },
        },
      })
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        arrayBuffer: async () => Buffer.from(docBody, 'utf8'),
      }
    }

    const store = new PatchNotesStore(dir, fetcher)
    const errRes = await store.list(false)
    assert.equal(errRes.state, 'error')

    const okRes = await store.list(false)
    assert.equal(okRes.state, 'ready')
    assert.equal(okRes.cached, false)
    assert.equal(listCalls, 2)

    const cachedRes = await store.list(false)
    assert.equal(cachedRes.state, 'ready')
    assert.equal(cachedRes.cached, true)
    assert.equal(listCalls, 2)

    assert.equal(isTftArticleBody('进行《云顶之弈》羁绊与弈子调整'), true)
    assert.equal(isTftArticleBody('召唤师峡谷英雄调整与装备调整'), false)

    const artRes = await store.article('1228742056498266157', false)
    assert.equal(artRes.state, 'filtered')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('AiConfigStore encrypts keys via safeStorage, never leaks plaintext, preserves/clears keys, and validates URLs', () => {
  const dir = makeTempDir('riftlens-ai-cfg-')
  const file = join(dir, 'ai-profiles.json')
  try {
    // URL validation
    assert.equal(validateBaseUrl('https://api.openai.com/v1/').ok, true)
    assert.equal(validateBaseUrl('http://localhost:11434/v1').ok, true)
    assert.equal(validateBaseUrl('http://127.0.0.1:11434/v1').ok, true)
    assert.equal(validateBaseUrl('http://[::1]:11434/v1').ok, true)
    assert.equal(validateBaseUrl('http://api.openai.com/v1').ok, false)
    assert.equal(validateBaseUrl('file:///etc/passwd').ok, false)
    assert.equal(validateBaseUrl('https://user:pass@api.openai.com/v1').ok, false)

    // Header sanitization
    const headers = sanitizeCustomHeaders({
      'HTTP-Referer': 'https://riftlens.app\r\nEvil: 1',
      Host: 'evil.com',
      'Content-Length': '999',
      'X-Title': 'RiftLens',
    })
    assert.deepEqual(headers, {
      'HTTP-Referer': 'https://riftlens.app Evil: 1',
      'X-Title': 'RiftLens',
    })

    // Refuse plaintext persistence when encryption unavailable
    const unavailableStore = new AiConfigStore(file, makeFakeCipher(false))
    assert.throws(
      () =>
        unavailableStore.saveProfile({
          name: 'DeepSeek',
          preset: 'deepseek',
          protocol: 'openai_chat',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          apiKey: 'sk-secret-1234567890',
        }),
      /safeStorage/,
    )

    // Normal encrypted save
    const store = new AiConfigStore(file, makeFakeCipher(true))
    const saved = store.saveProfile({
      name: 'DeepSeek',
      preset: 'deepseek',
      protocol: 'openai_chat',
      baseUrl: 'https://api.deepseek.com/v1/',
      model: 'deepseek-chat',
      apiKey: 'sk-secret-1234567890',
    })
    const pub = saved.state.profiles[0]
    assert.equal(pub.hasKey, true)
    assert.equal(pub.keySuffix, '7890')
    assert.equal(pub.baseUrl, 'https://api.deepseek.com/v1')
    assert.equal(JSON.stringify(saved.state).includes('sk-secret-1234567890'), false)

    // On-disk file must not contain plaintext API key
    const rawDisk = readFileSync(file, 'utf8')
    assert.equal(rawDisk.includes('sk-secret-1234567890'), false)
    assert.equal(store.resolveSecretProfile(saved.savedId).apiKey, 'sk-secret-1234567890')

    // Editing without apiKey preserves existing encrypted key
    store.saveProfile({
      id: saved.savedId,
      name: 'DeepSeek V3',
      preset: 'deepseek',
      protocol: 'openai_chat',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
    })
    assert.equal(store.resolveSecretProfile(saved.savedId).apiKey, 'sk-secret-1234567890')
    assert.equal(store.getPublicState().profiles[0].keySuffix, '7890')

    // Explicit clearKey removes encrypted key
    store.saveProfile({
      id: saved.savedId,
      name: 'DeepSeek V3',
      preset: 'deepseek',
      protocol: 'openai_chat',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
      clearKey: true,
    })
    assert.equal(store.resolveSecretProfile(saved.savedId).apiKey, '')
    assert.equal(store.getPublicState().profiles[0].hasKey, false)
    assert.equal(store.getPublicState().profiles[0].keySuffix, '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('All 4 AI protocol adapters build requests, parse responses, and cache interpretations by key', async () => {
  const prompt = { system: 'sys', user: 'usr' }

  // 1. openai_chat
  const chatReq = buildProviderRequest(
    {
      protocol: 'openai_chat',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-chat-secret',
      customHeaders: { 'X-Custom': '1' },
    },
    prompt,
  )
  assert.equal(chatReq.url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(chatReq.headers.Authorization, 'Bearer sk-chat-secret')
  assert.equal(chatReq.headers['X-Custom'], '1')
  assert.equal(
    parseProviderResponse('openai_chat', {
      choices: [{ message: { content: 'chat-ok' } }],
    }),
    'chat-ok',
  )

  // 2. openai_responses
  const respReq = buildProviderRequest(
    {
      protocol: 'openai_responses',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1',
      apiKey: 'sk-resp-secret',
      customHeaders: {},
    },
    prompt,
  )
  assert.equal(respReq.url, 'https://api.openai.com/v1/responses')
  assert.equal(
    parseProviderResponse('openai_responses', { output_text: 'resp-ok' }),
    'resp-ok',
  )
  assert.equal(
    parseProviderResponse('openai_responses', {
      output: [{ content: [{ type: 'output_text', text: 'resp-nested' }] }],
    }),
    'resp-nested',
  )

  // 3. anthropic
  const anthReq = buildProviderRequest(
    {
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-3-7-sonnet-latest',
      apiKey: 'sk-ant-secret',
      customHeaders: {},
    },
    prompt,
  )
  assert.equal(anthReq.url, 'https://api.anthropic.com/v1/messages')
  assert.equal(anthReq.headers['x-api-key'], 'sk-ant-secret')
  assert.equal(anthReq.headers['anthropic-version'], '2023-06-01')
  assert.equal(
    parseProviderResponse('anthropic', {
      content: [{ type: 'text', text: 'anth-ok' }],
    }),
    'anth-ok',
  )

  // 4. gemini_native
  const gemReq = buildProviderRequest(
    {
      protocol: 'gemini_native',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-gem-secret',
      customHeaders: {},
    },
    prompt,
  )
  assert.equal(
    gemReq.url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  )
  assert.equal(gemReq.headers['x-goog-api-key'], 'AIza-gem-secret')
  assert.equal(gemReq.url.includes('AIza-gem-secret'), false)
  assert.equal(
    parseProviderResponse('gemini_native', {
      candidates: [{ content: { parts: [{ text: 'gem-ok' }] } }],
    }),
    'gem-ok',
  )

  // Cache keying & forceRefresh
  const k1 = interpretationCacheKey({
    articleId: '1',
    profileId: 'p1',
    model: 'm1',
    promptVersion: PATCH_AI_PROMPT_VERSION,
  })
  const k2 = interpretationCacheKey({
    articleId: '1',
    profileId: 'p1',
    model: 'm2',
    promptVersion: PATCH_AI_PROMPT_VERSION,
  })
  assert.notEqual(k1, k2)

  const dir = makeTempDir('riftlens-ai-cache-')
  try {
    let calls = 0
    const service = new PatchAiService(dir, async () => {
      calls++
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: '## 版本核心改动速览\n- 薇恩加强 #' + calls } }],
          }),
      }
    })
    const article = {
      id: '5992640048234350535',
      title: '26.24版本更新公告',
      version: '26.24',
      publishedAt: '2026-12-09',
      kind: 'patch',
      sourceUrl: 'https://lol.qq.com/gicp/news/410/37104441.html',
      text: '## 英雄调整\n薇恩加强',
      sections: [{ heading: '英雄调整', level: 2, lines: ['薇恩加强'] }],
      fetchedAt: new Date().toISOString(),
    }
    const profile = {
      id: 'prof-1',
      name: 'OpenAI',
      preset: 'openai',
      protocol: 'openai_chat',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      customHeaders: {},
      apiKey: 'sk-live-secret-9999',
    }
    const r1 = await service.interpret(article, profile)
    assert.equal(r1.state, 'ready')
    assert.equal(r1.result.cached, false)
    assert.equal(calls, 1)

    const r2 = await service.interpret(article, profile)
    assert.equal(r2.state, 'ready')
    assert.equal(r2.result.cached, true)
    assert.equal(calls, 1)

    const r3 = await service.interpret(article, profile, { forceRefresh: true })
    assert.equal(r3.state, 'ready')
    assert.equal(r3.result.cached, false)
    assert.equal(calls, 2)

    // Connection test redacts secret on error
    const connErr = await testAiProviderConnection(profile, async () => ({
      ok: false,
      status: 401,
      text: async () => 'Invalid key: sk-live-secret-9999',
    }))
    assert.equal(connErr.ok, false)
    assert.equal(connErr.message.includes('sk-live-secret-9999'), false)
    assert.match(connErr.message, /\[REDACTED\]/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
