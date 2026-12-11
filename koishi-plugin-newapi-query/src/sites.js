'use strict'

const { NewApiClient } = require('./client')
const { AiAssistant, DEFAULT_AI_SYSTEM_PROMPT } = require('./ai')
const { DEFAULT_FORBIDDEN_KEYWORDS, DEFAULT_WHITELIST_WORDS } = require('./moderation')
const { DEFAULT_MAX_REPLY_CHARS } = require('./formatter')

const DEFAULT_SITE_ID = 'default'
const DEFAULT_SHOP_NAME = '自助充值铺子'
const DEFAULT_SHOP_NOTICE = '1. 扫码或长按识别二维码打开充值铺子购买卡密。\n2. 登录站点后进入「钱包 / 充值」兑换即可到账。\n3. 到账后可发送「余额」核对最新额度。'

function normalizeStringList(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list) {
    const clean = String(item ?? '').trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

function extractSessionBotIds(session) {
  const candidates = [
    session?.bot?.config?.id,
    session?.bot?.parent?.config?.id,
    session?.selfId,
    session?.bot?.selfId,
  ]
  const seen = new Set()
  const out = []
  for (const raw of candidates) {
    const id = String(raw ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

function getPrimaryBotId(session) {
  return extractSessionBotIds(session)[0] || ''
}

function buildExtraSiteConfig(rootConfig = {}, siteOverride = {}) {
  const pick = (key, fallback) => (siteOverride[key] !== undefined ? siteOverride[key] : fallback)
  const pickNonEmpty = (key, fallback) => {
    const val = siteOverride[key]
    if (typeof val === 'string' && val.trim()) return val
    return fallback
  }

  return {
    // Inheritable runtime / display / media defaults
    renderMode: pick('renderMode', rootConfig.renderMode ?? 'card'),
    maxReplyChars: pick('maxReplyChars', rootConfig.maxReplyChars ?? DEFAULT_MAX_REPLY_CHARS),
    modelStatusSource: pick('modelStatusSource', rootConfig.modelStatusSource ?? 'auto'),
    defaultStatusWindow: pick('defaultStatusWindow', rootConfig.defaultStatusWindow ?? '24h'),
    modelAliases: pick('modelAliases', rootConfig.modelAliases),
    maxStatusItems: pick('maxStatusItems', rootConfig.maxStatusItems ?? 12),
    cacheSeconds: pick('cacheSeconds', rootConfig.cacheSeconds ?? 30),
    requestTimeoutMs: pick('requestTimeoutMs', rootConfig.requestTimeoutMs ?? 8000),
    allowGroupBalanceQuery: pick('allowGroupBalanceQuery', rootConfig.allowGroupBalanceQuery ?? true),
    requireAtInGroup: pick('requireAtInGroup', rootConfig.requireAtInGroup ?? true),
    preventDuplicateBind: pick('preventDuplicateBind', rootConfig.preventDuplicateBind ?? false),
    cooldownSeconds: pick('cooldownSeconds', rootConfig.cooldownSeconds ?? 3),
    sanitizeUrls: pick('sanitizeUrls', rootConfig.sanitizeUrls ?? true),
    welcomeOnBotAdded: pick('welcomeOnBotAdded', rootConfig.welcomeOnBotAdded ?? true),
    welcomeBotMessage: pickNonEmpty('welcomeBotMessage', rootConfig.welcomeBotMessage),
    welcomeOnMemberJoined: pick('welcomeOnMemberJoined', rootConfig.welcomeOnMemberJoined ?? false),
    welcomeMemberMessage: pickNonEmpty('welcomeMemberMessage', rootConfig.welcomeMemberMessage),
    moderationEnabled: pick('moderationEnabled', rootConfig.moderationEnabled ?? true),
    forbiddenKeywords: pick('forbiddenKeywords', rootConfig.forbiddenKeywords ?? DEFAULT_FORBIDDEN_KEYWORDS),
    whitelistWords: pick('whitelistWords', rootConfig.whitelistWords ?? DEFAULT_WHITELIST_WORDS),
    moderationAutoMuteMinutes: pick('moderationAutoMuteMinutes', rootConfig.moderationAutoMuteMinutes ?? 0),
    recallWarnMessage: pick('recallWarnMessage', rootConfig.recallWarnMessage ?? ''),
    exemptAdminsFromRecall: pick('exemptAdminsFromRecall', rootConfig.exemptAdminsFromRecall ?? true),
    allowQqGroupAdminsModeration: pick('allowQqGroupAdminsModeration', rootConfig.allowQqGroupAdminsModeration ?? true),
    defaultMuteMinutes: pick('defaultMuteMinutes', rootConfig.defaultMuteMinutes ?? 10),
    aiMemoryMinutes: pick('aiMemoryMinutes', rootConfig.aiMemoryMinutes ?? 5),
    aiMaxTurns: pick('aiMaxTurns', rootConfig.aiMaxTurns ?? 6),
    aiMaxTokens: pick('aiMaxTokens', rootConfig.aiMaxTokens ?? 600),
    aiTimeoutMs: pick('aiTimeoutMs', rootConfig.aiTimeoutMs ?? 30000),
    aiMaxReplyChars: pick('aiMaxReplyChars', rootConfig.aiMaxReplyChars ?? 600),
    aiAllowDirectChat: pick('aiAllowDirectChat', rootConfig.aiAllowDirectChat ?? true),
    aiMaxImages: pick('aiMaxImages', rootConfig.aiMaxImages),
    aiMaxAttachmentSizeMb: pick('aiMaxAttachmentSizeMb', rootConfig.aiMaxAttachmentSizeMb),
    aiKeepMediaInMemory: pick('aiKeepMediaInMemory', rootConfig.aiKeepMediaInMemory),
    aiMemoryMediaCacheMb: pick('aiMemoryMediaCacheMb', rootConfig.aiMemoryMediaCacheMb),
    fetchImpl: pick('fetchImpl', rootConfig.fetchImpl),

    // Strictly isolated per-site credentials, URLs, admins, shop, guides, and AI provider
    baseUrl: String(siteOverride.baseUrl || '').trim(),
    authMode: siteOverride.authMode || 'pat',
    pat: String(siteOverride.pat || '').trim(),
    adminUsername: String(siteOverride.adminUsername || '').trim(),
    adminPassword: String(siteOverride.adminPassword || ''),
    legacyToken: String(siteOverride.legacyToken || '').trim(),
    adminUserId: String(siteOverride.adminUserId || '1').trim(),
    toolsEmbedUrl: String(siteOverride.toolsEmbedUrl || '').trim(),
    pinnedModels: Array.isArray(siteOverride.pinnedModels) ? siteOverride.pinnedModels : [],
    hiddenModelKeywords: Array.isArray(siteOverride.hiddenModelKeywords) ? siteOverride.hiddenModelKeywords : [],
    adminUserIds: normalizeStringList(siteOverride.adminUserIds),
    adminOpenIds: normalizeStringList(siteOverride.adminOpenIds),
    shopName: pickNonEmpty('shopName', DEFAULT_SHOP_NAME),
    shopUrl: String(siteOverride.shopUrl || '').trim(),
    shopNotice: pickNonEmpty('shopNotice', DEFAULT_SHOP_NOTICE),
    sendShopUrlInText: Boolean(siteOverride.sendShopUrlInText),
    cardTheme: String(siteOverride.cardTheme || 'auto').trim(),
    cardAccentColor: String(siteOverride.cardAccentColor || '').trim(),
    cardFooterNote: String(siteOverride.cardFooterNote || '').trim(),
    customErrorGuides: Array.isArray(siteOverride.customErrorGuides) ? siteOverride.customErrorGuides : [],
    aiEnabled: Boolean(siteOverride.aiEnabled),
    aiProtocol: siteOverride.aiProtocol || 'openai_chat',
    aiBaseUrl: String(siteOverride.aiBaseUrl || '').trim(),
    aiApiKey: String(siteOverride.aiApiKey || '').trim(),
    aiModel: pickNonEmpty('aiModel', 'gpt-4o-mini'),
    aiSystemPrompt: pickNonEmpty('aiSystemPrompt', DEFAULT_AI_SYSTEM_PROMPT),
  }
}

function createSiteRuntime({ siteId, config, botIds = [], ctx, httpFileImpl }) {
  const sanitizeUrls = config.sanitizeUrls !== false
  const maxReplyChars = Math.max(300, Math.min(3000, Number(config.maxReplyChars) || DEFAULT_MAX_REPLY_CHARS))
  const client = new NewApiClient(config)
  const ai = new AiAssistant({
    ...config,
    sanitizeUrls,
    ctx,
    httpFileImpl,
  })
  const adminSet = new Set(
    [...(config.adminUserIds || []), ...(config.adminOpenIds || [])]
      .map((id) => String(id).trim())
      .filter(Boolean)
  )

  return {
    siteId,
    botIds: normalizeStringList(botIds),
    config,
    sanitizeUrls,
    maxReplyChars,
    cardThemeOptions: {
      siteId,
      cardTheme: String(config.cardTheme || (siteId === DEFAULT_SITE_ID ? 'classic' : 'auto')).trim(),
      cardAccentColor: String(config.cardAccentColor || '').trim(),
      cardFooterNote: String(config.cardFooterNote || '').trim(),
    },
    client,
    ai,
    adminSet,
    cooldownMap: new Map(),
    seenAiMessageIds: new Map(),
    seenModMessageIds: new Map(),
    seenWelcomeEvents: new Map(),
    groupRoleCache: new Map(),
    getGuildMemberBackoffUntil: 0,
    memberCache: new Map(), // `${groupId}:${openId}` -> { groupId, openId, username, lastSeenAt, persistedAt }
    pendingMemberDbOps: new Map(), // `${groupId}:${openId}` -> { op: 'upsert' | 'delete', ... }
    activeMemberDeletes: new Set(), // `${groupId}:${openId}` currently executing DB delete
    memberDbDraining: false,
    memberDbDrainPromise: null,
    disposed: false,
    recentGroupMessages: new Map(), // groupId -> [{ messageId, userId, username, content, ts }]
    dispose() {
      this.disposed = true
      this.cooldownMap.clear()
      this.seenAiMessageIds.clear()
      this.seenModMessageIds.clear()
      this.seenWelcomeEvents.clear()
      this.groupRoleCache.clear()
      this.getGuildMemberBackoffUntil = 0
      this.memberCache.clear()
      this.pendingMemberDbOps.clear()
      this.activeMemberDeletes.clear()
      this.recentGroupMessages.clear()
      this.ai.clearAllMemories()
    },
  }
}

function createSiteRouter(rootConfig = {}, { ctx, httpFileImpl } = {}) {
  const defaultBotIds = normalizeStringList(rootConfig.defaultBotIds)
  const defaultRuntime = createSiteRuntime({
    siteId: DEFAULT_SITE_ID,
    config: rootConfig,
    botIds: defaultBotIds,
    ctx,
    httpFileImpl,
  })

  const runtimes = [defaultRuntime]
  const usedSiteIds = new Set([DEFAULT_SITE_ID])
  const botIdMap = new Map()

  for (const botId of defaultBotIds) {
    botIdMap.set(botId, defaultRuntime)
  }

  const rawExtraSites = Array.isArray(rootConfig.extraSites) ? rootConfig.extraSites : []
  rawExtraSites.forEach((siteItem, index) => {
    if (!siteItem || typeof siteItem !== 'object') return
    const botIds = normalizeStringList(siteItem.botIds)
    if (!botIds.length && !String(siteItem.siteId || '').trim() && !String(siteItem.baseUrl || '').trim()) {
      return
    }
    let candidateId = String(siteItem.siteId || '').trim()
    if (!candidateId || candidateId === DEFAULT_SITE_ID) {
      candidateId = botIds[0] ? `bot_${botIds[0]}` : `site_${index + 2}`
    }
    let uniqueId = candidateId
    let suffix = 2
    while (usedSiteIds.has(uniqueId)) {
      uniqueId = `${candidateId}_${suffix++}`
    }
    usedSiteIds.add(uniqueId)

    const mergedConfig = buildExtraSiteConfig(rootConfig, siteItem)
    const runtime = createSiteRuntime({
      siteId: uniqueId,
      config: mergedConfig,
      botIds,
      ctx,
      httpFileImpl,
    })
    runtimes.push(runtime)
    for (const botId of botIds) {
      botIdMap.set(botId, runtime)
    }
  })

  const strictDefaultRouting = defaultBotIds.length > 0

  function resolve(session) {
    const botIds = extractSessionBotIds(session)
    for (const id of botIds) {
      const hit = botIdMap.get(id)
      if (hit) return hit
    }
    if (strictDefaultRouting && botIds.length > 0) {
      return null
    }
    return defaultRuntime
  }

  function disposeAll() {
    for (const rt of runtimes) {
      rt.dispose()
    }
  }

  return {
    defaultRuntime,
    runtimes,
    strictDefaultRouting,
    resolve,
    disposeAll,
  }
}

function matchesSiteBindingRow(row, siteId) {
  if (!row) return false
  const rowSite = String(row.siteId || '').trim()
  if (!siteId || siteId === DEFAULT_SITE_ID) {
    return !rowSite || rowSite === DEFAULT_SITE_ID
  }
  return rowSite === siteId
}

module.exports = {
  DEFAULT_SITE_ID,
  DEFAULT_SHOP_NAME,
  DEFAULT_SHOP_NOTICE,
  normalizeStringList,
  extractSessionBotIds,
  getPrimaryBotId,
  buildExtraSiteConfig,
  createSiteRuntime,
  createSiteRouter,
  matchesSiteBindingRow,
}
