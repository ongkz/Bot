'use strict'

const DEFAULT_QUOTA_PER_UNIT = 500000
const DEFAULT_MAX_REPLY_CHARS = 1500

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const QQ_URL_TLDS = [
  'com', 'cn', 'net', 'org', 'edu', 'gov', 'int', 'mil',
  'io', 'ai', 'app', 'dev', 'fun', 'vip', 'top', 'xyz', 'me', 'pro', 'cc', 'co', 'party', 'win',
  'site', 'shop', 'store', 'online', 'cloud', 'tech', 'icu', 'club', 'info', 'biz', 'tv', 'gg',
  'link', 'wiki', 'chat', 'run', 'moe', 'one', 'im', 'la', 'so', 'to', 'sh', 'ly', 'pw', 'work',
  'live', 'life', 'world', 'space', 'zone', 'host', 'plus', 'pub', 'ltd', 'inc', 'ac', 'ms', 'vc',
  'hk', 'tw', 'jp', 'kr', 'uk', 'de', 'fr', 'us', 'ca', 'au', 'ru', 'sg', 'my', 'in', 'eu', 'nl',
  'it', 'es', 'se', 'ch', 'at', 'be', 'pl', 'cz', 'ua', 'tr', 'br', 'mx', 'id', 'th', 'vn', 'ph',
  'js', 'ts', 'py', 'go', 'rs', 'md',
].join('|')

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(\s*(?:https?|ftp|wss?):\/\/[^)\s]+\s*\)/gi
const PROTOCOL_URL_RE = /(?:https?|ftp|wss?):\/\/[^\s)）\]】>，。；！？、"']+/gi
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?::\d{1,5})?\b/g
const WWW_DOMAIN_RE = /\bwww\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b/gi
const BARE_DOMAIN_RE = new RegExp(
  `\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${QQ_URL_TLDS})\\b`,
  'gi'
)

/**
 * Strip or defang raw URLs, domains, and IPv4 addresses in plain-text QQ replies
 * so Tencent's official bot URL filter (40054010) does not reject the message.
 */
function sanitizeTextForQQ(text) {
  return String(text ?? '')
    .replace(MARKDOWN_LINK_RE, (_, label) => {
      const cleanLabel = String(label || '').trim()
      if (!cleanLabel || /^(?:https?|ftp|wss?):\/\//i.test(cleanLabel)) {
        return '[链接已隐藏]'
      }
      return `${cleanLabel}（链接已隐藏）`
    })
    .replace(PROTOCOL_URL_RE, '[链接已隐藏]')
    .replace(IPV4_RE, (m) => m.replace(/\./g, '·'))
    .replace(WWW_DOMAIN_RE, (m) => m.replace(/\./g, '·'))
    .replace(BARE_DOMAIN_RE, (m) => m.replace(/\./g, '·'))
}

function formatQuota(rawQuota, statusMeta = {}) {
  const numeric = Number(rawQuota ?? 0)
  if (!Number.isFinite(numeric)) return '$0.00'

  const unit = Number(statusMeta.quota_per_unit) > 0
    ? Number(statusMeta.quota_per_unit)
    : DEFAULT_QUOTA_PER_UNIT
  const displayType = String(statusMeta.quota_display_type || 'USD').toUpperCase()

  if (displayType === 'TOKENS') {
    return `${Math.round(numeric).toLocaleString('en-US')} tokens`
  }
  if (displayType === 'CNY') {
    const rate = Number(statusMeta.usd_exchange_rate) > 0 ? Number(statusMeta.usd_exchange_rate) : 7.2
    const val = (numeric / unit) * rate
    return `¥${formatMoneyNumber(val)}`
  }
  if (displayType === 'CUSTOM') {
    const symbol = statusMeta.custom_currency_symbol || '¤'
    const rate = Number(statusMeta.custom_currency_exchange_rate) > 0
      ? Number(statusMeta.custom_currency_exchange_rate)
      : 1
    const val = (numeric / unit) * rate
    return `${symbol}${formatMoneyNumber(val)}`
  }
  return `$${formatMoneyNumber(numeric / unit)}`
}

function formatMoneyNumber(val) {
  const abs = Math.abs(val)
  if (abs === 0) return '0.00'
  if (abs < 0.01) return val.toFixed(4)
  if (abs < 100) return val.toFixed(3).replace(/0$/, '')
  return val.toFixed(2)
}

function formatTokens(count) {
  const n = Number(count ?? 0)
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}

function formatMs(ms) {
  const n = Number(ms ?? 0)
  if (!Number.isFinite(n) || n <= 0) return '-'
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`
  return `${Math.round(n)}ms`
}

function formatTps(tps) {
  const n = Number(tps ?? 0)
  if (!Number.isFinite(n) || n <= 0) return '-'
  return `${n.toFixed(1)} tok/s`
}

function formatPercent(rate, isFraction = false) {
  const n = Number(rate)
  if (!Number.isFinite(n)) return '-'
  const pct = isFraction ? n * 100 : n
  return `${pct.toFixed(pct >= 99.95 || pct === 0 ? 1 : 2)}%`
}

function getStatusLevel(successRate, hasTraffic = true) {
  if (!hasTraffic || successRate === null || successRate === undefined || !Number.isFinite(Number(successRate))) {
    return 'empty'
  }
  const r = Number(successRate)
  if (r >= 95) return 'green'
  if (r >= 80) return 'yellow'
  return 'red'
}

function getStatusBadge(level) {
  switch (level) {
    case 'green': return { emoji: '🟢', label: '正常' }
    case 'yellow': return { emoji: '🟡', label: '波动' }
    case 'red': return { emoji: '🔴', label: '异常' }
    default: return { emoji: '⚪', label: '无流量' }
  }
}

function formatShanghaiTime(tsSecondsOrDate = Date.now()) {
  const ms = typeof tsSecondsOrDate === 'number'
    ? (tsSecondsOrDate < 1e12 ? tsSecondsOrDate * 1000 : tsSecondsOrDate)
    : new Date(tsSecondsOrDate).getTime()
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms))
  const get = (type) => parts.find((p) => p.type === type)?.value || '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

function formatShanghaiDate(tsSeconds) {
  if (!tsSeconds || Number(tsSeconds) <= 0) return '永久'
  return formatShanghaiTime(Number(tsSeconds)).slice(0, 10)
}

function formatOutputText(text, sanitizeUrls = true) {
  return sanitizeUrls ? sanitizeTextForQQ(text) : String(text ?? '')
}

function truncateReplyText(text, maxChars = DEFAULT_MAX_REPLY_CHARS) {
  const str = String(text ?? '')
  const limit = Math.floor(Number(maxChars) || 0)
  if (limit <= 0 || str.length <= limit) return str
  const suffix = '\n…（内容过长已截断，可附带关键词缩小查询范围）'
  const budget = Math.max(20, limit - suffix.length)
  let cut = str.slice(0, budget)
  const lastNewline = cut.lastIndexOf('\n')
  if (lastNewline >= Math.floor(budget * 0.6)) {
    cut = cut.slice(0, lastNewline)
  }
  return `${cut.trimEnd()}${suffix}`
}

function formatBalanceText(data, { sanitizeUrls = true } = {}) {
  const { user, statusMeta, todayUsage, weekUsage, subscriptions = [] } = data
  const lines = [
    `【${statusMeta.system_name || 'New API'} 账户额度】`,
    `账号：${user.username}（ID: ${user.id}）`,
    `分组：${user.group || 'default'} | 状态：${user.status === 1 ? '正常' : '已禁用'}`,
    `剩余额度：${formatQuota(user.quota, statusMeta)}`,
    `已用额度：${formatQuota(user.used_quota, statusMeta)}`,
    `累计请求：${Number(user.request_count || 0).toLocaleString('en-US')} 次`,
  ]
  if (todayUsage) {
    lines.push(`今日消费：${formatQuota(todayUsage.quota, statusMeta)}（RPM ${todayUsage.rpm ?? 0} / TPM ${formatTokens(todayUsage.tpm ?? 0)}）`)
  }
  if (weekUsage) {
    lines.push(`近7日消费：${formatQuota(weekUsage.quota, statusMeta)}`)
  }
  if (subscriptions.length > 0) {
    lines.push('生效订阅：')
    for (const sub of subscriptions.slice(0, 3)) {
      const title = sub.plan_title || sub.plan?.title || `套餐#${sub.plan_id || sub.id}`
      const end = formatShanghaiDate(sub.end_time)
      lines.push(`- ${title}（到期：${end}）`)
    }
  }
  return formatOutputText(lines.join('\n'), sanitizeUrls)
}

function formatModelStatusText(data, { sanitizeUrls = true } = {}) {
  const { siteName, windowLabel, summary, models, detail } = data
  const lines = [`【${siteName} 模型状态 · ${windowLabel}】`]
  if (summary) {
    lines.push(
      `全站概览：成功率 ${formatPercent(summary.success_rate)} | 平均延迟 ${formatMs(summary.avg_latency_ms)} | 速度 ${formatTps(summary.avg_tps)}`
    )
  }
  if (!models.length) {
    lines.push('当前时间窗口内暂无匹配的模型调用记录。')
    return formatOutputText(lines.join('\n'), sanitizeUrls)
  }
  for (const m of models) {
    const level = getStatusLevel(m.success_rate, m.has_traffic !== false)
    const badge = getStatusBadge(level)
    const bar = (m.slots || [])
      .slice(-12)
      .map((s) => getStatusBadge(getStatusLevel(s.success_rate, s.has_traffic !== false)).emoji)
      .join('')
    const extra = m.avg_ttft_ms ? ` | 首字 ${formatMs(m.avg_ttft_ms)}` : ''
    lines.push(
      `${badge.emoji} ${m.model_name}\n   成功率 ${formatPercent(m.success_rate)} | 延迟 ${formatMs(m.avg_latency_ms)}${extra} | ${formatTps(m.avg_tps)}${bar ? `\n   近期：${bar}` : ''}`
    )
  }
  if (detail?.groups?.length) {
    lines.push('分组表现：')
    for (const g of detail.groups.slice(0, 5)) {
      lines.push(`- ${g.group}: 成功率 ${formatPercent(g.success_rate)} | 首字 ${formatMs(g.avg_ttft_ms)} | ${formatTps(g.avg_tps)}`)
    }
  }
  return formatOutputText(lines.join('\n'), sanitizeUrls)
}

function formatRankingsText(data, { sanitizeUrls = true } = {}) {
  const { siteName, periodLabel, models = [], vendors = [] } = data
  const lines = [`【${siteName} 模型使用排行榜 · ${periodLabel}】`]
  if (!models.length) {
    lines.push('当前周期暂无排行榜数据。')
    return formatOutputText(lines.join('\n'), sanitizeUrls)
  }
  for (const m of models.slice(0, 10)) {
    const delta = m.previous_rank
      ? (m.previous_rank > m.rank ? `↑${m.previous_rank - m.rank}` : m.previous_rank < m.rank ? `↓${m.rank - m.previous_rank}` : '-')
      : 'NEW'
    lines.push(
      `#${m.rank} (${delta}) ${m.model_name} | ${formatTokens(m.total_tokens)} (${formatPercent(m.share, true)})`
    )
  }
  if (vendors.length) {
    const vLine = vendors.slice(0, 5).map((v) => `${v.vendor} ${formatPercent(v.share, true)}`).join(' · ')
    lines.push(`厂商占比：${vLine}`)
  }
  return formatOutputText(lines.join('\n'), sanitizeUrls)
}

function formatPricingText(data, { sanitizeUrls = true } = {}) {
  const {
    siteName = 'New API',
    query = '',
    totalMatched = 0,
    truncated = false,
    models = [],
    recharge = {},
  } = data
  const titleSuffix = query ? ` · ${query}` : ''
  const lines = [`【${siteName} 模型价格表${titleSuffix}】`]
  if (recharge.showRmb && recharge.creditsPerRmb > 0) {
    lines.push(`换算参考：1 RMB = ${recharge.creditsPerRmb} 额度（$${recharge.creditsPerRmb} = ¥1）`)
  }
  if (!models.length) {
    lines.push('未找到匹配的模型定价，请换个关键词试试（如：价格 claude / 价格 gpt / 价格 按次）。')
    return formatOutputText(lines.join('\n'), sanitizeUrls)
  }
  for (const m of models) {
    const tag = m.kind === 'per_request' ? '按次' : m.kind === 'per_token' ? '按量' : '动态'
    const subParts = [m.rmbText, m.extraText].filter(Boolean)
    const sub = subParts.length ? `（${subParts.join(' · ')}）` : ''
    lines.push(`• [${tag}] ${m.model_name}\n  ${m.primaryText}${sub}`)
  }
  if (truncated) {
    lines.push(`共匹配 ${totalMatched} 个模型，以上展示前 ${models.length} 个；可加关键词精准筛选（如：价格 opus / 价格 gpt / 价格 按次）。`)
  }
  return formatOutputText(lines.join('\n'), sanitizeUrls)
}

module.exports = {
  DEFAULT_QUOTA_PER_UNIT,
  DEFAULT_MAX_REPLY_CHARS,
  escapeHtml,
  sanitizeTextForQQ,
  formatOutputText,
  truncateReplyText,
  formatQuota,
  formatTokens,
  formatMs,
  formatTps,
  formatPercent,
  getStatusLevel,
  getStatusBadge,
  formatShanghaiTime,
  formatShanghaiDate,
  formatBalanceText,
  formatModelStatusText,
  formatRankingsText,
  formatPricingText,
}
