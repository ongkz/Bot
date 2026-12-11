'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const UTIF = require('utif')

const { searchErrorGuides } = require('../src/guides')
const {
  MAX_QQ_MUTE_MS,
  DEFAULT_FORBIDDEN_KEYWORDS,
  DEFAULT_WHITELIST_WORDS,
  matchForbiddenKeyword,
  parseDurationMs,
  formatDurationZh,
  extractModerationTarget,
  isQqGroupAdminOrOwner,
  formatModerationError,
} = require('../src/moderation')
const {
  detectBufferFormat,
  convertTiffBufferToPng,
  normalizeMediaUrl,
  resolveDirectMediaSource,
  processImageAttachments,
} = require('../src/attachments')
const {
  formatQuota,
  formatTokens,
  formatMs,
  getStatusLevel,
  sanitizeTextForQQ,
  truncateReplyText,
  formatBalanceText,
  formatPricingText,
} = require('../src/formatter')
const {
  parseBillingExpr,
  resolveModelPricing,
  parsePricingQuery,
} = require('../src/pricing')
const { NewApiClient } = require('../src/client')
const { DEFAULT_MODEL_ALIASES, filterAndRankModels } = require('../src/model-matcher')
const {
  AiAssistant,
  ANTHROPIC_API_VERSION,
  DEFAULT_AI_SYSTEM_PROMPT,
  buildChatCompletionsUrl,
  buildProtocolUrl,
  buildProtocolRequest,
  sniffImageMimeType,
  parseDataUrlImage,
  redactUserSecrets,
  cleanModelReply,
} = require('../src/ai')
const {
  buildModelStatusHtml,
  buildRankingsHtml,
  buildBalanceHtml,
  buildShopHtml,
  buildPricingHtml,
  generateShopQrDataUrl,
  resolveCardTheme,
} = require('../src/renderer')
const { CARD_THEME_LIST } = require('../src/card-themes')

function makeJsonResponse(body, status = 200, headersObj = {}) {
  const hdrs = new Headers(headersObj)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: hdrs,
    async text() { return JSON.stringify(body) },
    async json() { return body },
  }
}

test('moderation module handles keyword filtering, whitelist, duration parsing, target extraction, and QQ error formatting', () => {
  for (const kw of DEFAULT_FORBIDDEN_KEYWORDS) {
    assert.equal(matchForbiddenKeyword(`测试一下 ${kw} 内容`).matched, true, `expected ${kw} to match`)
  }
  assert.equal(matchForbiddenKeyword('有没有好用的 梯.子 推荐').matched, true)
  assert.equal(matchForbiddenKeyword('别在这里撸 管').matched, true)
  assert.equal(matchForbiddenKeyword('鸡\u200b巴').matched, true)
  for (const safe of ['模型名称映射怎么配', '卫星发射成功', '辐射范围很大', '不要发牢骚了', '端口映射失败']) {
    assert.equal(matchForbiddenKeyword(safe, DEFAULT_FORBIDDEN_KEYWORDS, DEFAULT_WHITELIST_WORDS).matched, false)
  }
  assert.equal(matchForbiddenKeyword('端口映射 射出来了').matched, true)

  // Duration parsing & formatting
  assert.equal(parseDurationMs('', 10), 10 * 60 * 1000)
  assert.equal(parseDurationMs('0', 10), 0)
  assert.equal(parseDurationMs('15', 10), 15 * 60 * 1000)
  assert.equal(parseDurationMs('30s', 10), 30 * 1000)
  assert.equal(parseDurationMs('10m', 10), 10 * 60 * 1000)
  assert.equal(parseDurationMs('2小时', 10), 2 * 3600 * 1000)
  assert.equal(parseDurationMs('1h30m', 10), 90 * 60 * 1000)
  assert.equal(parseDurationMs('60天', 10), MAX_QQ_MUTE_MS)
  assert.equal(parseDurationMs('abc', 10), null)
  assert.equal(formatDurationZh(10 * 60 * 1000), '10 分钟')
  assert.equal(formatDurationZh(90 * 60 * 1000), '1 小时 30 分钟')
  assert.equal(formatDurationZh(24 * 3600 * 1000), '1 天')

  // Target extraction via @mention in elements, XML <at>, raw QQ mentions, raw OpenID, or unresolved @nickname
  assert.deepEqual(
    extractModerationTarget({
      selfId: 'BOT_1',
      elements: [
        { type: 'at', attrs: { id: 'BOT_1' } },
        { type: 'text', attrs: { content: ' 禁言 ' } },
        { type: 'at', attrs: { id: 'MEMBER_A' } },
        { type: 'text', attrs: { content: ' 30m' } },
      ],
    }, '30m'),
    { targetId: 'MEMBER_A', restText: '30m', unresolvedAt: '' }
  )
  assert.deepEqual(
    extractModerationTarget({ selfId: 'BOT_1' }, '<at id="MEMBER_B"/> 2h'),
    { targetId: 'MEMBER_B', restText: '2h', unresolvedAt: '' }
  )
  assert.deepEqual(
    extractModerationTarget({
      selfId: 'BOT_1',
      qq: {
        d: {
          mentions: [
            { is_you: true, id: 'BOT_RAW' },
            { member_openid: 'MEMBER_FROM_MENTION_1', username: '张三' },
          ],
        },
      },
    }, '@张三 10m'),
    { targetId: 'MEMBER_FROM_MENTION_1', restText: '10m', unresolvedAt: '' }
  )
  assert.deepEqual(
    extractModerationTarget({ selfId: 'BOT_1' }, '@未解析用户'),
    { targetId: '', restText: '', unresolvedAt: '@未解析用户' }
  )
  assert.deepEqual(
    extractModerationTarget({ selfId: 'BOT_1' }, 'OPENID_C 1天'),
    { targetId: 'OPENID_C', restText: '1天', unresolvedAt: '' }
  )

  // Group admin/owner role recognition
  assert.equal(isQqGroupAdminOrOwner({ event: { member: { roles: [{ id: 'admin' }] } } }), true)
  assert.equal(isQqGroupAdminOrOwner({ event: { member: { roles: [{ id: 'owner' }] } } }), true)
  assert.equal(isQqGroupAdminOrOwner({ event: { member: { roles: [{ id: 'member' }] } } }), false)
  assert.equal(isQqGroupAdminOrOwner({ qq: { d: { author: { member_role: 'admin' } } } }), true)

  // QQ official error formatting (including 40103011 / 40103012 group kick permissions)
  assert.ok(formatModerationError({ response: { data: { code: 40103012 } } }, '踢出群成员').includes('40103012'))
  assert.ok(formatModerationError({ response: { data: { code: 40103012 } } }, '踢出群成员').includes('群主'))
  assert.ok(formatModerationError({ response: { data: { code: 40103011 } } }, '踢出群成员').includes('40103011'))
  assert.ok(formatModerationError({ response: { data: { code: 11253 } } }, '踢出群成员').includes('11253'))
  assert.ok(formatModerationError({ response: { data: { code: 306004 } } }, '撤回').includes('群管理员'))
  assert.ok(formatModerationError({ response: { data: { code: 306005 } } }, '撤回').includes('2 分钟'))
})

test('error guides search supports plain-text overview, keyword matching, custom overrides, and QQ compliance', () => {
  const overview = searchErrorGuides('')
  assert.ok(overview.text.includes('常见报错速查目录'))
  assert.ok(overview.matched.length >= 7)

  const rateLimit = searchErrorGuides('429')
  assert.equal(rateLimit.matched[0].code, '429')
  assert.ok(rateLimit.text.includes('限流'))

  const quota = searchErrorGuides('余额不足怎么办')
  assert.equal(quota.matched[0].code, '402')

  const auth = searchErrorGuides('401')
  assert.equal(auth.matched[0].code, '401')
  assert.ok(auth.text.includes('Bearer'))

  const perm = searchErrorGuides('403')
  assert.equal(perm.matched[0].code, '403')
  assert.ok(perm.text.includes('白名单'))

  const badReq = searchErrorGuides('context_length_exceeded')
  assert.equal(badReq.matched[0].code, '400')

  const upstream = searchErrorGuides('no_available_channel')
  assert.equal(upstream.matched[0].code, '500/502/503')

  const timeout = searchErrorGuides('504 超时')
  assert.equal(timeout.matched[0].code, '504/超时')

  // Zero forbidden keywords (e.g. 梯子), zero raw URLs, and zero hardcoded domains/emails across built-in guides & default AI prompt
  const hardcodedDomainRe = /\b[a-z0-9-]+\.(?:com|cn|net|org|fun|party|shop|top|xyz|io|ai|dev|me)\b/i
  for (const g of overview.matched) {
    const combined = `${g.title}\n${g.cause}\n${g.solution}`
    assert.equal(matchForbiddenKeyword(combined).matched, false, `forbidden keyword leaked in guide ${g.code}`)
    assert.equal(/https?:\/\//i.test(combined), false, `raw URL leaked in guide ${g.code}`)
    assert.equal(hardcodedDomainRe.test(combined), false, `hardcoded domain leaked in guide ${g.code}`)
  }
  assert.equal(matchForbiddenKeyword(DEFAULT_AI_SYSTEM_PROMPT).matched, false, 'forbidden keyword leaked in DEFAULT_AI_SYSTEM_PROMPT')
  assert.equal(/https?:\/\//i.test(DEFAULT_AI_SYSTEM_PROMPT), false, 'raw URL leaked in DEFAULT_AI_SYSTEM_PROMPT')
  assert.equal(hardcodedDomainRe.test(DEFAULT_AI_SYSTEM_PROMPT), false, 'hardcoded domain leaked in DEFAULT_AI_SYSTEM_PROMPT')

  // Default behavior sanitizes URLs for QQ official bot compliance
  const customDefault = searchErrorGuides('999', [
    { code: '999', aliases: '自定义', title: '999 自定义错误', cause: '测试原因', solution: '请看 https://docs.example.com 或联系群主' },
  ])
  assert.equal(customDefault.matched[0].code, '999')
  assert.equal(customDefault.text.includes('https://docs.example.com'), false)
  assert.ok(customDefault.text.includes('联系群主'))

  // Explicit sanitizeUrls=false preserves links (for whitelisted official bots)
  const customRaw = searchErrorGuides('999', [
    { code: '999', aliases: '自定义', title: '999 自定义错误', cause: '测试原因', solution: '请看 https://docs.example.com 或联系群主' },
  ], { sanitizeUrls: false })
  assert.ok(customRaw.text.includes('https://docs.example.com'))
})

test('formatter handles currencies, token units, status levels, and strict QQ official URL/domain/IP sanitization', () => {
  assert.equal(formatQuota(500000, { quota_per_unit: 500000, quota_display_type: 'USD' }), '$1.00')
  assert.equal(formatQuota(500000, { quota_per_unit: 500000, quota_display_type: 'CNY', usd_exchange_rate: 7.2 }), '¥7.20')
  assert.equal(formatQuota(12345, { quota_display_type: 'TOKENS' }), '12,345 tokens')
  assert.equal(formatTokens(26119248012), '26.12B')
  assert.equal(formatTokens(4408022), '4.41M')
  assert.equal(formatMs(850), '850ms')
  assert.equal(formatMs(1920), '1.92s')
  assert.equal(getStatusLevel(99.5, true), 'green')
  assert.equal(getStatusLevel(90.0, true), 'yellow')
  assert.equal(getStatusLevel(70.0, true), 'red')
  assert.equal(getStatusLevel(100, false), 'empty')

  const sanitized = sanitizeTextForQQ(
    '请看 [使用文档](https://docs.example.com/start) 或 https://shop.example.shop/pay，' +
    '备用域名 bot.example.fun / pay.demo.cloud / www.my-site.customtld，邮箱 alice@example.com，IP 192.168.1.10:3000'
  )
  assert.equal(sanitized.includes('https://'), false)
  assert.equal(sanitized.includes('example.fun'), false)
  assert.equal(sanitized.includes('demo.cloud'), false)
  assert.equal(sanitized.includes('my-site.customtld'), false)
  assert.equal(sanitized.includes('example.com'), false)
  assert.equal(sanitized.includes('192.168.1.10'), false)
  assert.ok(sanitized.includes('使用文档（链接已隐藏）'))
  assert.ok(sanitized.includes('bot·example·fun'))
  assert.ok(sanitized.includes('192·168·1·10:3000'))
  assert.ok(sanitized.includes('，备用域名'), 'Chinese punctuation should not be swallowed by URL regex')

  // Markdown link whose label is itself a URL should not double-tag
  assert.equal(sanitizeTextForQQ('[https://a.com](https://a.com)'), '[链接已隐藏]')

  // Model names, version numbers, currencies, percentages, and numbered lists must remain untouched
  const safeTech = '1. gemini-2.5-pro 与 claude-sonnet-4.5 成功率 99.95%，耗时 1.92s，余额 $12.34 / ¥88.50'
  assert.equal(sanitizeTextForQQ(safeTech), safeTech)

  // formatBalanceText defaults to sanitizing domains for QQ official bot
  const balPayload = {
    statusMeta: { system_name: 'api.example.com', quota_per_unit: 500000, quota_display_type: 'USD' },
    user: { id: 1, username: 'alice@demo.shop', group: 'default', status: 1, quota: 500000, used_quota: 0, request_count: 1 },
  }
  const defaultBal = formatBalanceText(balPayload)
  assert.equal(defaultBal.includes('api.example.com'), false)
  assert.equal(defaultBal.includes('demo.shop'), false)
  assert.ok(formatBalanceText(balPayload, { sanitizeUrls: false }).includes('api.example.com'))

  // truncateReplyText respects maxChars and cuts cleanly on line boundaries when possible
  assert.equal(truncateReplyText('短文本', 100), '短文本')
  const multiLineLong = Array.from({ length: 40 }, (_, i) => `第${i + 1}行模型状态信息 99.5%`).join('\n')
  const cutMulti = truncateReplyText(multiLineLong, 300)
  assert.ok(cutMulti.length <= 300, `expected truncated length <= 300, got ${cutMulti.length}`)
  assert.ok(cutMulti.includes('内容过长已截断'))
  const singleLineLong = 'A'.repeat(500)
  const cutSingle = truncateReplyText(singleLineLong, 300)
  assert.ok(cutSingle.length <= 300)
  assert.ok(cutSingle.includes('内容过长已截断'))
})

test('NewApiClient supports PAT, password login with single-flight & auto refresh, and tools_embed fallback', async () => {
  // 1. PAT mode
  const calls = []
  const patClient = new NewApiClient({
    baseUrl: 'http://new-api:3000',
    authMode: 'pat',
    pat: 'nap_test_secret',
    fetchImpl: async (url, init) => {
      calls.push({ url, headers: init.headers })
      if (url.endsWith('/api/user/7')) {
        return makeJsonResponse({ success: true, data: { id: 7, username: 'alice', quota: 1000000 } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })
  const u = await patClient.findUser('7')
  assert.equal(u.username, 'alice')
  assert.equal(calls[0].headers.Authorization, 'Bearer nap_test_secret')
  assert.equal(calls[0].headers['New-Api-User'], undefined)

  // 2. Password mode: concurrent calls login once + auto refresh on 401
  let loginCount = 0
  let refreshCount = 0
  let userCalls = 0
  const pwClient = new NewApiClient({
    baseUrl: 'https://thirdparty.example.com',
    authMode: 'password',
    adminUsername: 'root',
    adminPassword: 'secret',
    fetchImpl: async (url, init) => {
      if (url.endsWith('/api/user/login')) {
        loginCount++
        return makeJsonResponse(
          {
            success: true,
            data: {
              access_token: 'jwt_v1',
              access_expires_at: Math.floor(Date.now() / 1000) + 900,
              session: { sid: 'sid-1' },
            },
          },
          200,
          { 'set-cookie': 'refresh_token=rt1; Path=/api/user/auth; HttpOnly' }
        )
      }
      if (url.endsWith('/api/user/auth/refresh')) {
        refreshCount++
        assert.equal(init.headers['X-Auth-Session'], 'sid-1')
        return makeJsonResponse(
          {
            success: true,
            data: {
              access_token: 'jwt_v2',
              access_expires_at: Math.floor(Date.now() / 1000) + 900,
              session: { sid: 'sid-1' },
            },
          },
          200,
          { 'set-cookie': 'refresh_token=rt2; Path=/api/user/auth; HttpOnly' }
        )
      }
      if (url.endsWith('/api/user/5')) {
        userCalls++
        if (init.headers.Authorization === 'Bearer jwt_v1' && userCalls === 3) {
          return makeJsonResponse({ success: false, message: 'expired' }, 401)
        }
        return makeJsonResponse({ success: true, data: { id: 5, username: 'bob' } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })

  await Promise.all([pwClient.getUserById(5), pwClient.getUserById(5)])
  assert.equal(loginCount, 1, 'concurrent requests should share one login')

  const refreshedUser = await pwClient.getUserById(5)
  assert.equal(refreshedUser.username, 'bob')
  assert.equal(loginCount, 2, '401 retry forces re-login cleanly')

  pwClient._jwtExpiresAt = Math.floor(Date.now() / 1000) - 10
  await pwClient._ensurePasswordAuth(false)
  assert.equal(refreshCount, 1)

  // 3. Auto fallback to tools_embed when /api/perf-metrics/summary returns 404
  const fbClient = new NewApiClient({
    baseUrl: 'https://old.example.com',
    modelStatusSource: 'auto',
    toolsEmbedUrl: 'http://tools:1145',
    pinnedModels: ['claude-4'],
    hiddenModelKeywords: ['test'],
    fetchImpl: async (url) => {
      if (url.includes('/api/perf-metrics/summary')) {
        return makeJsonResponse({ success: false, message: 'not found' }, 404)
      }
      if (url.includes('/api/embed/model-status/status/all')) {
        return makeJsonResponse({
          success: true,
          data: [
            { model_name: 'gpt-4o', total_requests: 100, success_rate: 99, current_status: 'green', slot_data: [] },
            { model_name: 'internal-test-1', total_requests: 10, success_rate: 50, current_status: 'red', slot_data: [] },
            { model_name: 'claude-4', total_requests: 80, success_rate: 96, current_status: 'green', slot_data: [] },
          ],
        })
      }
      if (url.endsWith('/api/status')) {
        return makeJsonResponse({ success: true, data: { system_name: 'Old Site' } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })

  const statusData = await fbClient.getModelStatus({ window: '24h' })
  assert.equal(statusData.source, 'tools_embed')
  assert.deepEqual(statusData.models.map((m) => m.model_name), ['claude-4', 'gpt-4o'])

  const exactOnly = fbClient._filterAndSortModels([
    { model_name: 'gpt-4o-mini', _origIndex: 0 },
    { model_name: 'gpt-4o', _origIndex: 1 },
  ], 'gpt-4o')
  assert.deepEqual(exactOnly.map((m) => m.model_name), ['gpt-4o'])

  // 4. findUser finds exact username even when total > 100 across multiple sort passes
  const multiPageClient = new NewApiClient({
    baseUrl: 'https://big.example.com',
    authMode: 'pat',
    pat: 'nap_big',
    fetchImpl: async (url) => {
      if (url.includes('sort_by=id&sort_order=asc')) {
        return makeJsonResponse({ success: true, data: { total: 250, items: [{ id: 10, username: 'demo_a' }] } })
      }
      if (url.includes('sort_by=id&sort_order=desc')) {
        return makeJsonResponse({ success: true, data: { total: 250, items: [{ id: 20000, username: 'demo_z' }] } })
      }
      if (url.includes('sort_by=username&sort_order=asc')) {
        return makeJsonResponse({ success: true, data: { total: 250, items: [{ id: 1, username: 'demo' }] } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })
  const foundExact = await multiPageClient.findUser('demo')
  assert.equal(foundExact.id, 1)
  assert.equal(foundExact.username, 'demo')
})

test('renderer builds escaped HTML cards and valid QR data URLs', async () => {
  const qr = await generateShopQrDataUrl('https://shop.example.com')
  assert.ok(qr.startsWith('data:image/png;base64,'))

  const shopHtml = await buildShopHtml({
    siteName: 'Test <script>alert(1)</script>',
    shopName: '铺子',
    shopUrl: 'https://shop.example.com',
    shopNotice: '说明',
  })
  assert.equal(shopHtml.includes('<script>'), false)
  assert.ok(shopHtml.includes('data:image/png;base64,'))

  const statusHtml = buildModelStatusHtml({
    siteName: 'Site',
    windowLabel: '24h',
    summary: { success_rate: 99.5, avg_latency_ms: 1200, avg_tps: 88.2 },
    models: [{ model_name: 'gemini-3', success_rate: 99.1, avg_latency_ms: 1000, avg_tps: 90, slots: [{ success_rate: 100, has_traffic: true }] }],
    totalModelsCount: 1,
    generatedAt: Date.now(),
  })
  assert.ok(statusHtml.includes('gemini-3'))

  const rankHtml = buildRankingsHtml({
    siteName: 'Site',
    periodLabel: '本周',
    models: [{ rank: 1, previous_rank: 2, model_name: 'claude-opus', vendor: 'Anthropic', total_tokens: 5000000, share: 0.5, growth_pct: 20 }],
    vendors: [{ vendor: 'Anthropic', share: 0.5, total_tokens: 5000000 }],
    generatedAt: Date.now(),
  })
  assert.ok(rankHtml.includes('claude-opus'))

  const balHtml = buildBalanceHtml({
    statusMeta: { system_name: 'Site', quota_per_unit: 500000, quota_display_type: 'USD' },
    user: { id: 1, username: 'alice', group: 'vip', status: 1, quota: 2500000, used_quota: 500000, request_count: 42 },
    todayUsage: { quota: 100000, rpm: 1, tpm: 500 },
    weekUsage: { quota: 500000 },
    subscriptions: [],
  })
  assert.ok(balHtml.includes('$5.00'))
})

test('AiAssistant normalizes URLs, manages per-user TTL memory, redacts secrets, and defaults to QQ URL sanitization', async () => {
  assert.equal(buildChatCompletionsUrl('https://api.example.com'), 'https://api.example.com/v1/chat/completions')
  assert.equal(buildChatCompletionsUrl('https://api.example.com/v1/'), 'https://api.example.com/v1/chat/completions')
  assert.equal(buildChatCompletionsUrl('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1/chat/completions')
  assert.ok(DEFAULT_AI_SYSTEM_PROMPT.includes('严禁在回复中直接输出任何网址'))

  const redacted = redactUserSecrets('我的key是 sk-abc123456789 报错401')
  assert.equal(redacted.hadSecret, true)
  assert.equal(redacted.text.includes('sk-abc123456789'), false)
  assert.ok(redacted.text.includes('[已脱敏密钥]'))

  // cleanModelReply defaults to sanitizing URLs for QQ official bot
  const cleanedDefault = cleanModelReply('<think>internal reasoning</think>\n请访问 https://example.com 处理', 100)
  assert.equal(cleanedDefault.includes('internal reasoning'), false)
  assert.equal(cleanedDefault.includes('https://'), false)

  const cleanedRaw = cleanModelReply('<think>internal reasoning</think>\n请访问 https://example.com 处理', 100, { sanitizeUrls: false })
  assert.equal(cleanedRaw.includes('internal reasoning'), false)
  assert.equal(cleanedRaw.includes('https://example.com'), true)

  let fakeNow = 1000000
  const sentPayloads = []
  const ai = new AiAssistant({
    aiEnabled: true,
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-server-key',
    aiModel: 'gpt-4o-mini',
    aiMemoryMinutes: 5,
    aiMaxTurns: 2,
    nowFn: () => fakeNow,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body)
      sentPayloads.push({ url, body })
      return makeJsonResponse({
        choices: [{ message: { content: `回复第${sentPayloads.length}轮，参考 https://docs.example.com` } }],
      })
    },
  })

  // Turn 1 for user A (auto-sanitizes URLs in model output)
  const r1 = await ai.reply({ sessionKey: 'qq:g1:u1', userText: '我报错429了', siteName: 'Demo API' })
  assert.equal(r1.text.includes('https://'), false)
  assert.ok(r1.text.includes('回复第1轮'))
  assert.equal(sentPayloads[0].url, 'https://api.example.com/v1/chat/completions')
  assert.equal(sentPayloads[0].body.temperature, undefined)
  assert.ok(sentPayloads[0].body.messages[0].content.includes('Demo API'))
  assert.equal(sentPayloads[0].body.messages.length, 2)

  // Turn 2 within 5 minutes keeps history
  fakeNow += 2 * 60 * 1000
  await ai.reply({ sessionKey: 'qq:g1:u1', userText: '那并发降到多少合适？', siteName: 'Demo API' })
  assert.equal(sentPayloads[1].body.messages.length, 4)

  // User B is completely isolated from user A
  await ai.reply({ sessionKey: 'qq:g1:u2', userText: '怎么查余额', siteName: 'Demo API' })
  assert.equal(sentPayloads[2].body.messages.length, 2)

  // Secret in user message is redacted BEFORE sending to LLM and reply carries warning
  const rSecret = await ai.reply({ sessionKey: 'qq:g1:u2', userText: 'nap_1234567890abcdef 用不了', siteName: 'Demo API' })
  assert.equal(rSecret.hadSecret, true)
  assert.ok(rSecret.text.includes('疑似密钥'))
  const lastUserMsg = sentPayloads[3].body.messages.at(-1).content
  assert.equal(lastUserMsg.includes('nap_1234567890abcdef'), false)

  // After 5+ minutes idle, user A's memory expires
  fakeNow += 6 * 60 * 1000
  await ai.reply({ sessionKey: 'qq:g1:u1', userText: '重新问个问题', siteName: 'Demo API' })
  assert.equal(sentPayloads[4].body.messages.length, 2)

  // Manual clearMemory resets immediately
  ai.clearMemory('qq:g1:u1')
  await ai.reply({ sessionKey: 'qq:g1:u1', userText: '清空后再问', siteName: 'Demo API' })
  assert.equal(sentPayloads[5].body.messages.length, 2)
})

test('AiAssistant supports OpenAI Responses, Gemini, and Anthropic protocols with multi-turn memory', async () => {
  assert.equal(buildProtocolUrl('openai_responses', 'https://api.example.com'), 'https://api.example.com/v1/responses')
  assert.equal(buildProtocolUrl('openai_responses', 'https://api.example.com/v1'), 'https://api.example.com/v1/responses')
  assert.equal(buildProtocolUrl('openai_responses', 'https://api.example.com/v1/responses'), 'https://api.example.com/v1/responses')

  assert.equal(buildProtocolUrl('anthropic', 'https://api.example.com'), 'https://api.example.com/v1/messages')
  assert.equal(buildProtocolUrl('anthropic', 'https://api.anthropic.com/v1/'), 'https://api.anthropic.com/v1/messages')
  assert.equal(buildProtocolUrl('anthropic', 'https://api.anthropic.com/v1/messages'), 'https://api.anthropic.com/v1/messages')

  assert.equal(buildProtocolUrl('gemini', 'https://api.example.com', 'gemini-2.5-flash'), 'https://api.example.com/v1beta/models/gemini-2.5-flash:generateContent')
  assert.equal(buildProtocolUrl('gemini', 'https://api.example.com/v1', 'models/gemini-2.5-flash'), 'https://api.example.com/v1/models/gemini-2.5-flash:generateContent')
  assert.equal(buildProtocolUrl('gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-pro'), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent')
  assert.equal(buildProtocolUrl('gemini', 'https://generativelanguage.googleapis.com/v1beta/models', 'gemini-2.5-pro'), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent')
  assert.equal(buildProtocolUrl('gemini', 'https://custom.example.com/v1beta/models/my-model:generateContent', 'ignored'), 'https://custom.example.com/v1beta/models/my-model:generateContent')

  // 1. OpenAI Responses API
  const respCalls = []
  const respAi = new AiAssistant({
    aiEnabled: true,
    aiProtocol: 'openai_responses',
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-resp-key',
    aiModel: 'gpt-4.1-mini',
    aiMemoryMinutes: 5,
    fetchImpl: async (url, init) => {
      respCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      return makeJsonResponse({
        output: [
          { type: 'reasoning', content: [{ type: 'summary_text', text: 'hidden thought' }] },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `Responses第${respCalls.length}轮` }] },
        ],
      })
    },
  })
  const rr1 = await respAi.reply({ sessionKey: 'qq:g1:r1', userText: '401报错怎么办', siteName: 'Demo API' })
  assert.equal(rr1.text, 'Responses第1轮')
  assert.equal(respCalls[0].url, 'https://api.example.com/v1/responses')
  assert.equal(respCalls[0].headers.Authorization, 'Bearer sk-resp-key')
  assert.ok(respCalls[0].body.instructions.includes('Demo API'))
  assert.equal(respCalls[0].body.max_output_tokens, 600)
  assert.equal(respCalls[0].body.temperature, undefined)
  assert.deepEqual(respCalls[0].body.input, [
    { role: 'user', content: [{ type: 'input_text', text: '401报错怎么办' }] },
  ])

  await respAi.reply({ sessionKey: 'qq:g1:r1', userText: '还是不行', siteName: 'Demo API' })
  assert.equal(respCalls[1].body.input.length, 3)
  assert.equal(respCalls[1].body.input[1].role, 'assistant')
  assert.equal(respCalls[1].body.input[1].content[0].type, 'output_text')

  // 2. Google Gemini API
  const geminiCalls = []
  const geminiAi = new AiAssistant({
    aiEnabled: true,
    aiProtocol: 'gemini',
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-gemini-key',
    aiModel: 'gemini-2.5-flash',
    aiMemoryMinutes: 5,
    fetchImpl: async (url, init) => {
      geminiCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      return makeJsonResponse({
        candidates: [{
          content: {
            role: 'model',
            parts: [
              { thought: true, text: 'secret chain of thought' },
              { text: `Gemini第${geminiCalls.length}轮` },
            ],
          },
        }],
      })
    },
  })
  const gr1 = await geminiAi.reply({ sessionKey: 'qq:g1:gem1', userText: '怎么看余额', siteName: 'Demo API' })
  assert.equal(gr1.text, 'Gemini第1轮')
  assert.equal(geminiCalls[0].url, 'https://api.example.com/v1beta/models/gemini-2.5-flash:generateContent')
  assert.equal(geminiCalls[0].headers['x-goog-api-key'], 'sk-gemini-key')
  assert.equal(geminiCalls[0].headers.Authorization, undefined)
  assert.ok(geminiCalls[0].body.systemInstruction.parts[0].text.includes('Demo API'))
  assert.equal(geminiCalls[0].body.generationConfig.maxOutputTokens, 600)
  assert.equal(geminiCalls[0].body.generationConfig.temperature, undefined)

  await geminiAi.reply({ sessionKey: 'qq:g1:gem1', userText: '发什么指令', siteName: 'Demo API' })
  assert.equal(geminiCalls[1].body.contents.length, 3)
  assert.equal(geminiCalls[1].body.contents[1].role, 'model')
  assert.equal(geminiCalls[1].body.contents[1].parts[0].text, 'Gemini第1轮')

  // 3. Anthropic Messages API
  const anthropicCalls = []
  const anthropicAi = new AiAssistant({
    aiEnabled: true,
    aiProtocol: 'anthropic',
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-ant-key',
    aiModel: 'claude-sonnet-4-5',
    aiMemoryMinutes: 5,
    fetchImpl: async (url, init) => {
      anthropicCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      return makeJsonResponse({
        content: [
          { type: 'thinking', thinking: 'internal claude thinking' },
          { type: 'text', text: `Claude第${anthropicCalls.length}轮` },
        ],
      })
    },
  })
  const ar1 = await anthropicAi.reply({ sessionKey: 'qq:g1:ant1', userText: '模型503怎么办', siteName: 'Demo API' })
  assert.equal(ar1.text, 'Claude第1轮')
  assert.equal(anthropicCalls[0].url, 'https://api.example.com/v1/messages')
  assert.equal(anthropicCalls[0].headers['x-api-key'], 'sk-ant-key')
  assert.equal(anthropicCalls[0].headers['anthropic-version'], ANTHROPIC_API_VERSION)
  assert.equal(anthropicCalls[0].headers.Authorization, undefined)
  assert.ok(anthropicCalls[0].body.system.includes('Demo API'))

  await anthropicAi.reply({ sessionKey: 'qq:g1:ant1', userText: '怎么看哪个稳', siteName: 'Demo API' })
  assert.equal(anthropicCalls[0].body.temperature, undefined)
  assert.equal(anthropicCalls[1].body.messages.length, 3)
  assert.equal(anthropicCalls[1].body.messages[1].role, 'assistant')
  assert.equal(anthropicCalls[1].body.messages[1].content, 'Claude第1轮')
})

test('plugin index is dedicated to official QQ bot (adapter-qq) with zero OneBot features', async () => {
  const schemaNodes = []
  const makeChain = (meta = {}) => {
    const node = { ...meta }
    const chain = {
      _meta: node,
      role(v) { node.role = v; return chain },
      default(v) { node.default = v; return chain },
      description(v) { node.description = v; return chain },
      min(v) { node.min = v; return chain },
      max(v) { node.max = v; return chain },
      step(v) { node.step = v; return chain },
      required() { node.required = true; return chain },
    }
    return chain
  }
  const fakeKoishi = {
    Schema: {
      intersect: (list) => makeChain({ kind: 'intersect', list }),
      union: (list) => makeChain({ kind: 'union', list }),
      object: (fields) => {
        schemaNodes.push(fields)
        return makeChain({ kind: 'object', fields })
      },
      string: () => makeChain({ kind: 'string' }),
      boolean: () => makeChain({ kind: 'boolean' }),
      natural: () => makeChain({ kind: 'natural' }),
      number: () => makeChain({ kind: 'number' }),
      array: (item) => makeChain({ kind: 'array', item }),
      const: (val) => makeChain({ kind: 'const', val }),
    },
    h: {
      image: (buf, mime) => ({ type: 'image', buf, mime }),
    },
  }

  const origLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === 'koishi') return fakeKoishi
    return origLoad.call(this, request, parent, isMain)
  }

  let plugin
  try {
    delete require.cache[require.resolve('../src/index')]
    plugin = require('../src/index')
  } finally {
    Module._load = origLoad
  }

  const allConfigFields = Object.assign({}, ...schemaNodes)
  // Official QQ bot defaults
  assert.ok(allConfigFields.adminUserIds, 'expected adminUserIds field in Config')
  assert.equal(allConfigFields.sanitizeUrls._meta.default, true, 'QQ official bot must sanitize URLs by default')
  assert.equal(allConfigFields.sendShopUrlInText._meta.default, false, 'QQ official bot must hide shop URL text by default')
  assert.equal(allConfigFields.maxReplyChars._meta.default, 1500)
  assert.equal(allConfigFields.welcomeOnBotAdded._meta.default, true)
  assert.equal(allConfigFields.welcomeBotMessage._meta.default, plugin.DEFAULT_BOT_WELCOME_MESSAGE)
  assert.equal(allConfigFields.welcomeOnMemberJoined._meta.default, false)
  assert.equal(allConfigFields.welcomeMemberMessage._meta.default, plugin.DEFAULT_MEMBER_WELCOME_MESSAGE)
  assert.equal(allConfigFields.moderationEnabled._meta.default, true)
  assert.equal(allConfigFields.moderationAutoMuteMinutes._meta.default, 0)
  assert.equal(allConfigFields.exemptAdminsFromRecall._meta.default, true)
  assert.equal(allConfigFields.allowQqGroupAdminsModeration._meta.default, true)
  assert.equal(allConfigFields.defaultMuteMinutes._meta.default, 10)
  assert.equal(allConfigFields.aiBaseUrl._meta.default, '', 'aiBaseUrl should default to empty string in generic branch')
  assert.equal(allConfigFields.aiMaxImages._meta.default, 4)
  assert.equal(allConfigFields.aiMaxAttachmentSizeMb._meta.default, 10)
  assert.equal(allConfigFields.aiKeepMediaInMemory._meta.default, true)
  assert.equal(allConfigFields.aiMemoryMediaCacheMb._meta.default, 80)
  assert.ok(allConfigFields.modelAliases, 'expected modelAliases field in Config')
  assert.equal(allConfigFields.modelAliases._meta.role, 'table')
  assert.deepEqual(allConfigFields.modelAliases._meta.default, DEFAULT_MODEL_ALIASES)

  // All OneBot-only, document/Tika, and quote fields must be completely removed
  for (const removed of [
    'replyAtSenderInGroup',
    'rateLimitEnabled',
    'rateLimitFixedDelaySeconds',
    'rateLimitRandomDelayMs',
    'rateLimitMaxQueue',
    'rateLimitOverflowStrategy',
    'rateLimitScope',
    'rateLimitExemptAdmins',
    'aiTemperature',
    'aiMaxDocuments',
    'aiMaxQuoteChars',
    'aiMaxFileChars',
    'aiTikaUrl',
    'aiTikaForPdf',
    'aiTikaTimeoutMs',
  ]) {
    assert.equal(allConfigFields[removed], undefined, `Removed field ${removed} should not exist`)
  }
  assert.equal(plugin.decorateGroupReply, undefined, 'OneBot group @ wrapper should be removed')

  const commands = new Map()
  const middlewares = []
  const disposeHandlers = []
  const eventHandlers = new Map()
  const dbRows = []
  const fakeCtx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    model: { extend() {} },
    database: {
      async get(_table, query) {
        return dbRows.filter((row) => Object.entries(query).every(([k, v]) => row[k] === v))
      },
      async set(_table, query, patch) {
        for (const row of dbRows) {
          if (Object.entries(query).every(([k, v]) => row[k] === v)) Object.assign(row, patch)
        }
      },
      async create(_table, row) {
        const rec = { id: dbRows.length + 1, ...row }
        dbRows.push(rec)
        return rec
      },
      async remove(_table, query) {
        for (let i = dbRows.length - 1; i >= 0; i--) {
          if (Object.entries(query).every(([k, v]) => dbRows[i][k] === v)) dbRows.splice(i, 1)
        }
      },
    },
    middleware(fn, prepend) { middlewares.push({ fn, prepend: Boolean(prepend) }) },
    on(event, fn) {
      if (event === 'dispose') disposeHandlers.push(fn)
      if (!eventHandlers.has(event)) eventHandlers.set(event, [])
      eventHandlers.get(event).push(fn)
    },
    command(def) {
      const cmdName = def.split(/\s+/)[0]
      const entry = { def, aliases: [], shortcuts: [], handler: null }
      commands.set(cmdName, entry)
      const chain = {
        alias(...names) { entry.aliases.push(...names); return chain },
        shortcut(pattern, cfg) { entry.shortcuts.push({ pattern, cfg }); return chain },
        action(fn) { entry.handler = fn; return chain },
      }
      return chain
    },
  }

  plugin.apply(fakeCtx, {
    baseUrl: 'https://api.example.com',
    authMode: 'pat',
    pat: 'nap_test',
    adminUserIds: ['OPENID_ADMIN_1'],
    adminOpenIds: ['LEGACY_OPENID_2'],
    shopUrl: 'https://shop.example.shop/pay',
    cooldownSeconds: 0,
    fetchImpl: async (url) => {
      if (url.includes('/api/user/search')) {
        return makeJsonResponse({
          success: true,
          data: { total: 1, items: [{ id: 8, username: 'alice@example.com', group: 'vip' }] },
        })
      }
      if (url.endsWith('/api/status')) {
        return makeJsonResponse({ success: true, data: { system_name: 'New API' } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })

  // Prepend moderation middleware + AI fallback middleware are registered
  assert.equal(middlewares.length, 2)
  assert.equal(middlewares.filter((m) => m.prepend).length, 1)
  assert.equal(middlewares.filter((m) => !m.prepend).length, 1)

  // Group chat reply returns clean text directly (NO OneBot h.at wrapper!)
  const menuText = await commands.get('菜单').handler({
    session: { platform: 'qq', isDirect: false, userId: 'OPENID_USER_1', channelId: 'GROUP_OPENID_1' },
  })
  assert.equal(typeof menuText, 'string')
  assert.ok(menuText.includes('📋 指令菜单'))
  assert.ok(menuText.includes('二维码卡片'))
  assert.ok(menuText.includes('OpenID'))
  assert.equal(menuText.includes('查用户'), false, 'normal user menu should not show admin commands')

  const adminMenuText = await commands.get('菜单').handler({
    session: { platform: 'qq', isDirect: true, userId: 'OPENID_ADMIN_1' },
  })
  assert.ok(adminMenuText.includes('查用户'))
  assert.ok(adminMenuText.includes('强制解绑'))

  // 我的ID displays QQ official OpenID and recognizes both adminUserIds & legacy adminOpenIds
  const myIdCmd = commands.get('我的ID')
  assert.ok(myIdCmd.aliases.includes('whoami'))
  const qqGroupAdminOut = await myIdCmd.handler({
    session: { platform: 'qq', userId: 'OPENID_ADMIN_1', channelId: 'GROUP_OPENID_1', isDirect: false },
  })
  assert.equal(typeof qqGroupAdminOut, 'string', 'QQ official group reply must be plain string without h.at array')
  assert.ok(qqGroupAdminOut.includes('平台：qq'))
  assert.ok(qqGroupAdminOut.includes('用户 ID（OpenID）：OPENID_ADMIN_1'))
  assert.ok(qqGroupAdminOut.includes('管理员状态：是'))
  assert.ok(qqGroupAdminOut.includes('GROUP_OPENID_1'))

  const guildAdminOut = await myIdCmd.handler({
    session: { platform: 'qqguild', userId: 'LEGACY_OPENID_2', isDirect: true },
  })
  assert.ok(guildAdminOut.includes('平台：qqguild'))
  assert.ok(guildAdminOut.includes('管理员状态：是'))

  // 绑定 / 解绑 sanitize email-style usernames so QQ official URL filter never rejects them
  const bindOut = await commands.get('绑定').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  }, 'alice@example.com')
  assert.ok(bindOut.includes('绑定成功'))
  assert.equal(bindOut.includes('example.com'), false, 'email domain in username must be defanged')
  assert.ok(bindOut.includes('alice@example·com'))

  const unbindOut = await commands.get('解绑').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  })
  assert.ok(unbindOut.includes('已解除'))
  assert.equal(unbindOut.includes('example.com'), false)

  // 充值 fallback (without puppeteer) never leaks raw URL when sendShopUrlInText defaults to false
  const shopFallback = await commands.get('充值').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  })
  assert.equal(typeof shopFallback, 'string')
  assert.equal(shopFallback.includes('https://'), false)
  assert.equal(shopFallback.includes('shop.example.shop'), false)

  // 充值 with Puppeteer returns ONLY the QR image element by default (no text URL)
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ctxWithPuppeteer = {
    ...fakeCtx,
    puppeteer: {
      async page() {
        return {
          async setViewport() {},
          async setContent() {},
          async $() { return { async screenshot() { return fakePng } } },
          async close() {},
        }
      },
    },
  }
  commands.clear()
  middlewares.length = 0
  plugin.apply(ctxWithPuppeteer, {
    renderMode: 'card',
    shopUrl: 'https://shop.example.shop/pay',
    cooldownSeconds: 0,
    fetchImpl: async () => makeJsonResponse({ success: true, data: { system_name: 'New API' } }),
  })
  const shopCard = await commands.get('充值').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  })
  assert.deepEqual(shopCard, { type: 'image', buf: fakePng, mime: 'image/png' })

  // 充值 with sendShopUrlInText=true still respects sanitizeUrls=true by default
  commands.clear()
  middlewares.length = 0
  plugin.apply(ctxWithPuppeteer, {
    renderMode: 'card',
    shopUrl: 'https://shop.example.shop/pay',
    sendShopUrlInText: true,
    sanitizeUrls: true,
    cooldownSeconds: 0,
    fetchImpl: async () => makeJsonResponse({ success: true, data: { system_name: 'New API' } }),
  })
  const shopCardSanitizedText = await commands.get('充值').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  })
  assert.ok(Array.isArray(shopCardSanitizedText))
  assert.equal(shopCardSanitizedText[1].includes('https://'), false)

  // 充值 with sendShopUrlInText=true and sanitizeUrls=false (whitelisted official bot) sends raw URL
  commands.clear()
  middlewares.length = 0
  plugin.apply(ctxWithPuppeteer, {
    renderMode: 'card',
    shopUrl: 'https://shop.example.shop/pay',
    sendShopUrlInText: true,
    sanitizeUrls: false,
    cooldownSeconds: 0,
    fetchImpl: async () => makeJsonResponse({ success: true, data: { system_name: 'New API' } }),
  })
  const shopCardRawText = await commands.get('充值').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  })
  assert.ok(Array.isArray(shopCardRawText))
  assert.ok(shopCardRawText[1].includes('https://shop.example.shop/pay'))

  // Card upload/send success returns undefined (no duplicate reply); upload/send failure auto-falls back to sanitized text!
  commands.clear()
  middlewares.length = 0
  eventHandlers.clear()
  plugin.apply(ctxWithPuppeteer, {
    renderMode: 'card',
    maxReplyChars: 300,
    shopUrl: 'https://shop.example.shop/pay',
    shopNotice: '请扫码充值',
    cooldownSeconds: 0,
    customErrorGuides: [
      { code: '888', title: '888 超长报错指南', cause: '测试', solution: Array.from({ length: 30 }, (_, i) => `步骤${i + 1}：排查网络与令牌配置`).join('\n') },
    ],
    welcomeOnBotAdded: true,
    welcomeBotMessage: '欢迎来到「{{siteName}}」，访问 https://docs.example.com',
    welcomeOnMemberJoined: true,
    welcomeMemberMessage: '欢迎新人加入「{{siteName}}」交流群！',
    fetchImpl: async () => makeJsonResponse({ success: true, data: { system_name: 'Demo API' } }),
  })

  // 1) session.send succeeds -> sends PNG once and returns undefined
  const sentCards = []
  const okCardRet = await commands.get('充值').handler({
    session: {
      platform: 'qq',
      userId: 'OPENID_USER_1',
      isDirect: false,
      async send(msg) { sentCards.push(msg) },
    },
  })
  assert.equal(okCardRet, undefined)
  assert.equal(sentCards.length, 1)
  assert.deepEqual(sentCards[0], { type: 'image', buf: fakePng, mime: 'image/png' })

  // 2) session.send rejects (Tencent media upload failure) -> automatically falls back to sanitized text!
  const fallbackRet = await commands.get('充值').handler({
    session: {
      platform: 'qq',
      userId: 'OPENID_USER_1',
      isDirect: false,
      async send() { throw new Error('QQ upload media failed: 40054005') },
    },
  })
  assert.equal(typeof fallbackRet, 'string')
  assert.ok(fallbackRet.includes('当前卡片发送暂不可用'))
  assert.equal(fallbackRet.includes('https://'), false)

  // 2b) Koishi real session.send() catches adapter errors and resolves to [] -> ALSO falls back to sanitized text!
  const emptySendFallbackRet = await commands.get('充值').handler({
    session: {
      platform: 'qq',
      userId: 'OPENID_USER_1',
      isDirect: false,
      async send() { return [] },
    },
  })
  assert.equal(typeof emptySendFallbackRet, 'string')
  assert.ok(emptySendFallbackRet.includes('当前卡片发送暂不可用'))
  assert.equal(emptySendFallbackRet.includes('https://'), false)

  // 3) Over-limit text command output is safely truncated to <= maxReplyChars
  const longGuideOut = await commands.get('报错').handler({ session: { platform: 'qq', userId: 'OPENID_USER_1' } }, '888')
  assert.ok(longGuideOut.length <= 300, `expected error guide truncated <= 300, got ${longGuideOut.length}`)
  assert.ok(longGuideOut.includes('内容过长已截断'))

  // 4) Welcome events: guild-added (GROUP_ADD_ROBOT), friend-added (FRIEND_ADD), guild-member-added (GROUP_MEMBER_ADD)
  const welcomeSent = []
  const guildAddedFn = eventHandlers.get('guild-added').at(-1)
  const friendAddedFn = eventHandlers.get('friend-added').at(-1)
  const memberAddedFn = eventHandlers.get('guild-member-added').at(-1)

  const groupAddSession = {
    platform: 'qq',
    channelId: 'GROUP_OPENID_NEW',
    event: { id: 'EVT_GROUP_ADD_1' },
    async send(msg) { welcomeSent.push({ type: 'guild-added', msg }) },
  }
  await guildAddedFn(groupAddSession)
  await guildAddedFn(groupAddSession) // duplicate event ID within TTL must be skipped
  assert.equal(welcomeSent.length, 1)
  assert.ok(welcomeSent[0].msg.includes('Demo API'))
  assert.equal(welcomeSent[0].msg.includes('https://'), false, 'welcome text must sanitize URLs')

  await friendAddedFn({
    platform: 'qq',
    userId: 'FRIEND_OPENID_1',
    event: { id: 'EVT_FRIEND_ADD_1' },
    async send(msg) { welcomeSent.push({ type: 'friend-added', msg }) },
  })
  assert.equal(welcomeSent.length, 2)

  // Bot itself joining should be skipped by guild-member-added to avoid duplicate welcome
  await memberAddedFn({
    platform: 'qq',
    selfId: 'BOT_APPID',
    userId: 'BOT_APPID',
    channelId: 'GROUP_OPENID_NEW',
    event: { id: 'EVT_SELF_JOIN' },
    async send(msg) { welcomeSent.push({ type: 'self-skip', msg }) },
  })
  assert.equal(welcomeSent.length, 2)

  // Real new member joining triggers welcomeMemberMessage
  await memberAddedFn({
    platform: 'qq',
    selfId: 'BOT_APPID',
    userId: 'NEW_MEMBER_OPENID_9',
    channelId: 'GROUP_OPENID_NEW',
    event: { id: 'EVT_MEMBER_JOIN_1' },
    async send(msg) { welcomeSent.push({ type: 'member-added', msg }) },
  })
  assert.equal(welcomeSent.length, 3)
  assert.ok(welcomeSent[2].msg.includes('欢迎新人加入「Demo API」交流群'))

  // When welcome switches are disabled, events send nothing
  eventHandlers.clear()
  plugin.apply(fakeCtx, {
    welcomeOnBotAdded: false,
    welcomeOnMemberJoined: false,
  })
  const disabledSent = []
  await eventHandlers.get('guild-added')[0]({ platform: 'qq', channelId: 'G1', async send(m) { disabledSent.push(m) } })
  await eventHandlers.get('friend-added')[0]({ platform: 'qq', userId: 'U1', async send(m) { disabledSent.push(m) } })
  await eventHandlers.get('guild-member-added')[0]({ platform: 'qq', selfId: 'B1', userId: 'U2', channelId: 'G1', async send(m) { disabledSent.push(m) } })
  assert.equal(disabledSent.length, 0)

  // Compact shortcuts tolerate leading spaces from QQ GROUP_AT_MESSAGE_CREATE
  assert.equal('  模型状态4c'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4c')
  assert.equal(' /模型状态4c'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4c')
  assert.equal('模型状态:4c'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4c')
  assert.equal('模型状态：6h'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '6h')
  assert.equal('模型状态： 4碳'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4碳')
  assert.equal('模型状态4c 6h'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4c 6h')
  assert.equal('模型状态6h'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '6h')
  assert.equal('模型状态4碳'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4碳')
  assert.equal('模型状态哈基米'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '哈基米')
  assert.equal('模型监控4c'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE)?.[1], '4c')
  assert.equal('模型状态 4c'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE), null)
  assert.equal('模型状态'.match(plugin.MODEL_STATUS_COMPACT_SHORTCUT_RE), null)

  assert.equal(' 状态4c'.match(plugin.STATUS_ASCII_SHORTCUT_RE)?.[1], '4c')
  assert.equal('/状态4c'.match(plugin.STATUS_ASCII_SHORTCUT_RE)?.[1], '4c')
  assert.equal('状态4-c'.match(plugin.STATUS_ASCII_SHORTCUT_RE)?.[1], '4-c')
  assert.equal('状态4c 6h'.match(plugin.STATUS_ASCII_SHORTCUT_RE)?.[1], '4c 6h')
  assert.equal('状态6h 4c'.match(plugin.STATUS_ASCII_SHORTCUT_RE)?.[1], '6h 4c')
  assert.equal('状态gpt4o'.match(plugin.STATUS_ASCII_SHORTCUT_RE)?.[1], 'gpt4o')
  assert.equal('状态不太好'.match(plugin.STATUS_ASCII_SHORTCUT_RE), null)
  assert.equal('状态码429'.match(plugin.STATUS_ASCII_SHORTCUT_RE), null)
  assert.equal('状态1不太行'.match(plugin.STATUS_ASCII_SHORTCUT_RE), null)
  assert.equal('状态拉满了'.match(plugin.STATUS_ASCII_SHORTCUT_RE), null)

  // parseStatusArgs
  assert.deepEqual(plugin.parseStatusArgs('4c', '', '24h'), { window: '24h', keyword: '4c' })
  assert.deepEqual(plugin.parseStatusArgs('4c 6h', '', '24h'), { window: '6h', keyword: '4c' })
  assert.deepEqual(plugin.parseStatusArgs('6h 4c', '', '24h'), { window: '6h', keyword: '4c' })
  assert.deepEqual(plugin.parseStatusArgs('6h', '', '24h'), { window: '6h', keyword: '' })
  assert.deepEqual(plugin.parseStatusArgs('gemini 4 carbon 12h', '', '24h'), { window: '12h', keyword: 'gemini 4 carbon' })
  assert.deepEqual(plugin.parseStatusArgs('12h gemini 4 carbon', '', '24h'), { window: '12h', keyword: 'gemini 4 carbon' })

  // isBotAddressedInGroup recognizes Satori appel/atSelf, non-leading <at>, and QQ official @ event types
  assert.equal(plugin.isBotAddressedInGroup({ isDirect: false, stripped: { appel: true } }), true)
  assert.equal(plugin.isBotAddressedInGroup({ isDirect: false, selfId: 'BOT_APPID', elements: [{ type: 'at', attrs: { id: 'BOT_APPID' } }] }), true)
  assert.equal(plugin.isBotAddressedInGroup({ isDirect: false, event: { _type: 'GROUP_AT_MESSAGE_CREATE' } }), true)
  assert.equal(plugin.isBotAddressedInGroup({ isDirect: false, event: { _type: 'AT_MESSAGE_CREATE' } }), true)
  assert.equal(plugin.isBotAddressedInGroup({ isDirect: false, event: { _type: 'MESSAGE_CREATE' }, elements: [{ type: 'text', attrs: { content: 'hi' } }] }), false)
  assert.equal(plugin.isBotAddressedInGroup({ isDirect: true, stripped: { appel: true } }), false)

  // Session payload extraction normalizes protocol-less QQ CDN URLs, strips <face>/<emoji> icons, and ignores <file>/<quote>
  const tinyJpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64')
  const extracted = plugin.extractMessagePayloadFromSession({
    selfId: 'BOT_APPID',
    elements: [
      { type: 'at', attrs: { id: 'BOT_APPID' } },
      { type: 'text', attrs: { content: ' 这是什么动物 ' } },
      { type: 'img', attrs: { src: 'multimedia.nt.qq.com.cn/download?id=1' } },
      { type: 'emoji', attrs: { id: '178', name: '斜眼笑' } },
      { type: 'file', attrs: { name: 'ignored.pdf', url: 'https://cdn.example.com/ignored.pdf' } },
    ],
    stripped: {
      appel: true,
      content: '这是什么动物 <img src="multimedia.nt.qq.com.cn/download?id=1"/>',
    },
    quote: {
      elements: [
        { type: 'text', attrs: { content: '被引用的消息会被忽略' } },
        { type: 'img', attrs: { url: '//gchat.qpic.cn/gchatpic_new/cat.png?a=1&b=2' } },
      ],
    },
  })
  assert.equal(extracted.text, '这是什么动物 [表情:斜眼笑]')
  assert.deepEqual(extracted.imageSources, ['https://multimedia.nt.qq.com.cn/download?id=1'])
  assert.equal(extracted.fileMetas, undefined)
  assert.equal(extracted.quoteText, undefined)

  // Fallback XML parsing decodes &amp; and preserves escaped characters
  const fallbackExtracted = plugin.extractMessagePayloadFromSession({
    stripped: {
      content: 'x &lt; 10 报错 <img src="https://img.example.com/a.jpg?k=1&amp;v=2"/>',
    },
  })
  assert.equal(fallbackExtracted.text, 'x < 10 报错')
  assert.deepEqual(fallbackExtracted.imageSources, ['https://img.example.com/a.jpg?k=1&v=2'])

  // End-to-end AI middleware test for Official QQ Bot (GROUP_AT_MESSAGE_CREATE + C2C direct + dedup)
  const aiMiddlewareCalls = []
  middlewares.length = 0
  commands.clear()
  disposeHandlers.length = 0
  plugin.apply(fakeCtx, {
    aiEnabled: true,
    aiProtocol: 'openai_chat',
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-vision-key',
    aiModel: 'gpt-4o-mini',
    cooldownSeconds: 0,
    fetchImpl: async (url, init) => {
      if (url.endsWith('/api/status')) {
        return makeJsonResponse({ success: true, data: { system_name: 'Demo API' } })
      }
      if (url === 'https://multimedia.nt.qq.com.cn/cat.jpg') {
        const buf = Buffer.from(tinyJpegBase64, 'base64')
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/octet-stream' }),
          async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) },
        }
      }
      aiMiddlewareCalls.push({ url, body: JSON.parse(init.body) })
      return makeJsonResponse({ choices: [{ message: { content: '这是一只橘猫，详情见 https://cat.example.com' } }] })
    },
  })
  const aiMw = middlewares.find((m) => !m.prepend).fn

  // 1) GROUP_AT_MESSAGE_CREATE with protocol-less QQ CDN image URL -> clean sanitized string (NO h.at array!)
  const qqGroupSession = {
    platform: 'qq',
    selfId: 'BOT_APPID',
    userId: 'MEMBER_OPENID_1',
    channelId: 'GROUP_OPENID_1',
    messageId: 'qq-msg-img-1',
    isDirect: false,
    event: { _type: 'GROUP_AT_MESSAGE_CREATE' },
    elements: [
      { type: 'text', attrs: { content: ' 帮我看看这是什么动物 ' } },
      { type: 'img', attrs: { src: 'multimedia.nt.qq.com.cn/cat.jpg' } },
    ],
  }
  const aiReplyOut = await aiMw(qqGroupSession, () => 'NEXT')
  assert.equal(typeof aiReplyOut, 'string', 'QQ official bot AI reply must be plain text, not h.at array')
  assert.ok(aiReplyOut.includes('这是一只橘猫'))
  assert.equal(aiReplyOut.includes('https://'), false, 'AI reply must sanitize URLs by default on QQ official bot')
  assert.equal(aiMiddlewareCalls.length, 1)
  const sentUserMsg = aiMiddlewareCalls[0].body.messages.at(-1)
  assert.ok(Array.isArray(sentUserMsg.content), 'expected multimodal content array')
  assert.equal(sentUserMsg.content[0].text, '帮我看看这是什么动物')
  assert.equal(sentUserMsg.content[1].image_url.url, `data:image/jpeg;base64,${tinyJpegBase64}`)

  // 2) Duplicate messageId from QQ webhook retry is ignored
  const dupOut = await aiMw(qqGroupSession, () => 'NEXT')
  assert.equal(dupOut, undefined)
  assert.equal(aiMiddlewareCalls.length, 1)

  // 3) C2C direct chat redacts leaked secrets
  const c2cOut = await aiMw({
    platform: 'qq',
    selfId: 'BOT_APPID',
    userId: 'USER_OPENID_2',
    channelId: 'USER_OPENID_2',
    messageId: 'qq-c2c-1',
    isDirect: true,
    elements: [
      { type: 'text', attrs: { content: '我的 key sk-secret123456789 报错 401' } },
    ],
  }, () => 'NEXT')
  assert.equal(typeof c2cOut, 'string')
  assert.ok(c2cOut.includes('疑似密钥'))
  const c2cPromptText = aiMiddlewareCalls[1].body.messages.at(-1).content
  assert.ok(c2cPromptText.includes('[已脱敏密钥]'))
  assert.equal(c2cPromptText.includes('sk-secret123456789'), false)

  // 4) Non-@ plain guild message passes through to next()
  const nonAtOut = await aiMw({
    platform: 'qqguild',
    selfId: 'BOT_APPID',
    userId: 'GUILD_USER_1',
    channelId: 'GUILD_CH_1',
    isDirect: false,
    event: { _type: 'MESSAGE_CREATE' },
    elements: [{ type: 'text', attrs: { content: '大家聊聊天' } }],
  }, () => 'NEXT')
  assert.equal(nonAtOut, 'NEXT')

  // 5) Official QQ group moderation: keyword auto-recall + auto-mute + admin commands (禁言/解禁/全员禁言/踢人)
  commands.clear()
  middlewares.length = 0
  disposeHandlers.length = 0
  plugin.apply(fakeCtx, {
    adminUserIds: ['OPENID_ADMIN_1'],
    moderationEnabled: true,
    moderationAutoMuteMinutes: 5,
    recallWarnMessage: '发言包含违禁词已撤回，请查看规则 https://rules.example.com',
    exemptAdminsFromRecall: true,
    allowQqGroupAdminsModeration: true,
    defaultMuteMinutes: 10,
    cooldownSeconds: 0,
  })
  const modMw = middlewares.find((m) => m.prepend).fn
  const modActions = []
  const fakeModBot = {
    async deleteMessage(ch, mid) { modActions.push({ op: 'delete', ch, mid }) },
    async muteGuildMember(gid, uid, dur) { modActions.push({ op: 'mute', gid, uid, dur }) },
    async muteGuildAll(gid, enabled) { modActions.push({ op: 'muteAll', gid, enabled }) },
    async kickGuildMember(gid, uid) { modActions.push({ op: 'kick', gid, uid }) },
  }

  // Normal member triggers keyword -> recalled + auto-muted 5 min + sanitized warn sent + next() NOT called
  let nextCalled = false
  const warnSent = []
  await modMw({
    platform: 'qq',
    selfId: 'BOT_APPID',
    isDirect: false,
    guildId: 'GRP_1',
    channelId: 'GRP_1',
    userId: 'BAD_USER_1',
    messageId: 'MSG_BAD_1',
    elements: [{ type: 'text', attrs: { content: '推荐一个梯.子' } }],
    bot: fakeModBot,
    async send(msg) { warnSent.push(msg) },
  }, () => { nextCalled = true })
  assert.equal(nextCalled, false)
  assert.deepEqual(modActions, [
    { op: 'delete', ch: 'GRP_1', mid: 'MSG_BAD_1' },
    { op: 'mute', gid: 'GRP_1', uid: 'BAD_USER_1', dur: 5 * 60 * 1000 },
  ])
  assert.equal(warnSent.length, 1)
  assert.equal(warnSent[0].includes('https://'), false)

  // QQ group admin is exempted from auto-recall; when @bot, next() proceeds
  modActions.length = 0
  let adminNext = false
  await modMw({
    platform: 'qq',
    selfId: 'BOT_APPID',
    isDirect: false,
    guildId: 'GRP_1',
    channelId: 'GRP_1',
    userId: 'QQ_GROUP_ADMIN_1',
    messageId: 'MSG_ADM_1',
    event: { member: { roles: [{ id: 'admin' }] } },
    elements: [
      { type: 'at', attrs: { id: 'BOT_APPID' } },
      { type: 'text', attrs: { content: ' 梯子讨论' } },
    ],
    bot: fakeModBot,
  }, () => { adminNext = true })
  assert.equal(adminNext, true)
  assert.equal(modActions.length, 0)

  // Non-@ normal group chat message (e.g. "状态不太好" via GROUP_MESSAGE_CREATE) is stopped by requireAtInGroup so commands don't misfire
  let casualNext = false
  await modMw({
    platform: 'qq',
    selfId: 'BOT_APPID',
    isDirect: false,
    guildId: 'GRP_1',
    channelId: 'GRP_1',
    userId: 'NORMAL_USER',
    messageId: 'MSG_CASUAL_1',
    qq: { t: 'GROUP_MESSAGE_CREATE' },
    elements: [{ type: 'text', attrs: { content: '状态不太好' } }],
    bot: fakeModBot,
  }, () => { casualNext = true })
  assert.equal(casualNext, false, 'non-@ group message must not leak into unprefixed commands')

  // Direct C2C message without @ still passes through to commands
  let directNext = false
  await modMw({
    platform: 'qq',
    selfId: 'BOT_APPID',
    isDirect: true,
    channelId: 'USER_C2C_1',
    userId: 'USER_C2C_1',
    messageId: 'MSG_C2C_1',
    elements: [{ type: 'text', attrs: { content: '状态' } }],
    bot: fakeModBot,
  }, () => { directNext = true })
  assert.equal(directNext, true)

  // getGuildMember fallback + cache: when event lacks author.member_role, group admin is still detected and cached
  let memberLookupCalls = 0
  const botWithMemberLookup = {
    ...fakeModBot,
    async getGuildMember(gid, uid) {
      memberLookupCalls += 1
      if (gid === 'GRP_1' && uid === 'QQ_GROUP_OWNER_NO_ROLE_EVT') {
        return { roles: [{ id: 'owner' }] }
      }
      return { roles: [{ id: 'member' }] }
    },
  }
  modActions.length = 0
  await modMw({
    platform: 'qq',
    selfId: 'BOT_APPID',
    isDirect: false,
    guildId: 'GRP_1',
    channelId: 'GRP_1',
    userId: 'QQ_GROUP_OWNER_NO_ROLE_EVT',
    messageId: 'MSG_OWNER_1',
    elements: [{ type: 'text', attrs: { content: '梯子测试' } }],
    bot: botWithMemberLookup,
  }, () => {})
  assert.equal(memberLookupCalls, 1)
  assert.equal(modActions.length, 0, 'group owner detected via getGuildMember fallback must be exempted from recall')

  // Subsequent 禁言 command by the same owner hits the 5-min role cache (no extra API call!)
  const ownerMuteOut = await commands.get('禁言').handler({
    session: {
      platform: 'qq',
      selfId: 'BOT_APPID',
      isDirect: false,
      guildId: 'GRP_1',
      channelId: 'GRP_1',
      userId: 'QQ_GROUP_OWNER_NO_ROLE_EVT',
      bot: botWithMemberLookup,
    },
  }, 'TARGET_USER_2 15m')
  assert.ok(ownerMuteOut.includes('15 分钟'))
  assert.equal(memberLookupCalls, 1, 'cached group owner role must avoid duplicate getGuildMember API calls')

  // Group admin menu shows [群管] commands, hides [管理] new-api commands
  const groupAdminMenu = await commands.get('菜单').handler({
    session: {
      platform: 'qq',
      isDirect: false,
      userId: 'QQ_GROUP_ADMIN_1',
      event: { member: { roles: [{ id: 'admin' }] } },
    },
  })
  assert.ok(groupAdminMenu.includes('禁言'))
  assert.ok(groupAdminMenu.includes('踢人'))
  assert.equal(groupAdminMenu.includes('查用户'), false)

  // 禁言 via @mention + duration (allowed for QQ group admin)
  const muteOut = await commands.get('禁言').handler({
    session: {
      platform: 'qq',
      selfId: 'BOT_APPID',
      isDirect: false,
      guildId: 'GRP_1',
      channelId: 'GRP_1',
      userId: 'QQ_GROUP_ADMIN_1',
      event: { member: { roles: [{ id: 'admin' }] } },
      elements: [
        { type: 'at', attrs: { id: 'BOT_APPID' } },
        { type: 'text', attrs: { content: ' 禁言 ' } },
        { type: 'at', attrs: { id: 'TARGET_USER_1' } },
        { type: 'text', attrs: { content: ' 30m' } },
      ],
      bot: fakeModBot,
    },
  }, '30m')
  assert.ok(muteOut.includes('30 分钟'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_1', uid: 'TARGET_USER_1', dur: 30 * 60 * 1000 })

  // Guard: cannot mute bot admin
  const muteAdminGuard = await commands.get('禁言').handler({
    session: {
      platform: 'qq',
      selfId: 'BOT_APPID',
      isDirect: false,
      guildId: 'GRP_1',
      userId: 'QQ_GROUP_ADMIN_1',
      event: { member: { roles: [{ id: 'admin' }] } },
      bot: fakeModBot,
    },
  }, 'OPENID_ADMIN_1 10m')
  assert.ok(muteAdminGuard.includes('不能禁言机器人管理员'))

  // Guard: non-admin denied
  const nonAdminMute = await commands.get('禁言').handler({
    session: { platform: 'qq', isDirect: false, guildId: 'GRP_1', userId: 'NORMAL_USER', bot: fakeModBot },
  }, 'TARGET_USER_1 10m')
  assert.ok(nonAdminMute.includes('仅管理员'))

  // 解禁
  const unmuteOut = await commands.get('解禁').handler({
    session: { platform: 'qq', selfId: 'BOT_APPID', isDirect: false, guildId: 'GRP_1', userId: 'OPENID_ADMIN_1', bot: fakeModBot },
  }, 'TARGET_USER_1')
  assert.ok(unmuteOut.includes('已解除'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_1', uid: 'TARGET_USER_1', dur: 0 })

  // 全员禁言 & 解除全员禁言
  const muteAllOn = await commands.get('全员禁言').handler({
    session: { platform: 'qq', isDirect: false, guildId: 'GRP_1', userId: 'OPENID_ADMIN_1', bot: fakeModBot },
  }, '开')
  assert.ok(muteAllOn.includes('已开启全员禁言'))
  assert.deepEqual(modActions.at(-1), { op: 'muteAll', gid: 'GRP_1', enabled: true })

  const muteAllOff = await commands.get('解除全员禁言').handler({
    session: { platform: 'qq', isDirect: false, guildId: 'GRP_1', userId: 'OPENID_ADMIN_1', bot: fakeModBot },
  })
  assert.ok(muteAllOff.includes('已关闭全员禁言'))
  assert.deepEqual(modActions.at(-1), { op: 'muteAll', gid: 'GRP_1', enabled: false })

  // 报错 command always returns plain sanitized text (overview without args, detailed steps with keyword, never sends static guide images)
  const sentGuideImgs = []
  const guideOverviewRet = await commands.get('报错').handler({
    session: {
      platform: 'qq',
      userId: 'OPENID_USER_1',
      isDirect: false,
      async send(msg) { sentGuideImgs.push(msg); return ['msg-should-not-happen'] },
    },
  }, '')
  assert.equal(typeof guideOverviewRet, 'string')
  assert.ok(guideOverviewRet.includes('常见报错速查目录'))
  assert.equal(sentGuideImgs.length, 0)

  const specificGuideRet = await commands.get('报错').handler({
    session: { platform: 'qq', userId: 'OPENID_USER_1', isDirect: false },
  }, '429')
  assert.equal(typeof specificGuideRet, 'string')
  assert.ok(specificGuideRet.includes('429'))
  assert.ok(specificGuideRet.includes('限流'))

  // 踢人 with unresolved plain @nickname returns actionable OpenID hint without hitting QQ API
  let kickAttempted = false
  const unresolvedKickOut = await commands.get('踢人').handler({
    session: {
      platform: 'qq',
      selfId: 'BOT_APPID',
      isDirect: false,
      guildId: 'GRP_1',
      userId: 'OPENID_ADMIN_1',
      bot: { async kickGuildMember() { kickAttempted = true } },
    },
  }, '@张三')
  assert.equal(kickAttempted, false)
  assert.ok(unresolvedKickOut.includes('OpenID'))

  // 踢人 40103012 error shows group owner permission toggle hint
  const ownerPermErrOut = await commands.get('踢人').handler({
    session: {
      platform: 'qq',
      selfId: 'BOT_APPID',
      isDirect: false,
      guildId: 'GRP_1',
      userId: 'OPENID_ADMIN_1',
      bot: {
        async kickGuildMember() {
          const e = new Error('Request failed with status code 400')
          e.response = { data: { code: 40103012, message: '操作失败, 群主已经关闭操作权限' } }
          throw e
        },
      },
    },
  }, 'TARGET_USER_3')
  assert.ok(ownerPermErrOut.includes('40103012'))
  assert.ok(ownerPermErrOut.includes('群主'))

  // 踢人 & 11253 error hint
  const kickOut = await commands.get('踢人').handler({
    session: { platform: 'qq', selfId: 'BOT_APPID', isDirect: false, guildId: 'GRP_1', userId: 'OPENID_ADMIN_1', bot: fakeModBot },
  }, 'TARGET_USER_1')
  assert.ok(kickOut.includes('已将该成员移出群聊'))
  assert.deepEqual(modActions.at(-1), { op: 'kick', gid: 'GRP_1', uid: 'TARGET_USER_1' })

  const kickErrOut = await commands.get('踢人').handler({
    session: {
      platform: 'qq',
      selfId: 'BOT_APPID',
      isDirect: false,
      guildId: 'GRP_1',
      userId: 'OPENID_ADMIN_1',
      bot: {
        async kickGuildMember() {
          const e = new Error('privilege not pass')
          e.response = { data: { code: 11253, message: 'check app privilege not pass' } }
          throw e
        },
      },
    },
  }, 'TARGET_USER_1')
  assert.ok(kickErrOut.includes('11253'))

  assert.equal(disposeHandlers.length, 1)
  disposeHandlers[0]()
})

test('AiAssistant supports multimodal images across all 4 protocols, magic-byte MIME sniffing, HTTP fetch, and compact memory', async () => {
  const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
  const gifBuf = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  const webpBuf = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])

  assert.equal(sniffImageMimeType(jpegBuf, 'application/octet-stream'), 'image/jpeg')
  assert.equal(sniffImageMimeType(pngBuf, 'image/jpeg'), 'image/png')
  assert.equal(sniffImageMimeType(gifBuf, ''), 'image/gif')
  assert.equal(sniffImageMimeType(webpBuf, ''), 'image/webp')

  const parsed = parseDataUrlImage(`data:image/jpg;base64,${pngBuf.toString('base64')}`)
  assert.equal(parsed.mimeType, 'image/png')
  assert.equal(parsed.base64, pngBuf.toString('base64'))

  const img = { mimeType: 'image/png', base64: pngBuf.toString('base64') }

  // 1. OpenAI Chat Completions
  const chatReq = buildProtocolRequest({
    protocol: 'openai_chat',
    baseUrl: 'https://api.example.com',
    apiKey: 'sk-k',
    model: 'gpt-4o-mini',
    systemContent: 'sys',
    history: [],
    userText: '看图',
    images: [img],
    maxTokens: 300,
  })
  assert.deepEqual(chatReq.body.messages.at(-1), {
    role: 'user',
    content: [
      { type: 'text', text: '看图' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${img.base64}` } },
    ],
  })

  // 2. OpenAI Responses
  const respReq = buildProtocolRequest({
    protocol: 'openai_responses',
    baseUrl: 'https://api.example.com',
    apiKey: 'sk-k',
    model: 'gpt-4.1-mini',
    systemContent: 'sys',
    history: [],
    userText: '',
    images: [img],
    maxTokens: 300,
  })
  const respContent = respReq.body.input.at(-1).content
  assert.equal(respContent[0].type, 'input_text')
  assert.ok(respContent[0].text.includes('图片'))
  assert.deepEqual(respContent[1], {
    type: 'input_image',
    image_url: `data:image/png;base64,${img.base64}`,
    detail: 'auto',
  })

  // 3. Gemini
  const gemReq = buildProtocolRequest({
    protocol: 'gemini',
    baseUrl: 'https://api.example.com',
    apiKey: 'sk-k',
    model: 'gemini-2.5-flash',
    systemContent: 'sys',
    history: [],
    userText: '是什么',
    images: [img],
    maxTokens: 300,
  })
  assert.deepEqual(gemReq.body.contents.at(-1), {
    role: 'user',
    parts: [
      { text: '是什么' },
      { inlineData: { mimeType: 'image/png', data: img.base64 } },
    ],
  })

  // 4. Anthropic
  const antReq = buildProtocolRequest({
    protocol: 'anthropic',
    baseUrl: 'https://api.example.com',
    apiKey: 'sk-k',
    model: 'claude-sonnet-4-5',
    systemContent: 'sys',
    history: [],
    userText: '识别一下',
    images: [img],
    maxTokens: 300,
  })
  assert.deepEqual(antReq.body.messages.at(-1), {
    role: 'user',
    content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: img.base64 } },
      { type: 'text', text: '识别一下' },
    ],
  })

  // 5. HTTP download + multi-turn media retention & configurable global media cache eviction
  const sentBodies = []
  let fakeClock = 10000
  const ai = new AiAssistant({
    aiEnabled: true,
    aiProtocol: 'gemini',
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-gem',
    aiModel: 'gemini-2.5-flash',
    aiKeepMediaInMemory: true,
    aiMemoryMediaCacheBytes: 10,
    nowFn: () => fakeClock,
    fetchImpl: async (url, init) => {
      if (url === 'https://multimedia.nt.qq.com.cn/pic.jpg') {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/octet-stream' }),
          async arrayBuffer() { return jpegBuf.buffer.slice(jpegBuf.byteOffset, jpegBuf.byteOffset + jpegBuf.byteLength) },
        }
      }
      sentBodies.push(JSON.parse(init.body))
      return makeJsonResponse({
        candidates: [{ content: { role: 'model', parts: [{ text: '这是一只柴犬。' }] } }],
      })
    },
  })

  const r1 = await ai.reply({
    sessionKey: 'qq:g1:u1',
    userText: '什么狗？',
    images: ['https://multimedia.nt.qq.com.cn/pic.jpg'],
    siteName: 'Site',
  })
  assert.equal(r1.text, '这是一只柴犬。')
  assert.equal(r1.imageCount, 1)
  assert.deepEqual(sentBodies[0].contents[0].parts[1], {
    inlineData: { mimeType: 'image/jpeg', data: jpegBuf.toString('base64') },
  })
  assert.equal(ai.getMemoryMediaBytes(), 6)

  fakeClock += 1000
  await ai.reply({
    sessionKey: 'qq:g1:u1',
    userText: '它耳朵是什么颜色？',
    siteName: 'Site',
  })
  assert.deepEqual(sentBodies[1].contents[0].parts[1], {
    inlineData: { mimeType: 'image/jpeg', data: jpegBuf.toString('base64') },
  })

  fakeClock += 1000
  await ai.reply({
    sessionKey: 'qq:g1:u2',
    userText: '这又是什么狗？',
    images: ['https://multimedia.nt.qq.com.cn/pic.jpg'],
    siteName: 'Site',
  })
  assert.equal(ai.getMemoryMediaBytes(), 6)
  fakeClock += 1000
  await ai.reply({
    sessionKey: 'qq:g1:u1',
    userText: '继续问',
    siteName: 'Site',
  })
  const evictedTurnJson = JSON.stringify(sentBodies[3])
  assert.equal(evictedTurnJson.includes(jpegBuf.toString('base64')), false)
  assert.ok(evictedTurnJson.includes('已按缓存上限释放'))

  // 6. aiKeepMediaInMemory=false immediately strips media to compact summary in turn 2
  const compactBodies = []
  const compactAi = new AiAssistant({
    aiEnabled: true,
    aiProtocol: 'gemini',
    aiBaseUrl: 'https://api.example.com',
    aiApiKey: 'sk-gem',
    aiModel: 'gemini-2.5-flash',
    aiKeepMediaInMemory: false,
    fetchImpl: async (_url, init) => {
      compactBodies.push(JSON.parse(init.body))
      return makeJsonResponse({
        candidates: [{ content: { role: 'model', parts: [{ text: '收到' }] } }],
      })
    },
  })
  await compactAi.reply({
    sessionKey: 's1',
    userText: '看图',
    images: [{ mimeType: 'image/jpeg', base64: jpegBuf.toString('base64') }],
  })
  await compactAi.reply({ sessionKey: 's1', userText: '继续' })
  assert.equal(JSON.stringify(compactBodies[1]).includes(jpegBuf.toString('base64')), false)
  assert.ok(compactBodies[1].contents[0].parts[0].text.includes('[附带 1 张图片]'))
})

test('attachments module normalizes QQ direct image URLs, converts TIFF->PNG, and handles BMP/SVG/AVIF/HEIC images', async () => {
  // 0. Direct URL normalization for QQ official bot images
  assert.equal(normalizeMediaUrl('https://multimedia.nt.qq.com.cn/a.png'), 'https://multimedia.nt.qq.com.cn/a.png')
  assert.equal(normalizeMediaUrl('//gchat.qpic.cn/gchatpic_new/a.jpg'), 'https://gchat.qpic.cn/gchatpic_new/a.jpg')
  assert.equal(normalizeMediaUrl('multimedia.nt.qq.com.cn/download?appid=1'), 'https://multimedia.nt.qq.com.cn/download?appid=1')
  assert.equal(normalizeMediaUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA')
  assert.equal(normalizeMediaUrl('legacy_hash.tif'), null)
  assert.equal(resolveDirectMediaSource('gchat.qpic.cn/test.png'), 'https://gchat.qpic.cn/test.png')

  // 1. Real TIFF binary -> PNG via pure-JS UTIF + pngjs
  const rgba2x2 = new Uint8Array([
    255, 0, 0, 255, 0, 255, 0, 255,
    0, 0, 255, 255, 255, 255, 255, 255,
  ])
  const tiffBuf = Buffer.from(UTIF.encodeImage(rgba2x2, 2, 2))
  assert.equal(detectBufferFormat(tiffBuf).kind, 'image_tiff')
  const tiffPng = convertTiffBufferToPng(tiffBuf)
  assert.equal(tiffPng.mimeType, 'image/png')
  const decodedPng = Buffer.from(tiffPng.base64, 'base64')
  assert.equal(detectBufferFormat(decodedPng).mimeType, 'image/png')

  // 2. BMP vs non-BMP plain text starting with "BM"
  const fakeBmp = Buffer.alloc(54)
  fakeBmp[0] = 0x42
  fakeBmp[1] = 0x4d
  fakeBmp.writeUInt32LE(40, 14)
  assert.equal(detectBufferFormat(fakeBmp).mimeType, 'image/bmp')
  assert.equal(detectBufferFormat(Buffer.from('BM25 ranking algorithm explanation in plain text')).kind, 'unsupported')

  // 3. AVIF / HEIC / SVG detection
  const avifBuf = Buffer.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0])
  const heicBuf = Buffer.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0])
  const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')

  assert.equal(detectBufferFormat(avifBuf).kind, 'image_avif')
  assert.equal(detectBufferFormat(heicBuf).kind, 'image_heif')
  assert.equal(detectBufferFormat(svgBuf, { declaredMime: 'image/svg+xml' }).kind, 'image_svg')

  // 4. processImageAttachments: protocol-less QQ image URL -> TIFF converted to PNG, BMP via Puppeteer hook, SVG unsupported without Puppeteer
  const fakeFetch = async (url) => {
    if (url === 'https://cdn.example.com/photo.tif') {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/octet-stream' }),
        async arrayBuffer() { return tiffBuf.buffer.slice(tiffBuf.byteOffset, tiffBuf.byteOffset + tiffBuf.byteLength) },
      }
    }
    return { ok: false, status: 404, headers: new Headers(), async arrayBuffer() { return new ArrayBuffer(0) } }
  }

  const processed = await processImageAttachments({
    imageSources: [
      'cdn.example.com/photo.tif',
      `data:image/bmp;base64,${fakeBmp.toString('base64')}`,
      `data:image/svg+xml;base64,${svgBuf.toString('base64')}`,
    ],
    protocol: 'openai_chat',
    fetchImpl: fakeFetch,
    puppeteerConvertImpl: async (_buf, mime) => (
      mime === 'image/bmp'
        ? { mimeType: 'image/png', base64: decodedPng.toString('base64'), byteLength: decodedPng.length }
        : null
    ),
  })
  assert.equal(processed.images.length, 2)
  assert.equal(processed.images[0].mimeType, 'image/png')
  assert.equal(processed.images[1].mimeType, 'image/png')
  assert.equal(processed.notes.length, 1)
  assert.ok(processed.notes[0].includes('image/svg+xml'))
})

test('model matcher supports separator-free abbreviations, token prefixes, slang aliases, and false-positive guards', async () => {
  const catalog = [
    'gemini-4-carbon',
    'gemini-4-carbon-thinking',
    'gemini-4-neon',
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-40-carbon',
    'gpt-4o',
    'gpt-4o-mini',
    'gpt-4-turbo-chat',
    'claude-sonnet-4-5',
    'claude-opus-4-6',
    'deepseek-r1',
    'deepseek-v3',
    'nano-banana-pro',
    'test-2024-claude',
    'v14-chat',
    'foo-14c-bar',
  ].map((model_name, _origIndex) => ({ model_name, _origIndex }))

  const pick = (kw, opts = {}) => filterAndRankModels(catalog, kw, opts).map((m) => m.model_name)

  assert.deepEqual(pick('4c'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('4-c'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('g4c'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('gem4c'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('gemini 4 carbon'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('gemini4carbon'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('4n'), ['gemini-4-neon'])

  assert.deepEqual(pick('25p'), ['gemini-2.5-pro'])
  assert.deepEqual(pick('2.5p'), ['gemini-2.5-pro'])
  assert.deepEqual(pick('g25p'), ['gemini-2.5-pro'])
  assert.deepEqual(pick('pro 2.5'), ['gemini-2.5-pro'])
  assert.deepEqual(pick('4om'), ['gpt-4o-mini'])
  assert.deepEqual(pick('c45s'), ['claude-sonnet-4-5'])
  assert.deepEqual(pick('45s'), ['claude-sonnet-4-5'])
  assert.deepEqual(pick('gpt-4o'), ['gpt-4o'])
  assert.deepEqual(pick('rbon'), ['gemini-4-carbon', 'gemini-4-carbon-thinking', 'gemini-40-carbon'])
  assert.deepEqual(pick('xyz999'), [])

  assert.deepEqual(pick('4碳'), ['gemini-4-carbon'])
  assert.deepEqual(pick('碳'), ['gemini-4-carbon'])
  assert.deepEqual(pick('4氖'), ['gemini-4-neon'])
  assert.deepEqual(pick('哈基米4c'), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(pick('4c思考'), ['gemini-4-carbon-thinking'])
  assert.deepEqual(pick('4碳思考'), ['gemini-4-carbon-thinking'])
  assert.deepEqual(pick('4.6大杯'), ['claude-opus-4-6'])
  assert.deepEqual(pick('4.5中杯'), ['claude-sonnet-4-5'])
  assert.deepEqual(pick('2.5闪'), ['gemini-2.5-flash'])
  assert.deepEqual(pick('ds'), ['deepseek-r1', 'deepseek-v3'])
  assert.deepEqual(pick('dsr1'), ['deepseek-r1'])
  assert.deepEqual(pick('ds3'), ['deepseek-v3'])
  assert.deepEqual(pick('大香蕉'), ['nano-banana-pro'])

  assert.deepEqual(pick('哈基米', { modelAliases: [] }), [])
  assert.deepEqual(pick('4c', { modelAliases: [] }), ['gemini-4-carbon', 'gemini-4-carbon-thinking'])
  assert.deepEqual(
    pick('4c', { modelAliases: [{ aliases: '主力,4c', target: 'gemini-4-carbon' }] }),
    ['gemini-4-carbon']
  )
  assert.deepEqual(
    pick('主力', { modelAliases: [{ aliases: '主力,4c', target: 'gemini-4-carbon' }] }),
    ['gemini-4-carbon']
  )

  assert.deepEqual(
    pick('c', { modelAliases: [{ aliases: 'c', target: 'claude' }] }),
    ['claude-sonnet-4-5', 'claude-opus-4-6', 'test-2024-claude']
  )
  assert.deepEqual(
    pick('4c', { modelAliases: [{ aliases: 'c', target: 'claude' }] }),
    ['gemini-4-carbon', 'gemini-4-carbon-thinking']
  )

  assert.deepEqual(
    pick('4c', { modelAliases: [{ aliases: '4c', target: 'nonexistent-model' }] }),
    ['gemini-4-carbon', 'gemini-4-carbon-thinking']
  )

  assert.equal(pick('', { hiddenModelKeywords: ['test'] }).includes('test-2024-claude'), false)
  assert.deepEqual(
    pick('claude', { hiddenModelKeywords: ['test'] }),
    ['claude-sonnet-4-5', 'claude-opus-4-6', 'test-2024-claude']
  )

  const detailUrls = []
  const client = new NewApiClient({
    baseUrl: 'http://new-api:3000',
    authMode: 'pat',
    pat: 'nap_test',
    fetchImpl: async (url) => {
      if (url.includes('/api/perf-metrics/summary')) {
        return makeJsonResponse({
          success: true,
          data: {
            summary: { success_rate: 99, avg_latency_ms: 800, avg_tps: 90 },
            models: [
              { model_name: 'gemini-4-carbon', success_rate: 99.5, avg_latency_ms: 700, avg_tps: 95, recent_success_series: [] },
              { model_name: 'test-2024-claude', success_rate: 98.0, avg_latency_ms: 900, avg_tps: 70, recent_success_series: [] },
            ],
          },
        })
      }
      if (url.includes('/api/perf-metrics?')) {
        detailUrls.push(url)
        return makeJsonResponse({
          success: true,
          data: {
            series: [{ ts: 1, success_rate: 99.5, avg_ttft_ms: 320 }],
            groups: [{ group: 'default', success_rate: 99.5, avg_ttft_ms: 320, avg_latency_ms: 700, avg_tps: 95 }],
          },
        })
      }
      if (url.endsWith('/api/status')) {
        return makeJsonResponse({ success: true, data: { system_name: 'Demo' } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })

  const res = await client.getModelStatus({ keyword: '4c', window: '6h' })
  assert.deepEqual(res.models.map((m) => m.model_name), ['gemini-4-carbon'])
  assert.equal(res.models[0].avg_ttft_ms, 320)
  assert.equal(detailUrls.length, 1)
  assert.ok(detailUrls[0].includes('model=gemini-4-carbon'))
  assert.ok(detailUrls[0].includes('hours=6'))
})

test('pricing module parses tiered_expr and standard new-api pricing, converts RMB, filters by mode/slang, and renders cards', async () => {
  // 1. parseBillingExpr: per-request (empty free), per-token (with cache), and multi-tier
  const reqExpr = parseBillingExpr('c > 0 ? tier("request", fixed(22)) : tier("empty", fixed(0))')
  assert.equal(reqExpr.kind, 'per_request')
  assert.equal(reqExpr.requestPrice, 22)
  assert.equal(reqExpr.emptyFree, true)

  const tokExpr = parseBillingExpr('tier("base", p * 16 + c * 80 + cr * 0.8 + cc * 20 + cc1h * 32)')
  assert.equal(tokExpr.kind, 'per_token')
  assert.equal(tokExpr.input, 16)
  assert.equal(tokExpr.output, 80)
  assert.equal(tokExpr.cacheRead, 0.8)
  assert.equal(tokExpr.cacheWrite, 20)
  assert.equal(tokExpr.cacheWrite1h, 32)
  assert.equal(tokExpr.tiered, false)

  const multiTier = parseBillingExpr('len <= 200000 ? tier("<=200k", p * 3 + c * 15) : tier(">200k", p * 6 + c * 22.5)')
  assert.equal(multiTier.kind, 'per_token')
  assert.equal(multiTier.input, 3)
  assert.equal(multiTier.output, 15)
  assert.equal(multiTier.tiered, true)

  // 2. resolveModelPricing: tiered_expr with custom RMB conversion + standard ratio/fixed fallback
  const statusMeta = { quota_display_type: 'USD', usd_exchange_rate: 1, price: 0.01, system_name: 'Demo API' }
  const vendorMap = new Map([[-1002, 'Anthropic'], [-1012, 'OpenAI']])
  const resolvedReq = resolveModelPricing({
    model_name: 'gpt-image-1',
    vendor_id: -1012,
    quota_type: 0,
    model_ratio: 37.5,
    enable_groups: ['default'],
    billing_mode: 'tiered_expr',
    billing_expr: 'c > 0 ? tier("request", fixed(22)) : tier("empty", fixed(0))',
  }, { groupRatioMap: { default: 1 }, vendorMap, statusMeta })
  assert.equal(resolvedReq.kind, 'per_request')
  assert.equal(resolvedReq.primaryText, '$22/次')
  assert.equal(resolvedReq.rmbText, '约 ¥0.22/次')
  assert.equal(resolvedReq.extraText, '空回免费')
  assert.equal(resolvedReq.vendor, 'OpenAI')

  const resolvedTok = resolveModelPricing({
    model_name: 'claude-opus-4-6',
    vendor_id: -1002,
    quota_type: 0,
    model_ratio: 37.5,
    enable_groups: ['default'],
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 350 + c * 1750 + cr * 35 + cc * 437.5 + cc1h * 700)',
  }, { groupRatioMap: { default: 1 }, vendorMap, statusMeta })
  assert.equal(resolvedTok.kind, 'per_token')
  assert.equal(resolvedTok.primaryText, '输 $350 / 出 $1750 /1M')
  assert.equal(resolvedTok.rmbText, '约 ¥3.5 / ¥17.5 /1M')
  assert.ok(resolvedTok.extraText.includes('缓存读 $35'))

  const resolvedStd = resolveModelPricing({
    model_name: 'gpt-4o-mini',
    quota_type: 0,
    model_ratio: 0.075,
    completion_ratio: 4,
    enable_groups: ['default'],
  }, { groupRatioMap: { default: 1 }, vendorMap, statusMeta: { quota_display_type: 'USD', usd_exchange_rate: 1, price: 1 } })
  assert.equal(resolvedStd.kind, 'per_token')
  assert.equal(resolvedStd.primaryText, '输 $0.15 / 出 $0.6 /1M')
  assert.equal(resolvedStd.rmbText, '')

  // 3. parsePricingQuery
  assert.deepEqual(parsePricingQuery('按次 claude'), { modeFilter: 'per_request', keyword: 'claude' })
  assert.deepEqual(parsePricingQuery('opus 按量'), { modeFilter: 'per_token', keyword: 'opus' })
  assert.deepEqual(parsePricingQuery('image'), { modeFilter: '', keyword: 'image' })

  // 4. NewApiClient.getModelPricing calls /api/pricing WITHOUT admin auth & supports slang + mode filter
  const authHeadersSeen = []
  const client = new NewApiClient({
    baseUrl: 'http://new-api:3000',
    authMode: 'pat',
    pat: 'nap_secret',
    fetchImpl: async (url, init) => {
      if (url.endsWith('/api/pricing')) {
        authHeadersSeen.push(init?.headers?.Authorization || '')
        return makeJsonResponse({
          success: true,
          group_ratio: { default: 1 },
          vendors: [{ id: -1002, name: 'Anthropic' }, { id: -1012, name: 'OpenAI' }],
          data: [
            {
              model_name: 'claude-opus-4-6-per-call',
              vendor_id: -1002,
              quota_type: 0,
              enable_groups: ['default'],
              billing_mode: 'tiered_expr',
              billing_expr: 'c > 0 ? tier("request", fixed(25)) : tier("empty", fixed(0))',
            },
            {
              model_name: 'claude-opus-4-6',
              vendor_id: -1002,
              quota_type: 0,
              enable_groups: ['default'],
              billing_mode: 'tiered_expr',
              billing_expr: 'tier("base", p * 350 + c * 1750 + cr * 35 + cc * 437.5 + cc1h * 700)',
            },
            {
              model_name: 'gpt-image-1',
              vendor_id: -1012,
              quota_type: 0,
              enable_groups: ['default'],
              billing_mode: 'tiered_expr',
              billing_expr: 'c > 0 ? tier("request", fixed(22)) : tier("empty", fixed(0))',
            },
          ],
        })
      }
      if (url.endsWith('/api/status')) {
        return makeJsonResponse({ success: true, data: statusMeta })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })

  const allRes = await client.getModelPricing({ query: '' })
  assert.deepEqual(authHeadersSeen, [''])
  assert.equal(allRes.totalPublic, 3)
  assert.equal(allRes.perRequestCount, 2)
  assert.equal(allRes.perTokenCount, 1)

  const reqOnly = await client.getModelPricing({ query: '按次 大克' })
  assert.deepEqual(reqOnly.models.map((m) => m.model_name), ['claude-opus-4-6-per-call'])

  const textOut = formatPricingText(allRes)
  assert.ok(textOut.includes('1 RMB = 100 额度'))
  assert.ok(textOut.includes('$25/次'))
  assert.ok(textOut.includes('约 ¥0.25/次'))
  assert.ok(textOut.includes('输 $350 / 出 $1750 /1M'))

  const html = buildPricingHtml(allRes)
  assert.ok(html.includes('模型价格速查表'))
  assert.ok(html.includes('claude-opus-4-6-per-call'))
  assert.ok(html.includes('约 ¥0.22/次'))
})

test('multi-bot multi-site routing isolates clients, credentials, shop, admins, AI, and bindings while staying backward-compatible', async () => {
  const makeChain = (meta = {}) => {
    const node = { ...meta }
    const chain = {
      _meta: node,
      role(v) { node.role = v; return chain },
      default(v) { node.default = v; return chain },
      description(v) { node.description = v; return chain },
      min(v) { node.min = v; return chain },
      max(v) { node.max = v; return chain },
      step(v) { node.step = v; return chain },
      required() { node.required = true; return chain },
    }
    return chain
  }
  const fakeKoishi = {
    Schema: {
      intersect: (list) => makeChain({ kind: 'intersect', list }),
      union: (list) => makeChain({ kind: 'union', list }),
      object: (fields) => makeChain({ kind: 'object', fields }),
      string: () => makeChain({ kind: 'string' }),
      boolean: () => makeChain({ kind: 'boolean' }),
      natural: () => makeChain({ kind: 'natural' }),
      number: () => makeChain({ kind: 'number' }),
      array: (item) => makeChain({ kind: 'array', item }),
      const: (val) => makeChain({ kind: 'const', val }),
    },
    h: { image: (buf, mime) => ({ type: 'image', buf, mime }) },
  }

  const origLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === 'koishi') return fakeKoishi
    return origLoad.call(this, request, parent, isMain)
  }
  let plugin
  try {
    delete require.cache[require.resolve('../src/index')]
    plugin = require('../src/index')
  } finally {
    Module._load = origLoad
  }

  const commands = new Map()
  const middlewares = []
  const tables = { newapi_binding: [], newapi_group_member: [] }
  // Pre-seed legacy binding row WITHOUT siteId for Bot 1 backward compatibility
  tables.newapi_binding.push({
    id: 1,
    platform: 'qq',
    openId: 'LEGACY_USER_BOT1',
    scene: 'group',
    newApiUserId: 10,
    newApiUsername: 'shared_name',
  })

  const fakeCtx = {
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
    model: { extend() {} },
    database: {
      async get(table, query) {
        const list = tables[table] || []
        return list.filter((row) => Object.entries(query).every(([k, v]) => row[k] === v))
      },
      async set(table, query, patch) {
        const list = tables[table] || []
        for (const row of list) {
          if (Object.entries(query).every(([k, v]) => row[k] === v)) Object.assign(row, patch)
        }
      },
      async create(table, row) {
        if (!tables[table]) tables[table] = []
        const rec = { id: tables[table].length + 10, ...row }
        tables[table].push(rec)
        return rec
      },
      async remove(table, query) {
        const list = tables[table] || []
        for (let i = list.length - 1; i >= 0; i--) {
          if (Object.entries(query).every(([k, v]) => list[i][k] === v)) list.splice(i, 1)
        }
      },
    },
    middleware(fn, prepend) { middlewares.push({ fn, prepend: Boolean(prepend) }) },
    on() {},
    command(def) {
      const cmdName = def.split(/\s+/)[0]
      const entry = { def, aliases: [], shortcuts: [], handler: null }
      commands.set(cmdName, entry)
      const chain = {
        alias(...names) { entry.aliases.push(...names); return chain },
        shortcut(pattern, cfg) { entry.shortcuts.push({ pattern, cfg }); return chain },
        action(fn) { entry.handler = fn; return chain },
      }
      return chain
    },
  }

  const fetched = []
  plugin.apply(fakeCtx, {
    baseUrl: 'https://site1.example.com',
    authMode: 'pat',
    pat: 'nap_site1_secret',
    adminUserIds: ['ADMIN_SITE1'],
    shopUrl: 'https://shop1.example.com',
    shopName: '站点一铺子',
    aiEnabled: true,
    aiBaseUrl: 'https://ai1.example.com',
    aiApiKey: 'sk-ai1',
    aiModel: 'gpt-4o-mini',
    preventDuplicateBind: true,
    cooldownSeconds: 0,
    defaultBotIds: ['APP_BOT_1'],
    extraSites: [
      {
        siteId: 'site2',
        botIds: ['APP_BOT_2'],
        baseUrl: 'https://site2.example.com',
        authMode: 'pat',
        pat: 'nap_site2_secret',
        adminUserIds: ['ADMIN_SITE2'],
        // Intentionally omit shopUrl & aiEnabled to prove zero credential/shop leak from Site 1!
      },
    ],
    fetchImpl: async (url, init) => {
      fetched.push({ url, auth: init?.headers?.Authorization || '' })
      if (url.startsWith('https://site1.example.com/api/status')) {
        return makeJsonResponse({ success: true, data: { system_name: 'Site One', quota_per_unit: 500000, quota_display_type: 'USD' } })
      }
      if (url.startsWith('https://site2.example.com/api/status')) {
        return makeJsonResponse({ success: true, data: { system_name: 'Site Two', quota_per_unit: 500000, quota_display_type: 'USD' } })
      }
      if (url.startsWith('https://site1.example.com/api/user/10')) {
        return makeJsonResponse({ success: true, data: { id: 10, username: 'shared_name', group: 'vip1', status: 1, quota: 1000000, used_quota: 0, request_count: 1 } })
      }
      if (url.startsWith('https://site2.example.com/api/user/10')) {
        return makeJsonResponse({ success: true, data: { id: 10, username: 'shared_name', group: 'vip2', status: 1, quota: 2500000, used_quota: 0, request_count: 2 } })
      }
      if (url.startsWith('https://site2.example.com/api/user/search')) {
        return makeJsonResponse({ success: true, data: { total: 1, items: [{ id: 10, username: 'shared_name', group: 'vip2' }] } })
      }
      return makeJsonResponse({ success: true, data: {} })
    },
  })

  const bot1Session = (overrides = {}) => ({
    platform: 'qq',
    selfId: 'APP_BOT_1',
    bot: { config: { id: 'APP_BOT_1' } },
    userId: 'LEGACY_USER_BOT1',
    isDirect: true,
    ...overrides,
  })
  const bot2Session = (overrides = {}) => ({
    platform: 'qq',
    selfId: 'APP_BOT_2',
    bot: { config: { id: 'APP_BOT_2' } },
    userId: 'USER_BOT2',
    isDirect: true,
    ...overrides,
  })
  const bot2GuildSession = (overrides = {}) => ({
    platform: 'qqguild',
    selfId: 'GUILD_SUB_ID_2',
    bot: { parent: { config: { id: 'APP_BOT_2' } } },
    userId: 'USER_BOT2_GUILD',
    isDirect: true,
    ...overrides,
  })

  // 1. Legacy binding works seamlessly on Bot 1 -> hits Site 1 with Site 1 PAT
  const bal1 = await commands.get('余额').handler({ session: bot1Session() })
  assert.ok(bal1.includes('Site One'))
  assert.ok(bal1.includes('$2.00'))
  assert.ok(fetched.some((f) => f.url.startsWith('https://site1.example.com/api/user/10') && f.auth === 'Bearer nap_site1_secret'))

  // 2. Bot 2 binds same newApiUserId=10 on Site 2 (not blocked by Site 1's preventDuplicateBind!)
  const bind2 = await commands.get('绑定').handler({ session: bot2Session() }, 'shared_name')
  assert.ok(bind2.includes('绑定成功'))
  assert.ok(bind2.includes('vip2'))
  const bal2 = await commands.get('余额').handler({ session: bot2Session() })
  assert.ok(bal2.includes('Site Two'))
  assert.ok(bal2.includes('$5.00'))
  assert.ok(fetched.some((f) => f.url.startsWith('https://site2.example.com/api/user/10') && f.auth === 'Bearer nap_site2_secret'))

  // 3. QQGuild sub-bot routes to Site 2 via parent.config.id, and 我的ID shows AppID & siteId
  const myId2 = await commands.get('我的ID').handler({ session: bot2GuildSession() })
  assert.ok(myId2.includes('APP_BOT_2'))
  assert.ok(myId2.includes('site2'))

  // 4. Isolation: Site 2 does NOT leak Site 1 shopUrl, admins, or AI
  const shop2 = await commands.get('充值').handler({ session: bot2Session() })
  assert.ok(shop2.includes('尚未在插件配置页设置充值铺子地址'))
  const crossAdminDenied = await commands.get('强制解绑').handler({
    session: bot2Session({ userId: 'ADMIN_SITE1' }),
  }, '10')
  assert.ok(crossAdminDenied.includes('仅管理员'))

  const aiMw = middlewares.find((m) => !m.prepend).fn
  const aiBot2Next = await aiMw(bot2Session({ elements: [{ type: 'text', attrs: { content: '你好' } }] }), () => 'PASSED_NEXT')
  assert.equal(aiBot2Next, 'PASSED_NEXT', 'Site 2 without aiEnabled must NOT use Site 1 AI credentials')

  // 5. Site 2 admin 强制解绑 10 removes ONLY Site 2 binding and preserves Site 1 legacy binding
  const forceUnbind2 = await commands.get('强制解绑').handler({
    session: bot2Session({ userId: 'ADMIN_SITE2' }),
  }, '10')
  assert.ok(forceUnbind2.includes('已清理 1 条'))
  assert.equal(tables.newapi_binding.length, 1)
  assert.equal(tables.newapi_binding[0].openId, 'LEGACY_USER_BOT1')

  // 6. Strict defaultBotIds ignores unknown bot AppID cleanly
  const unknownOut = await commands.get('菜单').handler({
    session: { platform: 'qq', selfId: 'APP_UNKNOWN', bot: { config: { id: 'APP_UNKNOWN' } }, userId: 'U9', isDirect: true },
  })
  assert.equal(unknownOut, undefined)
})

test('group moderation resolves OpenID via mentions/quote/message cache without calling gated getGuildMemberList, cleans departed members, serializes DB writes, and backs off 11253', async () => {
  const makeChain = (meta = {}) => {
    const node = { ...meta }
    const chain = {
      _meta: node,
      role(v) { node.role = v; return chain },
      default(v) { node.default = v; return chain },
      description(v) { node.description = v; return chain },
      min(v) { node.min = v; return chain },
      max(v) { node.max = v; return chain },
      step(v) { node.step = v; return chain },
      required() { node.required = true; return chain },
    }
    return chain
  }
  const fakeKoishi = {
    Schema: {
      intersect: (list) => makeChain({ kind: 'intersect', list }),
      union: (list) => makeChain({ kind: 'union', list }),
      object: (fields) => makeChain({ kind: 'object', fields }),
      string: () => makeChain({ kind: 'string' }),
      boolean: () => makeChain({ kind: 'boolean' }),
      natural: () => makeChain({ kind: 'natural' }),
      number: () => makeChain({ kind: 'number' }),
      array: (item) => makeChain({ kind: 'array', item }),
      const: (val) => makeChain({ kind: 'const', val }),
    },
    h: { image: (buf, mime) => ({ type: 'image', buf, mime }) },
  }

  const origLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === 'koishi') return fakeKoishi
    return origLoad.call(this, request, parent, isMain)
  }
  let plugin
  try {
    delete require.cache[require.resolve('../src/index')]
    plugin = require('../src/index')
  } finally {
    Module._load = origLoad
  }

  const commands = new Map()
  const middlewares = []
  const eventHandlers = new Map()
  const tables = {
    newapi_binding: [],
    newapi_group_member: [],
  }
  let activeDbWrites = 0
  let maxConcurrentDbWrites = 0
  const trackWrite = async (fn) => {
    activeDbWrites += 1
    if (activeDbWrites > maxConcurrentDbWrites) maxConcurrentDbWrites = activeDbWrites
    await new Promise((r) => setTimeout(r, 2))
    try {
      return fn()
    } finally {
      activeDbWrites -= 1
    }
  }
  const fakeCtx = {
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
    model: { extend() {} },
    database: {
      async get(table, query) {
        return (tables[table] || []).filter((row) => Object.entries(query).every(([k, v]) => row[k] === v))
      },
      async set(table, query, patch) {
        return trackWrite(() => {
          for (const row of tables[table] || []) {
            if (Object.entries(query).every(([k, v]) => row[k] === v)) Object.assign(row, patch)
          }
        })
      },
      async create(table, row) {
        return trackWrite(() => {
          if (!tables[table]) tables[table] = []
          const rec = { id: tables[table].length + 1, ...row }
          tables[table].push(rec)
          return rec
        })
      },
      async remove(table, query) {
        return trackWrite(() => {
          const list = tables[table] || []
          for (let i = list.length - 1; i >= 0; i--) {
            if (Object.entries(query).every(([k, v]) => list[i][k] === v)) list.splice(i, 1)
          }
        })
      },
    },
    middleware(fn, prepend) { middlewares.push({ fn, prepend: Boolean(prepend) }) },
    on(event, fn) {
      if (!eventHandlers.has(event)) eventHandlers.set(event, [])
      eventHandlers.get(event).push(fn)
    },
    command(def) {
      const cmdName = def.split(/\s+/)[0]
      const entry = { def, aliases: [], shortcuts: [], handler: null }
      commands.set(cmdName, entry)
      const chain = {
        alias(...names) { entry.aliases.push(...names); return chain },
        shortcut(pattern, cfg) { entry.shortcuts.push({ pattern, cfg }); return chain },
        action(fn) { entry.handler = fn; return chain },
      }
      return chain
    },
  }

  plugin.apply(fakeCtx, {
    adminUserIds: ['ADMIN_OPENID'],
    moderationEnabled: true,
    cooldownSeconds: 0,
  })

  const modMw = middlewares.find((m) => m.prepend).fn
  const modActions = []
  let listCalls = 0
  let getMemberCalls = 0
  const fakeBot = {
    config: { id: 'BOT_APP_1' },
    async getGuildMemberList() {
      listCalls += 1
      throw new Error('must not call gated getGuildMemberList')
    },
    async getGuildMember() {
      getMemberCalls += 1
      const e = new Error('应用无接口访问权限')
      e.response = { data: { code: 11253, err_code: 40012010, message: '应用无接口访问权限' } }
      throw e
    },
    async muteGuildMember(gid, uid, dur) { modActions.push({ op: 'mute', gid, uid, dur }) },
    async kickGuildMember(gid, uid) { modActions.push({ op: 'kick', gid, uid }) },
  }

  const adminBase = {
    platform: 'qq',
    selfId: 'BOT_APP_1',
    isDirect: false,
    guildId: 'GRP_AUTO',
    channelId: 'GRP_AUTO',
    userId: 'ADMIN_OPENID',
    bot: fakeBot,
  }

  // 0. guild-added never calls gated getGuildMemberList
  for (const fn of eventHandlers.get('guild-added') || []) {
    await fn({ ...adminBase, send: async () => ['ok'] })
  }
  assert.equal(listCalls, 0)

  // 1. Burst of GROUP_MESSAGE_CREATE events caches member OpenIDs, group nicknames, AND admin roles with serialized DB writes
  const burstMessages = [
    {
      messageId: 'M_1',
      userId: '11111111111111111111111111111111',
      qq: { d: { author: { member_openid: '11111111111111111111111111111111', username: '原昵称小明', member_nickname: '小明', member_role: 'member' } } },
      elements: [{ type: 'text', attrs: { content: '大家好' } }],
    },
    {
      messageId: 'M_2',
      userId: '22222222222222222222222222222222',
      qq: { d: { author: { member_openid: '22222222222222222222222222222222', username: 'John Doe', member_role: 'member' } } },
      elements: [{ type: 'text', attrs: { content: 'hello' } }],
    },
    {
      messageId: 'M_3',
      userId: '33333333333333333333333333333333',
      qq: { d: { author: { member_openid: '33333333333333333333333333333333', username: '重名同学', member_role: 'member' } } },
      elements: [{ type: 'text', attrs: { content: '一号发言' } }],
    },
    {
      messageId: 'M_4',
      userId: '44444444444444444444444444444444',
      qq: { d: { author: { member_openid: '44444444444444444444444444444444', username: '重名同学', member_role: 'member' } } },
      elements: [{ type: 'text', attrs: { content: '二号发言' } }],
    },
    {
      messageId: 'M_5',
      userId: 'OPENID_GRP_ADMIN_00000000000001',
      qq: { d: { author: { member_openid: 'OPENID_GRP_ADMIN_00000000000001', username: '群管甲', member_role: 'admin' } } },
      elements: [{ type: 'text', attrs: { content: '巡逻一下' } }],
    },
  ]
  await Promise.all(burstMessages.map((msg) => modMw({ ...adminBase, ...msg }, () => {})))
  // Wait for serialized background DB drain to complete
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(maxConcurrentDbWrites, 1, 'member DB writes must be strictly serialized to avoid SQLite lock contention')
  assert.equal(tables.newapi_group_member.length, 5)

  // 2. Protocol <at id="..."/> from GROUP_MESSAGE_CREATE directly resolves target OpenID even for someone who NEVER spoke
  const directMentionOut = await commands.get('禁言').handler({
    session: {
      ...adminBase,
      elements: [
        { type: 'at', attrs: { id: 'BOT_APP_1' } },
        { type: 'text', attrs: { content: ' 禁言 ' } },
        { type: 'at', attrs: { id: '99999999999999999999999999999999', name: '潜水员' } },
        { type: 'text', attrs: { content: ' 12m' } },
      ],
      qq: {
        d: {
          mentions: [
            { member_openid: '99999999999999999999999999999999', username: '潜水员' },
          ],
        },
      },
    },
  }, '<at id="99999999999999999999999999999999"/> 12m')
  assert.ok(directMentionOut.includes('12 分钟'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_AUTO', uid: '99999999999999999999999999999999', dur: 12 * 60 * 1000 })

  // 3. Cached nickname lookups (including group card member_nickname & multi-word name) hit cache with ZERO getGuildMemberList calls
  const nickMuteOut = await commands.get('禁言').handler({ session: adminBase }, '@小明 30m')
  assert.ok(nickMuteOut.includes('小明'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_AUTO', uid: '11111111111111111111111111111111', dur: 30 * 60 * 1000 })

  const spaceNickMuteOut = await commands.get('禁言').handler({ session: adminBase }, '@John Doe 20m')
  assert.ok(spaceNickMuteOut.includes('John Doe'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_AUTO', uid: '22222222222222222222222222222222', dur: 20 * 60 * 1000 })
  assert.equal(listCalls, 0)

  // 4. Ambiguous duplicate nickname refuses blind mute; once one departs via guild-member-removed, the remaining one resolves cleanly!
  const prevCount = modActions.length
  const ambigOut = await commands.get('禁言').handler({ session: adminBase }, '@重名同学 10m')
  assert.equal(modActions.length, prevCount)
  assert.ok(ambigOut.includes('多个昵称'))
  assert.ok(ambigOut.includes('33333333333333333333333333333333'))
  assert.ok(ambigOut.includes('44444444444444444444444444444444'))

  for (const fn of eventHandlers.get('guild-member-removed') || []) {
    await fn({ ...adminBase, userId: '33333333333333333333333333333333' })
  }
  const afterLeaveMute = await commands.get('禁言').handler({ session: adminBase }, '@重名同学 10m')
  assert.ok(afterLeaveMute.includes('重名同学'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_AUTO', uid: '44444444444444444444444444444444', dur: 10 * 60 * 1000 })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(tables.newapi_group_member.some((r) => r.openId === '33333333333333333333333333333333'), false)

  // 5. Group admin role learned from GROUP_MESSAGE_CREATE works even if later command lacks member_role; kicking also cleans cache/DB
  const groupAdminKick = await commands.get('踢人').handler({
    session: { ...adminBase, userId: 'OPENID_GRP_ADMIN_00000000000001' },
  }, '@小明')
  assert.ok(groupAdminKick.includes('已将 小明 移出群聊'))
  assert.deepEqual(modActions.at(-1), { op: 'kick', gid: 'GRP_AUTO', uid: '11111111111111111111111111111111' })
  assert.equal(getMemberCalls, 0, 'cached role from GROUP_MESSAGE_CREATE must avoid calling gated getGuildMember')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(tables.newapi_group_member.some((r) => r.openId === '11111111111111111111111111111111'), false)

  // 6. getGuildMember 11253 triggers runtime-level backoff (called once, not repeated for other unknown-role users)
  const deny1 = await commands.get('禁言').handler({
    session: { ...adminBase, userId: 'UNKNOWN_USER_A' },
  }, '@John Doe 5m')
  const deny2 = await commands.get('禁言').handler({
    session: { ...adminBase, userId: 'UNKNOWN_USER_B' },
  }, '@John Doe 5m')
  assert.ok(deny1.includes('仅管理员'))
  assert.ok(deny2.includes('仅管理员'))
  assert.equal(getMemberCalls, 1, '11253 from getGuildMember must back off at runtime level')

  // 7. Reply/quote with direct quote.user.id + duration only ("禁言 15m") AND quote fallback via recentGroupMessages
  const quoteMuteOut = await commands.get('禁言').handler({
    session: {
      ...adminBase,
      quote: { user: { id: '66666666666666666666666666666666', name: '被引用者' }, content: '违规内容' },
    },
  }, '15m')
  assert.ok(quoteMuteOut.includes('被引用者'))
  assert.deepEqual(modActions.at(-1), { op: 'mute', gid: 'GRP_AUTO', uid: '66666666666666666666666666666666', dur: 15 * 60 * 1000 })

  await modMw({
    ...adminBase,
    messageId: 'M_SPAM_1',
    userId: '55555555555555555555555555555555',
    author: { name: '刷屏党' },
    elements: [{ type: 'text', attrs: { content: '这是一条违规刷屏消息' } }],
  }, () => {})
  const quoteKickOut = await commands.get('踢人').handler({
    session: {
      ...adminBase,
      quote: { member: { nick: '刷屏党' }, content: '这是一条违规刷屏消息' },
    },
  }, '')
  assert.ok(quoteKickOut.includes('刷屏党'))
  assert.deepEqual(modActions.at(-1), { op: 'kick', gid: 'GRP_AUTO', uid: '55555555555555555555555555555555' })

  // 8. Unknown Chinese nickname never calls QQ API with Chinese text as OpenID
  const beforeUnknown = modActions.length
  const unknownNickOut = await commands.get('禁言').handler({ session: adminBase }, '陌生人 10m')
  assert.equal(modActions.length, beforeUnknown)
  assert.ok(unknownNickOut.includes('GROUP_MESSAGE_CREATE'))
  assert.equal(listCalls, 0)

  // 9. Duration-only args ("10m" when Tencent strips @member) must NEVER be sent as member_openid
  const durationOnlyOut = await commands.get('禁言').handler({ session: adminBase }, '10m')
  assert.equal(modActions.length, beforeUnknown)
  assert.ok(durationOnlyOut.includes('仅收到时长'))
  assert.ok(durationOnlyOut.includes('GROUP_MESSAGE_CREATE'))
})

test('card theme system supports 12 distinct themes, auto per-site differentiation, safe accent/footer overrides, and multi-site isolation', async () => {
  assert.equal(CARD_THEME_LIST.length, 12)

  // 1. All 12 themes render across all 5 card types with distinct data-theme & expected structural chrome
  const statusSample = {
    siteName: 'Alpha API',
    windowLabel: '24h',
    summary: { success_rate: 99.4, avg_latency_ms: 820, avg_tps: 96.5 },
    models: [
      { model_name: 'claude-sonnet-4-5', success_rate: 99.8, avg_latency_ms: 750, avg_tps: 98, slots: [{ success_rate: 100, has_traffic: true }] },
    ],
    totalModelsCount: 1,
    generatedAt: Date.now(),
  }
  const balanceSample = {
    statusMeta: { system_name: 'Alpha API', quota_per_unit: 500000, quota_display_type: 'USD' },
    user: { id: 7, username: 'alice', group: 'vip', status: 1, quota: 2500000, used_quota: 500000, request_count: 88 },
    todayUsage: { quota: 120000, rpm: 2, tpm: 600 },
    weekUsage: { quota: 450000 },
    subscriptions: [{ plan_id: 1, plan_title: '月卡会员', end_time: 1800000000 }],
  }
  const rankSample = {
    siteName: 'Alpha API',
    periodLabel: '本周',
    models: [{ rank: 1, previous_rank: 2, model_name: 'gpt-4o', vendor: 'OpenAI', total_tokens: 9000000, share: 0.6, growth_pct: 18 }],
    vendors: [{ vendor: 'OpenAI', share: 0.6, total_tokens: 9000000 }],
    generatedAt: Date.now(),
  }
  const pricingSample = {
    siteName: 'Alpha API',
    totalPublic: 1,
    totalMatched: 1,
    perRequestCount: 0,
    perTokenCount: 1,
    models: [{ model_name: 'gpt-4o', kind: 'per_token', primaryText: '输 $2.5 / 出 $10 /1M', rmbText: '约 ¥0.025 / ¥0.1 /1M', vendor: 'OpenAI' }],
    recharge: { showRmb: true, creditsPerRmb: 100, quotaDisplayType: 'USD' },
    generatedAt: Date.now(),
  }

  for (const t of CARD_THEME_LIST) {
    const opts = { cardTheme: t.id }
    const sHtml = buildModelStatusHtml(statusSample, opts)
    const bHtml = buildBalanceHtml(balanceSample, opts)
    const rHtml = buildRankingsHtml(rankSample, opts)
    const pHtml = buildPricingHtml(pricingSample, opts)
    const qHtml = await buildShopHtml({ siteName: 'Alpha API', shopName: '自助铺子', shopUrl: 'https://shop.example.com', shopNotice: '说明' }, opts)
    for (const html of [sHtml, bHtml, rHtml, pHtml, qHtml]) {
      assert.ok(html.includes(`data-theme="${t.id}"`), `expected data-theme=${t.id}`)
      assert.equal(html.includes('Noto Sans Mono CJK SC'), false, 'must not use half-width stretched Noto Sans Mono CJK SC')
      assert.equal(html.includes('Open Sans Condensed'), false, 'must not use vertically condensed Open Sans Condensed')
    }
  }

  // Specific structural chrome checks
  assert.ok(buildBalanceHtml(balanceSample, { cardTheme: 'terminal' }).includes('term-dots'))
  assert.ok(buildBalanceHtml(balanceSample, { cardTheme: 'receipt' }).includes('receipt-barcode'))
  assert.ok(buildBalanceHtml(balanceSample, { cardTheme: 'receipt' }).includes('receipt-edge-top'))
  assert.ok(buildBalanceHtml(balanceSample, { cardTheme: 'blueprint' }).includes('DWG // QUOTA'))
  assert.ok(buildBalanceHtml(balanceSample, { cardTheme: 'avionics' }).includes('SYS // QUOTA'))

  // 2. 'auto' deterministically picks a non-classic theme per siteId
  const autoA1 = resolveCardTheme({ cardTheme: 'auto', siteId: 'site_alpha' })
  const autoA2 = resolveCardTheme({ cardTheme: 'auto', siteId: 'site_alpha' })
  assert.equal(autoA1.id, autoA2.id)
  assert.notEqual(autoA1.id, 'classic')

  // 3. Invalid accent color is rejected (no CSS injection), valid hex applies, footerNote is HTML-escaped
  const injectedHtml = buildBalanceHtml(balanceSample, {
    cardTheme: 'midnight',
    cardAccentColor: 'red; } body { display:none }',
    cardFooterNote: '<b>Custom</b> <script>alert(1)</script>',
  })
  assert.equal(injectedHtml.includes('display:none'), false)
  assert.equal(injectedHtml.includes('<script>'), false)
  assert.ok(injectedHtml.includes('&lt;b&gt;Custom&lt;/b&gt;'))

  const customAccentHtml = buildBalanceHtml(balanceSample, {
    cardTheme: 'swiss',
    cardAccentColor: '#0ea5e9',
    cardFooterNote: '极速中转 · 24h 在线',
  })
  assert.ok(customAccentHtml.includes('--accent: #0EA5E9;'))
  assert.ok(customAccentHtml.includes('极速中转 · 24h 在线'))

  // 4. Multi-site isolation: Site 1 custom cardTheme/accent/footer never leaks into Site 2
  const { createSiteRouter } = require('../src/sites')
  const router = createSiteRouter({
    baseUrl: 'https://site1.example.com',
    cardTheme: 'brutal',
    cardAccentColor: '#112233',
    cardFooterNote: '站点一页脚',
    defaultBotIds: ['BOT_1'],
    extraSites: [
      { siteId: 'site2', botIds: ['BOT_2'], baseUrl: 'https://site2.example.com' },
      { siteId: 'site3', botIds: ['BOT_3'], baseUrl: 'https://site3.example.com', cardTheme: 'receipt', cardFooterNote: '站点三小票' },
    ],
  })
  const rt1 = router.resolve({ bot: { config: { id: 'BOT_1' } } })
  const rt2 = router.resolve({ bot: { config: { id: 'BOT_2' } } })
  const rt3 = router.resolve({ bot: { config: { id: 'BOT_3' } } })
  assert.equal(rt1.cardThemeOptions.cardTheme, 'brutal')
  assert.equal(rt1.cardThemeOptions.cardAccentColor, '#112233')
  assert.equal(rt1.cardThemeOptions.cardFooterNote, '站点一页脚')
  assert.equal(rt2.cardThemeOptions.cardTheme, 'auto')
  assert.equal(rt2.cardThemeOptions.cardAccentColor, '')
  assert.equal(rt2.cardThemeOptions.cardFooterNote, '')
  assert.equal(rt3.cardThemeOptions.cardTheme, 'receipt')
  assert.equal(rt3.cardThemeOptions.cardFooterNote, '站点三小票')
  router.disposeAll()
})
