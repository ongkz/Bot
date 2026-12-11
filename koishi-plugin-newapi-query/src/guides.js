'use strict'

const { sanitizeTextForQQ } = require('./formatter')

const DEFAULT_ERROR_GUIDES = [
  {
    code: '401',
    aliases: 'unauthorized,invalid api key,令牌无效,鉴权,key,密钥,sk',
    title: '401 鉴权失败 / 令牌无效',
    cause: 'API Key 填错、已被禁用/删除、令牌已过期，或请求头未按 Bearer 格式传递。',
    solution: [
      '1. 检查请求头是否为 Authorization: Bearer sk-xxxx（注意 Bearer 后有空格且不要多复制空格/换行）。',
      '2. 登录控制台「令牌管理」确认该 Key 状态为启用且未过期。',
      '3. Base URL 确认是否需要带 /v1（不同客户端要求不同，不要写成 /v1/v1）。',
    ].join('\n'),
  },
  {
    code: '402',
    aliases: 'insufficient_user_quota,quota,余额不足,额度不足,欠费,没钱',
    title: '额度不足（账号余额或令牌额度耗尽）',
    cause: '账号总余额不足，或当前使用的 API Key 单独设置了额度上限且已用完。',
    solution: [
      '1. 发送「余额」检查账号剩余额度。',
      '2. 登录面板检查该 API Key 是否设置了独立额度上限或「无限额度」未勾选。',
      '3. 发送「充值」查看自助充值方式。',
    ].join('\n'),
  },
  {
    code: '403',
    aliases: 'forbidden,permission,model_not_allowed,无权限,ip,白名单,分组,封禁,模型不可用',
    title: '403 无权限 / 模型或 IP 受限',
    cause: '令牌勾选了模型白名单未包含当前模型、配置了 IP 白名单不匹配、或当前分组不支持该模型。',
    solution: [
      '1. 在面板编辑该令牌，检查「模型限制」与「IP 白名单」是否误填。',
      '2. 核对模型名称拼写是否与面板定价页完全一致（区分大小写与前缀）。',
      '3. 检查令牌所选分组是否有权调用该模型，必要时切换分组。',
    ].join('\n'),
  },
  {
    code: '400',
    aliases: 'bad request,context_length_exceeded,invalid_request,上下文,超长,参数错误,格式错误,token超限',
    title: '400 请求参数错误 / 上下文超长',
    cause: '历史对话 Token 超出模型上下文窗口，或客户端传了该模型不支持的参数（如不兼容的工具调用/图片格式/temperature）。',
    solution: [
      '1. 新开一个对话或减少历史上下文轮数，降低 max_tokens 设置。',
      '2. 若是 Claude/Gemini/OpenAI 跨协议调用，关闭客户端中非标准扩展参数后重试。',
      '3. 图片/文件请求确认体积与格式符合模型要求。',
    ].join('\n'),
  },
  {
    code: '429',
    aliases: 'rate_limit,too many requests,限流,并发,频率,rpm,tpm,过快',
    title: '429 请求过于频繁 / 触发限流',
    cause: '短时间内并发请求过多，触发站点限流或上游渠道限流。',
    solution: [
      '1. 降低客户端并发数，间隔 5~15 秒后重试（建议开启指数退避重试）。',
      '2. 发送「模型状态」查看该模型当前是否出现整体波动。',
      '3. 临时切换同系列备用模型或更高配额分组。',
    ].join('\n'),
  },
  {
    code: '500/502/503',
    aliases: '500,502,503,no_available_channel,upstream,渠道,上游,无可用渠道,服务异常,饱和',
    title: '500 / 502 / 503 上游异常或无可用渠道',
    cause: '上游供应商接口临时抖动、负载过高，或对应分组下暂无健康可用渠道。',
    solution: [
      '1. 先发送「模型状态 <模型名>」确认该模型近 1 小时成功率是否下降。',
      '2. 稍等片刻重试，或切换同系列其他可用模型/分组。',
      '3. 若持续异常，请保留报错时间与模型名反馈给管理员排查渠道。',
    ].join('\n'),
  },
  {
    code: '504/超时',
    aliases: '504,timeout,econnreset,stream,超时,断流,中断,空回复,截断',
    title: '504 请求超时 / 流式中断或空回复',
    cause: '思考型/长输出模型首字或生成耗时较长，超过客户端或代理超时阈值，或网络波动导致断流。',
    solution: [
      '1. 在客户端中开启「流式输出（Stream）」，并将读取超时调大至 180s~300s。',
      '2. 思考模型（Thinking / Reasoning）适当精简提示词或拆分任务，避免单次输出过长。',
      '3. 发送「模型状态 <模型名>」核查当前平均延迟与首字延迟（TTFT）。',
    ].join('\n'),
  },
]

function mergeErrorGuides(customGuides = []) {
  if (!Array.isArray(customGuides) || customGuides.length === 0) {
    return DEFAULT_ERROR_GUIDES
  }
  const byCode = new Map()
  for (const item of DEFAULT_ERROR_GUIDES) {
    byCode.set(String(item.code).toLowerCase(), item)
  }
  for (const item of customGuides) {
    if (!item || !item.code || !item.title) continue
    byCode.set(String(item.code).toLowerCase(), {
      code: String(item.code).trim(),
      aliases: String(item.aliases || '').trim(),
      title: String(item.title).trim(),
      cause: String(item.cause || '').trim(),
      solution: String(item.solution || '').trim(),
    })
  }
  return Array.from(byCode.values())
}

function searchErrorGuides(keyword, customGuides = [], { sanitizeUrls = true } = {}) {
  const formatOut = (text) => (sanitizeUrls ? sanitizeTextForQQ(text) : String(text ?? ''))
  const guides = mergeErrorGuides(customGuides)
  const raw = String(keyword || '').trim()
  if (!raw) {
    const lines = [
      '【常见报错速查目录】',
      ...guides.map((g) => `• ${g.code}：${g.title}`),
      '',
      '发送「报错 429」「报错 余额不足」「报错 超时」查看详细排查步骤。',
    ]
    return { matched: guides, text: formatOut(lines.join('\n')) }
  }

  const q = raw.toLowerCase()
  const tokens = q.split(/[\s,，/]+/).filter(Boolean)

  const scored = guides
    .map((g) => {
      const code = g.code.toLowerCase()
      const aliases = String(g.aliases || '').toLowerCase()
      const title = g.title.toLowerCase()
      const cause = String(g.cause || '').toLowerCase()
      const solution = String(g.solution || '').toLowerCase()
      let score = 0
      if (code === q || code.split('/').includes(q)) score += 100
      if (aliases.split(/[,，\s]+/).some((a) => a && (a === q || q.includes(a) || a.includes(q)))) score += 60
      for (const tok of tokens) {
        if (code.includes(tok)) score += 40
        if (title.includes(tok)) score += 30
        if (aliases.includes(tok)) score += 25
        if (cause.includes(tok) || solution.includes(tok)) score += 10
      }
      return { guide: g, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)

  if (!scored.length) {
    const codes = guides.map((g) => g.code).join(' / ')
    return {
      matched: [],
      text: formatOut(
        `未找到与「${raw}」匹配的报错说明。\n当前支持查询：${codes}\n可直接发送「报错」查看完整目录。`
      ),
    }
  }

  const top = scored.slice(0, 2).map((x) => x.guide)
  const blocks = top.map((g) => [
    `【${g.title}】`,
    g.cause ? `常见原因：${g.cause}` : '',
    g.solution ? `排查步骤：\n${g.solution}` : '',
  ].filter(Boolean).join('\n'))

  return {
    matched: top,
    text: formatOut(blocks.join('\n\n')),
  }
}

module.exports = {
  DEFAULT_ERROR_GUIDES,
  mergeErrorGuides,
  searchErrorGuides,
}
