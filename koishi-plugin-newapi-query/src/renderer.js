'use strict'

const QRCode = require('qrcode')
const {
  escapeHtml,
  formatQuota,
  formatTokens,
  formatMs,
  formatTps,
  formatPercent,
  getStatusLevel,
  getStatusBadge,
  formatShanghaiTime,
  formatShanghaiDate,
} = require('./formatter')
const {
  FONT_SANS,
  FONT_MONO,
  THEME_OVERRIDES_CSS,
  resolveCardTheme,
  buildAccentOverrideCss,
  buildThemeChromeTop,
  buildThemeChromeBottom,
} = require('./card-themes')

const BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: ${FONT_SANS};
  background: transparent;
  color: #0F172A;
  -webkit-font-smoothing: antialiased;
  display: inline-block;
}
#card {
  --font-body: ${FONT_SANS};
  --font-display: ${FONT_SANS};
  --font-num: ${FONT_SANS};
  --font-mono: ${FONT_MONO};
  --canvas-bg: linear-gradient(160deg, #F8FAFC 0%, #EFF4FB 100%);
  --panel-bg: #FFFFFF;
  --panel-border: #E2E8F0;
  --panel-radius: 18px;
  --panel-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
  --header-bg: transparent;
  --header-border: #F1F5F9;
  --eyebrow-color: #2563EB;
  --title-color: #0F172A;
  --subtitle-color: #64748B;
  --kpi-strip-bg: #F8FAFC;
  --kpi-bg: #FFFFFF;
  --kpi-border: #E2E8F0;
  --kpi-radius: 12px;
  --kpi-primary-bg: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
  --kpi-primary-border: #1D4ED8;
  --kpi-primary-text: #FFFFFF;
  --kpi-primary-sub: rgba(255, 255, 255, 0.8);
  --text-primary: #0F172A;
  --text-secondary: #475569;
  --text-muted: #94A3B8;
  --divider: #F1F5F9;
  --tile-bg: #FAFBFD;
  --tile-border: #E2E8F0;
  --tile-radius: 12px;
  --sub-head-bg: #F1F5F9;
  --sub-head-fg: var(--text-primary);
  --sub-row-bg: #F8FAFC;
  --footer-bg: #FAFBFD;
  --accent: #2563EB;
  --progress-track: #E2E8F0;
  --progress-fill: linear-gradient(90deg, #3B82F6 0%, #6366F1 100%);
  --bar-green: #10B981;
  --bar-yellow: #F59E0B;
  --bar-red: #EF4444;
  --bar-empty: #E2E8F0;
  --bar-radius: 3px;
  --badge-radius: 999px;
  --badge-blue-bg: #EFF6FF;
  --badge-blue-fg: #1D4ED8;
  --badge-blue-bd: #BFDBFE;
  --badge-green-bg: #ECFDF5;
  --badge-green-fg: #047857;
  --badge-green-bd: #A7F3D0;
  --badge-yellow-bg: #FFFBEB;
  --badge-yellow-fg: #B45309;
  --badge-yellow-bd: #FDE68A;
  --badge-red-bg: #FEF2F2;
  --badge-red-fg: #B91C1C;
  --badge-red-bd: #FECACA;
  --badge-gray-bg: #F1F5F9;
  --badge-gray-fg: #475569;
  --badge-gray-bd: #CBD5E1;
  --rank-bg: #F1F5F9;
  --rank-fg: #475569;
  --rank-1-bg: #FEF3C7;
  --rank-1-fg: #B45309;
  --rank-2-bg: #E2E8F0;
  --rank-2-fg: #334155;
  --rank-3-bg: #FFEDD5;
  --rank-3-fg: #C2410C;
  --delta-up: #059669;
  --delta-down: #DC2626;
  --price-rmb: #059669;
  --vendor-bg: #FFFFFF;
  --url-bg: #F1F5F9;
  --url-border: #CBD5E1;

  width: 780px;
  padding: 24px;
  background: var(--canvas-bg);
  color: var(--text-primary);
  font-family: var(--font-body);
}
.panel {
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: var(--panel-radius);
  box-shadow: var(--panel-shadow);
  overflow: hidden;
}
.header {
  padding: 22px 26px 18px;
  background: var(--header-bg);
  border-bottom: 1px solid var(--header-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.title-wrap { min-width: 0; }
.eyebrow {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--eyebrow-color);
  margin-bottom: 4px;
}
.title {
  font-family: var(--font-display);
  font-size: 22px;
  font-weight: 700;
  color: var(--title-color);
  line-height: 1.25;
}
.subtitle {
  font-size: 12px;
  color: var(--subtitle-color);
  margin-top: 4px;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: var(--badge-radius);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid transparent;
}
.badge-sm {
  padding: 3px 9px;
  font-size: 11px;
  flex-shrink: 0;
}
.badge-blue { background: var(--badge-blue-bg); color: var(--badge-blue-fg); border-color: var(--badge-blue-bd); }
.badge-green { background: var(--badge-green-bg); color: var(--badge-green-fg); border-color: var(--badge-green-bd); }
.badge-yellow { background: var(--badge-yellow-bg); color: var(--badge-yellow-fg); border-color: var(--badge-yellow-bd); }
.badge-red { background: var(--badge-red-bg); color: var(--badge-red-fg); border-color: var(--badge-red-bd); }
.badge-gray { background: var(--badge-gray-bg); color: var(--badge-gray-fg); border-color: var(--badge-gray-bd); }

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  padding: 18px 26px;
  background: var(--kpi-strip-bg);
  border-bottom: 1px solid var(--divider);
}
.kpi-grid-3 { grid-template-columns: repeat(3, 1fr); }
.kpi {
  background: var(--kpi-bg);
  border: 1px solid var(--kpi-border);
  border-radius: var(--kpi-radius);
  padding: 12px 14px;
}
.kpi-primary {
  background: var(--kpi-primary-bg);
  border-color: var(--kpi-primary-border);
  color: var(--kpi-primary-text);
}
.kpi-label {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 6px;
}
.kpi-primary .kpi-label { color: var(--kpi-primary-sub); }
.kpi-val {
  font-family: var(--font-num);
  font-size: 21px;
  font-weight: 700;
  color: var(--text-primary);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.kpi-val-sm { font-size: 15px; }
.kpi-primary .kpi-val { color: var(--kpi-primary-text); }
.kpi-sub {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
}
.kpi-primary .kpi-sub { color: var(--kpi-primary-sub); }

.body { padding: 16px 24px 20px; }
.empty-state {
  padding: 28px 0;
  text-align: center;
  color: var(--text-secondary);
  font-size: 14px;
}
.status-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.status-tile {
  background: var(--tile-bg);
  border: 1px solid var(--tile-border);
  border-radius: var(--tile-radius);
  padding: 12px 14px;
}
.status-tile .row-top {
  margin-bottom: 8px;
}
.status-tile .model-name {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.status-tile .tile-metrics {
  font-family: var(--font-num);
  font-size: 11px;
  color: var(--text-secondary);
  margin-bottom: 8px;
  font-variant-numeric: tabular-nums;
}
.status-tile .bars {
  height: 18px;
  gap: 3px;
}

.row {
  padding: 13px 0;
  border-bottom: 1px solid var(--divider);
}
.row:last-child { border-bottom: none; }
.row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.model-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  word-break: break-all;
}
.metrics-inline {
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: var(--font-num);
  font-size: 12px;
  color: var(--text-secondary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.bars {
  display: grid;
  grid-template-columns: repeat(24, 1fr);
  gap: 4px;
  height: 20px;
  align-items: end;
}
.bar {
  height: 100%;
  border-radius: var(--bar-radius);
}
.bar-green { background: var(--bar-green); }
.bar-yellow { background: var(--bar-yellow); }
.bar-red { background: var(--bar-red); }
.bar-empty { background: var(--bar-empty); height: 40%; }

.sub-table {
  margin-top: 12px;
  border: 1px solid var(--tile-border);
  border-radius: var(--tile-radius);
  overflow: hidden;
}
.sub-table-flush { margin-top: 0; }
.sub-row {
  display: flex;
  justify-content: space-between;
  padding: 9px 14px;
  font-size: 12px;
  border-bottom: 1px solid var(--divider);
  background: var(--sub-row-bg);
  color: var(--text-primary);
}
.sub-row:last-child { border-bottom: none; }
.sub-row-head {
  font-weight: 700;
  background: var(--sub-head-bg);
  color: var(--sub-head-fg);
}
.sub-label { color: var(--text-secondary); }
.sub-value { font-weight: 700; color: var(--text-primary); }

.rank-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
}
.rank-col { min-width: 0; }
.rank-row {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr) 82px 104px;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--divider);
}
.rank-row:last-child { border-bottom: none; }
.rank-row .model-name {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rank-num {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 14px;
  background: var(--rank-bg);
  color: var(--rank-fg);
}
.rank-1 { background: var(--rank-1-bg); color: var(--rank-1-fg); }
.rank-2 { background: var(--rank-2-bg); color: var(--rank-2-fg); }
.rank-3 { background: var(--rank-3-bg); color: var(--rank-3-fg); }
.rank-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 3px;
  font-size: 11px;
  color: var(--text-secondary);
}
.rank-share {
  font-size: 11px;
  color: var(--text-secondary);
  text-align: right;
}
.delta-up { color: var(--delta-up); font-weight: 700; }
.delta-down { color: var(--delta-down); font-weight: 700; }
.delta-flat { color: var(--text-muted); }
.progress-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--progress-track);
  overflow: hidden;
  margin-bottom: 4px;
}
.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--progress-fill);
}
.tokens-col {
  text-align: right;
  font-family: var(--font-num);
  font-size: 13px;
  font-weight: 700;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}
.vendor-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 14px 26px;
  background: var(--kpi-strip-bg);
  border-top: 1px solid var(--divider);
}
.vendor-pill {
  padding: 4px 10px;
  border-radius: var(--kpi-radius);
  background: var(--vendor-bg);
  border: 1px solid var(--tile-border);
  font-size: 12px;
  color: var(--text-primary);
}

.price-list-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.price-tile {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.price-tile .row-top {
  gap: 8px;
  margin-bottom: 0;
}
.price-tile .model-name { font-size: 13.5px; }
.price-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.price-main {
  font-size: 15px;
  font-weight: 800;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}
.price-rmb {
  font-size: 12px;
  font-weight: 700;
  color: var(--price-rmb);
  font-variant-numeric: tabular-nums;
}
.price-meta {
  font-size: 11.5px;
  color: var(--text-secondary);
  line-height: 1.45;
}

.footer {
  padding: 12px 26px;
  border-top: 1px solid var(--divider);
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 11px;
  color: var(--text-muted);
  background: var(--footer-bg);
}

.shop-wrap {
  padding: 26px;
  display: flex;
  gap: 26px;
  align-items: center;
}
.qr-box {
  flex: 0 0 220px;
  background: #FFFFFF;
  border: 1px solid var(--tile-border);
  border-radius: 16px;
  padding: 14px;
  text-align: center;
}
.qr-box img {
  width: 192px;
  height: 192px;
  display: block;
  margin: 0 auto;
}
.qr-tip {
  margin-top: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
}
.shop-info { flex: 1; min-width: 0; }
.shop-url-label {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-secondary);
}
.url-pill {
  margin: 12px 0 14px;
  padding: 10px 14px;
  background: var(--url-bg);
  border: 1px dashed var(--url-border);
  border-radius: var(--kpi-radius);
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--text-primary);
  word-break: break-all;
}
.notice-list {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.7;
  white-space: pre-wrap;
}
${THEME_OVERRIDES_CSS}
`

function wrapHtml(innerHtml, cardWidth = 780, theme = resolveCardTheme()) {
  const accentCss = buildAccentOverrideCss(theme)
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>${BASE_CSS}
${accentCss}
#card { width: ${cardWidth}px; }
</style>
</head>
<body>
<div id="card" data-theme="${escapeHtml(theme.id)}">${innerHtml}</div>
</body>
</html>`
}

function buildStatusBarsHtml(slots = []) {
  const padded = []
  const count = 24
  const padLen = Math.max(0, count - slots.length)
  for (let i = 0; i < padLen; i++) {
    padded.push({ has_traffic: false, success_rate: null })
  }
  for (const s of slots.slice(-count)) {
    padded.push(s)
  }
  return padded
    .map((s) => {
      const level = getStatusLevel(s.success_rate, s.has_traffic !== false)
      return `<div class="bar bar-${level}"></div>`
    })
    .join('')
}

function buildModelStatusHtml(data, themeOpts = {}) {
  const { siteName, windowLabel, summary, models = [], totalModelsCount = 0, detail, generatedAt } = data
  const theme = resolveCardTheme(themeOpts, siteName)
  const overallRate = summary ? formatPercent(summary.success_rate) : '-'
  const overallLevel = summary ? getStatusLevel(summary.success_rate, true) : 'empty'
  const useTwoCol = models.length >= 4
  const cardWidth = useTwoCol ? 1120 : 820

  const renderTileOrRow = (m) => {
    const level = getStatusLevel(m.success_rate, m.has_traffic !== false)
    const badge = getStatusBadge(level)
    const badgeCls = level === 'green' ? 'badge-green' : level === 'yellow' ? 'badge-yellow' : level === 'red' ? 'badge-red' : 'badge-gray'
    const metricsParts = [`成功率 ${formatPercent(m.success_rate)}`]
    if (m.avg_latency_ms > 0) metricsParts.push(`耗时 ${formatMs(m.avg_latency_ms)}`)
    if (m.avg_ttft_ms > 0) metricsParts.push(`首字 ${formatMs(m.avg_ttft_ms)}`)
    if (m.avg_tps > 0) metricsParts.push(formatTps(m.avg_tps))
    if (m.total_requests > 0) metricsParts.push(`${m.total_requests} 次`)

    if (useTwoCol) {
      return `<div class="status-tile">
        <div class="row-top">
          <span class="model-name">${escapeHtml(m.model_name)}</span>
          <span class="badge badge-sm ${badgeCls}">${badge.label}</span>
        </div>
        <div class="tile-metrics">${escapeHtml(metricsParts.join(' · '))}</div>
        <div class="bars">${buildStatusBarsHtml(m.slots)}</div>
      </div>`
    }

    return `<div class="row">
      <div class="row-top">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span class="badge ${badgeCls}">${badge.label}</span>
          <span class="model-name">${escapeHtml(m.model_name)}</span>
        </div>
        <div class="metrics-inline">${escapeHtml(metricsParts.join(' · '))}</div>
      </div>
      <div class="bars">${buildStatusBarsHtml(m.slots)}</div>
    </div>`
  }

  const rowsHtml = models.length === 0
    ? `<div class="empty-state">当前时间窗口内暂无匹配的模型调用数据</div>`
    : (useTwoCol
        ? `<div class="status-grid-2">${models.map(renderTileOrRow).join('')}</div>`
        : models.map(renderTileOrRow).join(''))

  const groupsHtml = detail?.groups?.length
    ? `<div class="sub-table">
        <div class="sub-row sub-row-head">
          <span>分组性能拆分</span>
          <span>成功率 · 首字 · 耗时 · 速度</span>
        </div>
        ${detail.groups.slice(0, 6).map((g) => `<div class="sub-row">
          <span>${escapeHtml(g.group)}</span>
          <span class="metrics-inline">${escapeHtml(formatPercent(g.success_rate))} · ${escapeHtml(formatMs(g.avg_ttft_ms))} · ${escapeHtml(formatMs(g.avg_latency_ms))} · ${escapeHtml(formatTps(g.avg_tps))}</span>
        </div>`).join('')}
      </div>`
    : ''

  const footerLeft = theme.footerNote || theme.copy.statusFooter

  return wrapHtml(`
    <div class="panel">
      ${buildThemeChromeTop(theme, { siteName, cardCode: 'STATUS' })}
      <div class="header">
        <div class="title-wrap">
          <div class="eyebrow">${escapeHtml(siteName)}</div>
          <div class="title">${escapeHtml(theme.copy.statusTitle)}</div>
          <div class="subtitle">${escapeHtml(theme.copy.statusSub)}</div>
        </div>
        <span class="badge ${overallLevel === 'green' ? 'badge-green' : overallLevel === 'yellow' ? 'badge-yellow' : overallLevel === 'red' ? 'badge-red' : 'badge-blue'}">窗口 ${escapeHtml(windowLabel)}</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">全站成功率</div>
          <div class="kpi-val">${escapeHtml(overallRate)}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">平均延迟</div>
          <div class="kpi-val">${escapeHtml(summary ? formatMs(summary.avg_latency_ms) : '-')}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">平均生成速度</div>
          <div class="kpi-val">${escapeHtml(summary ? formatTps(summary.avg_tps) : '-')}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">展示 / 总模型</div>
          <div class="kpi-val">${models.length} / ${totalModelsCount || models.length}</div>
        </div>
      </div>
      <div class="body">
        ${rowsHtml}
        ${groupsHtml}
      </div>
      <div class="footer">
        <span>${escapeHtml(footerLeft)}</span>
        <span>${escapeHtml(theme.copy.timePrefix)}${escapeHtml(formatShanghaiTime(generatedAt))}</span>
      </div>
      ${buildThemeChromeBottom(theme)}
    </div>
  `, cardWidth, theme)
}

function buildRankingsHtml(data, themeOpts = {}) {
  const { siteName, periodLabel, models = [], vendors = [], generatedAt } = data
  const theme = resolveCardTheme(themeOpts, siteName)
  const topModels = models.slice(0, 10)
  const maxShare = Math.max(...topModels.map((m) => Number(m.share || 0)), 0.01)
  const useTwoCol = topModels.length > 5
  const cardWidth = useTwoCol ? 1120 : 800

  const renderRankRow = (m) => {
    const rankCls = m.rank === 1 ? 'rank-1' : m.rank === 2 ? 'rank-2' : m.rank === 3 ? 'rank-3' : ''
    let deltaHtml = '<span class="delta-flat">-</span>'
    if (m.previous_rank) {
      const diff = m.previous_rank - m.rank
      if (diff > 0) deltaHtml = `<span class="delta-up">↑${diff}</span>`
      else if (diff < 0) deltaHtml = `<span class="delta-down">↓${Math.abs(diff)}</span>`
    } else {
      deltaHtml = '<span class="delta-up">NEW</span>'
    }
    const growth = Number(m.growth_pct)
    const growthText = Number.isFinite(growth)
      ? (growth >= 0 ? `+${growth.toFixed(1)}%` : `${growth.toFixed(1)}%`)
      : ''
    const fillPct = Math.max(4, Math.min(100, (Number(m.share || 0) / maxShare) * 100))

    return `<div class="rank-row">
      <div class="rank-num ${rankCls}">${m.rank}</div>
      <div style="min-width:0;">
        <div class="model-name">${escapeHtml(m.model_name)}</div>
        <div class="rank-meta">
          <span>${escapeHtml(m.vendor || 'Unknown')}</span>
          <span>·</span>
          ${deltaHtml}
          ${growthText ? `<span>· ${escapeHtml(growthText)}</span>` : ''}
        </div>
      </div>
      <div class="tokens-col">${escapeHtml(formatTokens(m.total_tokens))}</div>
      <div>
        <div class="progress-track"><div class="progress-fill" style="width:${fillPct.toFixed(1)}%;"></div></div>
        <div class="rank-share">占比 ${escapeHtml(formatPercent(m.share, true))}</div>
      </div>
    </div>`
  }

  let rowsHtml
  if (topModels.length === 0) {
    rowsHtml = `<div class="empty-state">当前周期暂无排行榜数据</div>`
  } else if (useTwoCol) {
    const mid = Math.ceil(topModels.length / 2)
    const leftCol = topModels.slice(0, mid).map(renderRankRow).join('')
    const rightCol = topModels.slice(mid).map(renderRankRow).join('')
    rowsHtml = `<div class="rank-grid-2"><div class="rank-col">${leftCol}</div><div class="rank-col">${rightCol}</div></div>`
  } else {
    rowsHtml = topModels.map(renderRankRow).join('')
  }

  const vendorsHtml = vendors.length
    ? `<div class="vendor-strip">
        ${vendors.slice(0, 6).map((v) => `<span class="vendor-pill"><strong>${escapeHtml(v.vendor)}</strong> · ${escapeHtml(formatPercent(v.share, true))} (${escapeHtml(formatTokens(v.total_tokens))})</span>`).join('')}
      </div>`
    : ''

  const footerLeft = theme.footerNote || theme.copy.rankingsFooter

  return wrapHtml(`
    <div class="panel">
      ${buildThemeChromeTop(theme, { siteName, cardCode: 'RANK' })}
      <div class="header">
        <div class="title-wrap">
          <div class="eyebrow">${escapeHtml(siteName)}</div>
          <div class="title">${escapeHtml(theme.copy.rankingsTitle(topModels.length))}</div>
          <div class="subtitle">${escapeHtml(theme.copy.rankingsSub)}</div>
        </div>
        <span class="badge badge-blue">${escapeHtml(periodLabel)}榜单</span>
      </div>
      <div class="body">${rowsHtml}</div>
      ${vendorsHtml}
      <div class="footer">
        <span>${escapeHtml(footerLeft)}</span>
        <span>${escapeHtml(theme.copy.timePrefix)}${escapeHtml(formatShanghaiTime(generatedAt))}</span>
      </div>
      ${buildThemeChromeBottom(theme)}
    </div>
  `, cardWidth, theme)
}

function buildBalanceHtml(data, themeOpts = {}) {
  const { user, statusMeta = {}, todayUsage, weekUsage, subscriptions = [] } = data
  const siteName = statusMeta.system_name || 'New API'
  const theme = resolveCardTheme(themeOpts, siteName)
  const statusOk = Number(user.status) === 1

  const subsHtml = subscriptions.length
    ? `<div class="sub-table">
        <div class="sub-row sub-row-head">
          <span>当前生效订阅</span>
          <span>到期时间</span>
        </div>
        ${subscriptions.slice(0, 4).map((s) => `<div class="sub-row">
          <span>${escapeHtml(s.plan_title || s.plan?.title || `套餐 #${s.plan_id || s.id}`)}</span>
          <span>${escapeHtml(formatShanghaiDate(s.end_time))}</span>
        </div>`).join('')}
      </div>`
    : ''

  const footerLeft = theme.footerNote || theme.copy.balanceFooter

  return wrapHtml(`
    <div class="panel">
      ${buildThemeChromeTop(theme, { siteName, cardCode: 'QUOTA' })}
      <div class="header">
        <div class="title-wrap">
          <div class="eyebrow">${escapeHtml(siteName)}${escapeHtml(theme.copy.balanceEyebrowSuffix)}</div>
          <div class="title">${escapeHtml(user.display_name || user.username)}</div>
          <div class="subtitle">用户名：${escapeHtml(user.username)} · ID：#${escapeHtml(user.id)} · 分组：${escapeHtml(user.group || 'default')}</div>
        </div>
        <span class="badge ${statusOk ? 'badge-green' : 'badge-red'}">${statusOk ? '账号正常' : '已禁用'}</span>
      </div>
      <div class="kpi-grid kpi-grid-3">
        <div class="kpi kpi-primary">
          <div class="kpi-label">当前剩余额度</div>
          <div class="kpi-val">${escapeHtml(formatQuota(user.quota, statusMeta))}</div>
          <div class="kpi-sub">展示货币：${escapeHtml(statusMeta.quota_display_type || 'USD')}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">历史累计已用</div>
          <div class="kpi-val">${escapeHtml(formatQuota(user.used_quota, statusMeta))}</div>
          <div class="kpi-sub">累计请求 ${escapeHtml(Number(user.request_count || 0).toLocaleString('en-US'))} 次</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">今日消费</div>
          <div class="kpi-val">${escapeHtml(todayUsage ? formatQuota(todayUsage.quota, statusMeta) : '-')}</div>
          <div class="kpi-sub">${todayUsage ? `RPM ${todayUsage.rpm} · TPM ${formatTokens(todayUsage.tpm)}` : '暂无统计'}</div>
        </div>
      </div>
      <div class="body">
        <div class="sub-table sub-table-flush">
          <div class="sub-row">
            <span class="sub-label">近 7 日消费额度</span>
            <span class="sub-value">${escapeHtml(weekUsage ? formatQuota(weekUsage.quota, statusMeta) : '-')}</span>
          </div>
          <div class="sub-row">
            <span class="sub-label">当前分组</span>
            <span class="sub-value">${escapeHtml(user.group || 'default')}</span>
          </div>
        </div>
        ${subsHtml}
      </div>
      <div class="footer">
        <span>${escapeHtml(footerLeft)}</span>
        <span>${escapeHtml(theme.copy.queryTimePrefix)}${escapeHtml(formatShanghaiTime(Date.now()))}</span>
      </div>
      ${buildThemeChromeBottom(theme)}
    </div>
  `, 720, theme)
}

async function generateShopQrDataUrl(shopUrl) {
  return QRCode.toDataURL(String(shopUrl).trim(), {
    width: 384,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#0F172A', light: '#FFFFFF' },
  })
}

async function buildShopHtml({ siteName = 'New API', shopName = '自助充值铺子', shopUrl, shopNotice = '' }, themeOpts = {}) {
  const theme = resolveCardTheme(themeOpts, siteName)
  const qrDataUrl = await generateShopQrDataUrl(shopUrl)
  const footerLeft = theme.footerNote || theme.copy.shopFooter

  return wrapHtml(`
    <div class="panel">
      ${buildThemeChromeTop(theme, { siteName, cardCode: 'SHOP' })}
      <div class="header">
        <div class="title-wrap">
          <div class="eyebrow">${escapeHtml(siteName)}</div>
          <div class="title">${escapeHtml(shopName)}</div>
          <div class="subtitle">${escapeHtml(theme.copy.shopSub)}</div>
        </div>
        <span class="badge badge-green">自助充值</span>
      </div>
      <div class="shop-wrap">
        <div class="qr-box">
          <img src="${qrDataUrl}" alt="充值二维码" />
          <div class="qr-tip">${escapeHtml(theme.copy.shopTip)}</div>
        </div>
        <div class="shop-info">
          <div class="shop-url-label">铺子地址</div>
          <div class="url-pill">${escapeHtml(shopUrl)}</div>
          <div class="notice-list">${escapeHtml(shopNotice || '1. 购买卡密后前往站点「钱包 / 充值」兑换。\n2. 兑换成功后可发送「余额」核对最新额度。')}</div>
        </div>
      </div>
      <div class="footer">
        <span>${escapeHtml(footerLeft)}</span>
        <span>${escapeHtml(formatShanghaiTime(Date.now()))}</span>
      </div>
      ${buildThemeChromeBottom(theme)}
    </div>
  `, 700, theme)
}

function buildPricingHtml(data, themeOpts = {}) {
  const {
    siteName = 'New API',
    query = '',
    modeFilter = '',
    totalPublic = 0,
    totalMatched = 0,
    perRequestCount = 0,
    perTokenCount = 0,
    truncated = false,
    models = [],
    recharge = {},
    generatedAt,
  } = data

  const theme = resolveCardTheme(themeOpts, siteName)
  const useTwoCol = models.length >= 6
  const cardWidth = useTwoCol ? 1120 : 820
  const filterLabel = query
    ? `筛选：${query}`
    : (modeFilter === 'per_request' ? '筛选：按次' : modeFilter === 'per_token' ? '筛选：按量' : '公开模型定价')
  const exchangeText = recharge.showRmb && recharge.creditsPerRmb > 0
    ? `1 RMB = ${recharge.creditsPerRmb} 额度`
    : (recharge.quotaDisplayType || 'USD')

  const renderItem = (m) => {
    const isReq = m.kind === 'per_request'
    const isTok = m.kind === 'per_token'
    const tagCls = isReq ? 'badge-green' : isTok ? 'badge-blue' : 'badge-gray'
    const tagText = isReq ? '按次' : isTok ? '按量' : '动态'
    const metaBadges = []
    if (m.vendor) metaBadges.push(m.vendor)
    if (m.extraText) metaBadges.push(m.extraText)

    return `<div class="status-tile price-tile">
      <div class="row-top">
        <span class="model-name">${escapeHtml(m.model_name)}</span>
        <span class="badge badge-sm ${tagCls}">${tagText}</span>
      </div>
      <div class="price-row">
        <span class="price-main">${escapeHtml(m.primaryText)}</span>
        ${m.rmbText ? `<span class="price-rmb">${escapeHtml(m.rmbText)}</span>` : ''}
      </div>
      ${metaBadges.length ? `<div class="price-meta">${escapeHtml(metaBadges.join(' · '))}</div>` : ''}
    </div>`
  }

  const bodyHtml = models.length === 0
    ? `<div class="empty-state">未找到匹配的模型定价，试试发送「价格 claude」「价格 gpt」或「价格 按次」</div>`
    : (useTwoCol
        ? `<div class="status-grid-2">${models.map(renderItem).join('')}</div>`
        : `<div class="price-list-col">${models.map(renderItem).join('')}</div>`)

  const footerLeft = theme.footerNote || (truncated
    ? `共匹配 ${totalMatched} 个模型（展示前 ${models.length} 个），可加关键词筛选：价格 opus / 价格 按次`
    : theme.copy.pricingFooter)

  return wrapHtml(`
    <div class="panel">
      ${buildThemeChromeTop(theme, { siteName, cardCode: 'PRICING' })}
      <div class="header">
        <div class="title-wrap">
          <div class="eyebrow">${escapeHtml(siteName)}</div>
          <div class="title">${escapeHtml(theme.copy.pricingTitle)}</div>
          <div class="subtitle">${escapeHtml(recharge.showRmb && recharge.creditsPerRmb > 0 ? `换算参考：1 RMB = ${recharge.creditsPerRmb} 额度（按量单位均为每 1M tokens）` : '按量单价单位均为每 1M tokens；按次为单次调用价')}</div>
        </div>
        <span class="badge badge-blue">${escapeHtml(filterLabel)}</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">匹配 / 公开模型</div>
          <div class="kpi-val">${totalMatched} / ${totalPublic || totalMatched}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">按次计费</div>
          <div class="kpi-val">${perRequestCount}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">按量计费</div>
          <div class="kpi-val">${perTokenCount}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">额度换算</div>
          <div class="kpi-val kpi-val-sm">${escapeHtml(exchangeText)}</div>
        </div>
      </div>
      <div class="body">
        ${bodyHtml}
      </div>
      <div class="footer">
        <span>${escapeHtml(footerLeft)}</span>
        <span>${escapeHtml(theme.copy.timePrefix)}${escapeHtml(formatShanghaiTime(generatedAt))}</span>
      </div>
      ${buildThemeChromeBottom(theme)}
    </div>
  `, cardWidth, theme)
}

async function renderHtmlToPngBuffer(ctx, html, width = 1200) {
  if (!ctx?.puppeteer?.page) {
    return null
  }
  const page = await ctx.puppeteer.page()
  try {
    // Parse exact #card width from generated HTML so viewport never clips or squeezes
    const widthMatch = /#card\s*\{\s*width:\s*(\d+)px/.exec(html)
    const targetWidth = widthMatch ? Number(widthMatch[1]) : width
    await page.setViewport({ width: targetWidth, height: 800, deviceScaleFactor: 2 })
    await page.setContent(html, { waitUntil: 'load' })
    const el = await page.$('#card')
    const target = el || (await page.$('body'))
    return await target.screenshot({ type: 'png' })
  } finally {
    await page.close().catch(() => {})
  }
}

module.exports = {
  buildModelStatusHtml,
  buildRankingsHtml,
  buildBalanceHtml,
  buildShopHtml,
  buildPricingHtml,
  generateShopQrDataUrl,
  renderHtmlToPngBuffer,
  resolveCardTheme,
}
