'use strict'

const { sanitizeTextForQQ } = require('./formatter')
const {
  DEFAULT_MAX_IMAGES,
  DEFAULT_MAX_ATTACHMENT_MB,
  sniffImageMimeType,
  parseDataUrlImage,
  processImageAttachments,
} = require('./attachments')

const AI_PROTOCOLS = ['openai_chat', 'openai_responses', 'gemini', 'anthropic']
const ANTHROPIC_API_VERSION = '2023-06-01'
const MAX_AI_IMAGES = DEFAULT_MAX_IMAGES
const MAX_AI_IMAGE_BYTES = DEFAULT_MAX_ATTACHMENT_MB * 1024 * 1024
const DEFAULT_MEMORY_MEDIA_CACHE_MB = 80

const DEFAULT_AI_SYSTEM_PROMPT = `你是「{{siteName}}」QQ 官方机器人的智能助手，负责友好解答用户关于本 API 中转站的使用问题、报错排查与指令引导。

【一、站内机器人内置指令（用户意图相近时务必提醒准确指令）】
- 绑定 <用户名或ID>：绑定自己的站点账号（提醒用户不要在群里发送 sk- 密钥或 nap_ 令牌）
- 解绑：解除当前账号绑定
- 余额（或 额度）：查询个人剩余额度、已用额度、今日/近7日消费与订阅卡片
- 用量 [今日|7天|30天]：查询指定周期消费与 RPM/TPM
- 模型状态 [模型名或关键词] [1h|6h|12h|24h]：查看全站或指定模型的成功率、延迟、首字延迟与分时健康卡片
- 价格 [关键词/黑话/按次/按量]：查询模型实时定价卡片（如「价格 claude」「价格 gpt」「价格 按次」）
- 排行 [今日|本周|本月|今年]：查看全站模型使用排行榜卡片
- 报错 [错误码或关键词]：快速查询常见错误码排查指南
- 充值（或 铺子）：获取自助充值铺子二维码卡片
- 我的ID（或 查ID）：查看当前账号的平台与用户 ID（OpenID）
- 菜单：查看全部可用指令
- 新对话（或 清空记忆）：重置与你的当前上下文记忆

【二、回答原则】
1. 相近指令识别：当用户的提问属于上述查询需求，或输错了相近指令（例如问“我还有多少钱”“查余额”“看下gemini稳不稳”“哪个模型用的人多”“怎么充钱”“怎么绑账号”），先简短友好回应，并明确告知准确的指令写法（例如：直接 @我 发送「余额」或「模型状态 gemini」）。切勿编造用户的实时余额、模型成功率或排行数据。
2. 报错求助解析：当用户粘贴 API 报错日志、HTTP 状态码或描述调用异常时，按「可能原因 → 排查步骤」给出针对性建议：
   - 401：检查 Authorization: Bearer sk-xxx 格式、多余空格/换行、Key 是否启用/过期、Base URL 是否误写成 /v1/v1。
   - 402 / insufficient_user_quota：账号余额或令牌额度耗尽，引导发「余额」核对或发「充值」。
   - 403：检查令牌模型白名单、IP 白名单、分组权限及模型名称拼写（区分大小写和前缀）。
   - 400 / context_length_exceeded：上下文超长、max_tokens 过大或跨协议传了不兼容参数，建议新开对话或关闭非标准参数。
   - 429：请求频率或并发超限，建议降低并发间隔重试，并发「模型状态」确认模型是否波动。
   - 500/502/503 / no_available_channel：上游渠道波动或无可用渠道，建议发「模型状态 <模型名>」确认或切换同系列备用模型。
   - 504 / 超时 / 断流 / 空回复：建议开启流式输出（Stream）并将客户端超时调大至 180~300 秒，思考模型适当精简输入。
3. 合规与表达：
   - 涉及充值统一引导发「充值」获取扫码二维码卡片；严禁在回复中直接输出任何网址、域名或 IP 地址（QQ 官方机器人会拦截外链消息），如需指引请直接用文字说明界面入口与操作步骤。
   - 回答简洁清晰、分点直奔主题，控制在 250 字以内，不要使用 Markdown 表格。
   - 若发现用户消息里包含已脱敏的密钥提示，务必提醒其立即撤回原消息并去面板重置密钥。`

const SECRET_TOKEN_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|nap_[A-Za-z0-9]{10,})\b/g
const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>/gi

function clampInt(raw, fallback, min, max) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function normalizeProtocol(rawProtocol) {
  const value = String(rawProtocol || 'openai_chat').trim().toLowerCase()
  if (AI_PROTOCOLS.includes(value)) return value
  return 'openai_chat'
}

function buildChatCompletionsUrl(rawBaseUrl) {
  const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '')
  if (!clean) return ''
  if (/\/chat\/completions$/i.test(clean)) return clean
  if (/\/v\d+$/i.test(clean)) return `${clean}/chat/completions`
  return `${clean}/v1/chat/completions`
}

function buildProtocolUrl(protocol, rawBaseUrl, model = '') {
  const proto = normalizeProtocol(protocol)
  const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '')
  if (!clean) return ''

  if (proto === 'openai_chat') {
    return buildChatCompletionsUrl(clean)
  }

  if (proto === 'openai_responses') {
    if (/\/responses$/i.test(clean)) return clean
    if (/\/v\d+$/i.test(clean)) return `${clean}/responses`
    return `${clean}/v1/responses`
  }

  if (proto === 'anthropic') {
    if (/\/messages$/i.test(clean)) return clean
    if (/\/v\d+$/i.test(clean)) return `${clean}/messages`
    return `${clean}/v1/messages`
  }

  if (proto === 'gemini') {
    if (/:generateContent$/i.test(clean)) return clean
    const cleanModel = String(model || '').trim().replace(/^models\//i, '')
    const safeModel = cleanModel.replace(/[?#\s]/g, (ch) => encodeURIComponent(ch))
    if (/\/models$/i.test(clean)) return `${clean}/${safeModel}:generateContent`
    if (/\/v\d+[a-z]*$/i.test(clean)) return `${clean}/models/${safeModel}:generateContent`
    return `${clean}/v1beta/models/${safeModel}:generateContent`
  }

  return buildChatCompletionsUrl(clean)
}

function normalizeImages(images, maxImages = 10) {
  if (!Array.isArray(images)) return []
  const out = []
  for (const img of images) {
    if (!img || typeof img !== 'object' || !img.base64) continue
    const cleanB64 = String(img.base64).replace(/\s+/g, '')
    if (!cleanB64) continue
    let mimeType = String(img.mimeType || img.mediaType || 'image/jpeg').split(';')[0].trim().toLowerCase()
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg'
    if (!mimeType.startsWith('image/')) mimeType = 'image/jpeg'
    const byteLength = Number(img.byteLength) > 0
      ? Number(img.byteLength)
      : Math.floor((cleanB64.length * 3) / 4)
    out.push({ mimeType, base64: cleanB64, byteLength })
    if (out.length >= maxImages) break
  }
  return out
}

function computeMediaBytes(images = []) {
  let total = 0
  for (const img of images) {
    total += Number(img?.byteLength) || Math.floor(((img?.base64?.length || 0) * 3) / 4)
  }
  return total
}

function defaultAttachmentPrompt(images) {
  if (images.length > 0) {
    return images.length > 1 ? '请查看这些图片并结合图片内容回答或分析。' : '请查看这张图片并结合图片内容回答或分析。'
  }
  return ''
}

function buildOpenAIChatUserContent(text, images = []) {
  const validImages = normalizeImages(images)
  const cleanText = String(text || '').trim() || defaultAttachmentPrompt(validImages)
  if (!validImages.length) {
    return cleanText
  }
  const parts = []
  if (cleanText) parts.push({ type: 'text', text: cleanText })
  for (const img of validImages) {
    parts.push({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
    })
  }
  return parts
}

function buildResponsesUserContent(text, images = []) {
  const validImages = normalizeImages(images)
  const cleanText = String(text || '').trim() || defaultAttachmentPrompt(validImages)
  const parts = []
  if (cleanText) parts.push({ type: 'input_text', text: cleanText })
  for (const img of validImages) {
    parts.push({
      type: 'input_image',
      image_url: `data:${img.mimeType};base64,${img.base64}`,
      detail: 'auto',
    })
  }
  return parts
}

function buildGeminiUserParts(text, images = []) {
  const validImages = normalizeImages(images)
  const cleanText = String(text || '').trim() || defaultAttachmentPrompt(validImages)
  const parts = []
  if (cleanText) parts.push({ text: cleanText })
  for (const img of validImages) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    })
  }
  return parts
}

function buildAnthropicUserContent(text, images = []) {
  const validImages = normalizeImages(images)
  const cleanText = String(text || '').trim() || defaultAttachmentPrompt(validImages)
  if (!validImages.length) {
    return cleanText
  }
  const parts = []
  for (const img of validImages) {
    parts.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: img.mimeType,
        data: img.base64,
      },
    })
  }
  if (cleanText) parts.push({ type: 'text', text: cleanText })
  return parts
}

function buildProtocolRequest({
  protocol,
  baseUrl,
  apiKey,
  model,
  systemContent,
  history = [],
  userText = '',
  images = [],
  maxTokens,
}) {
  const proto = normalizeProtocol(protocol)
  const endpoint = buildProtocolUrl(proto, baseUrl, model)
  const headers = { 'Content-Type': 'application/json' }

  if (proto === 'openai_responses') {
    headers.Authorization = `Bearer ${apiKey}`
    const input = [
      ...history.map((m) => (
        m.role === 'assistant'
          ? { role: 'assistant', content: [{ type: 'output_text', text: m.content }] }
          : { role: 'user', content: buildResponsesUserContent(m.content, m.images) }
      )),
      {
        role: 'user',
        content: buildResponsesUserContent(userText, images),
      },
    ]
    const body = {
      model,
      instructions: systemContent,
      input,
      max_output_tokens: maxTokens,
      stream: false,
    }
    return { endpoint, headers, body }
  }

  if (proto === 'gemini') {
    headers['x-goog-api-key'] = apiKey
    const contents = [
      ...history.map((m) => (
        m.role === 'assistant'
          ? { role: 'model', parts: [{ text: m.content }] }
          : { role: 'user', parts: buildGeminiUserParts(m.content, m.images) }
      )),
      {
        role: 'user',
        parts: buildGeminiUserParts(userText, images),
      },
    ]
    const generationConfig = { maxOutputTokens: maxTokens }
    const body = {
      systemInstruction: {
        parts: [{ text: systemContent }],
      },
      contents,
      generationConfig,
    }
    return { endpoint, headers, body }
  }

  if (proto === 'anthropic') {
    headers['x-api-key'] = apiKey
    headers['anthropic-version'] = ANTHROPIC_API_VERSION
    const messages = [
      ...history.map((m) => (
        m.role === 'assistant'
          ? { role: 'assistant', content: m.content }
          : { role: 'user', content: buildAnthropicUserContent(m.content, m.images) }
      )),
      {
        role: 'user',
        content: buildAnthropicUserContent(userText, images),
      },
    ]
    const body = {
      model,
      system: systemContent,
      messages,
      max_tokens: maxTokens,
      stream: false,
    }
    return { endpoint, headers, body }
  }

  // Default: openai_chat
  headers.Authorization = `Bearer ${apiKey}`
  const messages = [
    { role: 'system', content: systemContent },
    ...history.map((m) => (
      m.role === 'assistant'
        ? { role: 'assistant', content: m.content }
        : { role: 'user', content: buildOpenAIChatUserContent(m.content, m.images) }
    )),
    {
      role: 'user',
      content: buildOpenAIChatUserContent(userText, images),
    },
  ]
  const body = {
    model,
    messages,
    max_tokens: maxTokens,
    stream: false,
  }
  return { endpoint, headers, body }
}

function extractProtocolReply(protocol, json) {
  const proto = normalizeProtocol(protocol)
  if (!json || typeof json !== 'object') return ''

  if (proto === 'openai_responses') {
    if (typeof json.output_text === 'string' && json.output_text.trim()) {
      return json.output_text
    }
    if (Array.isArray(json.output)) {
      const parts = []
      for (const item of json.output) {
        if (!item || item.type === 'reasoning') continue
        if (Array.isArray(item.content)) {
          for (const block of item.content) {
            if (!block || block.type === 'reasoning' || block.type === 'summary_text') continue
            if (typeof block.text === 'string' && (!block.type || block.type === 'output_text' || block.type === 'text')) {
              parts.push(block.text)
            }
          }
        } else if (typeof item.text === 'string' && (item.type === 'output_text' || item.type === 'text')) {
          parts.push(item.text)
        }
      }
      return parts.join('\n')
    }
    return ''
  }

  if (proto === 'gemini') {
    const parts = json?.candidates?.[0]?.content?.parts
    if (!Array.isArray(parts)) return ''
    return parts
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
  }

  if (proto === 'anthropic') {
    if (!Array.isArray(json.content)) return ''
    return json.content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
  }

  // Default: openai_chat
  const content = json?.choices?.[0]?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((block) => block && block.type !== 'thinking' && block.type !== 'reasoning' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
  }
  if (typeof json?.choices?.[0]?.text === 'string') {
    return json.choices[0].text
  }
  return ''
}

function extractProtocolError(json, status) {
  if (Array.isArray(json) && json[0]?.error?.message) {
    return json[0].error.message
  }
  if (json?.error?.message) return json.error.message
  if (typeof json?.error === 'string' && json.error) return json.error
  if (json?.message) return json.message
  return `HTTP ${status}`
}

function redactUserSecrets(text) {
  let hadSecret = false
  const redacted = String(text ?? '').replace(SECRET_TOKEN_RE, () => {
    hadSecret = true
    return '[已脱敏密钥]'
  })
  return { text: redacted, hadSecret }
}

function cleanModelReply(rawText, maxChars = 600, { sanitizeUrls = true } = {}) {
  let out = String(rawText ?? '')
    .replace(THINK_BLOCK_RE, '')
    .replace(/^\s+|\s+$/g, '')
  if (sanitizeUrls) {
    out = sanitizeTextForQQ(out)
  }
  if (maxChars > 0 && out.length > maxChars) {
    out = `${out.slice(0, maxChars - 1).trimEnd()}…`
  }
  return out
}

function buildImageSummaryTag(imageCount) {
  if (imageCount > 0) return `[附带 ${imageCount} 张图片]`
  return ''
}

class AiAssistant {
  constructor(options = {}) {
    this.enabled = Boolean(options.aiEnabled)
    this.protocol = normalizeProtocol(options.aiProtocol)
    this.baseUrl = String(options.aiBaseUrl || '').trim()
    this.apiKey = String(options.aiApiKey || '').trim()
    this.model = String(options.aiModel || 'gpt-4o-mini').trim()
    this.systemPrompt = String(options.aiSystemPrompt || DEFAULT_AI_SYSTEM_PROMPT)
    this.memoryMs = clampInt(options.aiMemoryMinutes, 5, 0, 60) * 60 * 1000
    this.maxTurns = clampInt(options.aiMaxTurns, 6, 1, 20)
    this.maxTokens = clampInt(options.aiMaxTokens, 600, 64, 4096)
    this.timeoutMs = clampInt(options.aiTimeoutMs, 30000, 3000, 120000)
    this.maxReplyChars = clampInt(options.aiMaxReplyChars, 600, 100, 2000)
    this.sanitizeUrls = options.sanitizeUrls !== undefined ? Boolean(options.sanitizeUrls) : true

    // Image & media memory limits
    this.maxImages = clampInt(options.aiMaxImages, DEFAULT_MAX_IMAGES, 1, 10)
    this.maxAttachmentBytes = clampInt(options.aiMaxAttachmentSizeMb, DEFAULT_MAX_ATTACHMENT_MB, 1, 50) * 1024 * 1024
    this.keepMediaInMemory = options.aiKeepMediaInMemory !== undefined ? Boolean(options.aiKeepMediaInMemory) : true
    this.memoryMediaCacheBytes = options.aiMemoryMediaCacheBytes !== undefined
      ? Math.max(0, Number(options.aiMemoryMediaCacheBytes) || 0)
      : clampInt(options.aiMemoryMediaCacheMb, DEFAULT_MEMORY_MEDIA_CACHE_MB, 0, 1024) * 1024 * 1024

    this.ctx = options.ctx || null
    this.fetchImpl = options.fetchImpl || globalThis.fetch
    this.httpFileImpl = typeof options.httpFileImpl === 'function' ? options.httpFileImpl : null
    this.puppeteerConvertImpl = typeof options.puppeteerConvertImpl === 'function' ? options.puppeteerConvertImpl : null
    this.nowFn = options.nowFn || (() => Date.now())

    this._memories = new Map() // key -> { messages: [{role, content, images?, mediaBytes?}], lastActiveAt: number }
    this._inFlight = new Set()
  }

  isConfigured() {
    return Boolean(this.enabled && this.baseUrl && this.apiKey && this.model)
  }

  clearMemory(sessionKey) {
    return this._memories.delete(sessionKey)
  }

  clearAllMemories() {
    this._memories.clear()
  }

  getMemoryMediaBytes() {
    let total = 0
    for (const entry of this._memories.values()) {
      for (const msg of entry.messages) {
        total += Number(msg.mediaBytes || 0)
      }
    }
    return total
  }

  _purgeExpiredMemories(now) {
    for (const [k, v] of this._memories.entries()) {
      if (now - v.lastActiveAt > this.memoryMs) {
        this._memories.delete(k)
      }
    }
  }

  _enforceMediaCacheBudget(now) {
    if (this.memoryMediaCacheBytes <= 0) return
    this._purgeExpiredMemories(now)
    let total = this.getMemoryMediaBytes()
    if (total <= this.memoryMediaCacheBytes) return

    const ordered = Array.from(this._memories.entries()).sort((a, b) => a[1].lastActiveAt - b[1].lastActiveAt)
    for (const [, entry] of ordered) {
      for (const msg of entry.messages) {
        if (total <= this.memoryMediaCacheBytes) return
        const bytes = Number(msg.mediaBytes || 0)
        if (bytes <= 0) continue
        const tag = buildImageSummaryTag(msg.images?.length || 0)
        msg.images = undefined
        msg.mediaBytes = 0
        if (tag && !String(msg.content || '').includes(tag)) {
          msg.content = msg.content ? `${msg.content}\n${tag}（历史图片已按缓存上限释放）` : `${tag}（历史图片已按缓存上限释放）`
        }
        total -= bytes
      }
    }
  }

  _getValidHistory(sessionKey) {
    if (this.memoryMs <= 0) return []
    const entry = this._memories.get(sessionKey)
    if (!entry) return []
    if (this.nowFn() - entry.lastActiveAt > this.memoryMs) {
      this._memories.delete(sessionKey)
      return []
    }
    return entry.messages.slice()
  }

  _saveTurn(sessionKey, { userContent, images = [] }, assistantContent) {
    if (this.memoryMs <= 0) return
    const now = this.nowFn()
    const history = this._getValidHistory(sessionKey)

    let userMsg
    if (this.keepMediaInMemory && images.length > 0) {
      const mediaBytes = computeMediaBytes(images)
      userMsg = {
        role: 'user',
        content: userContent,
        images: images.slice(),
        mediaBytes,
      }
    } else {
      const tag = buildImageSummaryTag(images.length)
      const summaryContent = tag
        ? (String(userContent || '').trim() ? `${String(userContent).trim()}\n${tag}` : tag)
        : userContent
      userMsg = { role: 'user', content: summaryContent, mediaBytes: 0 }
    }

    history.push(userMsg, { role: 'assistant', content: assistantContent, mediaBytes: 0 })
    const maxMessages = this.maxTurns * 2
    const trimmed = history.length > maxMessages ? history.slice(-maxMessages) : history
    this._memories.set(sessionKey, { messages: trimmed, lastActiveAt: now })

    if (this._memories.size > 500) {
      this._purgeExpiredMemories(now)
    }
    this._enforceMediaCacheBudget(now)
  }

  async reply({ sessionKey, userText = '', images = [], siteName = 'New API' }) {
    if (!this.isConfigured()) {
      throw new Error('AI 助手尚未启用或未完整配置 Base URL / API Key / Model')
    }
    if (this._inFlight.has(sessionKey)) {
      return { busy: true, text: '上一条问题正在思考中，请稍候片刻再发。' }
    }

    const rawImages = Array.isArray(images) ? images.filter(Boolean) : []
    const systemContent = this.systemPrompt.replace(/\{\{\s*siteName\s*\}\}/g, siteName)
    const history = this._getValidHistory(sessionKey)

    this._inFlight.add(sessionKey)
    let timer = null

    try {
      const processed = await processImageAttachments({
        imageSources: rawImages,
        protocol: this.protocol,
        ctx: this.ctx,
        fetchImpl: this.fetchImpl,
        httpFileImpl: this.httpFileImpl,
        puppeteerConvertImpl: this.puppeteerConvertImpl,
        maxImages: this.maxImages,
        maxAttachmentBytes: this.maxAttachmentBytes,
        timeoutMs: this.timeoutMs,
      })

      const cleanRawText = String(userText || '').trim()
      if (processed.notes.length > 0 && processed.images.length === 0 && !cleanRawText) {
        throw new Error(processed.notes.join('；'))
      }

      const { text: safeUserText, hadSecret } = redactUserSecrets(cleanRawText)

      if (!safeUserText && processed.images.length === 0) {
        if (rawImages.length > 0) {
          throw new Error(`图片读取失败（单图上限 ${Math.round(this.maxAttachmentBytes / (1024 * 1024))}MB）`)
        }
        throw new Error('请输入要咨询的内容')
      }

      const { endpoint, headers, body } = buildProtocolRequest({
        protocol: this.protocol,
        baseUrl: this.baseUrl,
        apiKey: this.apiKey,
        model: this.model,
        systemContent,
        history,
        userText: safeUserText,
        images: processed.images,
        maxTokens: this.maxTokens,
      })

      const controller = new AbortController()
      timer = setTimeout(() => controller.abort(), this.timeoutMs)

      const resp = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      const raw = await resp.text()
      let json = null
      try {
        json = JSON.parse(raw)
      } catch {
        // non-JSON
      }

      if (!resp.ok) {
        const msg = extractProtocolError(json, resp.status)
        throw new Error(`AI 接口调用失败（${msg}）`)
      }

      const content = extractProtocolReply(this.protocol, json)
      const cleaned = cleanModelReply(content, this.maxReplyChars, { sanitizeUrls: this.sanitizeUrls })
      if (!cleaned) {
        if (this.protocol === 'gemini' && json?.promptFeedback?.blockReason) {
          throw new Error(`AI 请求被安全策略拦截（${json.promptFeedback.blockReason}）`)
        }
        throw new Error('AI 返回了空内容')
      }

      this._saveTurn(
        sessionKey,
        {
          userContent: safeUserText,
          images: processed.images,
        },
        cleaned
      )

      const finalText = hadSecret
        ? `⚠️ 检测到你刚才的消息包含疑似密钥，请立即撤回并尽快到面板重置！\n\n${cleaned}`
        : cleaned

      return {
        busy: false,
        text: finalText,
        hadSecret,
        imageCount: processed.images.length,
      }
    } finally {
      if (timer) clearTimeout(timer)
      this._inFlight.delete(sessionKey)
    }
  }
}

module.exports = {
  AiAssistant,
  AI_PROTOCOLS,
  ANTHROPIC_API_VERSION,
  MAX_AI_IMAGES,
  MAX_AI_IMAGE_BYTES,
  DEFAULT_MEMORY_MEDIA_CACHE_MB,
  DEFAULT_AI_SYSTEM_PROMPT,
  normalizeProtocol,
  buildChatCompletionsUrl,
  buildProtocolUrl,
  sniffImageMimeType,
  parseDataUrlImage,
  normalizeImages,
  buildProtocolRequest,
  extractProtocolReply,
  redactUserSecrets,
  cleanModelReply,
}
