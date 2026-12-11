'use strict'

const { Schema, h } = require('koishi')
const { WINDOW_HOURS, USAGE_PERIOD_MAP } = require('./client')
const {
  DEFAULT_AI_SYSTEM_PROMPT,
  DEFAULT_MEMORY_MEDIA_CACHE_MB,
} = require('./ai')
const {
  DEFAULT_MAX_IMAGES,
  DEFAULT_MAX_ATTACHMENT_MB,
  normalizeMediaUrl,
} = require('./attachments')
const {
  searchErrorGuides,
  DEFAULT_ERROR_GUIDES,
} = require('./guides')
const {
  DEFAULT_FORBIDDEN_KEYWORDS,
  DEFAULT_WHITELIST_WORDS,
  normalizeNickname,
  looksLikeQqOpenId,
  matchForbiddenKeyword,
  parseDurationMs,
  formatDurationZh,
  extractModerationTarget,
  extractSessionMembersForCache,
  extractQuotedTargetInfo,
  recordGroupMessage,
  findAuthorFromRecentMessages,
  matchMembersByNickname,
  getQqGroupMemberRoleFromSession,
  isQqGroupAdminOrOwner,
  formatModerationError,
} = require('./moderation')
const { DEFAULT_MODEL_ALIASES } = require('./model-matcher')
const {
  DEFAULT_MAX_REPLY_CHARS,
  formatQuota,
  formatTokens,
  formatBalanceText,
  formatModelStatusText,
  formatRankingsText,
  formatPricingText,
  sanitizeTextForQQ,
  truncateReplyText,
} = require('./formatter')
const {
  buildModelStatusHtml,
  buildRankingsHtml,
  buildBalanceHtml,
  buildShopHtml,
  buildPricingHtml,
  renderHtmlToPngBuffer,
} = require('./renderer')
const { CARD_THEME_LIST } = require('./card-themes')
const {
  DEFAULT_SITE_ID,
  DEFAULT_SHOP_NAME,
  DEFAULT_SHOP_NOTICE,
  getPrimaryBotId,
  createSiteRouter,
  matchesSiteBindingRow,
} = require('./sites')

const name = 'newapi-query'

const inject = {
  required: ['database', 'http'],
  optional: ['puppeteer'],
}

const DEFAULT_BOT_WELCOME_MESSAGE = [
  '👋 你好！我是「{{siteName}}」官方助手。',
  '• 绑定账号：发送「绑定 <用户名或ID>」（切勿发送密钥）',
  '• 快捷查询：发送「菜单」查看余额、用量、模型状态、排行、报错与充值二维码',
  '• 智能问答：群里直接 @我 提问或发图，单聊可直接发送消息',
].join('\n')

const DEFAULT_MEMBER_WELCOME_MESSAGE = [
  '🎉 欢迎新朋友加入「{{siteName}}」交流群！',
  '• 查额度 / 模型状态 / 充值二维码：直接 @我 发送「菜单」',
  '• 绑定站点账号：@我 发送「绑定 <用户名或ID>」（切勿在群里发送 API Key）',
  '• 遇到报错或使用疑问：直接 @我 提问或发报错截图即可',
].join('\n')

const ErrorGuideItemSchema = Schema.object({
  code: Schema.string().required().description('错误码或标识（如 429）'),
  aliases: Schema.string().default('').description('触发关键词（逗号分隔）'),
  title: Schema.string().required().description('标题'),
  cause: Schema.string().default('').description('常见原因'),
  solution: Schema.string().role('textarea').required().description('排查解决步骤'),
})

function buildCardThemeSchema(defaultTheme = 'classic') {
  return Schema.union([
    Schema.const('auto').description('按站点自动分配（自动与默认蓝白区分，免撞风格）'),
    ...CARD_THEME_LIST.map((t) => Schema.const(t.id).description(t.label)),
  ]).default(defaultTheme)
}

const ExtraSiteSchema = Schema.intersect([
  Schema.object({
    siteId: Schema.string().default('').description('站点标识（如 site2，用于数据隔离；留空则按首个机器人 ID 生成）'),
    botIds: Schema.array(String).default([]).description('绑定到该站的 QQ 机器人 AppID 列表（对应 adapter-qq 的 id）'),
    baseUrl: Schema.string().role('link').default('').description('该站点的 new-api 服务地址（如 https://api2.example.com）'),
    authMode: Schema.union([
      Schema.const('pat').description('只读 PAT 令牌（推荐，nap_ 开头）'),
      Schema.const('password').description('管理员账号密码（自动登录与续期）'),
      Schema.const('legacy_token').description('旧版系统访问令牌（需配管理员 ID）'),
    ]).default('pat').description('管理员鉴权方式'),
  }).description('基础连接'),

  Schema.union([
    Schema.object({
      authMode: Schema.const('pat'),
      pat: Schema.string().role('secret').default('').description('管理员只读 PAT'),
    }),
    Schema.object({
      authMode: Schema.const('password'),
      adminUsername: Schema.string().default('').description('管理员用户名'),
      adminPassword: Schema.string().role('secret').default('').description('管理员密码'),
    }),
    Schema.object({
      authMode: Schema.const('legacy_token'),
      legacyToken: Schema.string().role('secret').default('').description('旧版系统访问令牌'),
      adminUserId: Schema.string().default('1').description('管理员用户 ID'),
    }),
  ]),

  Schema.object({
    adminUserIds: Schema.array(String).default([]).description('该站点的机器人管理员 OpenID 列表'),
    shopUrl: Schema.string().role('link').default('').description('可选：该站点的充值铺子网址（留空则不启用充值卡片）'),
    shopName: Schema.string().default(DEFAULT_SHOP_NAME).description('充值卡片标题'),
    shopNotice: Schema.string().role('textarea').default(DEFAULT_SHOP_NOTICE).description('充值卡片说明文案'),
    sendShopUrlInText: Schema.boolean().default(false).description('是否在充值回复中附带文本网址'),
    cardTheme: buildCardThemeSchema('auto').description('该站点的卡片视觉主题（默认按站点自动分配，可从 12 套高差异化主题中任选）'),
    cardAccentColor: Schema.string().default('').description('可选：覆盖主题主色调（HEX 格式如 #E11D48，留空用主题默认色）'),
    cardFooterNote: Schema.string().default('').description('可选：自定义该站点卡片左下角页脚文案（留空用主题默认提示）'),
    toolsEmbedUrl: Schema.string().role('link').default('').description('可选：该站点的 new_api_tools 服务地址'),
    pinnedModels: Schema.array(String).default([]).description('置顶展示的模型名列表'),
    hiddenModelKeywords: Schema.array(String).default([]).description('默认隐藏的模型关键词'),
    customErrorGuides: Schema.array(ErrorGuideItemSchema).default([]).description('该站点自定义报错排查条目'),
    moderationEnabled: Schema.boolean().default(true).description('开启该站点群聊关键词自动撤回（违禁词/白名单默认继承上方全局设置）'),
    welcomeOnBotAdded: Schema.boolean().default(true).description('机器人入群 / 加好友时自动欢迎（欢迎语默认继承上方全局设置）'),
    aiEnabled: Schema.boolean().default(false).description('为该站点开启独立的 AI 智能兜底回复'),
  }).description('管理员、充值与功能开关'),

  Schema.union([
    Schema.object({
      aiEnabled: Schema.const(true).required(),
      aiProtocol: Schema.union([
        Schema.const('openai_chat').description('OpenAI Chat Completions (/v1/chat/completions)'),
        Schema.const('openai_responses').description('OpenAI Responses (/v1/responses)'),
        Schema.const('gemini').description('Google Gemini (generateContent)'),
        Schema.const('anthropic').description('Anthropic Messages (/v1/messages)'),
      ]).default('openai_chat').description('AI 接口协议类型'),
      aiBaseUrl: Schema.string().role('link').default('').description('该站点的 AI API Base URL'),
      aiApiKey: Schema.string().role('secret').default('').description('该站点的 AI API Key'),
      aiModel: Schema.string().default('gpt-4o-mini').description('AI 模型名称'),
      aiSystemPrompt: Schema.string().role('textarea').default(DEFAULT_AI_SYSTEM_PROMPT).description('AI 系统提示词（支持 {{siteName}}）'),
      aiAllowDirectChat: Schema.boolean().default(true).description('允许 QQ 单聊 / 频道私信由 AI 回复'),
    }),
    Schema.object({}),
  ]),
])

const Config = Schema.intersect([
  Schema.object({
    baseUrl: Schema.string()
      .role('link')
      .default('http://new-api:3000')
      .description('new-api 服务地址（本机填 http://new-api:3000，第三方站填 https://...）'),
    authMode: Schema.union([
      Schema.const('pat').description('只读 PAT 令牌（推荐，nap_ 开头）'),
      Schema.const('password').description('管理员账号密码（自动登录与续期）'),
      Schema.const('legacy_token').description('旧版系统访问令牌（需配管理员 ID）'),
    ]).default('pat').description('管理员鉴权方式'),
  }).description('站点与鉴权设置（默认站点）'),

  Schema.union([
    Schema.object({
      authMode: Schema.const('pat'),
      pat: Schema.string().role('secret').default('').description('管理员只读 PAT（勾选 user:read、log:read、billing:read）'),
    }),
    Schema.object({
      authMode: Schema.const('password'),
      adminUsername: Schema.string().default('').description('管理员用户名'),
      adminPassword: Schema.string().role('secret').default('').description('管理员密码'),
    }),
    Schema.object({
      authMode: Schema.const('legacy_token'),
      legacyToken: Schema.string().role('secret').default('').description('旧版系统访问令牌'),
      adminUserId: Schema.string().default('1').description('管理员用户 ID（New-Api-User 请求头）'),
    }),
  ]),

  Schema.object({
    renderMode: Schema.union([
      Schema.const('card').description('高清状态卡片图（Puppeteer，不可用时自动降级纯文本；adapter-qq 需支持图片直传或配置公网 selfUrl/server-temp）'),
      Schema.const('text').description('纯文本输出'),
    ]).default('card').description('查询结果展示模式'),
    cardTheme: buildCardThemeSchema('classic').description('默认站点的卡片视觉主题（内置 12 套完全不同布局与设计语言的风格，多站可各选一套）'),
    cardAccentColor: Schema.string().default('').description('可选：覆盖主题主色调（HEX 格式如 #0891B2，留空使用主题默认配色）'),
    cardFooterNote: Schema.string().default('').description('可选：自定义卡片左下角页脚文案（留空按主题风格自动显示）'),
    maxReplyChars: Schema.natural().min(300).max(3000).default(DEFAULT_MAX_REPLY_CHARS).description('单条纯文本回复安全字数上限（超过时按行自动截断，防止触发 QQ 官方单条消息超长拒发）'),
    modelStatusSource: Schema.union([
      Schema.const('auto').description('自动（优先 new-api 原生性能指标，失败回退 toolsEmbedUrl）'),
      Schema.const('newapi_perf').description('仅使用 new-api 原生 /api/perf-metrics'),
      Schema.const('tools_embed').description('仅使用 new_api_tools Embed 接口'),
    ]).default('auto').description('模型状态数据源'),
    toolsEmbedUrl: Schema.string().role('link').default('').description('可选：new_api_tools 服务地址（老版第三方站兜底用）'),
    defaultStatusWindow: Schema.union(['1h', '6h', '12h', '24h']).default('24h').description('默认模型状态时间窗口'),
    pinnedModels: Schema.array(String).default([]).description('状态卡片置顶展示的模型名列表'),
    hiddenModelKeywords: Schema.array(String).default([]).description('默认隐藏的模型关键词（精准搜索时仍可查到）'),
    modelAliases: Schema.array(Schema.object({
      aliases: Schema.string().required().description('黑话 / 缩写（多个用逗号分隔，如：碳,4碳,碳4）'),
      target: Schema.string().required().description('目标模型名或关键词（如：gemini-4-carbon 或 gemini）'),
    })).role('table').default(DEFAULT_MODEL_ALIASES).description('模型黑话与缩写映射表（内置常见黑话，支持在后台直接增删改）'),
    maxStatusItems: Schema.natural().min(1).max(30).default(12).description('单张状态卡片最多展示的模型数量'),
    cacheSeconds: Schema.natural().min(0).max(600).default(30).description('状态与排行榜缓存秒数'),
    requestTimeoutMs: Schema.natural().min(1000).max(30000).default(8000).description('接口请求超时时间（毫秒）'),
  }).description('模型状态与卡片配置'),

  Schema.object({
    allowGroupBalanceQuery: Schema.boolean().default(true).description('允许在群聊 / 频道直接回复个人额度与用量'),
    requireAtInGroup: Schema.boolean().default(true).description('群聊中仅响应 @机器人 的指令与对话（开启 GROUP_MESSAGE_CREATE 全量群消息时强烈建议保持开启，防止普通聊天误触发指令；单聊不受影响）'),
    preventDuplicateBind: Schema.boolean().default(false).description('开启后同一个 new-api 账号仅允许绑定一个 OpenID（注意：QQ 官方机器人在单聊与不同群聊下可能下发不同 OpenID，默认建议关闭）'),
    adminUserIds: Schema.array(String).default([]).description('机器人管理员的 QQ 官方用户 ID（OpenID）列表（发送「我的ID」可查；单聊与不同群聊下的 OpenID 可能不同，可按需一并填入；可使用「查用户」「强制解绑」）'),
    cooldownSeconds: Schema.natural().min(0).max(60).default(3).description('单用户指令冷却秒数'),
    sanitizeUrls: Schema.boolean().default(true).description('自动脱敏回复中的网址、域名与 IP（QQ 官方机器人默认禁止外链，强烈建议保持开启；仅已配置官方域名白名单时可关闭）'),
  }).description('用户绑定与权限（QQ 官方机器人）'),

  Schema.object({
    shopName: Schema.string().default(DEFAULT_SHOP_NAME).description('充值卡片标题'),
    shopUrl: Schema.string().role('link').default('').description('充值铺子网址（生成扫码二维码卡片，避免触发 QQ 官方外链拦截）'),
    shopNotice: Schema.string().role('textarea').default(DEFAULT_SHOP_NOTICE).description('充值卡片说明文案'),
    sendShopUrlInText: Schema.boolean().default(false).description('是否在充值回复中附带文本网址（QQ 官方机器人建议保持关闭，仅发二维码卡片避免 40054010 外链拦截）'),
  }).description('充值铺子配置'),

  Schema.object({
    welcomeOnBotAdded: Schema.boolean().default(true).description('机器人被拉进新群或被加为单聊好友时自动发送欢迎指引（对应官方 GROUP_ADD_ROBOT / FRIEND_ADD 事件，需在开放平台勾选群与单聊事件）'),
    welcomeBotMessage: Schema.string().role('textarea').default(DEFAULT_BOT_WELCOME_MESSAGE).description('机器人入群 / 加好友时的欢迎文案（支持 {{siteName}} 自动替换为站点名）'),
    welcomeOnMemberJoined: Schema.boolean().default(false).description('有新成员加入群聊 / 频道时自动发送入群欢迎（对应官方 GROUP_MEMBER_ADD / 频道成员加入事件；QQ 群需在开放平台开通群成员事件且 adapter-qq 支持该事件）'),
    welcomeMemberMessage: Schema.string().role('textarea').default(DEFAULT_MEMBER_WELCOME_MESSAGE).description('新成员进群时的欢迎文案（支持 {{siteName}} 自动替换为站点名）'),
  }).description('自动欢迎引导（QQ 官方事件）'),

  Schema.object({
    moderationEnabled: Schema.boolean().default(true).description('开启群聊关键词自动撤回（需将官方机器人设为群管理员，并在 QQ 开放平台勾选 GROUP_MESSAGE_CREATE 全量群消息事件）'),
    forbiddenKeywords: Schema.array(String).default(DEFAULT_FORBIDDEN_KEYWORDS).description('触发自动撤回的违禁关键词列表'),
    whitelistWords: Schema.array(String).default(DEFAULT_WHITELIST_WORDS).description('防误伤白名单词（避免「映射/发射/辐射」等正常词命中单字关键词）'),
    moderationAutoMuteMinutes: Schema.natural().min(0).max(43200).default(0).description('命中违禁词时联动自动禁言时长（分钟，0 表示仅撤回不禁言；最长 30 天）'),
    recallWarnMessage: Schema.string().default('').description('自动撤回后的可选提醒文案（留空则静默撤回）'),
    exemptAdminsFromRecall: Schema.boolean().default(true).description('机器人管理员及 QQ 群主 / 群管理员发言豁免自动撤回与禁言'),
    allowQqGroupAdminsModeration: Schema.boolean().default(true).description('允许 QQ 群主 / 群管理员直接使用「禁言 / 解禁 / 全员禁言 / 踢人」群管指令（关闭则仅限 adminUserIds）'),
    defaultMuteMinutes: Schema.natural().min(1).max(43200).default(10).description('「禁言」指令未填写时长时的默认禁言分钟数'),
  }).description('群聊自动撤回与群管（QQ 官方管理员）'),

  Schema.object({
    customErrorGuides: Schema.array(ErrorGuideItemSchema).default([]).description('自定义/覆盖报错解决方法（为空时使用内置常见问题库）'),
  }).description('报错排查库'),

  Schema.object({
    aiEnabled: Schema.boolean().default(false).description('开启 AI 智能兜底回复（群聊 / 频道 @机器人 或单聊 / 私信未命中指令时由 AI 回复）'),
    aiProtocol: Schema.union([
      Schema.const('openai_chat').description('OpenAI Chat Completions (/v1/chat/completions)'),
      Schema.const('openai_responses').description('OpenAI Responses (/v1/responses)'),
      Schema.const('gemini').description('Google Gemini (generateContent)'),
      Schema.const('anthropic').description('Anthropic Messages (/v1/messages)'),
    ]).default('openai_chat').description('AI 接口协议类型'),
    aiBaseUrl: Schema.string().role('link').default('').description('API Base URL（建议填站点根地址如 https://api.example.com，也可填 /v1、/v1beta 或完整接口路径）'),
    aiApiKey: Schema.string().role('secret').default('').description('API Key（OpenAI / Responses 走 Bearer，Gemini 走 x-goog-api-key，Anthropic 走 x-api-key）'),
    aiModel: Schema.string().default('gpt-4o-mini').description('使用的模型名称（建议选用响应较快的非思考或轻思考模型）'),
    aiSystemPrompt: Schema.string().role('textarea').default(DEFAULT_AI_SYSTEM_PROMPT).description('AI 系统提示词（支持 {{siteName}} 自动替换为站点名）'),
    aiMemoryMinutes: Schema.natural().min(0).max(60).default(5).description('同一用户的连续对话记忆有效时长（分钟，0 表示不保留记忆）'),
    aiMaxTurns: Schema.natural().min(1).max(20).default(6).description('单用户最多保留的最近对话轮数'),
    aiMaxTokens: Schema.natural().min(64).max(4096).default(600).description('单次 AI 回复最大输出 Token 数'),
    aiTimeoutMs: Schema.natural().min(3000).max(120000).default(30000).description('AI 请求超时时间（毫秒）'),
    aiMaxReplyChars: Schema.natural().min(100).max(2000).default(600).description('单条 AI 回复最大字符数（防止刷屏与超长截断）'),
    aiAllowDirectChat: Schema.boolean().default(true).description('允许 QQ 单聊 / 频道私信未匹配指令时同样由 AI 回复'),
  }).description('AI 智能回复（支持 OpenAI / Responses / Gemini / Anthropic）'),

  Schema.object({
    aiMaxImages: Schema.natural().min(1).max(10).default(DEFAULT_MAX_IMAGES).description('单条消息最多附带图片数量'),
    aiMaxAttachmentSizeMb: Schema.natural().min(1).max(50).default(DEFAULT_MAX_ATTACHMENT_MB).description('单张图片最大下载体积（MB）'),
    aiKeepMediaInMemory: Schema.boolean().default(true).description('多轮对话记忆中保留图片（按记忆轮数与时长随历史发送；关闭则仅保留文字摘要以节省 Token）'),
    aiMemoryMediaCacheMb: Schema.natural().min(0).max(1024).default(DEFAULT_MEMORY_MEDIA_CACHE_MB).description('全局多轮图片记忆缓存上限（MB，0 表示不限；超限时自动释放最早会话的图片缓存）'),
  }).description('AI 图片与多轮视觉记忆配置'),

  Schema.object({
    defaultBotIds: Schema.array(String).default([]).description('可选：限定上方「默认站点」仅响应这些 QQ 机器人 AppID（留空则兜底响应所有未匹配到额外站点的机器人）'),
    extraSites: Schema.array(ExtraSiteSchema).default([]).description('额外站点列表：在同一 Koishi 容器内为第 2、3... 个 QQ 官方机器人分别对接独立的 new-api 站点（数据与鉴权完全隔离）'),
  }).description('多机器人 / 多站点路由（单容器多站）'),
])

function decodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function parseXmlAttrs(attrString) {
  const attrs = {}
  const re = /([a-zA-Z0-9_:-]+)=(?:"([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(String(attrString || ''))) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] !== undefined ? m[2] : m[3])
  }
  return attrs
}

function pickPreferredMediaSource(attrs = {}) {
  const candidates = [attrs.src, attrs.url, attrs.file]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
  for (const candidate of candidates) {
    const normalized = normalizeMediaUrl(candidate)
    if (normalized) return normalized
  }
  return candidates[0] || ''
}

function findFirstChildImageSource(children) {
  if (!Array.isArray(children)) return ''
  for (const child of children) {
    if (!child || typeof child !== 'object') continue
    const type = String(child.type || '').toLowerCase()
    if (type === 'img' || type === 'image') {
      const src = pickPreferredMediaSource(child.attrs)
      if (src) return src
    }
    if (Array.isArray(child.children) && child.children.length > 0) {
      const nested = findFirstChildImageSource(child.children)
      if (nested) return nested
    }
  }
  return ''
}

function hasAtSelfElement(elements, selfId) {
  if (!Array.isArray(elements) || !selfId) return false
  const target = String(selfId)
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue
    const type = String(el.type || '').toLowerCase()
    if (type === 'quote') continue
    if (type === 'at' && String(el.attrs?.id || '') === target) {
      return true
    }
    if (Array.isArray(el.children) && el.children.length > 0 && hasAtSelfElement(el.children, target)) {
      return true
    }
  }
  return false
}

function isBotAddressedInGroup(session) {
  if (!session || session.isDirect) return false
  if (session.stripped?.appel || session.stripped?.atSelf) return true
  if (hasAtSelfElement(session.elements, session.selfId)) return true
  const rawType = String(session.qq?.t || session.event?._data?.t || session.event?._type || session.subtype || '').toUpperCase()
  return rawType === 'GROUP_AT_MESSAGE_CREATE' || rawType === 'AT_MESSAGE_CREATE'
}

function walkSatoriElements(elements, { selfId = '', textParts, imageSources }) {
  if (!Array.isArray(elements)) return
  const selfIdStr = selfId ? String(selfId) : ''
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue
    const type = String(el.type || '').toLowerCase()
    if (type === 'quote' || type === 'file') continue
    if (type === 'text') {
      const content = el.attrs?.content
      if (content) textParts.push(String(content))
      continue
    }
    if (type === 'face' || type === 'qq:face' || type === 'emoji') {
      const faceName = String(el.attrs?.name || '').trim()
      if (faceName) {
        textParts.push(`[表情:${faceName}]`)
      } else {
        const faceImg = pickPreferredMediaSource(el.attrs) || findFirstChildImageSource(el.children)
        if (faceImg) {
          imageSources.push(faceImg)
        } else if (el.attrs?.id !== undefined && el.attrs?.id !== '') {
          textParts.push(`[QQ表情#${el.attrs.id}]`)
        }
      }
      // Never recurse into <face> children directly so named faces don't leak icon PNGs as user photos
      continue
    }
    if (type === 'img' || type === 'image') {
      const preferred = pickPreferredMediaSource(el.attrs)
      if (preferred) imageSources.push(preferred)
      continue
    }
    if (type === 'at') {
      if (selfIdStr && String(el.attrs?.id || '') === selfIdStr) continue
      continue
    }
    if (Array.isArray(el.children) && el.children.length > 0) {
      walkSatoriElements(el.children, { selfId: selfIdStr, textParts, imageSources })
    }
  }
}

function extractRawContentPayload(rawContent) {
  let raw = String(rawContent ?? '')
  const imageSources = []

  // Convert named <face>/<emoji> tags to [表情:name] first so their child <img> isn't extracted as a photo
  raw = raw.replace(/<(?:qq:)?(?:face|emoji)\b([^>]*)>([\s\S]*?)<\/(?:qq:)?(?:face|emoji)>/gi, (full, attrStr) => {
    const attrs = parseXmlAttrs(attrStr)
    const faceName = String(attrs.name || '').trim()
    if (faceName) return ` [表情:${faceName}] `
    return full
  })
  raw = raw.replace(/<(?:qq:)?(?:face|emoji)\b([^>]*)\/>/gi, (_, attrStr) => {
    const attrs = parseXmlAttrs(attrStr)
    const faceName = String(attrs.name || '').trim()
    if (faceName) return ` [表情:${faceName}] `
    const imgSrc = pickPreferredMediaSource(attrs)
    if (imgSrc) {
      imageSources.push(imgSrc)
      return ' '
    }
    return attrs.id ? ` [QQ表情#${attrs.id}] ` : ' '
  })

  const imgRe = /<(?:img|image)\b([^>]*)>/gi
  let match
  while ((match = imgRe.exec(raw)) !== null) {
    const attrs = parseXmlAttrs(match[1])
    const src = pickPreferredMediaSource(attrs)
    if (src) imageSources.push(src)
  }

  const text = decodeXmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
  return { text, imageSources }
}

function extractMessagePayloadFromSession(session) {
  const textParts = []
  const imageSources = []
  const hasElements = Array.isArray(session?.elements) && session.elements.length > 0

  if (hasElements) {
    walkSatoriElements(session.elements, {
      selfId: session.selfId,
      textParts,
      imageSources,
    })
  }

  let text = ''
  const isNicknameTrigger = Boolean(
    hasElements &&
    session?.stripped?.appel &&
    !session?.stripped?.atSelf &&
    !hasAtSelfElement(session.elements, session.selfId) &&
    typeof session?.stripped?.content === 'string'
  )

  if (hasElements && !isNicknameTrigger) {
    text = textParts.join(' ').replace(/\s+/g, ' ').trim()
  } else if (typeof session?.stripped?.content === 'string') {
    const strippedPayload = extractRawContentPayload(session.stripped.content)
    text = strippedPayload.text
    if (!hasElements) {
      imageSources.push(...strippedPayload.imageSources)
    }
  } else {
    const rawPayload = extractRawContentPayload(session?.content || '')
    text = rawPayload.text
    imageSources.push(...rawPayload.imageSources)
  }

  const uniqueImages = []
  const seenImg = new Set()
  for (const src of imageSources) {
    if (!src || seenImg.has(src)) continue
    seenImg.add(src)
    uniqueImages.push(src)
  }

  return {
    text,
    imageSources: uniqueImages,
  }
}

function buildMenuText({ aiConfigured = false, aiMemoryMinutes = 5, aiMaxTurns = 6, isAdminUser = false, isModAdminUser = false } = {}) {
  const sections = [
    '📋 指令菜单',
    [
      '👤 账号与额度',
      '• 绑定 <用户名/ID>　绑定站点账号（切勿发密钥）',
      '• 解绑　解除当前账号绑定',
      '• 余额　查看剩余额度、消费与订阅卡片',
      '• 用量 [今日|7天|30天]　查看周期消耗与 RPM/TPM',
      '• 充值　获取自助充值铺子二维码卡片',
    ].join('\n'),
    [
      '📊 模型与排查',
      '• 模型状态 [关键词/黑话] [1h|6h|12h|24h]　查看模型状态卡片（支持连写如 模型状态4c）',
      '• 价格 [关键词/黑话/按次/按量]　查看模型定价卡片（支持连写如 价格claude）',
      '• 排行 [今日|本周|本月|今年]　查看模型使用排行榜',
      '• 报错 [错误码/关键词]　查看常见报错排查指南',
    ].join('\n'),
  ]

  if (aiConfigured) {
    const memHint = Number(aiMemoryMinutes) > 0
      ? `保留 ${aiMemoryMinutes} 分钟 / ${aiMaxTurns} 轮`
      : '当前未开启记忆'
    sections.push([
      '🤖 AI 智能助手',
      '• 直接 @我 提问、发图或单聊即可对话',
      `• 新对话　清空连续对话记忆（${memHint}）`,
    ].join('\n'))
  }

  const tools = [
    '🛠️ 其他工具',
    '• 我的ID　查看当前平台、机器人与用户 ID（OpenID）',
  ]
  if (isAdminUser) {
    tools.push(
      '• 查用户 <用户名/ID>　[管理] 查询指定用户额度卡片',
      '• 强制解绑 <用户名/ID>　[管理] 强制清理绑定记录'
    )
  }
  if (isModAdminUser || isAdminUser) {
    tools.push(
      '• 禁言 <@成员/回复消息/OpenID> [时长]　[群管] 禁言群成员（如 10m / 2h / 1天）',
      '• 解禁 <@成员/回复消息/OpenID>　[群管] 解除群成员禁言',
      '• 全员禁言 [开|关]　[群管] 开启或关闭全员禁言',
      '• 踢人 <@成员/回复消息/OpenID>　[群管] 将成员移出群聊'
    )
  }
  sections.push(tools.join('\n'))

  return sections.join('\n\n')
}

const MODEL_STATUS_COMPACT_SHORTCUT_RE = /^\s*[/／]?(?:模型状态|模型监控)(?:[:：]\s*|(?=[^\s]))([^\s].*)$/
const STATUS_ASCII_SHORTCUT_RE = /^\s*[/／]?状态([a-zA-Z0-9][a-zA-Z0-9._:/-]*(?:\s+[a-zA-Z0-9._:/-]+)?)$/
const PRICING_COMPACT_SHORTCUT_RE = /^\s*[/／]?(?:模型价格|价格|定价|费率|查价)(?:[:：]\s*|(?=[^\s]))([^\s].*)$/

function parseStatusArgs(arg1, arg2, defaultWindow) {
  const combined = [arg1, arg2]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ')
  const isWin = (v) => Object.prototype.hasOwnProperty.call(WINDOW_HOURS, String(v || '').toLowerCase())
  const fallbackWindow = isWin(defaultWindow) ? String(defaultWindow).toLowerCase() : '24h'
  if (!combined) return { window: fallbackWindow, keyword: '' }

  const tokens = combined.split(/\s+/).filter(Boolean)
  if (tokens.length === 1) {
    if (isWin(tokens[0])) return { window: tokens[0].toLowerCase(), keyword: '' }
    return { window: fallbackWindow, keyword: tokens[0] }
  }
  if (isWin(tokens[0])) {
    return { window: tokens[0].toLowerCase(), keyword: tokens.slice(1).join(' ') }
  }
  if (isWin(tokens[tokens.length - 1])) {
    return { window: tokens[tokens.length - 1].toLowerCase(), keyword: tokens.slice(0, -1).join(' ') }
  }
  return { window: fallbackWindow, keyword: tokens.join(' ') }
}

function apply(ctx, config) {
  const logger = ctx.logger('newapi-query')
  const httpFileImpl = typeof ctx?.http?.file === 'function' ? (url) => ctx.http.file(url) : null
  const router = createSiteRouter(config, { ctx, httpFileImpl })
  const GROUP_ROLE_CACHE_TTL_MS = 5 * 60 * 1000
  const MEMBER_PERSIST_INTERVAL_MS = 10 * 60 * 1000
  const MEMBER_CACHE_MAX_SIZE = 30000
  const GET_GUILD_MEMBER_11253_BACKOFF_MS = 30 * 60 * 1000

  function formatOutFor(runtime, text) {
    return truncateReplyText(
      runtime.sanitizeUrls ? sanitizeTextForQQ(text) : String(text ?? ''),
      runtime.maxReplyChars
    )
  }

  function shouldSkipDuplicateWelcome(runtime, dedupKey, ttlMs = 15000) {
    if (!dedupKey) return false
    const now = Date.now()
    const prev = runtime.seenWelcomeEvents.get(dedupKey)
    if (prev && now - prev < ttlMs) return true
    runtime.seenWelcomeEvents.set(dedupKey, now)
    if (runtime.seenWelcomeEvents.size > 500) {
      for (const [k, ts] of runtime.seenWelcomeEvents.entries()) {
        if (now - ts >= ttlMs) runtime.seenWelcomeEvents.delete(k)
      }
    }
    return false
  }

  async function sendWelcomeReply(runtime, session, templateText, fallbackTemplate, dedupKey, eventLabel) {
    if (!session || typeof session.send !== 'function') return
    if (shouldSkipDuplicateWelcome(runtime, dedupKey)) return
    const rawTemplate = String(templateText || '').trim() || fallbackTemplate
    if (!rawTemplate) return
    try {
      const meta = await runtime.client.getStatusMeta().catch(() => ({}))
      const siteName = meta.system_name || 'New API'
      const rendered = rawTemplate.replace(/\{\{\s*siteName\s*\}\}/g, siteName)
      await session.send(formatOutFor(runtime, rendered))
    } catch (err) {
      logger.warn('Failed to send %s welcome message: %s', eventLabel, err?.message || err)
    }
  }

  async function persistGroupMemberRecord(runtime, groupId, openId, username, nowMs) {
    if (!ctx?.database || !groupId || !openId || !username) return
    try {
      const existing = await ctx.database.get('newapi_group_member', {
        siteId: runtime.siteId,
        groupId: String(groupId),
        openId: String(openId),
      })
      const nowDate = new Date(nowMs)
      if (existing.length > 0) {
        await ctx.database.set('newapi_group_member', { id: existing[0].id }, {
          username,
          lastSeenAt: nowDate,
        })
      } else {
        await ctx.database.create('newapi_group_member', {
          siteId: runtime.siteId,
          groupId: String(groupId),
          openId: String(openId),
          username,
          lastSeenAt: nowDate,
        })
      }
    } catch (err) {
      if (typeof logger.debug === 'function') {
        logger.debug('persistGroupMemberRecord skipped for %s/%s: %s', groupId, openId, err?.message || err)
      }
    }
  }

  async function removeGroupMemberRecord(runtime, groupId, openId) {
    if (!ctx?.database || !groupId || !openId) return
    try {
      await ctx.database.remove('newapi_group_member', {
        siteId: runtime.siteId,
        groupId: String(groupId),
        openId: String(openId),
      })
    } catch (err) {
      if (typeof logger.debug === 'function') {
        logger.debug('removeGroupMemberRecord skipped for %s/%s: %s', groupId, openId, err?.message || err)
      }
    }
  }

  function scheduleMemberDbDrain(runtime) {
    if (!runtime || runtime.disposed || runtime.memberDbDraining || !ctx?.database) return
    runtime.memberDbDraining = true
    const drain = async () => {
      try {
        while (!runtime.disposed && runtime.pendingMemberDbOps.size > 0) {
          const nextEntry = runtime.pendingMemberDbOps.entries().next().value
          if (!nextEntry) break
          const [opKey, task] = nextEntry
          if (task.op === 'delete') {
            runtime.activeMemberDeletes.add(opKey)
            runtime.pendingMemberDbOps.delete(opKey)
            try {
              await removeGroupMemberRecord(runtime, task.groupId, task.openId)
            } finally {
              runtime.activeMemberDeletes.delete(opKey)
            }
          } else {
            runtime.pendingMemberDbOps.delete(opKey)
            await persistGroupMemberRecord(runtime, task.groupId, task.openId, task.username, task.nowMs)
          }
        }
      } finally {
        runtime.memberDbDraining = false
        runtime.memberDbDrainPromise = null
        if (!runtime.disposed && runtime.pendingMemberDbOps.size > 0) {
          scheduleMemberDbDrain(runtime)
        }
      }
    }
    runtime.memberDbDrainPromise = drain()
  }

  function rememberMember(runtime, groupId, openId, username, { persist = true } = {}) {
    if (!runtime || runtime.disposed || !groupId || !openId) return
    const gid = String(groupId)
    const uid = String(openId).trim()
    const cleanName = normalizeNickname(username)
    if (!uid) return
    const key = `${gid}:${uid}`
    const now = Date.now()
    const prev = runtime.memberCache.get(key)
    const finalName = cleanName || prev?.username || ''
    const nameChanged = Boolean(cleanName && cleanName !== prev?.username)
    const pendingOp = runtime.pendingMemberDbOps.get(key)
    const hadPendingDelete = pendingOp?.op === 'delete' || runtime.activeMemberDeletes.has(key)
    runtime.activeMemberDeletes.delete(key)
    const shouldPersist = Boolean(
      persist &&
      finalName &&
      (!prev?.persistedAt || nameChanged || hadPendingDelete || now - prev.persistedAt >= MEMBER_PERSIST_INTERVAL_MS)
    )
    if (prev) runtime.memberCache.delete(key)
    runtime.memberCache.set(key, {
      groupId: gid,
      openId: uid,
      username: finalName,
      lastSeenAt: now,
      persistedAt: shouldPersist ? now : (prev?.persistedAt || 0),
    })
    while (runtime.memberCache.size > MEMBER_CACHE_MAX_SIZE) {
      const oldestKey = runtime.memberCache.keys().next().value
      if (oldestKey === undefined) break
      runtime.memberCache.delete(oldestKey)
    }
    if (shouldPersist) {
      runtime.pendingMemberDbOps.set(key, {
        op: 'upsert',
        groupId: gid,
        openId: uid,
        username: finalName,
        nowMs: now,
      })
      scheduleMemberDbDrain(runtime)
    }
  }

  function forgetMember(runtime, groupId, openId) {
    if (!runtime || !groupId || !openId) return
    const gid = String(groupId)
    const uid = String(openId).trim()
    if (!uid) return
    const key = `${gid}:${uid}`
    runtime.memberCache.delete(key)
    runtime.groupRoleCache.delete(key)
    if (!runtime.disposed && ctx?.database) {
      runtime.pendingMemberDbOps.set(key, {
        op: 'delete',
        groupId: gid,
        openId: uid,
      })
      scheduleMemberDbDrain(runtime)
    }
  }

  function rememberSessionMembers(runtime, session) {
    if (!runtime || !session || session.isDirect) return
    const groupId = session.guildId || session.channelId
    if (!groupId) return
    const members = extractSessionMembersForCache(session)
    for (const m of members) {
      rememberMember(runtime, groupId, m.openId, m.username)
    }
    const role = getQqGroupMemberRoleFromSession(session)
    if (session.userId && (role === 'owner' || role === 'admin' || role === 'member')) {
      const roleKey = `${groupId}:${session.userId}`
      runtime.groupRoleCache.set(roleKey, {
        isAdmin: role === 'owner' || role === 'admin',
        expiresAt: Date.now() + GROUP_ROLE_CACHE_TTL_MS,
      })
      if (runtime.groupRoleCache.size > 5000) {
        const now = Date.now()
        for (const [k, v] of runtime.groupRoleCache.entries()) {
          if (now >= v.expiresAt) runtime.groupRoleCache.delete(k)
        }
      }
    }
  }

  async function listGroupMembersForLookup(runtime, groupId) {
    const gid = String(groupId || '')
    const byOpenId = new Map()
    const merge = (openId, username, lastSeenAt) => {
      const uid = String(openId || '').trim()
      const uname = normalizeNickname(username)
      if (!uid || !uname) return
      const opKey = `${gid}:${uid}`
      const pending = runtime.pendingMemberDbOps.get(opKey)
      if (pending?.op === 'delete' || runtime.activeMemberDeletes.has(opKey)) return
      const ts = Number(lastSeenAt instanceof Date ? lastSeenAt.getTime() : lastSeenAt || 0)
      const prev = byOpenId.get(uid)
      if (!prev || ts >= prev.lastSeenAt) {
        byOpenId.set(uid, { openId: uid, username: uname, lastSeenAt: ts })
      }
    }

    for (const rec of runtime.memberCache.values()) {
      if (rec.groupId === gid && rec.username) {
        merge(rec.openId, rec.username, rec.lastSeenAt)
      }
    }
    if (ctx?.database) {
      try {
        const rows = await ctx.database.get('newapi_group_member', {
          siteId: runtime.siteId,
          groupId: gid,
        })
        for (const r of rows) {
          merge(r.openId, r.username, r.lastSeenAt)
        }
      } catch (err) {
        if (typeof logger.debug === 'function') {
          logger.debug('listGroupMembersForLookup DB read skipped: %s', err?.message || err)
        }
      }
    }
    return Array.from(byOpenId.values())
  }

  ctx.model.extend('newapi_binding', {
    id: 'unsigned',
    siteId: { type: 'string', length: 64, initial: DEFAULT_SITE_ID },
    platform: 'string(32)',
    openId: 'string(128)',
    scene: 'string(16)',
    newApiUserId: 'unsigned',
    newApiUsername: 'string(128)',
    createdAt: 'timestamp',
    updatedAt: 'timestamp',
  }, {
    primary: 'id',
    autoInc: true,
    unique: [['siteId', 'platform', 'openId']],
  })

  ctx.model.extend('newapi_group_member', {
    id: 'unsigned',
    siteId: { type: 'string', length: 64, initial: DEFAULT_SITE_ID },
    groupId: 'string(128)',
    openId: 'string(128)',
    username: 'string(128)',
    lastSeenAt: 'timestamp',
  }, {
    primary: 'id',
    autoInc: true,
    unique: [['siteId', 'groupId', 'openId']],
  })

  if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      router.disposeAll()
    })

    // 机器人被拉入新群 / 频道（对应 QQ 官方 GROUP_ADD_ROBOT）
    ctx.on('guild-added', async (session) => {
      const runtime = router.resolve(session)
      if (!runtime || runtime.config.welcomeOnBotAdded === false) return
      const key = session?.event?.id || session?.id || `guild-added:${session?.platform || 'qq'}:${session?.channelId || session?.guildId || ''}`
      await sendWelcomeReply(runtime, session, runtime.config.welcomeBotMessage, DEFAULT_BOT_WELCOME_MESSAGE, key, 'guild-added')
    })

    // 用户添加机器人为单聊好友（对应 QQ 官方 FRIEND_ADD）
    ctx.on('friend-added', async (session) => {
      const runtime = router.resolve(session)
      if (!runtime || runtime.config.welcomeOnBotAdded === false) return
      const key = session?.event?.id || session?.id || `friend-added:${session?.platform || 'qq'}:${session?.userId || ''}`
      await sendWelcomeReply(runtime, session, runtime.config.welcomeBotMessage, DEFAULT_BOT_WELCOME_MESSAGE, key, 'friend-added')
    })

    // 新成员加入群聊 / 频道（对应 QQ 官方 GROUP_MEMBER_ADD / 频道成员加入）
    ctx.on('guild-member-added', async (session) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      rememberSessionMembers(runtime, session)
      if (!runtime.config.welcomeOnMemberJoined) return
      if (session?.userId && session?.selfId && String(session.userId) === String(session.selfId)) {
        return
      }
      const key = session?.event?.id || session?.id || `member-added:${session?.platform || 'qq'}:${session?.channelId || session?.guildId || ''}:${session?.userId || ''}`
      await sendWelcomeReply(runtime, session, runtime.config.welcomeMemberMessage, DEFAULT_MEMBER_WELCOME_MESSAGE, key, 'guild-member-added')
    })

    // 成员退出或被移出群聊（对应 QQ 官方 GROUP_MEMBER_REMOVE）时清理过期 OpenID 缓存
    ctx.on('guild-member-removed', (session) => {
      const runtime = router.resolve(session)
      if (!runtime || !session || session.isDirect) return
      const groupId = session.guildId || session.channelId
      const userId = session.userId || session?.qq?.d?.member_openid || session?.event?._data?.d?.member_openid
      if (groupId && userId) {
        forgetMember(runtime, groupId, userId)
      }
    })
  }

  function getAiSessionKey(runtime, session) {
    const scope = session.isDirect ? 'direct' : String(session.channelId || 'group')
    return `${runtime.siteId}:${session.platform || 'qq'}:${scope}:${session.userId}`
  }

  function isAdmin(runtime, session) {
    return Boolean(session?.userId && runtime.adminSet.has(String(session.userId)))
  }

  function isCachedQqGroupAdmin(runtime, session) {
    const groupId = session?.guildId || session?.channelId
    const userId = session?.userId
    if (!groupId || !userId) return null
    const key = `${groupId}:${userId}`
    const cached = runtime.groupRoleCache.get(key)
    if (!cached) return null
    if (Date.now() >= cached.expiresAt) {
      runtime.groupRoleCache.delete(key)
      return null
    }
    return cached.isAdmin
  }

  async function resolveQqGroupAdminOrOwner(runtime, session) {
    if (!session || session.isDirect) return false
    const role = getQqGroupMemberRoleFromSession(session)
    if (role === 'owner' || role === 'admin') return true
    if (role === 'member') return false

    const cached = isCachedQqGroupAdmin(runtime, session)
    if (cached !== null) return cached

    const groupId = session.guildId || session.channelId
    const userId = session.userId
    if (
      !groupId ||
      !userId ||
      typeof session.bot?.getGuildMember !== 'function' ||
      (runtime.getGuildMemberBackoffUntil && Date.now() < runtime.getGuildMemberBackoffUntil)
    ) {
      return false
    }
    try {
      const member = await session.bot.getGuildMember(String(groupId), String(userId))
      if (member?.user?.name || member?.name) {
        rememberMember(runtime, groupId, userId, member.user?.name || member.name)
      }
      const roles = Array.isArray(member?.roles) ? member.roles : []
      const adminFlag = roles.some((r) => {
        const id = String(typeof r === 'string' ? r : r?.id || '').trim().toLowerCase()
        return id === 'owner' || id === 'admin'
      })
      runtime.groupRoleCache.set(`${groupId}:${userId}`, {
        isAdmin: adminFlag,
        expiresAt: Date.now() + GROUP_ROLE_CACHE_TTL_MS,
      })
      if (runtime.groupRoleCache.size > 5000) {
        const now = Date.now()
        for (const [k, v] of runtime.groupRoleCache.entries()) {
          if (now >= v.expiresAt) runtime.groupRoleCache.delete(k)
        }
      }
      return adminFlag
    } catch (err) {
      const errCode = Number(err?.response?.data?.code || err?.response?.data?.err_code || err?.code || 0)
      const errMsg = String(err?.response?.data?.message || err?.message || '')
      if (errCode === 11253 || errCode === 40012010 || /11253|privilege not pass|应用无接口访问权限/i.test(errMsg)) {
        runtime.getGuildMemberBackoffUntil = Date.now() + GET_GUILD_MEMBER_11253_BACKOFF_MS
      }
      runtime.groupRoleCache.set(`${groupId}:${userId}`, {
        isAdmin: false,
        expiresAt: Date.now() + 60_000,
      })
      if (typeof logger.debug === 'function') {
        logger.debug('getGuildMember role lookup skipped for %s in %s: %s', userId, groupId, err?.message || err)
      }
      return false
    }
  }

  function isModAdmin(runtime, session) {
    if (isAdmin(runtime, session)) return true
    if (runtime.config.allowQqGroupAdminsModeration === false) return false
    return isQqGroupAdminOrOwner(session) || isCachedQqGroupAdmin(runtime, session) === true
  }

  async function isModAdminAsync(runtime, session) {
    if (isAdmin(runtime, session)) return true
    if (runtime.config.allowQqGroupAdminsModeration === false) return false
    return resolveQqGroupAdminOrOwner(runtime, session)
  }

  function checkCooldown(runtime, session, commandKey) {
    const cd = Number(runtime.config.cooldownSeconds || 0)
    if (cd <= 0 || isAdmin(runtime, session)) return null
    const key = `${session.platform || 'qq'}:${session.userId}:${commandKey}`
    const now = Date.now()
    const until = runtime.cooldownMap.get(key) || 0
    if (now < until) {
      const wait = Math.ceil((until - now) / 1000)
      return `查询过于频繁，请 ${wait} 秒后再试。`
    }
    runtime.cooldownMap.set(key, now + cd * 1000)
    if (runtime.cooldownMap.size > 2000) {
      for (const [k, v] of runtime.cooldownMap.entries()) {
        if (v <= now) runtime.cooldownMap.delete(k)
      }
    }
    return null
  }

  async function sendImageBufferOrFallback(runtime, session, buf, mimeType, fallbackText, { trailingText = '' } = {}) {
    const safeFallback = formatOutFor(runtime, fallbackText)
    if (!buf) return safeFallback
    const imgEl = h.image(buf, mimeType)
    const payload = trailingText ? [imgEl, formatOutFor(runtime, trailingText)] : imgEl
    if (typeof session?.send === 'function') {
      try {
        const sent = await session.send(payload)
        // Koishi session.send() catches adapter errors internally and resolves to [] instead of throwing
        if (Array.isArray(sent) && sent.length === 0) {
          logger.warn('Image send returned empty result on adapter, falling back to text')
          return safeFallback
        }
        return undefined
      } catch (err) {
        logger.warn('Image send failed on adapter, falling back to text: %s', err?.message || err)
        return safeFallback
      }
    }
    return payload
  }

  async function sendCardOrFallback(runtime, session, html, width, fallbackText, { trailingText = '' } = {}) {
    const safeFallback = formatOutFor(runtime, fallbackText)
    if (runtime.config.renderMode === 'card' && ctx.puppeteer) {
      let png = null
      try {
        png = await renderHtmlToPngBuffer(ctx, html, width)
      } catch (err) {
        logger.warn('Puppeteer card render failed, falling back to text: %s', err?.message || err)
      }
      if (png) {
        return sendImageBufferOrFallback(runtime, session, png, 'image/png', fallbackText, { trailingText })
      }
    }
    return safeFallback
  }

  async function getBinding(runtime, session) {
    const rows = await ctx.database.get('newapi_binding', {
      platform: session.platform || 'qq',
      openId: String(session.userId),
    })
    return rows.find((row) => matchesSiteBindingRow(row, runtime.siteId)) || null
  }

  // 0. 群聊成员缓存采集 + 关键词自动撤回（可联动自动禁言）+ 非 @ 群消息防误触发前置中间件
  ctx.middleware(async (session, next) => {
    if (session.isDirect) {
      return next()
    }

    const runtime = router.resolve(session)
    if (!runtime) {
      return next()
    }

    const groupId = session.guildId || session.channelId
    rememberSessionMembers(runtime, session)

    const { text } = extractMessagePayloadFromSession(session)
    if (groupId && session.userId) {
      const authorInfo = extractSessionMembersForCache(session)[0]
      recordGroupMessage(runtime.recentGroupMessages, groupId, {
        messageId: session.messageId || session.event?.message?.id || '',
        userId: String(session.userId),
        username: authorInfo?.username || '',
        content: text,
        ts: Date.now(),
      })
    }

    if (runtime.config.moderationEnabled) {
      let alreadyChecked = false
      if (session.messageId) {
        const now = Date.now()
        const prev = runtime.seenModMessageIds.get(session.messageId)
        if (prev && now - prev < 60_000) {
          alreadyChecked = true
        } else {
          runtime.seenModMessageIds.set(session.messageId, now)
          if (runtime.seenModMessageIds.size > 1000) {
            for (const [k, ts] of runtime.seenModMessageIds.entries()) {
              if (now - ts >= 60_000) runtime.seenModMessageIds.delete(k)
            }
          }
        }
      }

      if (!alreadyChecked && text) {
        const result = matchForbiddenKeyword(text, runtime.config.forbiddenKeywords, runtime.config.whitelistWords)
        if (result.matched) {
          const exempted = runtime.config.exemptAdminsFromRecall !== false
            && (isAdmin(runtime, session) || await resolveQqGroupAdminOrOwner(runtime, session))
          if (!exempted) {
            if (session.messageId && session.channelId && typeof session.bot?.deleteMessage === 'function') {
              try {
                await session.bot.deleteMessage(session.channelId, session.messageId)
                logger.info('Recalled group message in %s (matched keyword)', session.channelId)
              } catch (err) {
                logger.warn('Failed to recall message in %s: %s', session.channelId, err?.message || err)
              }
            }

            const autoMuteMins = Math.max(0, Number(runtime.config.moderationAutoMuteMinutes) || 0)
            if (autoMuteMins > 0 && groupId && session.userId && typeof session.bot?.muteGuildMember === 'function') {
              try {
                await session.bot.muteGuildMember(groupId, String(session.userId), autoMuteMins * 60 * 1000)
                logger.info('Auto-muted user %s in %s for %d min (matched keyword)', session.userId, groupId, autoMuteMins)
              } catch (err) {
                logger.warn('Failed to auto-mute user %s in %s: %s', session.userId, groupId, err?.message || err)
              }
            }

            if (runtime.config.recallWarnMessage && typeof session.send === 'function') {
              try {
                await session.send(formatOutFor(runtime, runtime.config.recallWarnMessage))
              } catch (err) {
                logger.warn('Failed to send recall warning in %s: %s', session.channelId, err?.message || err)
              }
            }
            // 命中违禁词后不再交给后续指令或 AI 处理
            return
          }
        }
      }
    }

    // 防止订阅 GROUP_MESSAGE_CREATE 全量群消息后，群友普通聊天（未 @机器人）误触发无前缀指令
    if (runtime.config.requireAtInGroup !== false && !isBotAddressedInGroup(session)) {
      return
    }

    return next()
  }, true)

  // 1. 帮助菜单
  ctx.command('菜单', '查看全部查询与辅助指令')
    .alias('功能', '查询菜单')
    .action(({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      return formatOutFor(runtime, buildMenuText({
        aiConfigured: runtime.ai.isConfigured(),
        aiMemoryMinutes: runtime.config.aiMemoryMinutes ?? 5,
        aiMaxTurns: runtime.config.aiMaxTurns ?? 6,
        isAdminUser: isAdmin(runtime, session),
        isModAdminUser: isModAdmin(runtime, session),
      }))
    })

  // 2. 查看当前账号在官方 QQ 机器人中的平台与 OpenID
  ctx.command('我的ID', '查看当前账号在机器人中的平台与用户 ID（OpenID）')
    .alias('我的id', '查ID', '查id', 'whoami')
    .action(({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const botId = getPrimaryBotId(session)
      const lines = [
        '【当前会话标识】',
        `平台：${session.platform || 'qq'}`,
        `用户 ID（OpenID）：${session.userId || 'unknown'}`,
        `管理员状态：${isAdmin(runtime, session) ? '是' : '否'}`,
      ]
      if (botId) {
        lines.push(`机器人 ID（AppID）：${botId}`)
      }
      if (router.runtimes.length > 1 || runtime.siteId !== DEFAULT_SITE_ID) {
        lines.push(`当前路由站点：${runtime.siteId}`)
      }
      if (!session.isDirect && session.channelId) {
        lines.push(`当前群 / 频道 ID：${session.channelId}`)
      }
      lines.push('提示：可将上方 OpenID 填入插件配置的管理员列表（adminUserIds）；单聊与不同群聊下的 OpenID 可能不同。')
      return formatOutFor(runtime, lines.join('\n'))
    })

  // 3. 清空 AI 连续记忆
  ctx.command('新对话', '清空当前用户的 AI 连续对话记忆')
    .alias('清空记忆', '重置对话')
    .action(({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      runtime.ai.clearMemory(getAiSessionKey(runtime, session))
      return '已清空你当前的对话记忆，可以开始新话题了。'
    })

  // 4. AI 兜底回复中间件（未命中任何 Koishi 指令时，群聊/频道 @机器人 或单聊/私信均可触发）
  ctx.middleware(async (session, next) => {
    const runtime = router.resolve(session)
    if (!runtime || !runtime.ai.isConfigured()) return next()

    const isGroupAt = isBotAddressedInGroup(session)
    const isAllowedDirect = Boolean(session.isDirect && runtime.config.aiAllowDirectChat !== false)
    if (!isGroupAt && !isAllowedDirect) {
      return next()
    }

    // Deduplicate in case QQ official gateway / webhook retries the same message event
    if (session.messageId) {
      const now = Date.now()
      const prev = runtime.seenAiMessageIds.get(session.messageId)
      if (prev && now - prev < 60000) return
      runtime.seenAiMessageIds.set(session.messageId, now)
      if (runtime.seenAiMessageIds.size > 1000) {
        for (const [k, ts] of runtime.seenAiMessageIds.entries()) {
          if (now - ts >= 60000) runtime.seenAiMessageIds.delete(k)
        }
      }
    }

    const payload = extractMessagePayloadFromSession(session)
    if (!payload.text && payload.imageSources.length === 0) {
      return '有什么可以帮你？直接 @我 提问、发图，或发送「菜单」查看全部查询指令。'
    }

    const cdMsg = checkCooldown(runtime, session, 'ai')
    if (cdMsg) return cdMsg

    try {
      const meta = await runtime.client.getStatusMeta().catch(() => ({}))
      const siteName = meta.system_name || 'New API'
      const res = await runtime.ai.reply({
        sessionKey: getAiSessionKey(runtime, session),
        userText: payload.text,
        images: payload.imageSources,
        siteName,
      })
      return formatOutFor(runtime, res.text)
    } catch (err) {
      logger.warn('AI reply failed: %s', err?.message || err)
      return 'AI 暂时响应异常，请稍后再试，或发送「菜单」使用快捷查询指令。'
    }
  }, false)

  // 5. 绑定账号（无限制直绑 + 群内防误发密钥拦截）
  ctx.command('绑定 <identifier:string>', '绑定你的 new-api 用户名或用户 ID')
    .action(async ({ session }, identifier) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const raw = String(identifier || '').trim()
      if (!raw) return '请输入要绑定的用户名或用户 ID，例如：绑定 zhangsan 或 绑定 12'
      if (/^(sk-|nap_)/i.test(raw)) {
        return '请勿发送 API Key 或访问令牌！直接发送你的「用户名」或「用户 ID」即可绑定（如误发在群里请立即自行撤回并尽快重置密钥）。'
      }
      const cdMsg = checkCooldown(runtime, session, 'bind')
      if (cdMsg) return cdMsg

      const platform = session.platform || 'qq'
      try {
        const user = await runtime.client.findUser(raw)
        if (runtime.config.preventDuplicateBind) {
          const existingOwner = await ctx.database.get('newapi_binding', {
            platform,
            newApiUserId: Number(user.id),
          })
          const other = existingOwner
            .filter((r) => matchesSiteBindingRow(r, runtime.siteId))
            .find((r) => r.openId !== String(session.userId))
          if (other) {
            return formatOutFor(runtime, `账号 ${user.username}（ID: ${user.id}）已被其他 OpenID 绑定，如需更换请联系管理员处理。`)
          }
        }

        const now = new Date()
        const existing = await getBinding(runtime, session)
        if (existing) {
          await ctx.database.set('newapi_binding', { id: existing.id }, {
            siteId: runtime.siteId,
            scene: session.isDirect ? 'direct' : 'group',
            newApiUserId: Number(user.id),
            newApiUsername: String(user.username),
            updatedAt: now,
          })
        } else {
          await ctx.database.create('newapi_binding', {
            siteId: runtime.siteId,
            platform,
            openId: String(session.userId),
            scene: session.isDirect ? 'direct' : 'group',
            newApiUserId: Number(user.id),
            newApiUsername: String(user.username),
            createdAt: now,
            updatedAt: now,
          })
        }

        return formatOutFor(
          runtime,
          `绑定成功！当前已绑定账号：${user.username}（ID: ${user.id}，分组: ${user.group || 'default'}）。\n发送「余额」或「用量」即可查询额度信息。`
        )
      } catch (err) {
        logger.warn('Bind failed for %s: %s', raw, err?.message || err)
        return formatOutFor(runtime, `绑定失败：${err?.message || '请稍后重试'}`)
      }
    })

  // 6. 解绑账号
  ctx.command('解绑', '解除当前账号的站点绑定')
    .action(async ({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const existing = await getBinding(runtime, session)
      if (!existing) return '当前尚未绑定任何账号。'
      await ctx.database.remove('newapi_binding', { id: existing.id })
      return formatOutFor(runtime, `已解除与账号 ${existing.newApiUsername}（ID: ${existing.newApiUserId}）的绑定。`)
    })

  // 7. 个人额度卡片
  ctx.command('余额', '查询已绑定账号的额度、消耗与订阅信息')
    .alias('额度', '信息', '我的额度')
    .action(async ({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!session.isDirect && !runtime.config.allowGroupBalanceQuery) {
        return '当前已设置为仅私聊查询个人额度，请单聊 / 私信机器人发送「余额」。'
      }
      const cdMsg = checkCooldown(runtime, session, 'balance')
      if (cdMsg) return cdMsg

      const binding = await getBinding(runtime, session)
      if (!binding) {
        return '尚未绑定账号，请先发送：绑定 <用户名或ID>'
      }
      try {
        const bundle = await runtime.client.getUserBalanceBundle(binding.newApiUserId)
        const html = buildBalanceHtml(bundle, runtime.cardThemeOptions)
        return await sendCardOrFallback(runtime, session, html, 720, formatBalanceText(bundle, { sanitizeUrls: runtime.sanitizeUrls }))
      } catch (err) {
        logger.warn('Balance query failed for user %d: %s', binding.newApiUserId, err?.message || err)
        return formatOutFor(runtime, `额度查询失败：${err?.message || '请稍后重试'}`)
      }
    })

  // 8. 周期用量
  ctx.command('用量 [period:string]', '查询已绑定账号的周期消费统计（今日 / 7天 / 30天）')
    .alias('消费', '消耗')
    .action(async ({ session }, period = 'today') => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!session.isDirect && !runtime.config.allowGroupBalanceQuery) {
        return '当前已设置为仅私聊查询个人用量，请单聊 / 私信机器人发送「用量」。'
      }
      const cdMsg = checkCooldown(runtime, session, 'usage')
      if (cdMsg) return cdMsg

      const binding = await getBinding(runtime, session)
      if (!binding) {
        return '尚未绑定账号，请先发送：绑定 <用户名或ID>'
      }
      try {
        const [statusMeta, user] = await Promise.all([
          runtime.client.getStatusMeta(),
          runtime.client.getUserById(binding.newApiUserId),
        ])
        const normalized = USAGE_PERIOD_MAP[String(period || '').trim().toLowerCase()] || 'today'
        const label = normalized === 'today' ? '今日' : normalized === '7d' ? '近 7 天' : '近 30 天'
        const stat = await runtime.client.getUserPeriodUsage(user.username, normalized)
        return formatOutFor(runtime, [
          `【${user.username} · ${label}用量统计】`,
          `周期消费：${formatQuota(stat.quota, statusMeta)}`,
          `当前剩余：${formatQuota(user.quota, statusMeta)}`,
          `平均速率：RPM ${stat.rpm} | TPM ${formatTokens(stat.tpm)}`,
        ].join('\n'))
      } catch (err) {
        logger.warn('Usage query failed for user %d: %s', binding.newApiUserId, err?.message || err)
        return formatOutFor(runtime, `用量查询失败：${err?.message || '请稍后重试'}`)
      }
    })

  // 9. 模型状态卡片
  ctx.command('模型状态 [query:text]', '查询模型可用性、成功率与延迟状态卡片')
    .alias('状态', '模型监控')
    .shortcut(MODEL_STATUS_COMPACT_SHORTCUT_RE, { args: ['$1'] })
    .shortcut(STATUS_ASCII_SHORTCUT_RE, { args: ['$1'] })
    .action(async ({ session }, query, extraArg) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const cdMsg = checkCooldown(runtime, session, 'model_status')
      if (cdMsg) return cdMsg
      try {
        const { window, keyword } = parseStatusArgs(query, extraArg, runtime.config.defaultStatusWindow)
        const data = await runtime.client.getModelStatus({ keyword, window })
        const html = buildModelStatusHtml(data, runtime.cardThemeOptions)
        return await sendCardOrFallback(runtime, session, html, 780, formatModelStatusText(data, { sanitizeUrls: runtime.sanitizeUrls }))
      } catch (err) {
        logger.warn('Model status query failed: %s', err?.message || err)
        return formatOutFor(runtime, `查询模型状态失败：${err?.message || '请稍后重试'}`)
      }
    })

  // 9b. 模型价格速查卡片
  ctx.command('价格 [query:text]', '查询模型按次/按量定价卡片（支持关键词、黑话及 按次/按量 筛选）')
    .alias('定价', '模型价格', '费率', '查价')
    .shortcut(PRICING_COMPACT_SHORTCUT_RE, { args: ['$1'] })
    .action(async ({ session }, query) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const cdMsg = checkCooldown(runtime, session, 'pricing')
      if (cdMsg) return cdMsg
      try {
        const data = await runtime.client.getModelPricing({ query })
        const html = buildPricingHtml(data, runtime.cardThemeOptions)
        return await sendCardOrFallback(runtime, session, html, 820, formatPricingText(data, { sanitizeUrls: runtime.sanitizeUrls }))
      } catch (err) {
        logger.warn('Model pricing query failed: %s', err?.message || err)
        return formatOutFor(runtime, `查询模型价格失败：${err?.message || '请稍后重试'}`)
      }
    })

  // 10. 模型使用排行榜卡片
  ctx.command('排行 [period:string]', '查询模型使用排行榜（今日 / 本周 / 本月 / 今年）')
    .alias('排行榜', '模型排行')
    .action(async ({ session }, period = 'week') => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const cdMsg = checkCooldown(runtime, session, 'rankings')
      if (cdMsg) return cdMsg
      try {
        const data = await runtime.client.getRankings(period)
        const html = buildRankingsHtml(data, runtime.cardThemeOptions)
        return await sendCardOrFallback(runtime, session, html, 780, formatRankingsText(data, { sanitizeUrls: runtime.sanitizeUrls }))
      } catch (err) {
        logger.warn('Rankings query failed: %s', err?.message || err)
        return formatOutFor(runtime, `查询模型排行榜失败：${err?.message || '请稍后重试'}`)
      }
    })

  // 11. 基本报错解决方法（纯文本排查目录与单条检索）
  ctx.command('报错 [keyword:text]', '查询常见报错原因与排查解决方法')
    .alias('排查', '常见问题')
    .action(({ session }, keyword) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const { text } = searchErrorGuides(keyword, runtime.config.customErrorGuides, { sanitizeUrls: runtime.sanitizeUrls })
      return formatOutFor(runtime, text)
    })

  // 12. 充值铺子二维码卡片（默认仅发二维码图片卡片，避免触发 QQ 官方外链拦截）
  ctx.command('充值', '获取自助充值铺子二维码卡片与说明')
    .alias('铺子', '充值链接', '购买')
    .action(async ({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const cdMsg = checkCooldown(runtime, session, 'shop')
      if (cdMsg) return cdMsg

      const shopUrl = String(runtime.config.shopUrl || '').trim()
      if (!shopUrl) {
        return '管理员尚未在插件配置页设置充值铺子地址，请联系管理员配置。'
      }
      try {
        const statusMeta = await runtime.client.getStatusMeta().catch(() => ({}))
        const siteName = statusMeta.system_name || 'New API'
        const html = await buildShopHtml({
          siteName,
          shopName: runtime.config.shopName || DEFAULT_SHOP_NAME,
          shopUrl,
          shopNotice: runtime.config.shopNotice,
        }, runtime.cardThemeOptions)
        const sendShopUrlInText = Boolean(runtime.config.sendShopUrlInText)
        const fallback = sendShopUrlInText
          ? `【${runtime.config.shopName || DEFAULT_SHOP_NAME}】\n链接：${shopUrl}\n${runtime.config.shopNotice || ''}`
          : `【${runtime.config.shopName || DEFAULT_SHOP_NAME}】\n当前卡片发送暂不可用，请联系管理员获取充值方式。\n${runtime.config.shopNotice || ''}`
        return await sendCardOrFallback(runtime, session, html, 700, fallback, {
          trailingText: sendShopUrlInText ? `充值地址：${shopUrl}` : '',
        })
      } catch (err) {
        logger.warn('Shop card render failed: %s', err?.message || err)
        return '生成充值卡片失败，请稍后再试。'
      }
    })

  // 13. 管理员快捷指令：查任意用户 & 强制解绑
  ctx.command('查用户 <identifier:string>', '管理员查询指定用户额度卡片')
    .action(async ({ session }, identifier) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!isAdmin(runtime, session)) return '仅管理员可使用该指令。'
      try {
        const user = await runtime.client.findUser(identifier)
        const bundle = await runtime.client.getUserBalanceBundle(user.id)
        const html = buildBalanceHtml(bundle, runtime.cardThemeOptions)
        return await sendCardOrFallback(runtime, session, html, 720, formatBalanceText(bundle, { sanitizeUrls: runtime.sanitizeUrls }))
      } catch (err) {
        return formatOutFor(runtime, `查询用户失败：${err?.message || '请稍后重试'}`)
      }
    })

  ctx.command('强制解绑 <identifier:string>', '管理员按用户名或 ID 强制解绑对应记录')
    .action(async ({ session }, identifier) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!isAdmin(runtime, session)) return '仅管理员可使用该指令。'
      const raw = String(identifier || '').trim()
      const query = /^\d+$/.test(raw)
        ? { newApiUserId: Number(raw) }
        : { newApiUsername: raw }
      const allMatched = await ctx.database.get('newapi_binding', query)
      const siteMatched = allMatched.filter((row) => matchesSiteBindingRow(row, runtime.siteId))
      if (!siteMatched.length) return formatOutFor(runtime, `未找到与「${raw}」相关的绑定记录。`)
      for (const row of siteMatched) {
        await ctx.database.remove('newapi_binding', { id: row.id })
      }
      return formatOutFor(runtime, `已清理 ${siteMatched.length} 条关于「${raw}」的绑定记录。`)
    })

  function formatModLogError(err) {
    if (err?.response?.data) {
      try {
        return JSON.stringify(err.response.data)
      } catch {
        // ignore
      }
    }
    return err?.message || String(err)
  }

  function unresolvedAtHint(unresolvedAt) {
    return [
      `未能识别到「${unresolvedAt}」的 OpenID（对方尚未在群内发言，或当前事件未携带 mentions）。`,
      '请确认已在 QQ 开放平台订阅 GROUP_MESSAGE_CREATE 并在群设置开启「获取群内全部消息」，也可直接长按回复对方消息发「@我 禁言 10m / 踢人」，或传入 32 位 OpenID（发送「我的ID」可查）。',
    ].join('\n')
  }

  function ambiguousNicknameHint(lookupName, matches) {
    const lines = [
      `群内检测到多个昵称为「${lookupName}」的成员，为防止误操作请改用以下方式：`,
      '• 直接回复目标成员的群消息执行指令；或指定下方对应 OpenID：',
    ]
    for (const m of matches.slice(0, 5)) {
      lines.push(`- ${m.username}：${m.openId}`)
    }
    return lines.join('\n')
  }

  function logMissingModTarget(cmdName, session, rawArg) {
    const rawD = session?.qq?.d || session?.event?._data?.d || null
    logger.info(
      '%s target missing: rawArg=%j content=%j elements=%j rawQqEvent=%j',
      cmdName,
      rawArg,
      session?.content,
      session?.elements,
      rawD ? {
        t: session?.qq?.t || session?.event?._data?.t,
        keys: Object.keys(rawD),
        content: rawD.content,
        mentions: rawD.mentions,
        msg_elements: rawD.msg_elements,
      } : null
    )
  }

  async function lookupMemberByNicknameInGroup(runtime, session, groupId, rawNickname) {
    const lookupName = normalizeNickname(rawNickname)
    if (!lookupName) return { targetId: '', targetName: '', ambiguous: [] }

    const cachedMembers = await listGroupMembersForLookup(runtime, groupId)
    const hits = matchMembersByNickname(cachedMembers, lookupName, session.selfId)
    if (hits.length === 1) {
      return { targetId: hits[0].openId, targetName: hits[0].username, ambiguous: [] }
    }
    if (hits.length > 1) {
      return { targetId: '', targetName: '', ambiguous: hits }
    }
    return { targetId: '', targetName: '', ambiguous: [] }
  }

  async function resolveModerationTarget(runtime, session, rawArgs = '', { expectDuration = false } = {}) {
    const groupId = session.guildId || session.channelId
    const rawStr = String(rawArgs ?? '')
    const cleanedNoTags = rawStr.replace(/<at\b[^>]*\/?>/gi, ' ').replace(/\s+/g, ' ').trim()
    const parsed = extractModerationTarget(session, rawArgs)
    const hasProtocolMention = Boolean(
      parsed.targetId && (
        /<at\b/i.test(rawStr) ||
        (Array.isArray(session?.elements) && session.elements.some((el) => el?.type === 'at' && String(el.attrs?.id || '') && String(el.attrs?.id || '') !== String(session.selfId || ''))) ||
        Boolean(session?.qq?.d?.mentions?.some((m) => m && !m.is_you && m.scope !== 'all' && (m.member_openid || m.id))) ||
        Boolean(session?.event?._data?.d?.mentions?.some((m) => m && !m.is_you && m.scope !== 'all' && (m.member_openid || m.id)))
      )
    )

    // 1. Protocol-level @mention OpenID always wins
    if (hasProtocolMention && parsed.targetId) {
      const cached = runtime.memberCache.get(`${groupId}:${parsed.targetId}`)
      return {
        targetId: parsed.targetId,
        targetName: cached?.username || '',
        restText: parsed.restText,
        unresolvedAt: '',
        ambiguous: [],
      }
    }

    // 2. Quoted / replied message target (when no explicit target or only duration arg is provided)
    const quoteInfo = extractQuotedTargetInfo(session)
    const argsEmptyOrDurationOnly = !cleanedNoTags || (expectDuration && parseDurationMs(cleanedNoTags, 10) !== null)
    if (quoteInfo && argsEmptyOrDurationOnly) {
      const restText = expectDuration ? cleanedNoTags : ''
      if (quoteInfo.userId) {
        if (quoteInfo.username) rememberMember(runtime, groupId, quoteInfo.userId, quoteInfo.username)
        return {
          targetId: quoteInfo.userId,
          targetName: quoteInfo.username,
          restText,
          unresolvedAt: '',
          ambiguous: [],
        }
      }
      const recentHit = findAuthorFromRecentMessages(runtime.recentGroupMessages, groupId, quoteInfo, session.selfId)
      if (recentHit?.openId) {
        return {
          targetId: recentHit.openId,
          targetName: recentHit.username || quoteInfo.username,
          restText,
          unresolvedAt: '',
          ambiguous: [],
        }
      }
      if (quoteInfo.username) {
        const byQuoteName = await lookupMemberByNicknameInGroup(runtime, session, groupId, quoteInfo.username)
        if (byQuoteName.targetId || byQuoteName.ambiguous.length > 0) {
          return {
            targetId: byQuoteName.targetId,
            targetName: byQuoteName.targetName,
            restText,
            unresolvedAt: byQuoteName.targetId ? '' : `@${quoteInfo.username}`,
            ambiguous: byQuoteName.ambiguous,
          }
        }
        return {
          targetId: '',
          targetName: '',
          restText,
          unresolvedAt: `@${quoteInfo.username}`,
          ambiguous: [],
        }
      }
    }

    // 3. Explicit 32-char hex QQ OpenID
    if (parsed.targetId && looksLikeQqOpenId(parsed.targetId)) {
      const cached = runtime.memberCache.get(`${groupId}:${parsed.targetId}`)
      return {
        targetId: parsed.targetId,
        targetName: cached?.username || '',
        restText: parsed.restText,
        unresolvedAt: '',
        durationOnly: false,
        ambiguous: [],
      }
    }

    // 3b. Duration-only args (e.g. "10m" left after Tencent stripped @target in GROUP_AT_MESSAGE_CREATE)
    if (expectDuration && cleanedNoTags && !looksLikeQqOpenId(cleanedNoTags) && parseDurationMs(cleanedNoTags, 10) !== null) {
      return {
        targetId: '',
        targetName: '',
        restText: cleanedNoTags,
        unresolvedAt: '',
        durationOnly: true,
        ambiguous: [],
      }
    }

    // 4. Nickname lookup for @nickname or plain nickname (including multi-word names like "@John Doe 10m")
    const candidatePairs = []
    if (cleanedNoTags) {
      const tokens = cleanedNoTags.split(/\s+/).filter(Boolean)
      const isAtPrefixed = tokens[0]?.startsWith('@')
      if (!expectDuration) {
        candidatePairs.push({ name: cleanedNoTags, restText: '' })
      } else if (tokens.length >= 2 && parseDurationMs(tokens[tokens.length - 1], 10) !== null) {
        candidatePairs.push({
          name: tokens.slice(0, -1).join(' '),
          restText: tokens[tokens.length - 1],
        })
      }
      if (tokens.length >= 1) {
        const firstRest = tokens.slice(1).join(' ')
        if (!candidatePairs.some((p) => p.name === tokens[0] && p.restText === firstRest)) {
          candidatePairs.push({ name: tokens[0], restText: firstRest })
        }
      }

      for (const pair of candidatePairs) {
        const lookupRes = await lookupMemberByNicknameInGroup(runtime, session, groupId, pair.name)
        if (lookupRes.targetId) {
          return {
            targetId: lookupRes.targetId,
            targetName: lookupRes.targetName,
            restText: pair.restText,
            unresolvedAt: '',
            ambiguous: [],
          }
        }
        if (lookupRes.ambiguous.length > 0) {
          return {
            targetId: '',
            targetName: '',
            restText: pair.restText,
            unresolvedAt: pair.name,
            ambiguous: lookupRes.ambiguous,
          }
        }
      }

      if (isAtPrefixed) {
        return {
          targetId: '',
          targetName: '',
          restText: parsed.restText,
          unresolvedAt: parsed.unresolvedAt || candidatePairs[0]?.name || tokens[0],
          ambiguous: [],
        }
      }

      // Non-ASCII plain nickname that wasn't found in cache: return helpful hint instead of sending Chinese text to QQ OpenID API
      if (parsed.targetId && /[^\x00-\x7f]/.test(parsed.targetId)) {
        return {
          targetId: '',
          targetName: '',
          restText: parsed.restText,
          unresolvedAt: parsed.targetId,
          ambiguous: [],
        }
      }
    }

    // 5. Fallback: plain ASCII identifier passed directly as OpenID
    const cached = parsed.targetId ? runtime.memberCache.get(`${groupId}:${parsed.targetId}`) : null
    return {
      targetId: parsed.targetId,
      targetName: cached?.username || '',
      restText: parsed.restText,
      unresolvedAt: parsed.unresolvedAt,
      ambiguous: [],
    }
  }

  // 14. QQ 官方群管指令：禁言 / 解禁 / 全员禁言 / 踢人
  async function toggleMuteAll(runtime, session, enabled) {
    if (!await isModAdminAsync(runtime, session)) return '仅管理员可使用群管指令。'
    const groupId = session.guildId || session.channelId
    if (session.isDirect || !groupId) return '该指令仅可在群聊中使用。'
    try {
      if (typeof session.bot?.muteGuildAll === 'function') {
        await session.bot.muteGuildAll(groupId, enabled)
      } else if (typeof session.bot?.internal?.updateRestrictChatSetting === 'function') {
        await session.bot.internal.updateRestrictChatSetting(groupId, {
          global_rule: { mode: enabled ? 'always' : 'none' },
        })
      } else {
        return '当前适配器暂不支持全员禁言，请切换为定制版 koishi-plugin-adapter-qq。'
      }
      return enabled ? '已开启全员禁言。' : '已关闭全员禁言。'
    } catch (err) {
      logger.warn('muteGuildAll(%s) failed in %s: %s', enabled, groupId, formatModLogError(err))
      return formatOutFor(runtime, formatModerationError(err, enabled ? '开启全员禁言' : '关闭全员禁言'))
    }
  }

  ctx.command('禁言 [args:text]', '管理员禁言指定群成员（支持 @成员、回复消息或 OpenID，时长如 10m / 2h / 1天，0 为解禁）')
    .alias('mute')
    .action(async ({ session }, args) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!await isModAdminAsync(runtime, session)) return '仅管理员可使用群管指令。'
      const groupId = session.guildId || session.channelId
      if (session.isDirect || !groupId) return '该指令仅可在群聊中使用。'

      const { targetId, targetName, restText, unresolvedAt, durationOnly, ambiguous } = await resolveModerationTarget(
        runtime,
        session,
        args,
        { expectDuration: true }
      )
      if (ambiguous.length > 0) {
        return formatOutFor(runtime, ambiguousNicknameHint(normalizeNickname(unresolvedAt), ambiguous))
      }
      if (!targetId) {
        logMissingModTarget('禁言', session, args)
        if (durationOnly) {
          return formatOutFor(runtime, [
            `未能识别到目标成员（仅收到时长「${restText}」，QQ 官方在仅开启 GROUP_AT_MESSAGE_CREATE 时会裁掉被 @ 成员且不下发引用消息）。`,
            '请确认已在 QQ 开放平台订阅 GROUP_MESSAGE_CREATE 并在手机 QQ 群设置开启「获取群内全部消息」，或直接传 32 位 OpenID（例如：禁言 <OpenID> 10m）。',
          ].join('\n'))
        }
        if (unresolvedAt) return formatOutFor(runtime, unresolvedAtHint(unresolvedAt))
        return '请指定要禁言的成员，例如：禁言 @成员 10m、回复对方消息发「禁言 10m」或 禁言 <OpenID> 1h'
      }
      if (session.selfId && targetId === String(session.selfId)) {
        return '不能禁言机器人自己。'
      }
      if (session.userId && targetId === String(session.userId)) {
        return '不能禁言自己。'
      }
      if (runtime.adminSet.has(targetId)) {
        return '不能禁言机器人管理员。'
      }

      const durationMs = parseDurationMs(restText, runtime.config.defaultMuteMinutes ?? 10)
      if (durationMs === null) {
        return '时长格式无效，示例：禁言 @成员 10m / 2h / 1天（填 0 表示解除禁言）'
      }
      if (typeof session.bot?.muteGuildMember !== 'function') {
        return '当前适配器暂不支持群禁言，请升级或使用定制版 koishi-plugin-adapter-qq。'
      }

      try {
        await session.bot.muteGuildMember(groupId, targetId, durationMs)
        const targetLabel = targetName ? ` ${targetName} ` : '目标成员 '
        return durationMs === 0
          ? formatOutFor(runtime, targetName ? `已解除 ${targetName} 的禁言。` : '已解除该成员禁言。')
          : formatOutFor(runtime, `已禁言${targetLabel}${formatDurationZh(durationMs)}。`)
      } catch (err) {
        logger.warn('muteGuildMember failed in %s for %s: %s', groupId, targetId, formatModLogError(err))
        return formatOutFor(runtime, formatModerationError(err, durationMs === 0 ? '解除禁言' : '禁言成员'))
      }
    })

  ctx.command('解禁 [target:text]', '管理员解除指定群成员禁言（支持 @成员、回复消息或 OpenID）')
    .alias('解除禁言', 'unmute')
    .action(async ({ session }, target) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!await isModAdminAsync(runtime, session)) return '仅管理员可使用群管指令。'
      const groupId = session.guildId || session.channelId
      if (session.isDirect || !groupId) return '该指令仅可在群聊中使用。'

      const { targetId, targetName, unresolvedAt, ambiguous } = await resolveModerationTarget(
        runtime,
        session,
        target,
        { expectDuration: false }
      )
      if (ambiguous.length > 0) {
        return formatOutFor(runtime, ambiguousNicknameHint(normalizeNickname(unresolvedAt), ambiguous))
      }
      if (!targetId) {
        logMissingModTarget('解禁', session, target)
        if (unresolvedAt) return formatOutFor(runtime, unresolvedAtHint(unresolvedAt))
        return '请指定要解除禁言的成员，例如：解禁 @成员、回复对方消息发「解禁」或 解禁 <OpenID>'
      }
      if (typeof session.bot?.muteGuildMember !== 'function') {
        return '当前适配器暂不支持解除禁言，请升级或使用定制版 koishi-plugin-adapter-qq。'
      }

      try {
        await session.bot.muteGuildMember(groupId, targetId, 0)
        return formatOutFor(runtime, targetName ? `已解除 ${targetName} 的禁言。` : '已解除该成员禁言。')
      } catch (err) {
        logger.warn('unmute failed in %s for %s: %s', groupId, targetId, formatModLogError(err))
        return formatOutFor(runtime, formatModerationError(err, '解除禁言'))
      }
    })

  ctx.command('全员禁言 [mode:string]', '管理员开启或关闭全员禁言（参数：开 / 关）')
    .alias('全体禁言')
    .action(async ({ session }, mode = 'on') => {
      const runtime = router.resolve(session)
      if (!runtime) return
      const normalized = String(mode || 'on').trim().toLowerCase()
      const disable = ['关', '关闭', '解除', '取消', 'off', 'false', '0'].includes(normalized)
      return toggleMuteAll(runtime, session, !disable)
    })

  ctx.command('解除全员禁言', '管理员关闭全员禁言')
    .alias('关闭全员禁言', '解除全体禁言')
    .action(async ({ session }) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      return toggleMuteAll(runtime, session, false)
    })

  ctx.command('踢人 [target:text]', '管理员将指定成员移出群聊（支持 @成员、回复消息或 OpenID）')
    .alias('移出群聊', 'kick')
    .action(async ({ session }, target) => {
      const runtime = router.resolve(session)
      if (!runtime) return
      if (!await isModAdminAsync(runtime, session)) return '仅管理员可使用群管指令。'
      const groupId = session.guildId || session.channelId
      if (session.isDirect || !groupId) return '该指令仅可在群聊中使用。'

      const { targetId, targetName, unresolvedAt, ambiguous } = await resolveModerationTarget(
        runtime,
        session,
        target,
        { expectDuration: false }
      )
      if (ambiguous.length > 0) {
        return formatOutFor(runtime, ambiguousNicknameHint(normalizeNickname(unresolvedAt), ambiguous))
      }
      if (!targetId) {
        logMissingModTarget('踢人', session, target)
        if (unresolvedAt) return formatOutFor(runtime, unresolvedAtHint(unresolvedAt))
        return '请指定要移出的成员，例如：踢人 @成员、回复对方消息发「踢人」或 踢人 <OpenID>'
      }
      if (session.selfId && targetId === String(session.selfId)) {
        return '不能移出机器人自己。'
      }
      if (session.userId && targetId === String(session.userId)) {
        return '不能移出自己。'
      }
      if (runtime.adminSet.has(targetId)) {
        return '不能移出机器人管理员。'
      }

      try {
        if (typeof session.bot?.kickGuildMember === 'function') {
          await session.bot.kickGuildMember(groupId, targetId)
        } else if (typeof session.bot?.internal?.batchRemoveGuildMembers === 'function') {
          await session.bot.internal.batchRemoveGuildMembers(groupId, { member_openids: [targetId] })
        } else {
          return '当前适配器暂不支持踢出群成员，请使用定制版 koishi-plugin-adapter-qq。'
        }
        forgetMember(runtime, groupId, targetId)
        return formatOutFor(runtime, targetName ? `已将 ${targetName} 移出群聊。` : '已将该成员移出群聊。')
      } catch (err) {
        logger.warn('kickGuildMember failed in %s for %s: %s', groupId, targetId, formatModLogError(err))
        return formatOutFor(runtime, formatModerationError(err, '踢出群成员'))
      }
    })
}

module.exports = {
  name,
  inject,
  Config,
  apply,
  parseStatusArgs,
  hasAtSelfElement,
  isBotAddressedInGroup,
  extractMessagePayloadFromSession,
  buildMenuText,
  DEFAULT_BOT_WELCOME_MESSAGE,
  DEFAULT_MEMBER_WELCOME_MESSAGE,
  DEFAULT_FORBIDDEN_KEYWORDS,
  DEFAULT_WHITELIST_WORDS,
  DEFAULT_ERROR_GUIDES,
  DEFAULT_MODEL_ALIASES,
  MODEL_STATUS_COMPACT_SHORTCUT_RE,
  STATUS_ASCII_SHORTCUT_RE,
  PRICING_COMPACT_SHORTCUT_RE,
}
