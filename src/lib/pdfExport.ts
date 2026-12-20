import { PDFDocument } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { El, Project } from '../types'
import { resolvePageElements } from './logic'
import { RENDERER_TEXT, dataUrlToBytes, rgbToCmyk, type FontMetricsLike } from './pdf'
import {
  buildHomePdf,
  buildPressPdf,
  buildViewingPdf,
  fontKeyFor,
  type ColorMode,
  type FontAsset,
  type ImageAsset,
  type RenderAssets,
} from './pdfRender'

/**
 * Phase 4 (v0.6.0) browser glue for PDF export: fetches the static TTF of
 * each web font from Google Fonts (fonts.gstatic.com), subsets it to the
 * characters actually used (subset-font / harfbuzz), embeds images, and
 * runs one of the pdfRender builders.
 *
 * Font files are the per-weight static instances Google serves to legacy
 * user agents; the versioned gstatic URLs below are those files. If a
 * family cannot be fetched, Noto Sans JP is substituted and the fact is
 * reported back to the dialog.
 */
const FONT_URLS: Record<string, { 400: string; 700: string }> = {
  'noto-sans': {
    400: 'https://fonts.gstatic.com/s/notosansjp/v57/-F6jfjtqLzI2JPCgQBnw7HFyzSD-AsregP8VFBEj75s.ttf',
    700: 'https://fonts.gstatic.com/s/notosansjp/v57/-F6jfjtqLzI2JPCgQBnw7HFPYk75s.ttf',
  },
  'noto-serif': {
    400: 'https://fonts.gstatic.com/s/notoserifjp/v34/xn71YHs72GKoTvER4Gn3b5eMRtWGkp6o7MjQ2bwxOubA.ttf',
    700: 'https://fonts.gstatic.com/s/notoserifjp/v34/xn71YHs72GKoTvER4Gn3b5eMRtWGkp6o7MjQ2bzWPebA.ttf',
  },
  zenkaku: {
    400: 'https://fonts.gstatic.com/s/zenkakugothicnew/v19/gNMYW2drQpDw0GjzrVNFf_valaDBcznOkjs.ttf',
    700: 'https://fonts.gstatic.com/s/zenkakugothicnew/v19/gNMVW2drQpDw0GjzrVNFf_valaDBcznOqodNaWQ.ttf',
  },
  shippori: {
    400: 'https://fonts.gstatic.com/s/shipporimincho/v17/VdGGAZweH5EbgHY6YExcZfDoj0BA2w.ttf',
    700: 'https://fonts.gstatic.com/s/shipporimincho/v17/VdGDAZweH5EbgHY6YExcZfDoj0B4Z9Cm5A.ttf',
  },
  kaisei: {
    400: 'https://fonts.gstatic.com/s/kaiseidecol/v12/bMrwmSqP45sidWf3QmfFW6iyWw.ttf',
    700: 'https://fonts.gstatic.com/s/kaiseidecol/v12/bMrvmSqP45sidWf3QmfFW6iK534r0w.ttf',
  },
}

const FAMILY_LABELS: Record<string, string> = {
  'noto-sans': 'Noto Sans JP',
  'noto-serif': 'Noto Serif JP',
  zenkaku: 'Zen Kaku Gothic New',
  shippori: 'Shippori Mincho',
  kaisei: 'Kaisei Decol',
}

/** Extra glyphs every subset should carry (renderer notes, digits, symbols). */
const EXTRA_CHARS = '※・0123456789.,%+- '

const fontBytesCache = new Map<string, Promise<ArrayBuffer>>()

function fetchFontBytes(family: string, bucket: 400 | 700): Promise<ArrayBuffer> {
  const url = FONT_URLS[family]?.[bucket]
  if (!url) return Promise.reject(new Error(`unknown font family ${family}`))
  let hit = fontBytesCache.get(url)
  if (!hit) {
    hit = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`font fetch failed: ${r.status}`)
      return r.arrayBuffer()
    })
    fontBytesCache.set(url, hit)
  }
  return hit
}

interface FontkitFont {
  unitsPerEm: number
  ascent: number
  descent: number
  underlinePosition: number
  underlineThickness: number
  strikeoutPosition?: number
  strikeoutSize?: number
  glyphForCodePoint: (cp: number) => { advanceWidth: number } | null
}

function metricsOf(bytes: ArrayBuffer): FontMetricsLike {
  const fk = (fontkit as unknown as { create: (b: Uint8Array) => FontkitFont }).create(new Uint8Array(bytes))
  return {
    unitsPerEm: fk.unitsPerEm,
    ascent: fk.ascent,
    descent: fk.descent,
    underlinePosition: fk.underlinePosition,
    underlineThickness: fk.underlineThickness,
    strikeoutPosition: fk.strikeoutPosition,
    strikeoutSize: fk.strikeoutSize,
    advanceOf: (cp: number) => fk.glyphForCodePoint(cp)?.advanceWidth ?? 0,
  }
}

/** Characters used per font key (`family:bucket`) across the resolved pages. */
function collectChars(resolved: El[][]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  const add = (key: string, text: string) => {
    let set = map.get(key)
    if (!set) { set = new Set(); map.set(key, set) }
    for (const ch of text) set.add(ch)
  }
  for (const els of resolved) {
    for (const el of els) {
      if ((el.type === 'text' || el.type === 'pagenum') && el.text) add(fontKeyFor(el), el.text)
    }
  }
  // The home-PDF notes page is renderer-generated in Noto Sans JP.
  add('noto-sans:400', RENDERER_TEXT + EXTRA_CHARS)
  add('noto-sans:700', RENDERER_TEXT + EXTRA_CHARS)
  return map
}

async function prepareFonts(
  doc: PDFDocument,
  resolved: El[][],
  notes: string[],
): Promise<Map<string, FontAsset>> {
  const { subsetFontSfnt } = await import('./subsetFontBrowser')
  const wanted = collectChars(resolved)
  const out = new Map<string, FontAsset>()
  const load = async (family: string, bucket: 400 | 700, chars: Set<string>): Promise<FontAsset> => {
    const full = await fetchFontBytes(family, bucket)
    const text = [...chars].join('')
    const subset = await subsetFontSfnt(new Uint8Array(full), text)
    const font = await doc.embedFont(new Uint8Array(subset))
    return { font, metrics: metricsOf(full) }
  }
  for (const [key, chars] of wanted) {
    const [family, bucketStr] = key.split(':')
    const bucket = (bucketStr === '700' ? 700 : 400) as 400 | 700
    try {
      out.set(key, await load(family, bucket, chars))
    } catch {
      if (family === 'noto-sans') throw new Error('フォントを取得できませんでした。通信環境を確認して、もう一度お試しください。')
      notes.push(`フォント「${FAMILY_LABELS[family] ?? family}」を取得できなかったため、Noto Sans JP で代替しました`)
      if (!out.has(`noto-sans:${bucket}`)) out.set(`noto-sans:${bucket}`, await load('noto-sans', bucket, chars))
      out.set(key, out.get(`noto-sans:${bucket}`)!)
    }
  }
  return out
}

// ---- images ----

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('画像を読み込めませんでした'))
    img.src = src
  })
}

const CMYK_MAX_EDGE = 4000

/** Decode an image and convert its pixels to DeviceCMYK samples (naive formula). */
async function cmykImageAsset(doc: PDFDocument, src: string, notes: string[]): Promise<ImageAsset> {
  const img = await loadImage(src)
  let w = img.naturalWidth
  let h = img.naturalHeight
  const scale = Math.min(1, CMYK_MAX_EDGE / Math.max(w, h))
  if (scale < 1) {
    w = Math.max(1, Math.round(w * scale))
    h = Math.max(1, Math.round(h * scale))
    notes.push('CMYK変換では、大きな画像を長辺4000pxに縮小して埋め込みました')
  }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const cx = canvas.getContext('2d')
  if (!cx) throw new Error('画像の変換に失敗しました')
  cx.drawImage(img, 0, 0, w, h)
  const data = cx.getImageData(0, 0, w, h).data
  const out = new Uint8Array(w * h * 4)
  for (let i = 0; i < data.length; i += 4) {
    const { c, m, y, k } = rgbToCmyk({ r: data[i] / 255, g: data[i + 1] / 255, b: data[i + 2] / 255 })
    out[i] = Math.round(c * 255)
    out[i + 1] = Math.round(m * 255)
    out[i + 2] = Math.round(y * 255)
    out[i + 3] = Math.round(k * 255)
  }
  const stream = doc.context.flateStream(out, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: w,
    Height: h,
    ColorSpace: 'DeviceCMYK',
    BitsPerComponent: 8,
  })
  return { kind: 'raw', ref: doc.context.register(stream), w, h }
}

async function prepareImages(
  doc: PDFDocument,
  resolved: El[][],
  mode: ColorMode,
  notes: string[],
): Promise<Map<string, ImageAsset>> {
  const srcs = new Set<string>()
  for (const els of resolved) for (const el of els) if (el.type === 'image' && el.src) srcs.add(el.src)
  const out = new Map<string, ImageAsset>()
  for (const src of srcs) {
    if (mode === 'cmyk') {
      out.set(src, await cmykImageAsset(doc, src, notes))
      continue
    }
    const decoded = dataUrlToBytes(src)
    if (decoded?.mime === 'image/jpeg') {
      out.set(src, { kind: 'lib', image: await doc.embedJpg(decoded.bytes) })
    } else if (decoded?.mime === 'image/png') {
      out.set(src, { kind: 'lib', image: await doc.embedPng(decoded.bytes) })
    } else {
      // WebP etc.: re-encode through a canvas as JPEG (quality 0.92).
      const img = await loadImage(src)
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const cx = canvas.getContext('2d')
      if (!cx) throw new Error('画像の変換に失敗しました')
      cx.fillStyle = '#ffffff'
      cx.fillRect(0, 0, canvas.width, canvas.height)
      cx.drawImage(img, 0, 0)
      const jpg = dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.92))
      if (!jpg) throw new Error('画像の変換に失敗しました')
      out.set(src, { kind: 'lib', image: await doc.embedJpg(jpg.bytes) })
      notes.push('WebP画像はJPEGに変換して埋め込みました')
    }
  }
  return out
}

// ---- entry point ----

export type PdfKind = 'view' | 'press' | 'home'

export interface PdfExportResult {
  blob: Blob
  fileName: string
  notes: string[]
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export async function exportPdf(
  project: Project,
  kind: PdfKind,
  opts: { cmyk: boolean; paperPref?: string },
): Promise<PdfExportResult> {
  const notes: string[] = []
  const resolved = project.pages.map((pg, i) => resolvePageElements(pg, project.masters ?? [], i, project.pages.length))
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const mode: ColorMode = kind === 'press' && opts.cmyk ? 'cmyk' : 'rgb'
  const fonts = await prepareFonts(doc, resolved, notes)
  const images = await prepareImages(doc, resolved, mode, notes)
  const ctx: RenderAssets = { fonts, images, mode }
  if (kind === 'view') buildViewingPdf(doc, project, resolved, ctx)
  else if (kind === 'press') buildPressPdf(doc, project, resolved, ctx)
  else buildHomePdf(doc, project, resolved, ctx, opts.paperPref)
  if (mode === 'cmyk') notes.push('簡易CMYK変換で出力しました。写真は近似変換のため、色再現は保証されません')
  const bytes = await doc.save()
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const base = project.name.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_') || 'magazine'
  const suffix = kind === 'view' ? '_閲覧用' : kind === 'press' ? '_入稿用' : '_自宅用'
  const fileName = `${base}${suffix}.pdf`
  download(blob, fileName)
  return { blob, fileName, notes }
}
