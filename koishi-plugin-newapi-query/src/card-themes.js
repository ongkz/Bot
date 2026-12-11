'use strict'

const { escapeHtml } = require('./formatter')

const FONT_SANS = '"Open Sans", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
const FONT_GROTESK = '"FreeSans", "Open Sans", "Noto Sans CJK SC", sans-serif'
const FONT_SERIF = '"Noto Serif CJK SC", "FreeSerif", "Songti SC", "SimSun", Georgia, serif'
const FONT_MONO = '"FreeMono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Noto Sans CJK SC", monospace'

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

const CARD_THEME_LIST = [
  { id: 'classic', label: '清透蓝白（默认经典）' },
  { id: 'terminal', label: '极客黑绿终端（CLI 命令行风）' },
  { id: 'editorial', label: '书卷宋韵报刊（米白衬线纸质风）' },
  { id: 'brutal', label: '新粗野波普（明黄粗框硬投影）' },
  { id: 'midnight', label: '深海曜石暗屏（金融暗色终端）' },
  { id: 'swiss', label: '瑞士国际网格（极简黑白红架构）' },
  { id: 'forest', label: '翠岭墨绿横幅（深绿反白顶栏）' },
  { id: 'sunset', label: '落日绯橙暖阳（暖橙渐变大圆角）' },
  { id: 'receipt', label: '便利店热敏小票（锯齿虚线票据）' },
  { id: 'sakura', label: '樱雾紫霞玻璃（粉紫柔和极光）' },
  { id: 'blueprint', label: 'CAD 工程蓝图（普鲁士蓝网格图纸）' },
  { id: 'avionics', label: '航电琥珀黑金（炭黑仪表面板）' },
]

const NON_CLASSIC_THEME_IDS = CARD_THEME_LIST
  .map((item) => item.id)
  .filter((id) => id !== 'classic')

const VALID_THEME_SET = new Set(CARD_THEME_LIST.map((item) => item.id))

function normalizeAccentColor(raw) {
  const s = String(raw || '').trim()
  return HEX_COLOR_RE.test(s) ? s.toUpperCase() : ''
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '')
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

function hashString(str) {
  const s = String(str || 'default')
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

const THEME_COPY = {
  classic: {
    statusTitle: '模型运行状态监控',
    statusSub: '绿 ≥95% 正常 · 黄 80%~95% 波动 · 红 <80% 异常 · 灰 无流量',
    statusFooter: '发送「模型状态 关键词」可筛选单模型详情',
    rankingsTitle: (n) => `模型使用排行榜 Top ${n}`,
    rankingsSub: '按 Token 消耗总量统计 · 支持切换 今日 / 本周 / 本月 / 今年',
    rankingsFooter: '发送「排行 今日 / 本周 / 本月」切换统计周期',
    balanceEyebrowSuffix: ' · 账户额度',
    balanceFooter: '发送「用量 7d / 30d」查看周期消耗 · 「充值」获取铺子二维码',
    pricingTitle: '模型价格速查表',
    pricingFooter: '发送「价格 关键词/黑话」或「价格 按次/按量」可精准筛选',
    shopSub: '手机 QQ 长按二维码即可直接识别打开充值页面',
    shopTip: '长按识别 / 扫码直达',
    shopFooter: '提示：如遇到支付或兑换问题请联系群管理',
    timePrefix: '更新时间 ',
    queryTimePrefix: '查询时间 ',
  },
  terminal: {
    statusTitle: 'MODEL HEALTH // 节点状态',
    statusSub: '[OK >=95%] [WARN 80~95%] [ERR <80%] [IDLE 无流量]',
    statusFooter: '$ status <keyword>  # 筛选指定模型链路详情',
    rankingsTitle: (n) => `TOKEN LEADERBOARD // TOP ${n}`,
    rankingsSub: '按周期 Token 消耗量实时聚合 · [today | week | month | year]',
    rankingsFooter: '$ rank [today|week|month]  # 切换统计窗口',
    balanceEyebrowSuffix: ' :: ACCOUNT_QUOTA',
    balanceFooter: '$ usage 7d  |  $ shop  # 查看周期用量与自助充值',
    pricingTitle: 'PRICING MATRIX // 模型费率表',
    pricingFooter: '$ price <model|按次|按量>  # 过滤模型计费标准',
    shopSub: '[SCAN] 手机 QQ 长按下方二维码直达自助充值入口',
    shopTip: '[ SCAN_QR_CODE ]',
    shopFooter: '$ support  # 支付或兑换异常请联系管理员',
    timePrefix: 'TS ',
    queryTimePrefix: 'TS ',
  },
  editorial: {
    statusTitle: '模型运行状态公报',
    statusSub: '正常 ≥95% ｜ 波动 80%~95% ｜ 异常 <80% ｜ 静默 无流量',
    statusFooter: '检索单模型明细请发「模型状态 关键词」',
    rankingsTitle: (n) => `模型消耗榜 · 前 ${n} 位`,
    rankingsSub: '以 Token 累计用量为序 · 可切换今日、本周、本月或本年',
    rankingsFooter: '切换榜单周期请发「排行 今日 / 本周 / 本月」',
    balanceEyebrowSuffix: ' · 账户结余清册',
    balanceFooter: '查阅周期账单请发「用量 7d / 30d」，充值请发「充值」',
    pricingTitle: '公开模型资费目录',
    pricingFooter: '可发送「价格 关键词」或「价格 按次/按量」按需检索',
    shopSub: '长按识别下方二维码即可直达自助发卡页面',
    shopTip: '长按扫码直达',
    shopFooter: '如遇卡密兑换或入账疑问，请随时联系群内管理',
    timePrefix: '制表时间 ',
    queryTimePrefix: '核验时间 ',
  },
  brutal: {
    statusTitle: '模型实时健康看板',
    statusSub: '绿 ≥95% 稳 ｜ 黄 80~95% 抖 ｜ 红 <80% 炸 ｜ 灰 空闲',
    statusFooter: '加关键词精准查：模型状态 关键词',
    rankingsTitle: (n) => `热门模型消耗榜 TOP ${n}`,
    rankingsSub: '谁在狂吃 Token 一目了然 · 支持今日 / 本周 / 本月 / 今年',
    rankingsFooter: '切周期指令：排行 今日 / 本周 / 本月',
    balanceEyebrowSuffix: ' / 钱包概览',
    balanceFooter: '查消费发「用量 7d」，补额度直接发「充值」',
    pricingTitle: '模型价目速查卡',
    pricingFooter: '精准筛价：价格 关键词 / 价格 按次 / 价格 按量',
    shopSub: '长按识别二维码，秒进自助充值铺子',
    shopTip: '长按二维码直达',
    shopFooter: '充值或兑换卡密有疑问直接找群管处理',
    timePrefix: '刷新于 ',
    queryTimePrefix: '核对于 ',
  },
  midnight: {
    statusTitle: '服务可用性监控',
    statusSub: '健康 ≥95% · 降级 80%~95% · 告警 <80% · 无流量',
    statusFooter: '指令「模型状态 关键词」查看单模型分组遥测',
    rankingsTitle: (n) => `Token 消耗排行 · Top ${n}`,
    rankingsSub: '实时聚合各模型 Token 吞吐占比 · 支持多周期切换',
    rankingsFooter: '指令「排行 今日 / 本周 / 本月」切换统计窗口',
    balanceEyebrowSuffix: ' · 账户资产',
    balanceFooter: '「用量 7d / 30d」查周期趋势 · 「充值」获取自助卡密',
    pricingTitle: '模型计费基准表',
    pricingFooter: '指令「价格 关键词」或「价格 按次 / 按量」快速定位',
    shopSub: '手机端长按识别左侧二维码进入自助充值页',
    shopTip: '长按识别二维码',
    shopFooter: '订单异常或到账延迟请联系站点管理员',
    timePrefix: '更新 ',
    queryTimePrefix: '同步 ',
  },
  swiss: {
    statusTitle: '模型状态总览',
    statusSub: '正常 ≥95% / 波动 80–95% / 异常 <80% / 无流量',
    statusFooter: '筛选详情：模型状态 <关键词>',
    rankingsTitle: (n) => `模型用量排行 / TOP ${n}`,
    rankingsSub: '按 Token 总量降序排列 · 周期：今日 / 本周 / 本月 / 今年',
    rankingsFooter: '切换周期：排行 <今日|本周|本月>',
    balanceEyebrowSuffix: ' / 额度账单',
    balanceFooter: '周期统计：用量 7d / 30d ｜ 自助充值：充值',
    pricingTitle: '模型定价清单',
    pricingFooter: '条件过滤：价格 <关键词|按次|按量>',
    shopSub: '长按识别二维码打开自助充值页面',
    shopTip: 'SCAN TO RECHARGE',
    shopFooter: '充值异常请联系群管理员核查',
    timePrefix: 'SYNC ',
    queryTimePrefix: 'SYNC ',
  },
  forest: {
    statusTitle: '节点运行状态',
    statusSub: '稳定 ≥95% · 轻度波动 80%~95% · 异常 <80% · 暂无调用',
    statusFooter: '发送「模型状态 模型名」可展开分组延迟细节',
    rankingsTitle: (n) => `人气模型榜单 · Top ${n}`,
    rankingsSub: '按周期 Token 用量统计 · 支持今日 / 本周 / 本月 / 今年',
    rankingsFooter: '发送「排行 今日 / 本周 / 本月」查看更多周期',
    balanceEyebrowSuffix: ' · 个人额度',
    balanceFooter: '发「用量 7d / 30d」看消费走势 · 发「充值」领二维码',
    pricingTitle: '模型费率一览表',
    pricingFooter: '支持「价格 关键词」或「价格 按次 / 按量」快捷筛选',
    shopSub: '在 QQ 内长按二维码即可识别打开自助充值铺子',
    shopTip: '长按扫码进入铺子',
    shopFooter: '如有支付或兑换疑问，欢迎随时联系管理员',
    timePrefix: '更新于 ',
    queryTimePrefix: '查询于 ',
  },
  sunset: {
    statusTitle: '模型在线状态速览',
    statusSub: '畅通 ≥95% · 波动 80%~95% · 拥堵 <80% · 暂无流量',
    statusFooter: '发「模型状态 关键词」看单个模型细分延迟',
    rankingsTitle: (n) => `热度消耗排行 Top ${n}`,
    rankingsSub: '按 Token 消耗排序 · 支持今日 / 本周 / 本月 / 今年',
    rankingsFooter: '发「排行 今日 / 本周 / 本月」切换榜单周期',
    balanceEyebrowSuffix: ' · 账户余额',
    balanceFooter: '发「用量 7d / 30d」查近期花费 · 发「充值」自助加额',
    pricingTitle: '模型价格速查卡',
    pricingFooter: '发「价格 关键词」或「价格 按次 / 按量」快速查价',
    shopSub: '手机 QQ 长按识别二维码，直达自助充值铺子',
    shopTip: '长按识别 · 快捷充值',
    shopFooter: '卡密兑换或到账问题请直接私信或联系群管',
    timePrefix: '更新 ',
    queryTimePrefix: '时间 ',
  },
  receipt: {
    statusTitle: '模型状态监测小票',
    statusSub: 'OK≥95% | WARN 80-95% | ERR<80% | IDLE 无流量',
    statusFooter: '明细检索: 模型状态 <关键词>',
    rankingsTitle: (n) => `模型消耗明细 TOP ${n}`,
    rankingsSub: 'TOKEN 统计清单 (今日/本周/本月/今年)',
    rankingsFooter: '切周期: 排行 今日/本周/本月',
    balanceEyebrowSuffix: ' · 额度凭证',
    balanceFooter: '历史账单: 用量 7d/30d | 充值凭证: 充值',
    pricingTitle: '模型计费价目单',
    pricingFooter: '查价筛选: 价格 <关键词|按次|按量>',
    shopSub: '长按识别下方票面二维码即可自助购卡充值',
    shopTip: '>> 长按扫码支付 <<',
    shopFooter: '请妥善核对卡密 · 异常请联系值班管理',
    timePrefix: '打印时间 ',
    queryTimePrefix: '出票时间 ',
  },
  sakura: {
    statusTitle: '模型状态监测看板',
    statusSub: '绿 ≥95% 流畅 · 黄 80%~95% 波动 · 红 <80% 异常 · 灰 空闲',
    statusFooter: '发「模型状态 关键词」查看单模型详细指标',
    rankingsTitle: (n) => `模型用量排行 Top ${n}`,
    rankingsSub: '按 Token 消耗量统计 · 支持 今日 / 本周 / 本月 / 今年',
    rankingsFooter: '发「排行 今日 / 本周 / 本月」切换不同周期',
    balanceEyebrowSuffix: ' · 账户额度',
    balanceFooter: '发「用量 7d / 30d」看周期消耗 · 「充值」获取二维码',
    pricingTitle: '模型定价速查表',
    pricingFooter: '发「价格 关键词」或「价格 按次 / 按量」精准查价',
    shopSub: '手机 QQ 长按识别二维码即可进入自助充值页',
    shopTip: '长按识别二维码',
    shopFooter: '如遇卡密兑换或到账问题请联系群管理员',
    timePrefix: '更新于 ',
    queryTimePrefix: '查询于 ',
  },
  blueprint: {
    statusTitle: '模型运行状态图纸',
    statusSub: 'NOMINAL ≥95% · DRIFT 80~95% · FAULT <80% · NO_SIGNAL',
    statusFooter: 'QUERY: 模型状态 <关键词> // 展开分组遥测',
    rankingsTitle: (n) => `TOKEN 消耗蓝图 · TOP ${n}`,
    rankingsSub: 'SPEC: 按 Token 消耗总量统计 · PERIOD [1D / 7D / 30D / 1Y]',
    rankingsFooter: 'QUERY: 排行 今日 / 本周 / 本月',
    balanceEyebrowSuffix: ' // QUOTA SPEC',
    balanceFooter: 'QUERY: 用量 7d / 30d  |  充值',
    pricingTitle: '模型计费规格表',
    pricingFooter: 'FILTER: 价格 <关键词|按次|按量>',
    shopSub: '长按识别下方图框内二维码进入自助充值页',
    shopTip: 'FIG.1 充值入口二维码',
    shopFooter: 'NOTE: 支付或核销异常请联系管理员处理',
    timePrefix: 'REV ',
    queryTimePrefix: 'REV ',
  },
  avionics: {
    statusTitle: '模型链路遥测面板',
    statusSub: 'NOM ≥95% · CAUT 80~95% · WARN <80% · STBY 无流量',
    statusFooter: 'CMD: 模型状态 <关键词> · 切换单模型遥测',
    rankingsTitle: (n) => `模型吞吐量榜单 TOP ${n}`,
    rankingsSub: 'TELEMETRY · 按 Token 消耗总量排序 · 今日/本周/本月/今年',
    rankingsFooter: 'CMD: 排行 今日 / 本周 / 本月',
    balanceEyebrowSuffix: ' · FUEL & QUOTA',
    balanceFooter: 'CMD: 用量 7d / 30d  |  充值',
    pricingTitle: '模型计费参数表',
    pricingFooter: 'CMD: 价格 <关键词|按次|按量>',
    shopSub: '长按识别仪表区二维码直接进入自助充值站',
    shopTip: 'SCAN // 自助充值',
    shopFooter: 'OPS: 如遇核销或入账异常请联系管理员',
    timePrefix: 'UTC+8 ',
    queryTimePrefix: 'UTC+8 ',
  },
}

const THEME_OVERRIDES_CSS = `
/* ── 1. TERMINAL (CLI Dark Phosphor) ─────────────────────────────────── */
#card[data-theme="terminal"] {
  --font-body: ${FONT_MONO};
  --font-display: ${FONT_MONO};
  --font-num: ${FONT_MONO};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #070B09;
  --panel-bg: #0D1411;
  --panel-border: #1E3A2F;
  --panel-radius: 8px;
  --panel-shadow: 0 18px 42px rgba(0, 0, 0, 0.55);
  --header-bg: #101A16;
  --header-border: #1E3A2F;
  --eyebrow-color: #4ADE80;
  --title-color: #ECFDF5;
  --subtitle-color: #6EE7B7;
  --kpi-strip-bg: #0A100D;
  --kpi-bg: #111B17;
  --kpi-border: #1E3A2F;
  --kpi-radius: 4px;
  --kpi-primary-bg: #142B21;
  --kpi-primary-border: #22C55E;
  --kpi-primary-text: #4ADE80;
  --kpi-primary-sub: #86EFAC;
  --text-primary: #E2F5EC;
  --text-secondary: #86B8A2;
  --text-muted: #5C8A76;
  --divider: #192E25;
  --tile-bg: #111B17;
  --tile-border: #1E3A2F;
  --tile-radius: 4px;
  --sub-head-bg: #14231D;
  --sub-row-bg: #0F1814;
  --footer-bg: #0A100D;
  --accent: #22C55E;
  --progress-track: #182922;
  --progress-fill: linear-gradient(90deg, #16A34A 0%, #4ADE80 100%);
  --bar-green: #22C55E;
  --bar-yellow: #FACC15;
  --bar-red: #F87171;
  --bar-empty: #1C2E26;
  --bar-radius: 1px;
  --badge-radius: 3px;
  --badge-blue-bg: rgba(34, 197, 94, 0.14);
  --badge-blue-fg: #4ADE80;
  --badge-blue-bd: #166534;
  --badge-green-bg: rgba(34, 197, 94, 0.16);
  --badge-green-fg: #4ADE80;
  --badge-green-bd: #22C55E;
  --badge-yellow-bg: rgba(250, 204, 21, 0.14);
  --badge-yellow-fg: #FDE047;
  --badge-yellow-bd: #A16207;
  --badge-red-bg: rgba(248, 113, 113, 0.14);
  --badge-red-fg: #FCA5A5;
  --badge-red-bd: #991B1B;
  --badge-gray-bg: rgba(148, 163, 184, 0.12);
  --badge-gray-fg: #94A3B8;
  --badge-gray-bd: #334155;
  --rank-bg: #14231D;
  --rank-fg: #86EFAC;
  --rank-1-bg: #2B240C;
  --rank-1-fg: #FACC15;
  --rank-2-bg: #182722;
  --rank-2-fg: #D1FAE5;
  --rank-3-bg: #2B1A10;
  --rank-3-fg: #FDBA74;
  --delta-up: #4ADE80;
  --delta-down: #F87171;
  --price-rmb: #4ADE80;
  --vendor-bg: #111B17;
  --url-bg: #0A100D;
  --url-border: #22C55E;
}
#card[data-theme="terminal"] .theme-chrome-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 16px;
  background: #14201B;
  border-bottom: 1px solid #1E3A2F;
  font-size: 11px;
  color: #6EE7B7;
}
#card[data-theme="terminal"] .term-dots {
  display: inline-flex;
  gap: 6px;
}
#card[data-theme="terminal"] .term-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  display: inline-block;
}
#card[data-theme="terminal"] .qr-box {
  background: #FFFFFF;
  border: 2px solid #22C55E;
  border-radius: 6px;
}
#card[data-theme="terminal"] .qr-tip { color: #065F46; }
#card[data-theme="terminal"] .rank-num { border-radius: 3px; border: 1px solid #1E3A2F; }
#card[data-theme="terminal"] .kpi-primary { border-left: 4px solid var(--accent); }

/* ── 2. EDITORIAL (Warm Ivory Serif Magazine) ────────────────────────── */
#card[data-theme="editorial"] {
  --font-body: ${FONT_SERIF};
  --font-display: ${FONT_SERIF};
  --font-num: ${FONT_SERIF};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #EFE9DD;
  --panel-bg: #FCF9F2;
  --panel-border: #1C1917;
  --panel-radius: 0px;
  --panel-shadow: none;
  --header-bg: #FCF9F2;
  --header-border: #1C1917;
  --eyebrow-color: #9F1239;
  --title-color: #1C1917;
  --subtitle-color: #57534E;
  --kpi-strip-bg: #FCF9F2;
  --kpi-bg: transparent;
  --kpi-border: transparent;
  --kpi-radius: 0px;
  --kpi-primary-bg: #F5EFE2;
  --kpi-primary-border: #9F1239;
  --kpi-primary-text: #9F1239;
  --kpi-primary-sub: #78716C;
  --text-primary: #1C1917;
  --text-secondary: #44403C;
  --text-muted: #78716C;
  --divider: #D6CFC1;
  --tile-bg: transparent;
  --tile-border: #D6CFC1;
  --tile-radius: 0px;
  --sub-head-bg: #F2ECE0;
  --sub-row-bg: #FCF9F2;
  --footer-bg: #F5EFE2;
  --accent: #9F1239;
  --progress-track: #E5DEC9;
  --progress-fill: #9F1239;
  --bar-green: #15803D;
  --bar-yellow: #B45309;
  --bar-red: #9F1239;
  --bar-empty: #DDD6C7;
  --bar-radius: 0px;
  --badge-radius: 0px;
  --badge-blue-bg: transparent;
  --badge-blue-fg: #1C1917;
  --badge-blue-bd: #1C1917;
  --badge-green-bg: transparent;
  --badge-green-fg: #166534;
  --badge-green-bd: #166534;
  --badge-yellow-bg: transparent;
  --badge-yellow-fg: #92400E;
  --badge-yellow-bd: #92400E;
  --badge-red-bg: transparent;
  --badge-red-fg: #9F1239;
  --badge-red-bd: #9F1239;
  --badge-gray-bg: transparent;
  --badge-gray-fg: #57534E;
  --badge-gray-bd: #A8A29E;
  --rank-bg: transparent;
  --rank-fg: #57534E;
  --rank-1-bg: #9F1239;
  --rank-1-fg: #FCF9F2;
  --rank-2-bg: #1C1917;
  --rank-2-fg: #FCF9F2;
  --rank-3-bg: #78716C;
  --rank-3-fg: #FCF9F2;
  --delta-up: #15803D;
  --delta-down: #9F1239;
  --price-rmb: #9F1239;
  --vendor-bg: #FCF9F2;
  --url-bg: #F2ECE0;
  --url-border: #78716C;
}
#card[data-theme="editorial"] .panel {
  border-width: 1px;
  border-top: 4px solid #1C1917;
  border-bottom: 4px solid #1C1917;
}
#card[data-theme="editorial"] .header {
  flex-direction: column;
  text-align: center;
  padding: 24px 28px 18px;
  border-bottom: 3px double #1C1917;
  gap: 10px;
}
#card[data-theme="editorial"] .title {
  font-size: 26px;
  letter-spacing: 0.04em;
}
#card[data-theme="editorial"] .kpi-grid {
  gap: 0;
  padding: 0 24px;
  border-bottom: 1px solid #1C1917;
}
#card[data-theme="editorial"] .kpi {
  padding: 16px 14px;
  border-right: 1px solid #D6CFC1;
}
#card[data-theme="editorial"] .kpi:last-child { border-right: none; }
#card[data-theme="editorial"] .kpi-primary {
  border: none;
  border-top: 3px solid var(--accent);
  border-right: 1px solid #D6CFC1;
}
#card[data-theme="editorial"] .kpi-primary .kpi-label { color: #57534E; }
#card[data-theme="editorial"] .kpi-primary .kpi-val { color: var(--accent); }
#card[data-theme="editorial"] .status-tile {
  border: none;
  border-bottom: 1px solid #D6CFC1;
  padding: 12px 6px;
}
#card[data-theme="editorial"] .bars { gap: 3px; }
#card[data-theme="editorial"] .rank-num { border-radius: 0; border: 1px solid #1C1917; }
#card[data-theme="editorial"] .progress-track { height: 5px; border-radius: 0; }
#card[data-theme="editorial"] .progress-fill { border-radius: 0; }

/* ── 3. BRUTAL (Neo-Brutalist Pop Art) ───────────────────────────────── */
#card[data-theme="brutal"] {
  --font-body: ${FONT_GROTESK};
  --font-display: ${FONT_GROTESK};
  --font-num: ${FONT_GROTESK};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #FEF08A;
  --panel-bg: #FFFFFF;
  --panel-border: #111111;
  --panel-radius: 4px;
  --panel-shadow: 8px 8px 0 #111111;
  --header-bg: #FF5C35;
  --header-border: #111111;
  --eyebrow-color: #111111;
  --title-color: #FFFFFF;
  --subtitle-color: #FFF7ED;
  --kpi-strip-bg: #FFFFFF;
  --kpi-bg: #E0F2FE;
  --kpi-border: #111111;
  --kpi-radius: 4px;
  --kpi-primary-bg: #111111;
  --kpi-primary-border: #111111;
  --kpi-primary-text: #FEF08A;
  --kpi-primary-sub: #E5E7EB;
  --text-primary: #111111;
  --text-secondary: #27272A;
  --text-muted: #52525B;
  --divider: #111111;
  --tile-bg: #FAFAFA;
  --tile-border: #111111;
  --tile-radius: 4px;
  --sub-head-bg: #FEF08A;
  --sub-row-bg: #FFFFFF;
  --footer-bg: #F4F4F5;
  --accent: #FF5C35;
  --progress-track: #E4E4E7;
  --progress-fill: #FF5C35;
  --bar-green: #22C55E;
  --bar-yellow: #FACC15;
  --bar-red: #EF4444;
  --bar-empty: #E4E4E7;
  --bar-radius: 0px;
  --badge-radius: 2px;
  --badge-blue-bg: #BAE6FD;
  --badge-blue-fg: #111111;
  --badge-blue-bd: #111111;
  --badge-green-bg: #86EFAC;
  --badge-green-fg: #111111;
  --badge-green-bd: #111111;
  --badge-yellow-bg: #FDE047;
  --badge-yellow-fg: #111111;
  --badge-yellow-bd: #111111;
  --badge-red-bg: #FCA5A5;
  --badge-red-fg: #111111;
  --badge-red-bd: #111111;
  --badge-gray-bg: #E4E4E7;
  --badge-gray-fg: #111111;
  --badge-gray-bd: #111111;
  --rank-bg: #F4F4F5;
  --rank-fg: #111111;
  --rank-1-bg: #FDE047;
  --rank-1-fg: #111111;
  --rank-2-bg: #BAE6FD;
  --rank-2-fg: #111111;
  --rank-3-bg: #FDBA74;
  --rank-3-fg: #111111;
  --delta-up: #15803D;
  --delta-down: #DC2626;
  --price-rmb: #EA580C;
  --vendor-bg: #FFFFFF;
  --url-bg: #FEF9C3;
  --url-border: #111111;
}
#card[data-theme="brutal"] { padding: 28px; }
#card[data-theme="brutal"] .panel { border: 3px solid #111111; }
#card[data-theme="brutal"] .header { border-bottom: 3px solid #111111; }
#card[data-theme="brutal"] .eyebrow {
  display: inline-block;
  background: #FEF08A;
  color: #111111;
  padding: 2px 8px;
  border: 2px solid #111111;
  margin-bottom: 6px;
}
#card[data-theme="brutal"] .header .badge {
  background: #FFFFFF;
  color: #111111;
  border: 2px solid #111111;
  box-shadow: 3px 3px 0 #111111;
}
#card[data-theme="brutal"] .kpi-grid { border-bottom: 3px solid #111111; gap: 14px; }
#card[data-theme="brutal"] .kpi {
  border: 2px solid #111111;
  box-shadow: 3px 3px 0 #111111;
}
#card[data-theme="brutal"] .kpi:nth-child(1):not(.kpi-primary) { background: #BBF7D0; }
#card[data-theme="brutal"] .kpi:nth-child(2):not(.kpi-primary) { background: #BAE6FD; }
#card[data-theme="brutal"] .kpi:nth-child(3):not(.kpi-primary) { background: #FDE68A; }
#card[data-theme="brutal"] .kpi:nth-child(4):not(.kpi-primary) { background: #DDD6FE; }
#card[data-theme="brutal"] .kpi-primary .kpi-label { color: #FEF08A; }
#card[data-theme="brutal"] .status-tile {
  border: 2px solid #111111;
  box-shadow: 3px 3px 0 #111111;
}
#card[data-theme="brutal"] .bar { border: 1px solid #111111; }
#card[data-theme="brutal"] .badge { border-width: 1.5px; font-weight: 800; }
#card[data-theme="brutal"] .rank-num { border: 2px solid #111111; border-radius: 3px; }
#card[data-theme="brutal"] .progress-track { border: 1.5px solid #111111; border-radius: 2px; height: 10px; }
#card[data-theme="brutal"] .progress-fill { border-radius: 0; }
#card[data-theme="brutal"] .qr-box { border: 2.5px solid #111111; box-shadow: 4px 4px 0 #111111; border-radius: 4px; }
#card[data-theme="brutal"] .footer { border-top: 3px solid #111111; color: #111111; font-weight: 600; }

/* ── 4. MIDNIGHT (Dark Obsidian Trading Dashboard) ───────────────────── */
#card[data-theme="midnight"] {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_SANS};
  --font-num: ${FONT_SANS};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #060913;
  --panel-bg: #0D1424;
  --panel-border: #1E293B;
  --panel-radius: 14px;
  --panel-shadow: 0 18px 44px rgba(0, 0, 0, 0.6);
  --header-bg: linear-gradient(180deg, #111C33 0%, #0D1424 100%);
  --header-border: #1E293B;
  --eyebrow-color: #22D3EE;
  --title-color: #F8FAFC;
  --subtitle-color: #94A3B8;
  --kpi-strip-bg: #0A101D;
  --kpi-bg: #111B30;
  --kpi-border: #1E2F4D;
  --kpi-radius: 10px;
  --kpi-primary-bg: linear-gradient(135deg, #0E2A47 0%, #0A1D35 100%);
  --kpi-primary-border: #06B6D4;
  --kpi-primary-text: #22D3EE;
  --kpi-primary-sub: #94A3B8;
  --text-primary: #F1F5F9;
  --text-secondary: #94A3B8;
  --text-muted: #64748B;
  --divider: #1B2840;
  --tile-bg: #111B30;
  --tile-border: #1E2F4D;
  --tile-radius: 10px;
  --sub-head-bg: #14223B;
  --sub-row-bg: #0F192B;
  --footer-bg: #090F1B;
  --accent: #06B6D4;
  --progress-track: #1E293B;
  --progress-fill: linear-gradient(90deg, #06B6D4 0%, #3B82F6 100%);
  --bar-green: #10B981;
  --bar-yellow: #F59E0B;
  --bar-red: #F43F5E;
  --bar-empty: #1E293B;
  --bar-radius: 2px;
  --badge-radius: 6px;
  --badge-blue-bg: rgba(6, 182, 212, 0.14);
  --badge-blue-fg: #22D3EE;
  --badge-blue-bd: rgba(6, 182, 212, 0.38);
  --badge-green-bg: rgba(16, 185, 129, 0.14);
  --badge-green-fg: #34D399;
  --badge-green-bd: rgba(16, 185, 129, 0.38);
  --badge-yellow-bg: rgba(245, 158, 11, 0.15);
  --badge-yellow-fg: #FBBF24;
  --badge-yellow-bd: rgba(245, 158, 11, 0.4);
  --badge-red-bg: rgba(244, 63, 94, 0.15);
  --badge-red-fg: #FB7185;
  --badge-red-bd: rgba(244, 63, 94, 0.4);
  --badge-gray-bg: rgba(148, 163, 184, 0.12);
  --badge-gray-fg: #CBD5E1;
  --badge-gray-bd: #334155;
  --rank-bg: #162238;
  --rank-fg: #94A3B8;
  --rank-1-bg: rgba(250, 204, 21, 0.2);
  --rank-1-fg: #FDE047;
  --rank-2-bg: rgba(148, 163, 184, 0.22);
  --rank-2-fg: #E2E8F0;
  --rank-3-bg: rgba(251, 146, 60, 0.2);
  --rank-3-fg: #FDBA74;
  --delta-up: #34D399;
  --delta-down: #FB7185;
  --price-rmb: #22D3EE;
  --vendor-bg: #111B30;
  --url-bg: #09101E;
  --url-border: #1E3A5F;
}
#card[data-theme="midnight"] .panel {
  border-top: 4px solid var(--accent);
}
#card[data-theme="midnight"] .kpi-val {
  font-family: var(--font-num);
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.01em;
}
#card[data-theme="midnight"] .kpi-val.kpi-val-sm { font-size: 16px; }
#card[data-theme="midnight"] .kpi-primary { border-left: 3px solid var(--accent); }
#card[data-theme="midnight"] .qr-box { background: #FFFFFF; border: 2px solid #22D3EE; }
#card[data-theme="midnight"] .qr-tip { color: #0E7490; }

/* ── 5. SWISS (International Typographic Grid, Black/White/Red) ──────── */
#card[data-theme="swiss"] {
  --font-body: ${FONT_GROTESK};
  --font-display: ${FONT_GROTESK};
  --font-num: ${FONT_GROTESK};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #E5E5E5;
  --panel-bg: #FFFFFF;
  --panel-border: #111111;
  --panel-radius: 0px;
  --panel-shadow: none;
  --header-bg: #FFFFFF;
  --header-border: #111111;
  --eyebrow-color: #DC2626;
  --title-color: #111111;
  --subtitle-color: #525252;
  --kpi-strip-bg: #FFFFFF;
  --kpi-bg: #FFFFFF;
  --kpi-border: transparent;
  --kpi-radius: 0px;
  --kpi-primary-bg: #DC2626;
  --kpi-primary-border: #DC2626;
  --kpi-primary-text: #FFFFFF;
  --kpi-primary-sub: rgba(255, 255, 255, 0.85);
  --text-primary: #111111;
  --text-secondary: #404040;
  --text-muted: #737373;
  --divider: #D4D4D4;
  --tile-bg: #FFFFFF;
  --tile-border: #D4D4D4;
  --tile-radius: 0px;
  --sub-head-bg: #111111;
  --sub-head-fg: #FFFFFF;
  --sub-row-bg: #FFFFFF;
  --footer-bg: #FAFAFA;
  --accent: #DC2626;
  --progress-track: #E5E5E5;
  --progress-fill: #DC2626;
  --bar-green: #111111;
  --bar-yellow: #737373;
  --bar-red: #DC2626;
  --bar-empty: #E5E5E5;
  --bar-radius: 0px;
  --badge-radius: 0px;
  --badge-blue-bg: #111111;
  --badge-blue-fg: #FFFFFF;
  --badge-blue-bd: #111111;
  --badge-green-bg: #FFFFFF;
  --badge-green-fg: #111111;
  --badge-green-bd: #111111;
  --badge-yellow-bg: #F5F5F5;
  --badge-yellow-fg: #111111;
  --badge-yellow-bd: #737373;
  --badge-red-bg: #DC2626;
  --badge-red-fg: #FFFFFF;
  --badge-red-bd: #DC2626;
  --badge-gray-bg: #F5F5F5;
  --badge-gray-fg: #525252;
  --badge-gray-bd: #D4D4D4;
  --rank-bg: #F5F5F5;
  --rank-fg: #111111;
  --rank-1-bg: #DC2626;
  --rank-1-fg: #FFFFFF;
  --rank-2-bg: #111111;
  --rank-2-fg: #FFFFFF;
  --rank-3-bg: #525252;
  --rank-3-fg: #FFFFFF;
  --delta-up: #111111;
  --delta-down: #DC2626;
  --price-rmb: #DC2626;
  --vendor-bg: #FFFFFF;
  --url-bg: #F5F5F5;
  --url-border: #111111;
}
#card[data-theme="swiss"] .panel { border: 2px solid #111111; }
#card[data-theme="swiss"] .header {
  border-bottom: 2px solid #111111;
  box-shadow: inset 14px 0 0 var(--accent);
  padding: 20px 24px 20px 38px;
}
#card[data-theme="swiss"] .title {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.02em;
}
#card[data-theme="swiss"] .kpi-grid {
  padding: 0;
  gap: 0;
  border-bottom: 2px solid #111111;
}
#card[data-theme="swiss"] .kpi {
  padding: 16px 20px;
  border: none;
  border-right: 1px solid #111111;
}
#card[data-theme="swiss"] .kpi:last-child { border-right: none; }
#card[data-theme="swiss"] .kpi-val {
  font-family: var(--font-num);
  font-size: 23px;
  font-weight: 800;
  letter-spacing: -0.02em;
}
#card[data-theme="swiss"] .kpi-val.kpi-val-sm { font-size: 16px; }
#card[data-theme="swiss"] .sub-row-head { color: #FFFFFF; }
#card[data-theme="swiss"] .rank-num { border-radius: 0; }
#card[data-theme="swiss"] .progress-track { height: 6px; border-radius: 0; }
#card[data-theme="swiss"] .progress-fill { border-radius: 0; }
#card[data-theme="swiss"] .footer { border-top: 2px solid #111111; color: #111111; }

/* ── 6. FOREST (Deep Pine Hero Banner + Crisp Mint Body) ─────────────── */
#card[data-theme="forest"] {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_SANS};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #E7F0EB;
  --panel-bg: #FFFFFF;
  --panel-border: #CBE0D5;
  --panel-radius: 16px;
  --panel-shadow: 0 12px 32px rgba(6, 78, 59, 0.09);
  --header-bg: linear-gradient(135deg, #064E3B 0%, #0F766E 100%);
  --header-border: transparent;
  --eyebrow-color: #A7F3D0;
  --title-color: #FFFFFF;
  --subtitle-color: rgba(236, 253, 245, 0.84);
  --kpi-strip-bg: #F0FDF4;
  --kpi-bg: #FFFFFF;
  --kpi-border: #D1FAE5;
  --kpi-radius: 12px;
  --kpi-primary-bg: linear-gradient(135deg, #059669 0%, #047857 100%);
  --kpi-primary-border: #047857;
  --kpi-primary-text: #FFFFFF;
  --kpi-primary-sub: rgba(255, 255, 255, 0.85);
  --text-primary: #064E3B;
  --text-secondary: #335C50;
  --text-muted: #5F8578;
  --divider: #E2F1EA;
  --tile-bg: #F8FCFA;
  --tile-border: #D1FAE5;
  --tile-radius: 12px;
  --sub-head-bg: #ECFDF5;
  --sub-row-bg: #F8FCFA;
  --footer-bg: #F4FAF7;
  --accent: #059669;
  --progress-track: #D1FAE5;
  --progress-fill: linear-gradient(90deg, #059669 0%, #14B8A6 100%);
  --bar-green: #059669;
  --bar-yellow: #D97706;
  --bar-red: #DC2626;
  --bar-empty: #D1E7DD;
  --bar-radius: 999px;
  --badge-radius: 999px;
  --badge-blue-bg: #ECFDF5;
  --badge-blue-fg: #047857;
  --badge-blue-bd: #A7F3D0;
  --badge-green-bg: #D1FAE5;
  --badge-green-fg: #065F46;
  --badge-green-bd: #6EE7B7;
  --badge-yellow-bg: #FEF3C7;
  --badge-yellow-fg: #92400E;
  --badge-yellow-bd: #FCD34D;
  --badge-red-bg: #FEE2E2;
  --badge-red-fg: #991B1B;
  --badge-red-bd: #FCA5A5;
  --badge-gray-bg: #F1F5F4;
  --badge-gray-fg: #475569;
  --badge-gray-bd: #CBD5E1;
  --rank-bg: #ECFDF5;
  --rank-fg: #047857;
  --rank-1-bg: #FEF3C7;
  --rank-1-fg: #B45309;
  --rank-2-bg: #D1FAE5;
  --rank-2-fg: #065F46;
  --rank-3-bg: #FFEDD5;
  --rank-3-fg: #C2410C;
  --delta-up: #059669;
  --delta-down: #DC2626;
  --price-rmb: #047857;
  --vendor-bg: #FFFFFF;
  --url-bg: #ECFDF5;
  --url-border: #6EE7B7;
}
#card[data-theme="forest"] .header { padding: 24px 28px 22px; }
#card[data-theme="forest"] .header .badge {
  background: rgba(255, 255, 255, 0.16);
  color: #FFFFFF;
  border-color: rgba(255, 255, 255, 0.35);
}

/* ── 7. SUNSET (Warm Coral-Amber Full-Bleed Header) ──────────────────── */
#card[data-theme="sunset"] {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_SANS};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #FFF1E6;
  --panel-bg: #FFFFFF;
  --panel-border: #FED7AA;
  --panel-radius: 22px;
  --panel-shadow: 0 14px 34px rgba(234, 88, 12, 0.12);
  --header-bg: linear-gradient(125deg, #C2410C 0%, #EA580C 48%, #F97316 100%);
  --header-border: transparent;
  --eyebrow-color: #FFEDD5;
  --title-color: #FFFFFF;
  --subtitle-color: rgba(255, 247, 237, 0.88);
  --kpi-strip-bg: #FFF7ED;
  --kpi-bg: #FFFFFF;
  --kpi-border: #FED7AA;
  --kpi-radius: 14px;
  --kpi-primary-bg: linear-gradient(135deg, #EA580C 0%, #F59E0B 100%);
  --kpi-primary-border: #EA580C;
  --kpi-primary-text: #FFFFFF;
  --kpi-primary-sub: rgba(255, 255, 255, 0.88);
  --text-primary: #291711;
  --text-secondary: #6B3F2D;
  --text-muted: #9A6B56;
  --divider: #FFEDD5;
  --tile-bg: #FFFBF7;
  --tile-border: #FED7AA;
  --tile-radius: 14px;
  --sub-head-bg: #FFEDD5;
  --sub-row-bg: #FFFBF7;
  --footer-bg: #FFF7ED;
  --accent: #EA580C;
  --progress-track: #FFEDD5;
  --progress-fill: linear-gradient(90deg, #EA580C 0%, #F59E0B 100%);
  --bar-green: #16A34A;
  --bar-yellow: #F59E0B;
  --bar-red: #DC2626;
  --bar-empty: #FDE4CF;
  --bar-radius: 999px;
  --badge-radius: 999px;
  --badge-blue-bg: #FFF7ED;
  --badge-blue-fg: #C2410C;
  --badge-blue-bd: #FDBA74;
  --badge-green-bg: #ECFDF5;
  --badge-green-fg: #15803D;
  --badge-green-bd: #86EFAC;
  --badge-yellow-bg: #FEF3C7;
  --badge-yellow-fg: #B45309;
  --badge-yellow-bd: #FCD34D;
  --badge-red-bg: #FEF2F2;
  --badge-red-fg: #B91C1C;
  --badge-red-bd: #FECACA;
  --badge-gray-bg: #F5F5F4;
  --badge-gray-fg: #57534E;
  --badge-gray-bd: #D6D3D1;
  --rank-bg: #FFF7ED;
  --rank-fg: #9A3412;
  --rank-1-bg: #FDE68A;
  --rank-1-fg: #92400E;
  --rank-2-bg: #FFEDD5;
  --rank-2-fg: #C2410C;
  --rank-3-bg: #FECDD3;
  --rank-3-fg: #9F1239;
  --delta-up: #15803D;
  --delta-down: #DC2626;
  --price-rmb: #C2410C;
  --vendor-bg: #FFFFFF;
  --url-bg: #FFF7ED;
  --url-border: #FDBA74;
}
#card[data-theme="sunset"] .header { padding: 24px 28px 22px; }
#card[data-theme="sunset"] .header .badge {
  background: rgba(255, 255, 255, 0.2);
  color: #FFFFFF;
  border-color: rgba(255, 255, 255, 0.42);
}

/* ── 8. RECEIPT (Thermal Paper Store Ticket) ─────────────────────────── */
#card[data-theme="receipt"] {
  --font-body: ${FONT_MONO};
  --font-display: ${FONT_MONO};
  --font-num: ${FONT_MONO};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #D4D4D8;
  --panel-bg: #FAF9F5;
  --panel-border: #A1A1AA;
  --panel-radius: 0px;
  --panel-shadow: 0 12px 24px rgba(24, 24, 27, 0.18);
  --header-bg: #FAF9F5;
  --header-border: #52525B;
  --eyebrow-color: #3F3F46;
  --title-color: #18181B;
  --subtitle-color: #52525B;
  --kpi-strip-bg: #FAF9F5;
  --kpi-bg: transparent;
  --kpi-border: #A1A1AA;
  --kpi-radius: 0px;
  --kpi-primary-bg: #18181B;
  --kpi-primary-border: #18181B;
  --kpi-primary-text: #FAF9F5;
  --kpi-primary-sub: #D4D4D8;
  --text-primary: #18181B;
  --text-secondary: #3F3F46;
  --text-muted: #71717A;
  --divider: #A1A1AA;
  --tile-bg: transparent;
  --tile-border: #A1A1AA;
  --tile-radius: 0px;
  --sub-head-bg: #EFECE4;
  --sub-row-bg: #FAF9F5;
  --footer-bg: #FAF9F5;
  --accent: #18181B;
  --progress-track: #E4E4E7;
  --progress-fill: #18181B;
  --bar-green: #18181B;
  --bar-yellow: #71717A;
  --bar-red: #B91C1C;
  --bar-empty: #E4E4E7;
  --bar-radius: 0px;
  --badge-radius: 0px;
  --badge-blue-bg: transparent;
  --badge-blue-fg: #18181B;
  --badge-blue-bd: #18181B;
  --badge-green-bg: transparent;
  --badge-green-fg: #15803D;
  --badge-green-bd: #15803D;
  --badge-yellow-bg: transparent;
  --badge-yellow-fg: #A16207;
  --badge-yellow-bd: #A16207;
  --badge-red-bg: transparent;
  --badge-red-fg: #B91C1C;
  --badge-red-bd: #B91C1C;
  --badge-gray-bg: transparent;
  --badge-gray-fg: #52525B;
  --badge-gray-bd: #A1A1AA;
  --rank-bg: transparent;
  --rank-fg: #18181B;
  --rank-1-bg: #18181B;
  --rank-1-fg: #FAF9F5;
  --rank-2-bg: #52525B;
  --rank-2-fg: #FAF9F5;
  --rank-3-bg: #A1A1AA;
  --rank-3-fg: #18181B;
  --delta-up: #15803D;
  --delta-down: #B91C1C;
  --price-rmb: #18181B;
  --vendor-bg: #FAF9F5;
  --url-bg: #F4F3EE;
  --url-border: #52525B;
}
#card[data-theme="receipt"] .panel {
  border: none;
  position: relative;
}
#card[data-theme="receipt"] .receipt-edge-top,
#card[data-theme="receipt"] .receipt-edge-bottom {
  height: 10px;
  background-size: 16px 10px;
  background-repeat: repeat-x;
}
#card[data-theme="receipt"] .receipt-edge-top {
  background-image: linear-gradient(135deg, #D4D4D8 25%, transparent 25%),
    linear-gradient(225deg, #D4D4D8 25%, transparent 25%);
}
#card[data-theme="receipt"] .receipt-edge-bottom {
  background-image: linear-gradient(45deg, #D4D4D8 25%, transparent 25%),
    linear-gradient(315deg, #D4D4D8 25%, transparent 25%);
}
#card[data-theme="receipt"] .header {
  flex-direction: column;
  text-align: center;
  border-bottom: 1.5px dashed #52525B;
  gap: 8px;
}
#card[data-theme="receipt"] .eyebrow::before { content: '*** '; }
#card[data-theme="receipt"] .eyebrow::after { content: ' ***'; }
#card[data-theme="receipt"] .kpi-grid {
  border-bottom: 1.5px dashed #52525B;
}
#card[data-theme="receipt"] .kpi {
  border: 1px dashed #A1A1AA;
}
#card[data-theme="receipt"] .status-tile {
  border: 1px dashed #A1A1AA;
}
#card[data-theme="receipt"] .row,
#card[data-theme="receipt"] .rank-row {
  border-bottom-style: dashed;
}
#card[data-theme="receipt"] .rank-num {
  border-radius: 0;
  border: 1px solid #18181B;
}
#card[data-theme="receipt"] .qr-box {
  border-radius: 0;
  border: 1.5px dashed #52525B;
}
#card[data-theme="receipt"] .footer {
  border-top: 1.5px dashed #52525B;
}
#card[data-theme="receipt"] .receipt-barcode {
  height: 28px;
  margin: 0 26px 14px;
  background: repeating-linear-gradient(
    90deg,
    #18181B 0px, #18181B 2px,
    transparent 2px, transparent 5px,
    #18181B 5px, #18181B 9px,
    transparent 9px, transparent 11px,
    #18181B 11px, #18181B 12px,
    transparent 12px, transparent 16px,
    #18181B 16px, #18181B 19px,
    transparent 19px, transparent 22px
  );
  opacity: 0.78;
}

/* ── 9. SAKURA (Pastel Lavender-Rose Glass) ──────────────────────────── */
#card[data-theme="sakura"] {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_SANS};
  --font-mono: ${FONT_MONO};
  --canvas-bg: linear-gradient(145deg, #F3E8FF 0%, #FCE7F3 52%, #E0E7FF 100%);
  --panel-bg: rgba(255, 255, 255, 0.96);
  --panel-border: #E9D5FF;
  --panel-radius: 26px;
  --panel-shadow: 0 16px 40px rgba(147, 51, 234, 0.12);
  --header-bg: linear-gradient(180deg, #FDF4FF 0%, #FFFFFF 100%);
  --header-border: #F3E8FF;
  --eyebrow-color: #9333EA;
  --title-color: #2E1065;
  --subtitle-color: #7E5A9B;
  --kpi-strip-bg: #FAF5FF;
  --kpi-bg: #FFFFFF;
  --kpi-border: #F3E8FF;
  --kpi-radius: 16px;
  --kpi-primary-bg: linear-gradient(135deg, #9333EA 0%, #EC4899 100%);
  --kpi-primary-border: #A855F7;
  --kpi-primary-text: #FFFFFF;
  --kpi-primary-sub: rgba(255, 255, 255, 0.86);
  --text-primary: #2E1065;
  --text-secondary: #5B3C7A;
  --text-muted: #8B6CA8;
  --divider: #F3E8FF;
  --tile-bg: #FEFAFF;
  --tile-border: #E9D5FF;
  --tile-radius: 16px;
  --sub-head-bg: #F5E8FF;
  --sub-row-bg: #FEFAFF;
  --footer-bg: #FAF5FF;
  --accent: #9333EA;
  --progress-track: #F3E8FF;
  --progress-fill: linear-gradient(90deg, #9333EA 0%, #EC4899 100%);
  --bar-green: #10B981;
  --bar-yellow: #F59E0B;
  --bar-red: #F43F5E;
  --bar-empty: #EDE0FA;
  --bar-radius: 999px;
  --badge-radius: 999px;
  --badge-blue-bg: #F5F3FF;
  --badge-blue-fg: #7C3AED;
  --badge-blue-bd: #DDD6FE;
  --badge-green-bg: #ECFDF5;
  --badge-green-fg: #059669;
  --badge-green-bd: #A7F3D0;
  --badge-yellow-bg: #FFFBEB;
  --badge-yellow-fg: #B45309;
  --badge-yellow-bd: #FDE68A;
  --badge-red-bg: #FFF1F2;
  --badge-red-fg: #BE123C;
  --badge-red-bd: #FECDD3;
  --badge-gray-bg: #F5F3FF;
  --badge-gray-fg: #6B5B82;
  --badge-gray-bd: #E2D9F3;
  --rank-bg: #F5F3FF;
  --rank-fg: #6D28D9;
  --rank-1-bg: #FDE68A;
  --rank-1-fg: #92400E;
  --rank-2-bg: #E9D5FF;
  --rank-2-fg: #6B21A8;
  --rank-3-bg: #FBCFE8;
  --rank-3-fg: #9D174D;
  --delta-up: #059669;
  --delta-down: #E11D48;
  --price-rmb: #9333EA;
  --vendor-bg: #FFFFFF;
  --url-bg: #FAF5FF;
  --url-border: #D8B4FE;
}
#card[data-theme="sakura"] { padding: 28px; }
#card[data-theme="sakura"] .panel {
  border-top: 5px solid #C084FC;
}

/* ── 10. BLUEPRINT (Prussian Blue CAD Drafting Sheet) ────────────────── */
#card[data-theme="blueprint"] {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_MONO};
  --font-num: ${FONT_MONO};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #0A2240;
  --panel-bg: rgba(12, 41, 78, 0.92);
  --panel-border: rgba(186, 230, 253, 0.65);
  --panel-radius: 2px;
  --panel-shadow: none;
  --header-bg: rgba(8, 31, 60, 0.72);
  --header-border: rgba(186, 230, 253, 0.5);
  --eyebrow-color: #7DD3FC;
  --title-color: #F0F9FF;
  --subtitle-color: #BAE6FD;
  --kpi-strip-bg: rgba(8, 28, 54, 0.55);
  --kpi-bg: rgba(15, 49, 92, 0.65);
  --kpi-border: rgba(125, 211, 252, 0.42);
  --kpi-radius: 2px;
  --kpi-primary-bg: rgba(56, 189, 248, 0.22);
  --kpi-primary-border: #7DD3FC;
  --kpi-primary-text: #FFFFFF;
  --kpi-primary-sub: #BAE6FD;
  --text-primary: #F0F9FF;
  --text-secondary: #BAE6FD;
  --text-muted: #7DD3FC;
  --divider: rgba(125, 211, 252, 0.28);
  --tile-bg: rgba(15, 49, 92, 0.55);
  --tile-border: rgba(125, 211, 252, 0.38);
  --tile-radius: 2px;
  --sub-head-bg: rgba(56, 189, 248, 0.18);
  --sub-row-bg: rgba(12, 41, 78, 0.5);
  --footer-bg: rgba(8, 28, 54, 0.7);
  --accent: #38BDF8;
  --progress-track: rgba(125, 211, 252, 0.2);
  --progress-fill: #7DD3FC;
  --bar-green: #7DD3FC;
  --bar-yellow: #FDE047;
  --bar-red: #FCA5A5;
  --bar-empty: rgba(125, 211, 252, 0.18);
  --bar-radius: 0px;
  --badge-radius: 2px;
  --badge-blue-bg: rgba(56, 189, 248, 0.18);
  --badge-blue-fg: #E0F2FE;
  --badge-blue-bd: #7DD3FC;
  --badge-green-bg: rgba(52, 211, 153, 0.18);
  --badge-green-fg: #A7F3D0;
  --badge-green-bd: #6EE7B7;
  --badge-yellow-bg: rgba(250, 204, 21, 0.18);
  --badge-yellow-fg: #FEF08A;
  --badge-yellow-bd: #FDE047;
  --badge-red-bg: rgba(248, 113, 113, 0.2);
  --badge-red-fg: #FECACA;
  --badge-red-bd: #FCA5A5;
  --badge-gray-bg: rgba(186, 230, 253, 0.12);
  --badge-gray-fg: #BAE6FD;
  --badge-gray-bd: rgba(186, 230, 253, 0.4);
  --rank-bg: rgba(56, 189, 248, 0.14);
  --rank-fg: #E0F2FE;
  --rank-1-bg: #E0F2FE;
  --rank-1-fg: #0A2240;
  --rank-2-bg: rgba(186, 230, 253, 0.35);
  --rank-2-fg: #FFFFFF;
  --rank-3-bg: rgba(125, 211, 252, 0.22);
  --rank-3-fg: #E0F2FE;
  --delta-up: #6EE7B7;
  --delta-down: #FCA5A5;
  --price-rmb: #7DD3FC;
  --vendor-bg: rgba(15, 49, 92, 0.65);
  --url-bg: rgba(8, 28, 54, 0.8);
  --url-border: #7DD3FC;
}
#card[data-theme="blueprint"] {
  background-color: #0A2240;
  background-image:
    linear-gradient(rgba(147, 197, 253, 0.12) 1px, transparent 1px),
    linear-gradient(90deg, rgba(147, 197, 253, 0.12) 1px, transparent 1px);
  background-size: 22px 22px;
}
#card[data-theme="blueprint"] .panel {
  border: 2px solid rgba(186, 230, 253, 0.72);
  outline: 1px solid rgba(186, 230, 253, 0.28);
  outline-offset: 4px;
}
#card[data-theme="blueprint"] .theme-chrome-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 20px;
  border-bottom: 1px dashed rgba(186, 230, 253, 0.45);
  font-family: ${FONT_MONO};
  font-size: 11px;
  color: #7DD3FC;
  letter-spacing: 0.08em;
}
#card[data-theme="blueprint"] .kpi,
#card[data-theme="blueprint"] .status-tile { border-style: dashed; }
#card[data-theme="blueprint"] .rank-num { border-radius: 2px; border: 1px solid rgba(186, 230, 253, 0.6); }
#card[data-theme="blueprint"] .qr-box { background: #FFFFFF; border: 2px solid #7DD3FC; border-radius: 2px; }
#card[data-theme="blueprint"] .qr-tip { color: #0A2240; }

/* ── 11. AVIONICS (Cockpit Matte Black & Amber Gold) ─────────────────── */
#card[data-theme="avionics"] {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_SANS};
  --font-num: ${FONT_SANS};
  --font-mono: ${FONT_MONO};
  --canvas-bg: #080808;
  --panel-bg: #111112;
  --panel-border: #332B1D;
  --panel-radius: 6px;
  --panel-shadow: 0 18px 42px rgba(0, 0, 0, 0.7);
  --header-bg: #161513;
  --header-border: #332B1D;
  --eyebrow-color: #F59E0B;
  --title-color: #FEF3C7;
  --subtitle-color: #A8A29E;
  --kpi-strip-bg: #0C0C0D;
  --kpi-bg: #171614;
  --kpi-border: #332B1D;
  --kpi-radius: 4px;
  --kpi-primary-bg: #261D0D;
  --kpi-primary-border: #F59E0B;
  --kpi-primary-text: #FBBF24;
  --kpi-primary-sub: #D6B97B;
  --text-primary: #F5F5F4;
  --text-secondary: #A8A29E;
  --text-muted: #78716C;
  --divider: #26221B;
  --tile-bg: #171614;
  --tile-border: #2E271B;
  --tile-radius: 4px;
  --sub-head-bg: #1E1A12;
  --sub-row-bg: #141311;
  --footer-bg: #0C0C0D;
  --accent: #F59E0B;
  --progress-track: #26221B;
  --progress-fill: linear-gradient(90deg, #D97706 0%, #FBBF24 100%);
  --bar-green: #F59E0B;
  --bar-yellow: #FDE047;
  --bar-red: #EF4444;
  --bar-empty: #27231C;
  --bar-radius: 1px;
  --badge-radius: 2px;
  --badge-blue-bg: rgba(245, 158, 11, 0.14);
  --badge-blue-fg: #FBBF24;
  --badge-blue-bd: #92400E;
  --badge-green-bg: rgba(34, 197, 94, 0.14);
  --badge-green-fg: #4ADE80;
  --badge-green-bd: #166534;
  --badge-yellow-bg: rgba(245, 158, 11, 0.18);
  --badge-yellow-fg: #FBBF24;
  --badge-yellow-bd: #B45309;
  --badge-red-bg: rgba(239, 68, 68, 0.18);
  --badge-red-fg: #F87171;
  --badge-red-bd: #991B1B;
  --badge-gray-bg: rgba(168, 162, 158, 0.12);
  --badge-gray-fg: #A8A29E;
  --badge-gray-bd: #44403C;
  --rank-bg: #1D1A14;
  --rank-fg: #D6D3D1;
  --rank-1-bg: #F59E0B;
  --rank-1-fg: #111112;
  --rank-2-bg: #44403C;
  --rank-2-fg: #FEF3C7;
  --rank-3-bg: #78350F;
  --rank-3-fg: #FDE68A;
  --delta-up: #4ADE80;
  --delta-down: #F87171;
  --price-rmb: #FBBF24;
  --vendor-bg: #171614;
  --url-bg: #0C0C0D;
  --url-border: #92400E;
}
#card[data-theme="avionics"] .theme-chrome-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 20px;
  background: #1C170D;
  border-bottom: 2px solid var(--accent);
  font-family: ${FONT_MONO};
  font-size: 11px;
  color: #FBBF24;
  letter-spacing: 0.1em;
}
#card[data-theme="avionics"] .kpi-val {
  font-family: var(--font-num);
  font-size: 22px;
  font-weight: 800;
}
#card[data-theme="avionics"] .kpi-val.kpi-val-sm { font-size: 16px; }
#card[data-theme="avionics"] .rank-num { border-radius: 2px; }
#card[data-theme="avionics"] .qr-box { background: #FFFFFF; border: 2px solid #F59E0B; border-radius: 4px; }
#card[data-theme="avionics"] .qr-tip { color: #92400E; }
`

function resolveCardTheme(themeOpts = {}, fallbackSeed = '') {
  const rawTheme = String(themeOpts?.cardTheme || themeOpts?.theme || 'classic').trim().toLowerCase()
  let id = 'classic'
  if (rawTheme === 'auto') {
    const seed = String(themeOpts?.siteId || fallbackSeed || 'site').trim()
    const idx = hashString(seed) % NON_CLASSIC_THEME_IDS.length
    id = NON_CLASSIC_THEME_IDS[idx]
  } else if (VALID_THEME_SET.has(rawTheme)) {
    id = rawTheme
  }

  const accentColor = normalizeAccentColor(themeOpts?.cardAccentColor || themeOpts?.accentColor)
  const footerNote = String(themeOpts?.cardFooterNote || themeOpts?.footerNote || '').trim()
  const copy = THEME_COPY[id] || THEME_COPY.classic

  return {
    id,
    accentColor,
    footerNote,
    copy,
  }
}

function buildAccentOverrideCss(theme) {
  if (!theme?.accentColor) return ''
  const [r, g, b] = hexToRgb(theme.accentColor)
  const hex = theme.accentColor
  const isDark = ['terminal', 'midnight', 'blueprint', 'avionics'].includes(theme.id)
  return `
#card[data-theme="${theme.id}"] {
  --accent: ${hex};
  --eyebrow-color: ${theme.id === 'forest' || theme.id === 'sunset' ? '#FFFFFF' : hex};
  --progress-fill: ${hex};
  --kpi-primary-border: ${hex};
  ${isDark
    ? `--kpi-primary-bg: rgba(${r}, ${g}, ${b}, 0.18); --kpi-primary-text: ${hex}; --badge-blue-bg: rgba(${r}, ${g}, ${b}, 0.16); --badge-blue-fg: ${hex}; --badge-blue-bd: rgba(${r}, ${g}, ${b}, 0.55);`
    : `--kpi-primary-bg: ${hex}; --badge-blue-bg: rgba(${r}, ${g}, ${b}, 0.10); --badge-blue-fg: ${hex}; --badge-blue-bd: rgba(${r}, ${g}, ${b}, 0.38);`
  }
  ${theme.id === 'forest' || theme.id === 'sunset' || theme.id === 'brutal' ? `--header-bg: ${hex};` : ''}
}`
}

function buildThemeChromeTop(theme, { siteName = 'New API', cardCode = 'PANEL' } = {}) {
  if (theme.id === 'terminal') {
    return `<div class="theme-chrome-bar">
      <span class="term-dots">
        <span class="term-dot" style="background:#EF4444;"></span>
        <span class="term-dot" style="background:#F59E0B;"></span>
        <span class="term-dot" style="background:#22C55E;"></span>
      </span>
      <span>root@${escapeHtml(siteName).toLowerCase().replace(/\s+/g, '-')}:~ $ ${escapeHtml(cardCode.toLowerCase())}</span>
      <span>TTY1</span>
    </div>`
  }
  if (theme.id === 'blueprint') {
    return `<div class="theme-chrome-bar">
      <span>DWG // ${escapeHtml(cardCode)}</span>
      <span>SCALE 1:1 · ${escapeHtml(siteName)}</span>
    </div>`
  }
  if (theme.id === 'avionics') {
    return `<div class="theme-chrome-bar">
      <span>SYS // ${escapeHtml(cardCode)}</span>
      <span>${escapeHtml(siteName)} · TELEMETRY</span>
    </div>`
  }
  if (theme.id === 'receipt') {
    return '<div class="receipt-edge-top"></div>'
  }
  return ''
}

function buildThemeChromeBottom(theme) {
  if (theme.id === 'receipt') {
    return '<div class="receipt-barcode"></div><div class="receipt-edge-bottom"></div>'
  }
  return ''
}

module.exports = {
  FONT_SANS,
  FONT_GROTESK,
  FONT_SERIF,
  FONT_MONO,
  CARD_THEME_LIST,
  NON_CLASSIC_THEME_IDS,
  THEME_COPY,
  THEME_OVERRIDES_CSS,
  normalizeAccentColor,
  resolveCardTheme,
  buildAccentOverrideCss,
  buildThemeChromeTop,
  buildThemeChromeBottom,
}
