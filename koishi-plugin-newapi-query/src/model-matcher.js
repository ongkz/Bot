'use strict'

const DEFAULT_MODEL_ALIASES = [
  { aliases: '哈基米,双子,双子座,吉米尼,g家', target: 'gemini' },
  { aliases: '碳,4碳,碳4', target: 'gemini-4-carbon' },
  { aliases: '氖,4氖,氖4', target: 'gemini-4-neon' },
  { aliases: '香蕉,大香蕉,小香蕉', target: 'banana' },
  { aliases: '克劳德,小克,c家,克总', target: 'claude' },
  { aliases: '大杯,大克,奥普斯', target: 'opus' },
  { aliases: '中杯,中克', target: 'sonnet' },
  { aliases: '小杯', target: 'haiku' },
  { aliases: 'chatgpt,oai,奥特曼', target: 'gpt' },
  { aliases: 'ds,深度求索,鲸鱼,小鲸鱼', target: 'deepseek' },
  { aliases: 'dsr1,满血r1', target: 'deepseek-r1' },
  { aliases: 'dsv3,ds3,满血v3', target: 'deepseek-v3' },
  { aliases: '马斯克,老马,格罗克', target: 'grok' },
  { aliases: '千问,通义,通义千问', target: 'qwen' },
  { aliases: '豆包', target: 'doubao' },
  { aliases: '智谱,清言', target: 'glm' },
  { aliases: '月暗,月之暗面', target: 'kimi' },
  { aliases: '闪电,闪', target: 'flash' },
  { aliases: '思考,推理', target: 'thinking' },
]

const TOKEN_RE = /[a-z]+|\d+|[^\x00-\x7f]+/g
const ALNUM_CHAR_RE = /[a-z0-9]/
const NON_ASCII_RE = /[^\x00-\x7f]/
const PURE_DIGITS_RE = /^\d+$/
const SHORT_DIGITS_RE = /^\d{1,2}$/
const ALIAS_SPLIT_RE = /[,，、;；/|]+/

function normalizeQueryText(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tokenizeText(input) {
  const norm = normalizeQueryText(input)
  if (!norm) return []
  return norm.match(TOKEN_RE) || []
}

function mergeVersionDigitTokens(tokens) {
  const merged = []
  let i = 0
  while (i < tokens.length) {
    if (
      i + 1 < tokens.length &&
      SHORT_DIGITS_RE.test(tokens[i]) &&
      SHORT_DIGITS_RE.test(tokens[i + 1])
    ) {
      merged.push(tokens[i] + tokens[i + 1])
      i += 2
    } else {
      merged.push(tokens[i])
      i += 1
    }
  }
  return merged
}

function buildModelIndex(model) {
  const raw = String(model?.model_name || '')
  const lower = normalizeQueryText(raw)
  const tokens = tokenizeText(lower)
  const mergedTokens = mergeVersionDigitTokens(tokens)
  let compact = ''
  const boundaryOffsets = new Set()
  for (const tok of tokens) {
    boundaryOffsets.add(compact.length)
    compact += tok
  }
  return {
    model,
    lower,
    tokens,
    mergedTokens,
    compact,
    boundaryOffsets,
  }
}

function parseModelAliases(rawEntries) {
  const entries = Array.isArray(rawEntries) ? rawEntries : []
  const exactMap = new Map()
  const nonAsciiRules = []
  const asciiMixedRules = []
  const asciiAlphaRules = []
  const seenNonAscii = new Set()
  const seenAsciiMixed = new Set()
  const seenAsciiAlpha = new Set()

  for (const item of entries) {
    if (!item || typeof item !== 'object') continue
    const target = normalizeQueryText(item.target ?? item.model)
    const rawAliases = String(item.aliases ?? item.alias ?? '')
    if (!target || !rawAliases.trim()) continue

    const parts = rawAliases
      .split(ALIAS_SPLIT_RE)
      .map((s) => normalizeQueryText(s))
      .filter(Boolean)

    for (const alias of parts) {
      exactMap.set(alias, target)
      const aliasCompact = tokenizeText(alias).join('')
      if (aliasCompact && aliasCompact !== alias && aliasCompact.length >= 2) {
        if (!exactMap.has(aliasCompact)) {
          exactMap.set(aliasCompact, target)
        }
      }

      if (NON_ASCII_RE.test(alias)) {
        if (!seenNonAscii.has(alias)) {
          seenNonAscii.add(alias)
          nonAsciiRules.push({ alias, target })
        }
      } else if (/^[a-z]{2,}$/.test(alias)) {
        if (!seenAsciiAlpha.has(alias)) {
          seenAsciiAlpha.add(alias)
          asciiAlphaRules.push({ alias, target })
        }
      } else if (alias.length >= 2) {
        if (!seenAsciiMixed.has(alias)) {
          seenAsciiMixed.add(alias)
          asciiMixedRules.push({ alias, target })
        }
      }
    }
  }

  nonAsciiRules.sort((a, b) => b.alias.length - a.alias.length)
  asciiMixedRules.sort((a, b) => b.alias.length - a.alias.length)
  asciiAlphaRules.sort((a, b) => b.alias.length - a.alias.length)

  return {
    exactMap,
    nonAsciiRules,
    asciiMixedRules,
    asciiAlphaRules,
  }
}

function expandQueryWithAliases(normQuery, parsedAliases) {
  if (!normQuery || !parsedAliases) return normQuery
  let out = normQuery

  // 1. Replace non-ASCII (e.g. Chinese) aliases in a single pass, longest first.
  if (parsedAliases.nonAsciiRules.length > 0) {
    const map = new Map(parsedAliases.nonAsciiRules.map((r) => [r.alias, r.target]))
    const re = new RegExp(parsedAliases.nonAsciiRules.map((r) => escapeRegExp(r.alias)).join('|'), 'g')
    out = out.replace(re, (m) => ` ${map.get(m) || m} `)
  }

  // 2. Replace mixed ASCII aliases (e.g. dsr1, ds3) only on separator boundaries.
  if (parsedAliases.asciiMixedRules.length > 0) {
    const map = new Map(parsedAliases.asciiMixedRules.map((r) => [r.alias, r.target]))
    const alts = parsedAliases.asciiMixedRules.map((r) => escapeRegExp(r.alias)).join('|')
    const re = new RegExp(`(?<![a-z0-9])(?:${alts})(?![a-z0-9])`, 'g')
    out = out.replace(re, (m) => ` ${map.get(m) || m} `)
  }

  // 3. Replace pure-alpha ASCII aliases (e.g. ds, oai, chatgpt) only on alpha token boundaries
  //    so "ds3" / "ds-r1" / "oai4o" expand cleanly while words like "cards" stay untouched.
  if (parsedAliases.asciiAlphaRules.length > 0) {
    const map = new Map(parsedAliases.asciiAlphaRules.map((r) => [r.alias, r.target]))
    const alts = parsedAliases.asciiAlphaRules.map((r) => escapeRegExp(r.alias)).join('|')
    const re = new RegExp(`(?<![a-z])(?:${alts})(?![a-z])`, 'g')
    out = out.replace(re, (m) => ` ${map.get(m) || m} `)
  }

  return out.replace(/\s+/g, ' ').trim()
}

function hasBoundaryLiteralMatch(lower, kw) {
  let pos = 0
  while (pos <= lower.length - kw.length) {
    const idx = lower.indexOf(kw, pos)
    if (idx === -1) return false
    if (idx === 0 || !ALNUM_CHAR_RE.test(lower[idx - 1])) {
      return true
    }
    pos = idx + 1
  }
  return false
}

function hasBoundaryCompactMatch(info, kwCompact) {
  if (!kwCompact || !info.compact) return false
  let pos = 0
  while (pos <= info.compact.length - kwCompact.length) {
    const idx = info.compact.indexOf(kwCompact, pos)
    if (idx === -1) return false
    if (info.boundaryOffsets.has(idx)) {
      return true
    }
    pos = idx + 1
  }
  return false
}

function tokenMatches(queryTok, modelTok) {
  if (PURE_DIGITS_RE.test(queryTok)) {
    return modelTok === queryTok
  }
  return modelTok.startsWith(queryTok)
}

/**
 * Checks ordered prefix matching of queryTokens against modelTokens.
 * Returns { matched: true, contiguous: boolean } or { matched: false }.
 */
function matchOrderedTokens(queryTokens, modelTokens) {
  if (!queryTokens.length || queryTokens.length > modelTokens.length) {
    return { matched: false, contiguous: false }
  }

  const qLen = queryTokens.length
  for (let start = 0; start <= modelTokens.length - qLen; start++) {
    let ok = true
    for (let j = 0; j < qLen; j++) {
      if (!tokenMatches(queryTokens[j], modelTokens[start + j])) {
        ok = false
        break
      }
    }
    if (ok) {
      return { matched: true, contiguous: true }
    }
  }

  let qi = 0
  for (let mi = 0; mi < modelTokens.length && qi < qLen; mi++) {
    if (tokenMatches(queryTokens[qi], modelTokens[mi])) {
      qi += 1
    }
  }
  if (qi === qLen) {
    return { matched: true, contiguous: false }
  }
  return { matched: false, contiguous: false }
}

/**
 * Checks if every query token can match a distinct model token regardless of order.
 */
function matchUnorderedTokens(queryTokens, modelTokens) {
  if (queryTokens.length < 2 || queryTokens.length > modelTokens.length) {
    return false
  }
  const candidates = queryTokens.map((qt) => {
    const idxs = []
    for (let i = 0; i < modelTokens.length; i++) {
      if (tokenMatches(qt, modelTokens[i])) idxs.push(i)
    }
    return idxs
  })
  if (candidates.some((c) => c.length === 0)) return false

  const order = candidates
    .map((c, idx) => ({ idx, len: c.length }))
    .sort((a, b) => a.len - b.len)
    .map((x) => x.idx)

  const used = new Set()
  function dfs(pos) {
    if (pos === order.length) return true
    const cands = candidates[order[pos]]
    for (const mi of cands) {
      if (used.has(mi)) continue
      used.add(mi)
      if (dfs(pos + 1)) return true
      used.delete(mi)
    }
    return false
  }
  return dfs(0)
}

function matchModelsForNormalizedQuery(indexedModels, normKw) {
  if (!normKw) return []

  // Stage A (Tier 0): Exact full model name match
  const exact = indexedModels.find((info) => info.lower === normKw)
  if (exact) {
    return [{ info: exact, tier: 0 }]
  }

  const queryTokens = tokenizeText(normKw)
  const queryMergedTokens = mergeVersionDigitTokens(queryTokens)
  const kwCompact = queryTokens.join('')

  // Stage C (Tiers 2..4): High-confidence direct matches
  //   Tier 2: Boundary-aligned literal substring (e.g. "4-c", "carbon", "gpt-4o")
  //   Tier 3: Boundary-aligned compact match (e.g. "4c", "25p", "4om", "gemini 4 carbon")
  //   Tier 4: Contiguous ordered token-prefix match (e.g. "g4c", "g25p", "gem4c")
  const strongHits = []
  const fallbackHits = []

  for (const info of indexedModels) {
    const literalPos = info.lower.indexOf(normKw)
    if (literalPos !== -1 && hasBoundaryLiteralMatch(info.lower, normKw)) {
      strongHits.push({ info, tier: 2 })
      continue
    }

    if (kwCompact && hasBoundaryCompactMatch(info, kwCompact)) {
      strongHits.push({ info, tier: 3 })
      continue
    }

    if (queryTokens.length >= 2) {
      const ordRaw = matchOrderedTokens(queryTokens, info.tokens)
      const ordMerged = matchOrderedTokens(queryTokens, info.mergedTokens)
      const ordQueryMerged = queryMergedTokens.length !== queryTokens.length
        ? matchOrderedTokens(queryMergedTokens, info.mergedTokens)
        : { matched: false, contiguous: false }

      if (ordRaw.contiguous || ordMerged.contiguous || ordQueryMerged.contiguous) {
        strongHits.push({ info, tier: 4 })
        continue
      }

      if (ordRaw.matched || ordMerged.matched || ordQueryMerged.matched) {
        fallbackHits.push({ info, tier: 5 })
        continue
      }
    }

    // Mid-token literal substring (e.g. "rbon" in "gemini-4-carbon")
    if (literalPos !== -1) {
      fallbackHits.push({ info, tier: 5 })
    }
  }

  if (strongHits.length > 0) {
    return strongHits
  }

  // Stage D (Tier 5): Non-contiguous ordered token-prefix or mid-token literal substring
  if (fallbackHits.length > 0) {
    return fallbackHits
  }

  // Stage E (Tier 6): Unordered distinct token-prefix fallback (requires >= 2 tokens)
  if (queryTokens.length >= 2) {
    const unorderedHits = []
    for (const info of indexedModels) {
      const ok =
        matchUnorderedTokens(queryTokens, info.tokens) ||
        matchUnorderedTokens(queryTokens, info.mergedTokens) ||
        (queryMergedTokens.length >= 2 && matchUnorderedTokens(queryMergedTokens, info.mergedTokens))
      if (ok) {
        unorderedHits.push({ info, tier: 6 })
      }
    }
    if (unorderedHits.length > 0) {
      return unorderedHits
    }
  }

  return []
}

/**
 * Filter, match, and rank models for a user query.
 * Supports:
 *   - Exact full model name match (short-circuit)
 *   - Custom / built-in slang aliases (whole-query and composite expansion)
 *   - Boundary-aligned literal & separator-free compact match ("4c" -> "gemini-4-carbon")
 *   - Ordered and unordered token-prefix matching ("g4c", "g25p", "c45s")
 */
function filterAndRankModels(models, keyword = '', options = {}) {
  const list = Array.isArray(models) ? models : []
  const hidden = (Array.isArray(options.hiddenModelKeywords) ? options.hiddenModelKeywords : [])
    .map((h) => normalizeQueryText(h))
    .filter(Boolean)
  const pinnedIndex = new Map(
    (Array.isArray(options.pinnedModels) ? options.pinnedModels : [])
      .map((name, idx) => [normalizeQueryText(name), idx])
      .filter(([name]) => Boolean(name))
  )
  const maxItems = Math.max(1, Number(options.maxItems) || 15)
  const parsedAliases = parseModelAliases(
    options.modelAliases === undefined ? DEFAULT_MODEL_ALIASES : options.modelAliases
  )

  const normKw = normalizeQueryText(keyword)
  const isHidden = (lowerName) => hidden.some((h) => lowerName.includes(h))

  if (!normKw) {
    const visible = list.filter((m) => !isHidden(normalizeQueryText(m?.model_name)))
    visible.sort((a, b) => {
      const la = normalizeQueryText(a?.model_name)
      const lb = normalizeQueryText(b?.model_name)
      const pa = pinnedIndex.has(la) ? pinnedIndex.get(la) : Number.MAX_SAFE_INTEGER
      const pb = pinnedIndex.has(lb) ? pinnedIndex.get(lb) : Number.MAX_SAFE_INTEGER
      if (pa !== pb) return pa - pb
      return (a?._origIndex ?? 0) - (b?._origIndex ?? 0)
    })
    return visible.slice(0, maxItems)
  }

  const indexed = list.map(buildModelIndex)
  let matches = []

  // Stage A: Exact full model name always wins
  const exactRaw = indexed.find((info) => info.lower === normKw)
  if (exactRaw) {
    return [exactRaw.model]
  }

  // Stage B: Whole-query alias match (falls back if alias target isn't present on this site)
  const kwCompact = tokenizeText(normKw).join('')
  const aliasTarget = parsedAliases.exactMap.get(normKw) || (kwCompact ? parsedAliases.exactMap.get(kwCompact) : undefined)
  if (aliasTarget) {
    matches = matchModelsForNormalizedQuery(indexed, aliasTarget)
  }

  // Stage B2: Composite alias expansion (e.g. "哈基米4c" -> "gemini 4c", "4c思考" -> "4c thinking")
  if (matches.length === 0) {
    const expanded = expandQueryWithAliases(normKw, parsedAliases)
    if (expanded && expanded !== normKw) {
      matches = matchModelsForNormalizedQuery(indexed, expanded)
    }
  }

  // Stage C..E: Direct query matching
  if (matches.length === 0) {
    matches = matchModelsForNormalizedQuery(indexed, normKw)
  }

  matches.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    const ha = isHidden(a.info.lower) ? 1 : 0
    const hb = isHidden(b.info.lower) ? 1 : 0
    if (ha !== hb) return ha - hb
    const pa = pinnedIndex.has(a.info.lower) ? pinnedIndex.get(a.info.lower) : Number.MAX_SAFE_INTEGER
    const pb = pinnedIndex.has(b.info.lower) ? pinnedIndex.get(b.info.lower) : Number.MAX_SAFE_INTEGER
    if (pa !== pb) return pa - pb
    return (a.info.model?._origIndex ?? 0) - (b.info.model?._origIndex ?? 0)
  })

  return matches.slice(0, maxItems).map((m) => m.info.model)
}

module.exports = {
  DEFAULT_MODEL_ALIASES,
  normalizeQueryText,
  tokenizeText,
  parseModelAliases,
  expandQueryWithAliases,
  filterAndRankModels,
}
