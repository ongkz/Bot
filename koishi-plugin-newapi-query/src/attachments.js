'use strict'

const UTIF = require('utif')
const { PNG } = require('pngjs')

const DEFAULT_MAX_IMAGES = 4
const DEFAULT_MAX_ATTACHMENT_MB = 10
const MAX_TIFF_PIXELS = 25_000_000

const UNIVERSAL_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
])

const GEMINI_EXTRA_IMAGE_MIMES = new Set([
  'image/avif',
  'image/heic',
  'image/heif',
])

const VALID_BMP_DIB_SIZES = new Set([12, 40, 52, 56, 108, 124])

function normalizeMime(raw) {
  let m = String(raw || '').split(';')[0].trim().toLowerCase()
  if (m === 'image/jpg') m = 'image/jpeg'
  return m
}

function looksLikeSvg(buffer, declaredMime = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false
  const mime = normalizeMime(declaredMime)
  const head = buffer.subarray(0, Math.min(buffer.length, 2048)).toString('utf8').replace(/^\uFEFF/, '').trimStart()
  if (/<svg[\s>]/i.test(head)) {
    if (mime === 'image/svg+xml' || head.startsWith('<svg') || head.startsWith('<?xml')) {
      return true
    }
  }
  return false
}

function detectIsoBmffImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[4] !== 0x66 || buffer[5] !== 0x74 || buffer[6] !== 0x79 || buffer[7] !== 0x70) {
    return null
  }
  const boxEnd = Math.min(buffer.length, Math.max(16, buffer.readUInt32BE(0) || 32))
  const brands = []
  brands.push(buffer.subarray(8, 12).toString('ascii').toLowerCase())
  for (let off = 16; off + 4 <= boxEnd; off += 4) {
    brands.push(buffer.subarray(off, off + 4).toString('ascii').toLowerCase())
  }
  if (brands.some((b) => b === 'avif' || b === 'avis')) {
    return { kind: 'image_avif', mimeType: 'image/avif' }
  }
  if (brands.some((b) => ['heic', 'heix', 'hevc', 'hevx', 'heif', 'mif1', 'msf1'].includes(b))) {
    return { kind: 'image_heif', mimeType: 'image/heic' }
  }
  return null
}

function detectBufferFormat(buffer, { declaredMime = '' } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { kind: 'empty', mimeType: 'application/octet-stream' }
  }

  // 1. Universal 4 image formats
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'image', mimeType: 'image/jpeg' }
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { kind: 'image', mimeType: 'image/png' }
  }
  if (buffer.length >= 4 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return { kind: 'image', mimeType: 'image/gif' }
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return { kind: 'image', mimeType: 'image/webp' }
  }

  // 2. TIFF (little-endian II*\0 or big-endian MM\0*)
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    return { kind: 'image_tiff', mimeType: 'image/tiff' }
  }

  // 3. BMP (with DIB header size sanity check)
  if (buffer.length >= 26 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    const dibHeaderSize = buffer.readUInt32LE(14)
    if (VALID_BMP_DIB_SIZES.has(dibHeaderSize)) {
      return { kind: 'image_convertible', mimeType: 'image/bmp' }
    }
  }

  // 4. ICO
  if (buffer.length >= 22 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    const count = buffer.readUInt16LE(4)
    if (count >= 1 && count <= 64) {
      return { kind: 'image_convertible', mimeType: 'image/x-icon' }
    }
  }

  // 5. ISO BMFF: AVIF / HEIC / HEIF
  const isoImg = detectIsoBmffImage(buffer)
  if (isoImg) return isoImg

  // 6. SVG
  if (looksLikeSvg(buffer, declaredMime)) {
    return { kind: 'image_svg', mimeType: 'image/svg+xml' }
  }

  return { kind: 'unsupported', mimeType: normalizeMime(declaredMime) || 'application/octet-stream' }
}

function sniffImageMimeType(buffer, declaredMime = '') {
  const fmt = detectBufferFormat(buffer, { declaredMime })
  if (fmt.mimeType && fmt.mimeType.startsWith('image/')) {
    return fmt.mimeType
  }
  const norm = normalizeMime(declaredMime)
  if (norm.startsWith('image/')) return norm
  return 'image/jpeg'
}

function parseDataUrlBuffer(dataUrl, maxBytes = DEFAULT_MAX_ATTACHMENT_MB * 1024 * 1024) {
  const match = /^data:([^;,]*)(?:;[^,]*)*;base64,([\s\S]+)$/i.exec(String(dataUrl || '').trim())
  if (!match) return null
  const declaredMime = match[1] || ''
  const rawBase64 = match[2].replace(/\s+/g, '')
  if (!rawBase64) return null
  const approxBytes = Math.floor((rawBase64.length * 3) / 4)
  if (approxBytes > maxBytes + 4) {
    return { error: 'too_large', maxBytes }
  }
  const buffer = Buffer.from(rawBase64, 'base64')
  if (!buffer.length) return null
  if (buffer.length > maxBytes) {
    return { error: 'too_large', maxBytes }
  }
  return { buffer, declaredMime }
}

function parseDataUrlImage(dataUrl, maxBytes = DEFAULT_MAX_ATTACHMENT_MB * 1024 * 1024) {
  const parsed = parseDataUrlBuffer(dataUrl, maxBytes)
  if (!parsed || parsed.error || !parsed.buffer) return null
  return {
    mimeType: sniffImageMimeType(parsed.buffer, parsed.declaredMime),
    base64: parsed.buffer.toString('base64'),
    byteLength: parsed.buffer.length,
  }
}

function convertTiffBufferToPng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
  const ifds = UTIF.decode(buffer)
  if (!Array.isArray(ifds) || ifds.length === 0) return null
  const page = ifds[0]
  const rawW = Number(page?.t256?.[0] || page?.width || 0)
  const rawH = Number(page?.t257?.[0] || page?.height || 0)
  if (rawW > 0 && rawH > 0 && rawW * rawH > MAX_TIFF_PIXELS) {
    throw new Error('TIFF 图片像素尺寸过大')
  }
  UTIF.decodeImage(buffer, page)
  const width = Number(page.width || rawW)
  const height = Number(page.height || rawH)
  if (!width || !height || width * height > MAX_TIFF_PIXELS) {
    throw new Error('TIFF 图片尺寸无效或过大')
  }
  const rgba = UTIF.toRGBA8(page)
  const png = new PNG({ width, height })
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const pngBuf = PNG.sync.write(png)
  return {
    mimeType: 'image/png',
    base64: pngBuf.toString('base64'),
    byteLength: pngBuf.length,
    convertedFrom: 'image/tiff',
  }
}

async function convertImageBufferWithPuppeteer(ctx, buffer, mimeType) {
  if (!ctx?.puppeteer?.page || !Buffer.isBuffer(buffer) || !buffer.length) {
    return null
  }
  const page = await ctx.puppeteer.page()
  try {
    const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`
    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8" /><style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { background: #FFFFFF; display: inline-block; }
      img { display: block; max-width: 2048px; max-height: 2048px; }
    </style></head><body><img id="target" src="${dataUrl}" /></body></html>`
    await page.setViewport({ width: 1280, height: 1280, deviceScaleFactor: 1 })
    await page.setContent(html, { waitUntil: 'load' })
    const ok = await page.evaluate(() => {
      const el = document.getElementById('target')
      return Boolean(el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0)
    })
    if (!ok) return null
    const el = await page.$('#target')
    if (!el) return null
    const pngBuf = await el.screenshot({ type: 'png' })
    const out = Buffer.isBuffer(pngBuf) ? pngBuf : Buffer.from(pngBuf)
    if (!out.length) return null
    return {
      mimeType: 'image/png',
      base64: out.toString('base64'),
      byteLength: out.length,
      convertedFrom: mimeType,
    }
  } catch {
    return null
  } finally {
    await page.close().catch(() => {})
  }
}

function normalizeMediaUrl(rawSource) {
  const src = String(rawSource || '').trim()
  if (!src) return null
  if (/^(?:data:|https?:\/\/)/i.test(src)) return src
  if (src.startsWith('//') && src.length > 2) {
    return `https:${src}`
  }
  // QQ official bot image attachments occasionally omit the https:// scheme
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}(?::\d{1,5})?\/\S+/i.test(src)) {
    return `https://${src}`
  }
  return null
}

function resolveDirectMediaSource(rawSource) {
  return normalizeMediaUrl(rawSource)
}

async function downloadBinarySource(source, { fetchImpl = globalThis.fetch, httpFileImpl = null, timeoutMs = 15000, maxBytes = DEFAULT_MAX_ATTACHMENT_MB * 1024 * 1024 } = {}) {
  if (!source) return null
  if (typeof source === 'object' && Buffer.isBuffer(source.buffer)) {
    if (source.buffer.length > maxBytes) return { error: 'too_large', maxBytes }
    return { buffer: source.buffer, declaredMime: source.mimeType || '' }
  }
  if (typeof source === 'object' && typeof source.base64 === 'string' && source.base64.trim()) {
    const clean = source.base64.replace(/\s+/g, '')
    const buffer = Buffer.from(clean, 'base64')
    if (!buffer.length) return null
    if (buffer.length > maxBytes) return { error: 'too_large', maxBytes }
    return { buffer, declaredMime: source.mimeType || source.mediaType || '' }
  }

  const raw = String(source).trim()
  if (!raw) return null
  if (/^data:/i.test(raw)) {
    return parseDataUrlBuffer(raw, maxBytes)
  }
  if (!/^https?:\/\//i.test(raw)) {
    return null
  }

  if (typeof httpFileImpl === 'function') {
    try {
      const fileRes = await httpFileImpl(raw)
      if (fileRes?.data) {
        const buffer = Buffer.isBuffer(fileRes.data)
          ? fileRes.data
          : Buffer.from(fileRes.data instanceof ArrayBuffer ? new Uint8Array(fileRes.data) : fileRes.data)
        if (!buffer.length) return null
        if (buffer.length > maxBytes) return { error: 'too_large', maxBytes }
        return { buffer, declaredMime: fileRes.mime || fileRes.type || '' }
      }
    } catch {
      // fall back to fetchImpl
    }
  }

  if (typeof fetchImpl !== 'function') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(Math.max(3000, timeoutMs), 20000))
  try {
    const resp = await fetchImpl(raw, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    })
    if (!resp.ok) return null
    const contentLen = Number(resp.headers?.get?.('content-length') || 0)
    if (contentLen > maxBytes) return { error: 'too_large', maxBytes }
    const arrayBuf = await resp.arrayBuffer()
    const buffer = Buffer.from(arrayBuf)
    if (!buffer.length) return null
    if (buffer.length > maxBytes) return { error: 'too_large', maxBytes }
    return { buffer, declaredMime: resp.headers?.get?.('content-type') || '' }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function normalizeImageBufferForProtocol(buffer, { declaredMime = '', protocol = 'openai_chat', ctx = null, puppeteerConvertImpl = null } = {}) {
  const fmt = detectBufferFormat(buffer, { declaredMime })
  const proto = String(protocol || 'openai_chat').toLowerCase()
  const convertWithBrowser = puppeteerConvertImpl || ((buf, mime) => convertImageBufferWithPuppeteer(ctx, buf, mime))

  // 1. Universal 4 image formats
  if (fmt.kind === 'image' && UNIVERSAL_IMAGE_MIMES.has(fmt.mimeType)) {
    return {
      kind: 'image',
      image: {
        mimeType: fmt.mimeType,
        base64: buffer.toString('base64'),
        byteLength: buffer.length,
      },
    }
  }

  // 2. TIFF -> PNG via pure-JS utif + pngjs
  if (fmt.kind === 'image_tiff') {
    try {
      const converted = convertTiffBufferToPng(buffer)
      if (converted) return { kind: 'image', image: converted }
    } catch {
      // fall through
    }
    return { kind: 'unsupported', reason: 'TIFF 图片解码失败，请转为 PNG/JPG 后重试' }
  }

  // 3. AVIF: native on Gemini; otherwise Puppeteer -> PNG
  if (fmt.kind === 'image_avif') {
    if (proto === 'gemini') {
      return {
        kind: 'image',
        image: {
          mimeType: 'image/avif',
          base64: buffer.toString('base64'),
          byteLength: buffer.length,
        },
      }
    }
    const converted = await convertWithBrowser(buffer, 'image/avif')
    if (converted) return { kind: 'image', image: converted }
    return { kind: 'unsupported', reason: 'AVIF 图片暂无法转换，请转为 PNG/JPG 或切换 Gemini 协议' }
  }

  // 4. HEIC / HEIF: native on Gemini
  if (fmt.kind === 'image_heif') {
    if (proto === 'gemini') {
      return {
        kind: 'image',
        image: {
          mimeType: 'image/heic',
          base64: buffer.toString('base64'),
          byteLength: buffer.length,
        },
      }
    }
    return { kind: 'unsupported', reason: 'HEIC/HEIF 图片仅 Gemini 协议原生支持，其他协议请先转为 JPG/PNG 发送' }
  }

  // 5. BMP / ICO / SVG -> Puppeteer -> PNG
  if (fmt.kind === 'image_convertible' || fmt.kind === 'image_svg') {
    const converted = await convertWithBrowser(buffer, fmt.mimeType)
    if (converted) return { kind: 'image', image: converted }
    return { kind: 'unsupported', reason: `${fmt.mimeType} 图片需要 Puppeteer 转换，当前转换不可用，请转为 PNG/JPG 后重试` }
  }

  return { kind: 'unsupported', reason: '暂不支持该图片格式，请转为 PNG/JPG 后重试' }
}

async function processImageAttachments({
  imageSources = [],
  protocol = 'openai_chat',
  ctx = null,
  fetchImpl = globalThis.fetch,
  httpFileImpl = null,
  puppeteerConvertImpl = null,
  maxImages = DEFAULT_MAX_IMAGES,
  maxAttachmentBytes = DEFAULT_MAX_ATTACHMENT_MB * 1024 * 1024,
  timeoutMs = 15000,
} = {}) {
  const images = []
  const notes = []
  const sizeMbLabel = Math.max(1, Math.round(maxAttachmentBytes / (1024 * 1024)))

  for (const rawSrc of Array.isArray(imageSources) ? imageSources : []) {
    if (images.length >= maxImages) break
    let resolvedSrc = rawSrc
    if (typeof rawSrc === 'string') {
      resolvedSrc = resolveDirectMediaSource(rawSrc)
      if (!resolvedSrc) {
        notes.push('部分图片地址解析失败')
        continue
      }
    }
    const dl = await downloadBinarySource(resolvedSrc, {
      fetchImpl,
      httpFileImpl,
      timeoutMs,
      maxBytes: maxAttachmentBytes,
    })
    if (!dl) {
      notes.push('部分图片下载失败')
      continue
    }
    if (dl.error === 'too_large') {
      notes.push(`有图片超过单图大小上限（${sizeMbLabel}MB），已跳过`)
      continue
    }

    const handled = await normalizeImageBufferForProtocol(dl.buffer, {
      declaredMime: dl.declaredMime,
      protocol,
      ctx,
      puppeteerConvertImpl,
    })
    if (handled.kind === 'image' && handled.image) {
      images.push(handled.image)
    } else if (handled.kind === 'unsupported') {
      notes.push(handled.reason || '有图片格式暂不支持')
    }
  }

  return { images, notes }
}

module.exports = {
  DEFAULT_MAX_IMAGES,
  DEFAULT_MAX_ATTACHMENT_MB,
  UNIVERSAL_IMAGE_MIMES,
  GEMINI_EXTRA_IMAGE_MIMES,
  normalizeMime,
  detectBufferFormat,
  sniffImageMimeType,
  parseDataUrlBuffer,
  parseDataUrlImage,
  convertTiffBufferToPng,
  convertImageBufferWithPuppeteer,
  normalizeMediaUrl,
  resolveDirectMediaSource,
  downloadBinarySource,
  normalizeImageBufferForProtocol,
  processImageAttachments,
}
