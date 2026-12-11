'use strict'

const MAX_QQ_MUTE_MS = 30 * 24 * 60 * 60 * 1000
const QQ_HEX_OPENID_RE = /^[0-9a-f]{32}$/i
const MAX_RECENT_MESSAGES_PER_GROUP = 200
const MAX_TRACKED_GROUPS = 500

const DEFAULT_FORBIDDEN_KEYWORDS = ['鸡巴', '骚', '射', '撸管', '肏', '梯子']

const DEFAULT_WHITELIST_WORDS = [
  '辐射',
  '发射',
  '折射',
  '映射',
  '直射',
  '反射',
  '注射',
  '喷射',
  '散射',
  '扫射',
  '弹射',
  '影射',
  '投射',
  '衍射',
  '透射',
  '照射',
  '发牢骚',
  '风骚',
]

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g
const SEPARATOR_RE = /[\s`~!@#$%^&*()\-_=+[\]{}|\\;:'",.<>/?·！￥…（）—【】、；：‘’“”，。《》？*]+/g

function normalizeText(input) {
  return String(input ?? '')
    .replace(ZERO_WIDTH_RE, '')
    .normalize('NFKC')
    .toLowerCase()
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Strip whitelisted safe words first (replacing with a neutral sentinel so
 * adjacent characters don't accidentally concatenate into a new word), then
 * check forbidden keywords. For multi-character keywords (>=2 chars), also
 * match against separator-stripped text to catch obfuscations like "梯.子" or
 * "撸 管".
 */
function matchForbiddenKeyword(rawText, keywords = DEFAULT_FORBIDDEN_KEYWORDS, whitelistWords = DEFAULT_WHITELIST_WORDS) {
  const normalized = normalizeText(rawText)
  if (!normalized) return { matched: false, keyword: null }

  let cleaned = normalized
  const validWhitelist = (Array.isArray(whitelistWords) ? whitelistWords : [])
    .map((w) => normalizeText(w).trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)

  for (const safeWord of validWhitelist) {
    cleaned = cleaned.replace(new RegExp(escapeRegExp(safeWord), 'g'), '\u0000')
  }

  const compact = cleaned.replace(SEPARATOR_RE, '')

  for (const rawKw of Array.isArray(keywords) ? keywords : []) {
    const kw = normalizeText(rawKw).trim()
    if (!kw) continue
    if (cleaned.includes(kw)) {
      return { matched: true, keyword: rawKw }
    }
    if (kw.length >= 2) {
      const compactKw = kw.replace(SEPARATOR_RE, '')
      if (compactKw && compact.includes(compactKw)) {
        return { matched: true, keyword: rawKw }
      }
    }
  }

  return { matched: false, keyword: null }
}

/**
 * Parse human-friendly mute duration into milliseconds (clamped to QQ's 30-day max).
 * - Empty input returns fallbackMinutes in ms.
 * - "0" / "0m" / "0s" returns 0 (unmute).
 * - Bare number (e.g. "10") defaults to minutes.
 * - Supports s/秒, m/min/分/分钟, h/hr/时/小时, d/天/日 and compound forms like "1h30m".
 * - Invalid input returns null.
 */
function parseDurationMs(raw, fallbackMinutes = 10) {
  const str = String(raw ?? '').trim().toLowerCase()
  if (!str) {
    const mins = Math.max(1, Number(fallbackMinutes) || 10)
    return Math.min(MAX_QQ_MUTE_MS, Math.round(mins * 60 * 1000))
  }
  if (/^\d+(?:\.\d+)?$/.test(str)) {
    const num = Number(str)
    if (!Number.isFinite(num) || num < 0) return null
    if (num === 0) return 0
    return Math.min(MAX_QQ_MUTE_MS, Math.max(1000, Math.round(num * 60 * 1000)))
  }

  const tokenRe = /(\d+(?:\.\d+)?)\s*(days?|d|天|日|hours?|hrs?|h|小时|时|minutes?|mins?|m|分钟|分|seconds?|secs?|s|秒)/gi
  let totalMs = 0
  let matchedChars = 0
  let match
  while ((match = tokenRe.exec(str)) !== null) {
    matchedChars += match[0].length
    const val = Number(match[1])
    const unit = match[2].toLowerCase()
    if (!Number.isFinite(val) || val < 0) return null
    if (/^(?:days?|d|天|日)$/.test(unit)) totalMs += val * 86400 * 1000
    else if (/^(?:hours?|hrs?|h|小时|时)$/.test(unit)) totalMs += val * 3600 * 1000
    else if (/^(?:minutes?|mins?|m|分钟|分)$/.test(unit)) totalMs += val * 60 * 1000
    else totalMs += val * 1000
  }

  const strippedSpaces = str.replace(/\s+/g, '')
  if (matchedChars === 0 || strippedSpaces.replace(tokenRe, '').length > 0) {
    return null
  }
  if (totalMs <= 0) return 0
  return Math.min(MAX_QQ_MUTE_MS, Math.max(1000, Math.round(totalMs)))
}

function formatDurationZh(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000))
  if (totalSec === 0) return '0 秒'
  const days = Math.floor(totalSec / 86400)
  const hours = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const parts = []
  if (days) parts.push(`${days} 天`)
  if (hours) parts.push(`${hours} 小时`)
  if (mins) parts.push(`${mins} 分钟`)
  if (secs && !days) parts.push(`${secs} 秒`)
  return parts.join(' ') || '1 秒'
}

function findNonSelfAtId(elements, selfId) {
  if (!Array.isArray(elements)) return ''
  const selfStr = selfId ? String(selfId) : ''
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue
    const type = String(el.type || '').toLowerCase()
    if (type === 'at') {
      const id = String(el.attrs?.id || '').trim()
      const atType = String(el.attrs?.type || '').toLowerCase()
      if (id && atType !== 'all' && id !== 'all' && id !== selfStr) {
        return id
      }
      continue
    }
    if (Array.isArray(el.children) && el.children.length > 0) {
      const nested = findNonSelfAtId(el.children, selfStr)
      if (nested) return nested
    }
  }
  return ''
}

function findMentionFromRawQqEvent(session, selfId) {
  const selfStr = selfId ? String(selfId) : ''
  const rawPayload = session?.qq?.d || session?.event?._data?.d || session?.event?._data
  const mentions = Array.isArray(rawPayload?.mentions) ? rawPayload.mentions : []
  for (const m of mentions) {
    if (!m || typeof m !== 'object') continue
    if (m.is_you || m.scope === 'all') continue
    const id = String(m.member_openid || m.id || '').trim()
    if (id && id !== 'all' && id !== selfStr) {
      return {
        id,
        username: String(m.member_nickname || m.username || '').trim(),
        altNames: [m.member_nickname, m.username].map((v) => String(v || '').trim()).filter(Boolean),
      }
    }
  }
  const msgElements = Array.isArray(rawPayload?.msg_elements) ? rawPayload.msg_elements : []
  for (const el of msgElements) {
    const me = el?.mention_element
    if (!me || typeof me !== 'object') continue
    const id = String(me.member_openid || me.id || '').trim()
    if (id && id !== 'all' && id !== selfStr) {
      const name = String(me.member_nickname || me.name || me.username || '').trim()
      return {
        id,
        username: name,
        altNames: [me.member_nickname, me.name, me.username].map((v) => String(v || '').trim()).filter(Boolean),
      }
    }
  }
  return null
}

function stripMentionNicknamePrefix(text, username = '') {
  const out = String(text || '').trim()
  if (!out) return ''
  const names = Array.isArray(username) ? username : [username]
  for (const name of names) {
    const cleanName = String(name || '').trim()
    if (!cleanName) continue
    const exactAt = `@${cleanName}`
    if (out.startsWith(exactAt)) {
      return out.slice(exactAt.length).trim()
    }
  }
  if (out.startsWith('@')) {
    return out.replace(/^@\S+\s*/, '').trim()
  }
  return out
}

function extractModerationTarget(session, rawArgs = '') {
  const selfStr = session?.selfId ? String(session.selfId) : ''
  const raw = String(rawArgs ?? '')
  let atId = ''
  let mentionName = ''

  const atRe = /<at\b([^>]*)\/?>/gi
  let m
  while ((m = atRe.exec(raw)) !== null) {
    const idMatch = /\bid=(?:"([^"]*)"|'([^']*)')/i.exec(m[1])
    const typeMatch = /\btype=(?:"([^"]*)"|'([^']*)')/i.exec(m[1])
    const id = String(idMatch?.[1] ?? idMatch?.[2] ?? '').trim()
    const atType = String(typeMatch?.[1] ?? typeMatch?.[2] ?? '').toLowerCase()
    if (id && atType !== 'all' && id !== 'all' && id !== selfStr) {
      atId = id
      break
    }
  }

  if (!atId) {
    atId = findNonSelfAtId(session?.elements, selfStr)
  }

  if (!atId) {
    const rawMention = findMentionFromRawQqEvent(session, selfStr)
    if (rawMention?.id) {
      atId = rawMention.id
      mentionName = rawMention.altNames?.length ? rawMention.altNames : rawMention.username
    }
  }

  const cleaned = raw.replace(/<at\b[^>]*\/?>/gi, ' ').replace(/\s+/g, ' ').trim()
  if (atId) {
    return {
      targetId: atId,
      restText: stripMentionNicknamePrefix(cleaned, mentionName),
      unresolvedAt: '',
    }
  }
  if (!cleaned) {
    return { targetId: '', restText: '', unresolvedAt: '' }
  }
  const tokens = cleaned.split(/\s+/).filter(Boolean)
  const first = tokens[0] || ''
  if (first.startsWith('@')) {
    return {
      targetId: '',
      restText: tokens.slice(1).join(' '),
      unresolvedAt: first,
    }
  }
  return {
    targetId: first,
    restText: tokens.slice(1).join(' '),
    unresolvedAt: '',
  }
}

function getQqGroupMemberRoleFromSession(session) {
  const roles = session?.event?.member?.roles
  if (Array.isArray(roles)) {
    for (const r of roles) {
      const id = String(typeof r === 'string' ? r : r?.id || '').trim().toLowerCase()
      if (id === 'owner' || id === 'admin') return id
      if (id) return id
    }
  }
  return String(session?.qq?.d?.author?.member_role || '').trim().toLowerCase()
}

function isQqGroupAdminOrOwner(session) {
  const role = getQqGroupMemberRoleFromSession(session)
  return role === 'owner' || role === 'admin'
}

function normalizeNickname(name) {
  return String(name ?? '')
    .replace(/^@+/, '')
    .replace(ZERO_WIDTH_RE, '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
}

function looksLikeQqOpenId(value) {
  return QQ_HEX_OPENID_RE.test(String(value || '').trim())
}

function extractSessionMembersForCache(session) {
  const out = []
  const seen = new Set()
  const selfStr = session?.selfId ? String(session.selfId) : ''
  const add = (rawId, rawName) => {
    const openId = String(rawId || '').trim()
    const username = normalizeNickname(rawName)
    if (!openId || openId === 'all' || (selfStr && openId === selfStr)) return
    if (seen.has(openId)) {
      if (username) {
        const existing = out.find((x) => x.openId === openId)
        if (existing && !existing.username) existing.username = username
      }
      return
    }
    seen.add(openId)
    out.push({ openId, username })
  }

  const rawPayload = session?.qq?.d || session?.event?._data?.d || session?.event?._data
  const authorId = session?.userId || rawPayload?.author?.member_openid || rawPayload?.author?.id || rawPayload?.member_openid
  const authorName =
    session?.event?.member?.nick ||
    rawPayload?.author?.member_nickname ||
    session?.author?.name ||
    session?.username ||
    session?.event?.user?.name ||
    rawPayload?.author?.username ||
    rawPayload?.member_nickname ||
    rawPayload?.username ||
    rawPayload?.nick ||
    ''
  add(authorId, authorName)

  const mentions = Array.isArray(rawPayload?.mentions) ? rawPayload.mentions : []
  for (const m of mentions) {
    if (!m || typeof m !== 'object' || m.is_you || m.scope === 'all') continue
    add(m.member_openid || m.id, m.member_nickname || m.username)
  }

  const msgElements = Array.isArray(rawPayload?.msg_elements) ? rawPayload.msg_elements : []
  for (const el of msgElements) {
    if (el?.mention_element) {
      add(
        el.mention_element.member_openid || el.mention_element.id,
        el.mention_element.member_nickname || el.mention_element.name || el.mention_element.username
      )
    }
    if (el?.author && !el.author.bot) {
      add(el.author.member_openid || el.author.id, el.author.member_nickname || el.author.username)
    }
  }

  if (Array.isArray(session?.elements)) {
    for (const el of session.elements) {
      if (el?.type === 'at' && el.attrs?.id && el.attrs.type !== 'all') {
        add(el.attrs.id, el.attrs.name || '')
      }
    }
  }

  return out
}

function extractQuotedTargetInfo(session) {
  const selfStr = session?.selfId ? String(session.selfId) : ''
  const quoteObj = session?.quote || session?.event?.message?.quote || null
  const rawPayload = session?.qq?.d || session?.event?._data?.d || session?.event?._data
  const firstEl = Array.isArray(rawPayload?.msg_elements) && rawPayload.msg_elements.length > 0
    ? rawPayload.msg_elements[0]
    : null
  const rawQuoteEl = (firstEl && (firstEl.author || firstEl.content !== undefined || firstEl.msg_idx))
    ? firstEl
    : null

  if (!quoteObj && !rawQuoteEl) return null

  const userId = String(
    quoteObj?.user?.id ||
    quoteObj?.member?.user?.id ||
    rawQuoteEl?.author?.member_openid ||
    rawQuoteEl?.author?.id ||
    ''
  ).trim()
  const username = normalizeNickname(
    quoteObj?.member?.nick ||
    quoteObj?.user?.name ||
    rawQuoteEl?.author?.member_nickname ||
    rawQuoteEl?.author?.username ||
    ''
  )
  const msgId = String(quoteObj?.id || rawQuoteEl?.msg_idx || '').trim()
  let content = String(quoteObj?.content || rawQuoteEl?.content || '').trim()
  if (!content && Array.isArray(quoteObj?.elements)) {
    content = quoteObj.elements
      .filter((e) => e && e.type === 'text' && e.attrs?.content)
      .map((e) => String(e.attrs.content))
      .join(' ')
      .trim()
  }
  content = content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

  if (userId && selfStr && userId === selfStr) return null
  if (!userId && !username && !msgId && !content) return null
  return { userId, username, msgId, content }
}

function recordGroupMessage(recentMap, groupId, entry, maxPerGroup = MAX_RECENT_MESSAGES_PER_GROUP) {
  if (!recentMap || !groupId || !entry?.userId) return
  const key = String(groupId)
  let list = recentMap.get(key)
  if (!list) {
    if (recentMap.size >= MAX_TRACKED_GROUPS) {
      const oldestKey = recentMap.keys().next().value
      if (oldestKey !== undefined) recentMap.delete(oldestKey)
    }
    list = []
    recentMap.set(key, list)
  }
  const cleanContent = String(entry.content || '').replace(/\s+/g, ' ').trim()
  list.push({
    messageId: String(entry.messageId || '').trim(),
    userId: String(entry.userId).trim(),
    username: normalizeNickname(entry.username || ''),
    content: cleanContent,
    ts: Number(entry.ts) || Date.now(),
  })
  if (list.length > maxPerGroup) {
    list.splice(0, list.length - maxPerGroup)
  }
}

function findAuthorFromRecentMessages(recentMap, groupId, quoteInfo, selfId = '') {
  if (!recentMap || !groupId || !quoteInfo) return null
  const list = recentMap.get(String(groupId))
  if (!Array.isArray(list) || list.length === 0) return null
  const selfStr = selfId ? String(selfId) : ''

  // 1. Exact message ID match (highest precision)
  if (quoteInfo.msgId) {
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i]
      if (item.messageId && item.messageId === quoteInfo.msgId && item.userId !== selfStr) {
        return { openId: item.userId, username: item.username || quoteInfo.username || '' }
      }
    }
  }

  const qName = normalizeNickname(quoteInfo.username).toLowerCase()
  const qContent = String(quoteInfo.content || '').replace(/\s+/g, ' ').trim()

  // 2. Both username and content match (most recent wins)
  if (qName && qContent) {
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i]
      if (item.userId === selfStr) continue
      const itemName = normalizeNickname(item.username).toLowerCase()
      if (itemName && itemName === qName && item.content && item.content === qContent) {
        return { openId: item.userId, username: item.username || quoteInfo.username || '' }
      }
    }
  }

  // 3. Exact content match when unique author sent that text recently
  if (qContent && qContent.length >= 2) {
    const contentHits = new Map()
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i]
      if (item.userId === selfStr) continue
      if (item.content && item.content === qContent) {
        if (!contentHits.has(item.userId)) {
          contentHits.set(item.userId, { openId: item.userId, username: item.username || quoteInfo.username || '' })
        }
      }
    }
    if (contentHits.size === 1) {
      return Array.from(contentHits.values())[0]
    }
  }

  // 4. Unique recent author by quoted username
  if (qName) {
    const nameHits = new Map()
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i]
      if (item.userId === selfStr) continue
      const itemName = normalizeNickname(item.username).toLowerCase()
      if (itemName && itemName === qName && !nameHits.has(item.userId)) {
        nameHits.set(item.userId, { openId: item.userId, username: item.username })
      }
    }
    if (nameHits.size === 1) {
      return Array.from(nameHits.values())[0]
    }
  }

  return null
}

function matchMembersByNickname(members, rawNickname, selfId = '') {
  const target = normalizeNickname(rawNickname)
  if (!target || !Array.isArray(members) || members.length === 0) return []
  const targetLower = target.toLowerCase()
  const selfStr = selfId ? String(selfId) : ''

  const exactMap = new Map()
  const ciMap = new Map()

  for (const m of members) {
    if (!m || !m.openId) continue
    const openId = String(m.openId).trim()
    if (!openId || (selfStr && openId === selfStr)) continue
    const uname = normalizeNickname(m.username)
    if (!uname) continue
    const rec = { openId, username: uname, lastSeenAt: Number(m.lastSeenAt || 0) }
    if (uname === target) {
      const prev = exactMap.get(openId)
      if (!prev || rec.lastSeenAt > prev.lastSeenAt) exactMap.set(openId, rec)
    } else if (uname.toLowerCase() === targetLower) {
      const prev = ciMap.get(openId)
      if (!prev || rec.lastSeenAt > prev.lastSeenAt) ciMap.set(openId, rec)
    }
  }

  const chosen = exactMap.size > 0 ? Array.from(exactMap.values()) : Array.from(ciMap.values())
  return chosen.sort((a, b) => b.lastSeenAt - a.lastSeenAt)
}

function formatModerationError(err, actionLabel = '群管操作') {
  const data = err?.response?.data || {}
  const code = Number(data.code || data.err_code || err?.code || 0)
  const msg = String(data.message || err?.message || '')
  if (code === 40103012 || /40103012|群主已经关闭操作权限/i.test(msg)) {
    return `${actionLabel}失败：群主尚未在 QQ 群设置中为机器人开启该操作权限（错误码 40103012）。请群主在 QQ 群「群设置 → 群机器人 → 点开本机器人」打开对应权限开关。`
  }
  if (code === 40103011 || /40103011|机器人已经关闭操作权限/i.test(msg)) {
    return `${actionLabel}失败：QQ 开放平台后台尚未为该机器人开启此操作权限开关（错误码 40103011），请前往开放平台管理端开启。`
  }
  if (code === 11253 || code === 40012010 || /11253|privilege not pass|应用无接口访问权限/i.test(msg)) {
    return `${actionLabel}失败：当前 QQ 官方机器人应用未开通该接口权限（错误码 ${code || 11253}），请在 QQ 开放平台确认权限。`
  }
  if (code === 306004 || /306004|permission|forbidden|403/i.test(msg)) {
    return `${actionLabel}失败：权限不足，请确认机器人已被设为群管理员且目标不是群主或管理员。`
  }
  if (code === 306005 || /306005/i.test(msg)) {
    return `${actionLabel}失败：消息可能已超过 2 分钟撤回时限或已被撤回。`
  }
  if (code === 50105002) {
    return `${actionLabel}失败：QQ 接口返回参数或状态异常（错误码 50105002），请确认目标 32 位 OpenID 正确、对方仍在群内且机器人为群管理员。`
  }
  const detail = [code ? `错误码 ${code}` : '', msg].filter(Boolean).join('：')
  return `${actionLabel}失败：${detail || '请确认机器人具备群管理员及对应操作权限后重试'}`
}

module.exports = {
  MAX_QQ_MUTE_MS,
  QQ_HEX_OPENID_RE,
  DEFAULT_FORBIDDEN_KEYWORDS,
  DEFAULT_WHITELIST_WORDS,
  normalizeText,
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
}
