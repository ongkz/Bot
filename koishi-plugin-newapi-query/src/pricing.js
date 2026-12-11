'use strict'

const MODE_FILTER_MAP = {
  按次: 'per_request',
  次: 'per_request',
  单次: 'per_request',
  固定: 'per_request',
  per_request: 'per_request',
  fixed: 'per_request',
  按量: 'per_token',
  token: 'per_token',
  tokens: 'per_token',
  per_token: 'per_token',
}

function formatCleanNumber(value, maxDecimals = 4) {
  const num = Number(value)
  if (!Number.isFinite(num)) return '0'
  if (Math.abs(num) < 1e-9) return '0'
  const decimals = Math.abs(num) >= 100 ? 2 : Math.abs(num) >= 1 ? 3 : maxDecimals
  return Number(num.toFixed(decimals)).toString()
}

function extractTierCalls(exprStr) {
  const src = String(exprStr || '').replace(/^\s*v\d+\s*:\s*/i, '').trim()
  if (!src) return []

  const tiers = []
  const re = /\btier\s*\(/g
  let match
  while ((match = re.exec(src)) !== null) {
    let idx = match.index + match[0].length
    let depth = 1
    let inQuote = null
    let escape = false
    const start = idx
    while (idx < src.length && depth > 0) {
      const ch = src[idx]
      if (inQuote) {
        if (escape) {
          escape = false
        } else if (ch === '\\') {
          escape = true
        } else if (ch === inQuote) {
          inQuote = null
        }
      } else if (ch === '"' || ch === "'") {
        inQuote = ch
      } else if (ch === '(') {
        depth += 1
      } else if (ch === ')') {
        depth -= 1
        if (depth === 0) break
      }
      idx += 1
    }
    if (depth !== 0) continue

    const inner = src.slice(start, idx).trim()
    // Split first argument (tier name string) and second argument (tier body) at top-level comma
    let splitPos = -1
    let argDepth = 0
    let argQuote = null
    let argEscape = false
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]
      if (argQuote) {
        if (argEscape) argEscape = false
        else if (ch === '\\') argEscape = true
        else if (ch === argQuote) argQuote = null
      } else if (ch === '"' || ch === "'") {
        argQuote = ch
      } else if (ch === '(') {
        argDepth += 1
      } else if (ch === ')') {
        argDepth -= 1
      } else if (ch === ',' && argDepth === 0) {
        splitPos = i
        break
      }
    }
    if (splitPos < 0) continue

    const rawName = inner.slice(0, splitPos).trim()
    const name = rawName.replace(/^["']|["']$/g, '')
    const body = inner.slice(splitPos + 1).trim()
    tiers.push({ name, body })
  }
  return tiers
}

function parseFixedAmount(body) {
  const m = /\bfixed\s*\(\s*([0-9]+(?:\.[0-9]+)?)\s*\)/i.exec(String(body || ''))
  if (!m) return null
  const val = Number(m[1])
  return Number.isFinite(val) ? val : null
}

function parseLinearTokenExpr(body) {
  const src = String(body || '')
  const vars = ['p', 'c', 'cr', 'cc', 'cc1h', 'cc12h', 'img', 'img_o']
  const coeffs = {}
  let foundAny = false

  for (const v of vars) {
    const varMulNum = new RegExp(`(?:^|[^a-zA-Z0-9_])${v}\\s*\\*\\s*([0-9]+(?:\\.[0-9]+)?)`, 'i')
    const numMulVar = new RegExp(`([0-9]+(?:\\.[0-9]+)?)\\s*\\*\\s*${v}(?:$|[^a-zA-Z0-9_])`, 'i')
    const m = varMulNum.exec(src) || numMulVar.exec(src)
    if (m) {
      const val = Number(m[1])
      if (Number.isFinite(val)) {
        coeffs[v] = val
        foundAny = true
      }
    }
  }

  if (!foundAny) return null
  return {
    input: coeffs.p ?? null,
    output: coeffs.c ?? null,
    cacheRead: coeffs.cr ?? null,
    cacheWrite: coeffs.cc ?? null,
    cacheWrite1h: coeffs.cc1h ?? null,
    cacheWrite12h: coeffs.cc12h ?? null,
    imageInput: coeffs.img ?? null,
    imageOutput: coeffs.img_o ?? null,
  }
}

function parseBillingExpr(rawExpr) {
  const expr = String(rawExpr || '').trim()
  if (!expr) return null

  const tierCalls = extractTierCalls(expr)
  const candidates = tierCalls.length > 0 ? tierCalls : [{ name: 'base', body: expr }]

  const fixedEntries = []
  const tokenTiers = []
  for (const t of candidates) {
    const fixedAmt = parseFixedAmount(t.body)
    if (fixedAmt !== null) {
      fixedEntries.push({ name: t.name, amount: fixedAmt })
      continue
    }
    const tokenRates = parseLinearTokenExpr(t.body)
    if (tokenRates) {
      tokenTiers.push({ name: t.name, ...tokenRates })
    }
  }

  if (fixedEntries.length > 0 && tokenTiers.length === 0) {
    const nonEmpty = fixedEntries.find((e) => e.name.toLowerCase() !== 'empty' && e.amount > 0)
      || fixedEntries.find((e) => e.amount > 0)
      || fixedEntries[0]
    const emptyFree = fixedEntries.some(
      (e) => (e.name.toLowerCase() === 'empty' || /\bc\s*>\s*0\b/.test(expr)) && e.amount === 0
    )
    return {
      kind: 'per_request',
      requestPrice: nonEmpty.amount,
      emptyFree,
      tiers: fixedEntries,
    }
  }

  if (tokenTiers.length > 0) {
    const primary = tokenTiers[0]
    return {
      kind: 'per_token',
      input: primary.input,
      output: primary.output,
      cacheRead: primary.cacheRead,
      cacheWrite: primary.cacheWrite,
      cacheWrite1h: primary.cacheWrite1h,
      cacheWrite12h: primary.cacheWrite12h,
      imageInput: primary.imageInput,
      imageOutput: primary.imageOutput,
      tiered: tokenTiers.length > 1,
      tiers: tokenTiers,
    }
  }

  return {
    kind: 'custom',
    rawExpr: expr,
  }
}

function pickGroupRatio(enableGroups, groupRatioMap = {}) {
  const groups = Array.isArray(enableGroups) ? enableGroups.filter(Boolean) : []
  if (groups.includes('default') && Number.isFinite(Number(groupRatioMap.default))) {
    return Number(groupRatioMap.default)
  }
  const ratios = groups
    .map((g) => Number(groupRatioMap[g]))
    .filter((r) => Number.isFinite(r) && r >= 0)
  if (ratios.length > 0) return Math.min(...ratios)
  if (Number.isFinite(Number(groupRatioMap.default))) return Number(groupRatioMap.default)
  return 1
}

function buildRechargeMeta(statusMeta = {}) {
  const quotaDisplayType = String(statusMeta.quota_display_type || 'USD').toUpperCase()
  const usdExchangeRate = Number(statusMeta.usd_exchange_rate) > 0 ? Number(statusMeta.usd_exchange_rate) : 1
  const priceRate = Number(statusMeta.price) > 0 ? Number(statusMeta.price) : 0
  const showRmb = priceRate > 0 && Math.abs(priceRate - usdExchangeRate) > 1e-9
  const rmbMultiplier = showRmb ? priceRate / usdExchangeRate : 0
  const creditsPerRmb = showRmb && rmbMultiplier > 0 ? Math.round(1 / rmbMultiplier) : 0
  const symbol = quotaDisplayType === 'CNY' ? '¥' : '$'
  return {
    quotaDisplayType,
    usdExchangeRate,
    priceRate,
    showRmb,
    rmbMultiplier,
    creditsPerRmb,
    symbol,
  }
}

function scaleNullable(val, factor) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return null
  return Number(val) * factor
}

function resolveModelPricing(model, { groupRatioMap = {}, vendorMap = new Map(), statusMeta = {} } = {}) {
  const name = String(model?.model_name || '').trim()
  const groupRatio = pickGroupRatio(model?.enable_groups, groupRatioMap)
  const recharge = buildRechargeMeta(statusMeta)
  const vendor = vendorMap.get(model?.vendor_id) || ''

  let parsed = null
  if (model?.billing_mode === 'tiered_expr' && model?.billing_expr) {
    parsed = parseBillingExpr(model.billing_expr)
  }

  if (!parsed) {
    if (Number(model?.quota_type) === 1) {
      parsed = {
        kind: 'per_request',
        requestPrice: Number(model?.model_price || 0),
        emptyFree: false,
      }
    } else {
      const input = Number(model?.model_ratio || 0) * 2
      const compRatio = Number(model?.completion_ratio || 1)
      const cacheRatio = Number(model?.cache_ratio || 0)
      parsed = {
        kind: 'per_token',
        input,
        output: input * compRatio,
        cacheRead: cacheRatio > 0 ? input * cacheRatio : null,
        cacheWrite: null,
        cacheWrite1h: null,
        tiered: false,
      }
    }
  }

  const sym = recharge.symbol
  const toRmb = (v) => (recharge.showRmb && v !== null && v !== undefined ? Number(v) * recharge.rmbMultiplier : null)

  if (parsed.kind === 'per_request') {
    const reqCredit = Number(parsed.requestPrice || 0) * groupRatio
    const reqRmb = toRmb(reqCredit)
    return {
      model_name: name,
      vendor,
      enable_groups: Array.isArray(model?.enable_groups) ? model.enable_groups : [],
      endpoints: Array.isArray(model?.supported_endpoint_types) ? model.supported_endpoint_types : [],
      kind: 'per_request',
      groupRatio,
      requestPrice: reqCredit,
      requestPriceRmb: reqRmb,
      emptyFree: Boolean(parsed.emptyFree),
      primaryText: `${sym}${formatCleanNumber(reqCredit)}/次`,
      rmbText: reqRmb !== null ? `约 ¥${formatCleanNumber(reqRmb)}/次` : '',
      extraText: parsed.emptyFree ? '空回免费' : '',
    }
  }

  if (parsed.kind === 'per_token') {
    const input = scaleNullable(parsed.input, groupRatio)
    const output = scaleNullable(parsed.output, groupRatio)
    const cacheRead = scaleNullable(parsed.cacheRead, groupRatio)
    const cacheWrite = scaleNullable(parsed.cacheWrite, groupRatio)
    const cacheWrite1h = scaleNullable(parsed.cacheWrite1h, groupRatio)
    const inputRmb = toRmb(input)
    const outputRmb = toRmb(output)

    const primaryParts = []
    if (input !== null) primaryParts.push(`输 ${sym}${formatCleanNumber(input)}`)
    if (output !== null) primaryParts.push(`出 ${sym}${formatCleanNumber(output)}`)
    const primaryText = primaryParts.length ? `${primaryParts.join(' / ')} /1M` : '按量计费'

    const rmbParts = []
    if (inputRmb !== null) rmbParts.push(`¥${formatCleanNumber(inputRmb)}`)
    if (outputRmb !== null) rmbParts.push(`¥${formatCleanNumber(outputRmb)}`)
    const rmbText = rmbParts.length ? `约 ${rmbParts.join(' / ')} /1M` : ''

    const cacheParts = []
    if (cacheRead !== null) cacheParts.push(`缓存读 ${sym}${formatCleanNumber(cacheRead)}`)
    if (cacheWrite !== null) cacheParts.push(`缓存写 ${sym}${formatCleanNumber(cacheWrite)}`)
    if (cacheWrite1h !== null) cacheParts.push(`1h写 ${sym}${formatCleanNumber(cacheWrite1h)}`)
    if (parsed.tiered) cacheParts.push('阶梯价')

    return {
      model_name: name,
      vendor,
      enable_groups: Array.isArray(model?.enable_groups) ? model.enable_groups : [],
      endpoints: Array.isArray(model?.supported_endpoint_types) ? model.supported_endpoint_types : [],
      kind: 'per_token',
      groupRatio,
      input,
      output,
      cacheRead,
      cacheWrite,
      cacheWrite1h,
      inputRmb,
      outputRmb,
      tiered: Boolean(parsed.tiered),
      primaryText,
      rmbText,
      extraText: cacheParts.join(' · '),
    }
  }

  return {
    model_name: name,
    vendor,
    enable_groups: Array.isArray(model?.enable_groups) ? model.enable_groups : [],
    endpoints: Array.isArray(model?.supported_endpoint_types) ? model.supported_endpoint_types : [],
    kind: 'custom',
    groupRatio,
    primaryText: '动态计费',
    rmbText: '',
    extraText: '详见站点定价页',
  }
}

function parsePricingQuery(rawQuery) {
  const raw = String(rawQuery || '').trim()
  if (!raw) return { modeFilter: '', keyword: '' }
  const tokens = raw.split(/\s+/).filter(Boolean)
  let modeFilter = ''
  const keywordTokens = []
  for (const tok of tokens) {
    const mapped = MODE_FILTER_MAP[tok.toLowerCase()]
    if (mapped && !modeFilter) {
      modeFilter = mapped
    } else {
      keywordTokens.push(tok)
    }
  }
  return {
    modeFilter,
    keyword: keywordTokens.join(' '),
  }
}

module.exports = {
  MODE_FILTER_MAP,
  formatCleanNumber,
  extractTierCalls,
  parseBillingExpr,
  buildRechargeMeta,
  resolveModelPricing,
  parsePricingQuery,
}
