'use strict'

const { getStatusLevel } = require('./formatter')
const { DEFAULT_MODEL_ALIASES, filterAndRankModels } = require('./model-matcher')
const {
  buildRechargeMeta,
  resolveModelPricing,
  parsePricingQuery,
} = require('./pricing')

const WINDOW_HOURS = {
  '1h': 1,
  '6h': 6,
  '12h': 12,
  '24h': 24,
}

const RANKING_PERIOD_MAP = {
  '': 'week',
  today: 'today',
  day: 'today',
  '1d': 'today',
  今日: 'today',
  今天: 'today',
  日榜: 'today',
  week: 'week',
  '7d': 'week',
  本周: 'week',
  周榜: 'week',
  month: 'month',
  '30d': 'month',
  本月: 'month',
  月榜: 'month',
  year: 'year',
  今年: 'year',
  年榜: 'year',
}

const RANKING_PERIOD_LABELS = {
  today: '今日',
  week: '本周',
  month: '本月',
  year: '今年',
}

const USAGE_PERIOD_MAP = {
  '': 'today',
  today: 'today',
  '1d': 'today',
  今日: 'today',
  今天: 'today',
  '7d': '7d',
  week: '7d',
  近7天: '7d',
  本周: '7d',
  '30d': '30d',
  month: '30d',
  近30天: '30d',
  本月: '30d',
}

function getShanghaiMidnightTs(nowMs = Date.now()) {
  const shanghaiOffsetMs = 8 * 3600 * 1000
  const shanghaiNow = new Date(nowMs + shanghaiOffsetMs)
  shanghaiNow.setUTCHours(0, 0, 0, 0)
  return Math.floor((shanghaiNow.getTime() - shanghaiOffsetMs) / 1000)
}

function parseSetCookieHeaders(headers) {
  if (!headers) return []
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie()
  }
  const raw = headers.get('set-cookie')
  return raw ? [raw] : []
}

function extractCookiePairs(setCookieList, jar) {
  for (const raw of setCookieList) {
    const first = String(raw).split(';')[0]
    const eq = first.indexOf('=')
    if (eq <= 0) continue
    const k = first.slice(0, eq).trim()
    const v = first.slice(eq + 1).trim()
    if (!k) continue
    if (v === '' || /Max-Age=0/i.test(raw)) {
      jar.delete(k)
    } else {
      jar.set(k, v)
    }
  }
}

function serializeCookieJar(jar) {
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join('; ')
}

class NewApiClient {
  constructor(options = {}) {
    this.baseUrl = String(options.baseUrl || 'http://new-api:3000').replace(/\/+$/, '')
    this.authMode = options.authMode || 'pat'
    this.pat = String(options.pat || '').trim()
    this.legacyToken = String(options.legacyToken || '').trim()
    this.adminUserId = String(options.adminUserId || '').trim()
    this.adminUsername = String(options.adminUsername || '').trim()
    this.adminPassword = String(options.adminPassword || '')
    this.requestTimeoutMs = Number(options.requestTimeoutMs) || 8000
    this.cacheSeconds = Math.max(0, Number(options.cacheSeconds ?? 30))
    this.modelStatusSource = options.modelStatusSource || 'auto'
    this.toolsEmbedUrl = String(options.toolsEmbedUrl || '').replace(/\/+$/, '')
    this.pinnedModels = Array.isArray(options.pinnedModels) ? options.pinnedModels.filter(Boolean) : []
    this.hiddenModelKeywords = Array.isArray(options.hiddenModelKeywords) ? options.hiddenModelKeywords.filter(Boolean) : []
    this.modelAliases = Array.isArray(options.modelAliases) ? options.modelAliases : DEFAULT_MODEL_ALIASES
    this.maxStatusItems = Math.max(1, Math.min(50, Number(options.maxStatusItems) || 15))
    this.fetchImpl = options.fetchImpl || globalThis.fetch

    this._cache = new Map()
    this._cookieJar = new Map()
    this._jwtToken = ''
    this._jwtExpiresAt = 0
    this._sessionSid = ''
    this._legacySessionUserId = ''
    this._authPromise = null
  }

  _getCached(key) {
    if (this.cacheSeconds <= 0) return null
    const entry = this._cache.get(key)
    if (!entry) return null
    if (Date.now() >= entry.expiresAt) {
      this._cache.delete(key)
      return null
    }
    return entry.value
  }

  _setCached(key, value, ttlSeconds = this.cacheSeconds) {
    if (ttlSeconds <= 0) return
    this._cache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 })
  }

  async _rawFetch(url, init = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs)
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }
  }

  hasAdminCredentials() {
    if (this.authMode === 'pat') return Boolean(this.pat)
    if (this.authMode === 'legacy_token') return Boolean(this.legacyToken)
    if (this.authMode === 'password') return Boolean(this.adminUsername && this.adminPassword)
    return false
  }

  async _ensurePasswordAuth(forceRelogin = false) {
    const nowSec = Math.floor(Date.now() / 1000)
    if (!forceRelogin) {
      if (this._jwtToken && this._jwtExpiresAt > nowSec + 60) return
      if (!this._jwtToken && this._cookieJar.has('session')) return
    }

    if (this._authPromise) {
      return this._authPromise
    }

    this._authPromise = (async () => {
      try {
        if (!forceRelogin && this._cookieJar.size > 0 && this._jwtToken) {
          const refreshed = await this._tryRefreshJwt()
          if (refreshed) return
        }
        await this._loginWithPassword()
      } finally {
        this._authPromise = null
      }
    })()

    return this._authPromise
  }

  async _tryRefreshJwt() {
    const headers = {
      'Content-Type': 'application/json',
      Cookie: serializeCookieJar(this._cookieJar),
      Origin: this.baseUrl,
    }
    if (this._sessionSid) {
      headers['X-Auth-Session'] = this._sessionSid
    }
    const resp = await this._rawFetch(`${this.baseUrl}/api/user/auth/refresh`, {
      method: 'POST',
      headers,
    })
    extractCookiePairs(parseSetCookieHeaders(resp.headers), this._cookieJar)
    if (!resp.ok) return false
    const json = await resp.json().catch(() => null)
    if (!json?.success || !json?.data?.access_token) return false
    this._jwtToken = json.data.access_token
    this._jwtExpiresAt = Number(json.data.access_expires_at || 0)
    if (json.data.session?.sid) this._sessionSid = json.data.session.sid
    return true
  }

  async _loginWithPassword() {
    if (!this.adminUsername || !this.adminPassword) {
      throw new Error('插件尚未配置管理员账号与密码')
    }
    const resp = await this._rawFetch(`${this.baseUrl}/api/user/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: this.adminUsername,
        password: this.adminPassword,
      }),
    })
    extractCookiePairs(parseSetCookieHeaders(resp.headers), this._cookieJar)
    const json = await resp.json().catch(() => null)
    if (!resp.ok || !json?.success) {
      const msg = json?.message || `HTTP ${resp.status}`
      throw new Error(`管理员账密登录失败（${msg}）；若站点开启了 2FA/Turnstile/密码加密，请改用只读 PAT 模式`)
    }
    if (json.data?.require_2fa || json.data?.require_verification) {
      throw new Error('目标站点管理员账号启用了二次验证，请在插件配置页切换为「只读 PAT」模式')
    }
    if (json.data?.access_token) {
      this._jwtToken = json.data.access_token
      this._jwtExpiresAt = Number(json.data.access_expires_at || (Math.floor(Date.now() / 1000) + 840))
      this._sessionSid = json.data.session?.sid || ''
      return
    }
    // Legacy one-api / old new-api session cookie login
    if (json.data?.id) {
      this._legacySessionUserId = String(json.data.id)
    }
    if (this._cookieJar.size === 0) {
      throw new Error('登录未返回可用令牌或会话 Cookie，请检查目标站点版本或改用 PAT 模式')
    }
  }

  async _buildAuthHeaders(requireAuth) {
    const headers = { Accept: 'application/json' }
    if (!requireAuth) return headers

    if (this.authMode === 'pat') {
      if (!this.pat) throw new Error('插件尚未配置管理员只读 PAT，请前往 Koishi 控制台填写')
      headers.Authorization = `Bearer ${this.pat}`
      return headers
    }
    if (this.authMode === 'legacy_token') {
      if (!this.legacyToken) throw new Error('插件尚未配置旧版系统访问令牌')
      headers.Authorization = `Bearer ${this.legacyToken}`
      if (this.adminUserId) headers['New-Api-User'] = this.adminUserId
      return headers
    }
    if (this.authMode === 'password') {
      await this._ensurePasswordAuth(false)
      if (this._jwtToken) {
        headers.Authorization = `Bearer ${this._jwtToken}`
      }
      if (this._cookieJar.size > 0) {
        headers.Cookie = serializeCookieJar(this._cookieJar)
      }
      if (this._legacySessionUserId && !this._jwtToken) {
        headers['New-Api-User'] = this._legacySessionUserId
      }
      return headers
    }
    throw new Error(`不支持的鉴权模式: ${this.authMode}`)
  }

  async requestJson(path, { requireAuth = false, method = 'GET', body } = {}, _retried = false) {
    const headers = await this._buildAuthHeaders(requireAuth)
    const init = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    const resp = await this._rawFetch(`${this.baseUrl}${path}`, init)

    if (resp.status === 401 && requireAuth && this.authMode === 'password' && !_retried) {
      await this._ensurePasswordAuth(true)
      return this.requestJson(path, { requireAuth, method, body }, true)
    }

    const text = await resp.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // non-JSON response
    }

    if (!resp.ok) {
      const err = new Error(json?.message || `接口返回 HTTP ${resp.status}`)
      err.status = resp.status
      err.code = json?.code
      throw err
    }
    if (json && json.success === false) {
      const err = new Error(json.message || '接口请求失败')
      err.status = resp.status
      err.code = json.code
      throw err
    }
    return json
  }

  async getStatusMeta() {
    const cached = this._getCached('status_meta')
    if (cached) return cached
    const json = await this.requestJson('/api/status', { requireAuth: false })
    const data = json?.data || {}
    this._setCached('status_meta', data, Math.max(this.cacheSeconds, 120))
    return data
  }

  async findUser(identifier) {
    const raw = String(identifier || '').trim()
    if (!raw) throw new Error('请提供用户名或用户 ID')

    if (/^\d+$/.test(raw)) {
      const numericId = Number(raw)
      try {
        const res = await this.requestJson(`/api/user/${numericId}`, { requireAuth: true })
        if (res?.data?.id) return res.data
      } catch (err) {
        // Fallback to search below if direct ID lookup fails with non-auth error
        if (err.status === 401 || err.status === 403) throw err
      }
    }

    const lower = raw.toLowerCase()
    const matchExact = (list) => list.find(
      (u) => String(u.id) === raw || String(u.username || '').toLowerCase() === lower
    )
    const searchPage = async (page, sortBy, sortOrder) => {
      const qs = new URLSearchParams({
        keyword: raw,
        p: String(page),
        page_size: '100',
        sort_by: sortBy,
        sort_order: sortOrder,
      })
      const searchRes = await this.requestJson(`/api/user/search?${qs.toString()}`, { requireAuth: true })
      const items = Array.isArray(searchRes?.data?.items)
        ? searchRes.data.items
        : (Array.isArray(searchRes?.data) ? searchRes.data : [])
      const total = Number(searchRes?.data?.total ?? items.length)
      return { items, total }
    }

    const first = await searchPage(1, 'id', 'asc')
    if (!first.items.length) {
      throw new Error(`未找到用户「${raw}」`)
    }
    const exactFirst = matchExact(first.items)
    if (exactFirst) return exactFirst

    if (first.total > first.items.length) {
      const latest = await searchPage(1, 'id', 'desc')
      const exactLatest = matchExact(latest.items)
      if (exactLatest) return exactLatest

      // Scan remaining pages by username asc (capped at 5 pages)
      const maxPages = Math.min(5, Math.ceil(first.total / 100))
      for (let p = 1; p <= maxPages; p++) {
        const byName = await searchPage(p, 'username', 'asc')
        const exactByName = matchExact(byName.items)
        if (exactByName) return exactByName
        if (!byName.items.length) break
      }
    }

    if (first.items.length === 1 && first.total <= 1) return first.items[0]
    const candidates = first.items.slice(0, 5).map((u) => `${u.username}(ID:${u.id})`).join('、')
    throw new Error(`未找到精确匹配「${raw}」的用户，请改用用户 ID 绑定（部分候选：${candidates}）`)
  }

  async getUserById(userId) {
    const id = Number(userId)
    if (!Number.isInteger(id) || id <= 0) throw new Error('无效的用户 ID')
    const res = await this.requestJson(`/api/user/${id}`, { requireAuth: true })
    if (!res?.data?.id) throw new Error(`未找到 ID 为 ${id} 的用户`)
    return res.data
  }

  async getUserPeriodUsage(username, period = 'today') {
    const key = USAGE_PERIOD_MAP[String(period || '').trim().toLowerCase()] || 'today'
    const nowSec = Math.floor(Date.now() / 1000)
    let startSec
    if (key === 'today') {
      startSec = getShanghaiMidnightTs(nowSec * 1000)
    } else if (key === '7d') {
      startSec = nowSec - 7 * 86400
    } else {
      startSec = nowSec - 30 * 86400
    }
    const qs = new URLSearchParams({
      username: String(username),
      start_timestamp: String(startSec),
      end_timestamp: String(nowSec),
    })
    const res = await this.requestJson(`/api/log/stat?${qs.toString()}`, { requireAuth: true })
    return {
      period: key,
      quota: Number(res?.data?.quota || 0),
      rpm: Number(res?.data?.rpm || 0),
      tpm: Number(res?.data?.tpm || 0),
    }
  }

  async getUserSubscriptions(userId) {
    try {
      const res = await this.requestJson(`/api/subscription/admin/users/${Number(userId)}/subscriptions`, {
        requireAuth: true,
      })
      const items = Array.isArray(res?.data?.items)
        ? res.data.items
        : (Array.isArray(res?.data) ? res.data : [])
      const nowSec = Math.floor(Date.now() / 1000)
      return items.filter((s) => {
        const status = String(s.status || '').toLowerCase()
        const activeFlag = status === '' || status === 'active' || s.status === 1
        const notExpired = !s.end_time || Number(s.end_time) === 0 || Number(s.end_time) > nowSec
        return activeFlag && notExpired
      })
    } catch {
      return []
    }
  }

  async getUserBalanceBundle(userId) {
    const [statusMeta, user] = await Promise.all([
      this.getStatusMeta(),
      this.getUserById(userId),
    ])
    const [todayUsage, weekUsage, subscriptions] = await Promise.all([
      this.getUserPeriodUsage(user.username, 'today').catch(() => null),
      this.getUserPeriodUsage(user.username, '7d').catch(() => null),
      this.getUserSubscriptions(user.id).catch(() => []),
    ])
    return { statusMeta, user, todayUsage, weekUsage, subscriptions }
  }

  _filterAndSortModels(models, keyword = '') {
    return filterAndRankModels(models, keyword, {
      pinnedModels: this.pinnedModels,
      hiddenModelKeywords: this.hiddenModelKeywords,
      modelAliases: this.modelAliases,
      maxItems: this.maxStatusItems,
    })
  }

  async _fetchNewApiPerfStatus(windowKey, keyword) {
    const hours = WINDOW_HOURS[windowKey] || 24
    const cacheKey = `perf_summary_${hours}`
    let summaryData = this._getCached(cacheKey)
    if (!summaryData) {
      const requireAuth = this.hasAdminCredentials()
      const res = await this.requestJson(`/api/perf-metrics/summary?hours=${hours}`, { requireAuth })
      summaryData = res?.data || {}
      this._setCached(cacheKey, summaryData)
    }

    const rawModels = Array.isArray(summaryData.models) ? summaryData.models : []
    const normalized = rawModels.map((m, idx) => {
      const series = Array.isArray(m.recent_success_series) ? m.recent_success_series : []
      const slots = series.slice(-24).map((pt) => ({
        ts: pt.ts,
        success_rate: Number(pt.success_rate),
        has_traffic: true,
      }))
      return {
        _origIndex: idx,
        model_name: m.model_name,
        success_rate: Number(m.success_rate),
        avg_latency_ms: Number(m.avg_latency_ms || 0),
        avg_tps: Number(m.avg_tps || 0),
        avg_ttft_ms: 0,
        has_traffic: true,
        status: getStatusLevel(m.success_rate, true),
        slots,
      }
    })

    const selected = this._filterAndSortModels(normalized, keyword)
    let detail = null

    if (keyword && selected.length === 1) {
      try {
        const qs = new URLSearchParams({ model: selected[0].model_name, hours: String(hours) })
        const detailRes = await this.requestJson(`/api/perf-metrics?${qs.toString()}`, {
          requireAuth: this.hasAdminCredentials(),
        })
        detail = detailRes?.data || null
        if (detail?.series?.length) {
          const validTtft = detail.series.filter((p) => Number(p.avg_ttft_ms) > 0)
          if (validTtft.length) {
            selected[0].avg_ttft_ms = Math.round(
              validTtft.reduce((acc, p) => acc + Number(p.avg_ttft_ms), 0) / validTtft.length
            )
          }
          selected[0].slots = detail.series.slice(-24).map((p) => ({
            ts: p.ts,
            success_rate: Number(p.success_rate),
            has_traffic: true,
          }))
        }
      } catch {
        // detail enrichment is optional
      }
    }

    const statusMeta = await this.getStatusMeta().catch(() => ({}))
    return {
      source: 'newapi_perf',
      siteName: statusMeta.system_name || 'New API',
      windowLabel: windowKey,
      summary: summaryData.summary || null,
      models: selected,
      totalModelsCount: rawModels.length,
      detail,
      generatedAt: Date.now(),
    }
  }

  async _fetchToolsEmbedStatus(windowKey, keyword) {
    if (!this.toolsEmbedUrl) {
      throw new Error('未配置 new_api_tools Embed 地址')
    }
    const cacheKey = `tools_embed_${windowKey}`
    let rawList = this._getCached(cacheKey)
    if (!rawList) {
      const resp = await this._rawFetch(`${this.toolsEmbedUrl}/api/embed/model-status/status/all?window=${encodeURIComponent(windowKey)}`)
      const json = await resp.json().catch(() => null)
      if (!resp.ok || !json?.success) {
        throw new Error(json?.message || `new_api_tools 接口异常 (HTTP ${resp.status})`)
      }
      rawList = Array.isArray(json.data) ? json.data : []
      this._setCached(cacheKey, rawList)
    }

    const normalized = rawList.map((m, idx) => ({
      _origIndex: idx,
      model_name: m.model_name || m.display_name,
      success_rate: Number(m.success_rate ?? 100),
      avg_latency_ms: 0,
      avg_tps: 0,
      avg_ttft_ms: 0,
      total_requests: Number(m.total_requests || 0),
      has_traffic: Number(m.total_requests || 0) > 0,
      status: m.current_status || getStatusLevel(m.success_rate, Number(m.total_requests || 0) > 0),
      slots: (Array.isArray(m.slot_data) ? m.slot_data : []).slice(-24).map((s) => ({
        ts: s.start_time,
        success_rate: Number(s.success_rate ?? 100),
        has_traffic: Number(s.total_requests || 0) > 0,
      })),
    }))

    const selected = this._filterAndSortModels(normalized, keyword)
    const active = normalized.filter((m) => m.has_traffic)
    const avgRate = active.length
      ? active.reduce((acc, m) => acc + m.success_rate, 0) / active.length
      : 100
    const statusMeta = await this.getStatusMeta().catch(() => ({}))

    return {
      source: 'tools_embed',
      siteName: statusMeta.system_name || 'New API',
      windowLabel: windowKey,
      summary: {
        success_rate: Number(avgRate.toFixed(2)),
        avg_latency_ms: 0,
        avg_tps: 0,
      },
      models: selected,
      totalModelsCount: normalized.length,
      detail: null,
      generatedAt: Date.now(),
    }
  }

  async getModelStatus({ keyword = '', window = '24h' } = {}) {
    const windowKey = WINDOW_HOURS[window] ? window : '24h'
    if (this.modelStatusSource === 'tools_embed') {
      return this._fetchToolsEmbedStatus(windowKey, keyword)
    }
    try {
      return await this._fetchNewApiPerfStatus(windowKey, keyword)
    } catch (err) {
      if (this.modelStatusSource === 'auto' && this.toolsEmbedUrl) {
        return this._fetchToolsEmbedStatus(windowKey, keyword)
      }
      throw err
    }
  }

  async getRankings(rawPeriod = 'week') {
    const normalized = RANKING_PERIOD_MAP[String(rawPeriod || '').trim().toLowerCase()]
    if (!normalized) {
      throw new Error('不支持的排行周期，请使用：今日 / 本周 / 本月 / 今年')
    }
    const cacheKey = `rankings_${normalized}`
    let data = this._getCached(cacheKey)
    if (!data) {
      const res = await this.requestJson(`/api/rankings?period=${normalized}`, {
        requireAuth: this.hasAdminCredentials(),
      })
      data = res?.data || {}
      this._setCached(cacheKey, data)
    }
    const statusMeta = await this.getStatusMeta().catch(() => ({}))
    return {
      siteName: statusMeta.system_name || 'New API',
      period: normalized,
      periodLabel: RANKING_PERIOD_LABELS[normalized] || normalized,
      models: Array.isArray(data.models) ? data.models : [],
      vendors: Array.isArray(data.vendors) ? data.vendors : [],
      generatedAt: Date.now(),
    }
  }

  async getModelPricing({ query = '', limit } = {}) {
    const cacheKey = 'public_pricing'
    let payload = this._getCached(cacheKey)
    if (!payload) {
      // Public /api/pricing avoids exposing internal admin-only test groups to regular users
      payload = await this.requestJson('/api/pricing', { requireAuth: false })
      this._setCached(cacheKey, payload)
    }

    const statusMeta = await this.getStatusMeta().catch(() => ({}))
    const rawModels = Array.isArray(payload?.data) ? payload.data : []
    const groupRatioMap = payload?.group_ratio || {}
    const vendorMap = new Map(
      (Array.isArray(payload?.vendors) ? payload.vendors : [])
        .filter((v) => v && v.id !== undefined)
        .map((v) => [v.id, String(v.name || '').trim()])
    )
    const orderIndex = new Map(
      (Array.isArray(payload?.model_order) ? payload.model_order : [])
        .map((name, idx) => [String(name), idx])
    )

    const resolvedAll = rawModels
      .map((m, idx) => ({
        ...resolveModelPricing(m, { groupRatioMap, vendorMap, statusMeta }),
        _order: orderIndex.has(m?.model_name) ? orderIndex.get(m.model_name) : rawModels.length + idx,
      }))
      .sort((a, b) => a._order - b._order)

    const { modeFilter, keyword } = parsePricingQuery(query)
    let candidates = resolvedAll
    if (modeFilter) {
      candidates = candidates.filter((m) => m.kind === modeFilter)
    }

    const matched = filterAndRankModels(candidates, keyword, {
      modelAliases: this.modelAliases,
      hiddenModelKeywords: this.hiddenModelKeywords,
      pinnedModels: this.pinnedModels,
      maxItems: Math.max(candidates.length, 1),
    })

    const maxItems = Math.max(1, Math.min(30, Number(limit) || Math.max(this.maxStatusItems || 12, 16)))
    const recharge = buildRechargeMeta(statusMeta)

    return {
      siteName: statusMeta.system_name || 'New API',
      query: String(query || '').trim(),
      keyword,
      modeFilter,
      totalPublic: resolvedAll.length,
      totalMatched: matched.length,
      perRequestCount: matched.filter((m) => m.kind === 'per_request').length,
      perTokenCount: matched.filter((m) => m.kind === 'per_token').length,
      truncated: matched.length > maxItems,
      models: matched.slice(0, maxItems),
      recharge,
      generatedAt: Date.now(),
    }
  }
}

module.exports = {
  NewApiClient,
  WINDOW_HOURS,
  RANKING_PERIOD_MAP,
  RANKING_PERIOD_LABELS,
  USAGE_PERIOD_MAP,
  getShanghaiMidnightTs,
}
