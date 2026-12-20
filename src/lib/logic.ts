import type { Binding, BindingSide, El, MaskSpec, MasterPage, Orientation, Page, Project, WarpKind } from '../types'

export const BLEED_MM = 3
export const CUSTOM_MIN_MM = 50
export const CUSTOM_MAX_MM = 310

export interface SizePreset {
  id: string
  label: string
  w: number
  h: number
}

export const SIZE_PRESETS: SizePreset[] = [
  { id: 'a4', label: 'A4（210×297mm）', w: 210, h: 297 },
  { id: 'b5', label: 'B5（182×257mm）', w: 182, h: 257 },
  { id: 'a5', label: 'A5（148×210mm）', w: 148, h: 210 },
  { id: 'sq210', label: '正方形（210×210mm）', w: 210, h: 210 },
  { id: 'sq148', label: '正方形（148×148mm）', w: 148, h: 148 },
  { id: 'custom', label: 'カスタム', w: 180, h: 240 },
]

export interface PaperPreset {
  id: string
  label: string
  perLeafMm: number // thickness of one leaf (2 pages)
}

export const PAPER_PRESETS: PaperPreset[] = [
  { id: 'thin', label: '薄め（0.08mm/枚）', perLeafMm: 0.08 },
  { id: 'standard', label: '標準（0.10mm/枚）', perLeafMm: 0.1 },
  { id: 'thick', label: '厚め（0.14mm/枚）', perLeafMm: 0.14 },
]

export function paperById(id: string): PaperPreset {
  return PAPER_PRESETS.find((p) => p.id === id) ?? PAPER_PRESETS[1]
}

export function clampCustomSize(mm: number): number {
  if (!Number.isFinite(mm)) return CUSTOM_MIN_MM
  return Math.min(CUSTOM_MAX_MM, Math.max(CUSTOM_MIN_MM, mm))
}

/** Apply orientation to a base (portrait) size. Returns [width, height] in mm. */
export function applyOrientation(w: number, h: number, o: Orientation): [number, number] {
  if (w === h) return [w, h]
  const long = Math.max(w, h)
  const short = Math.min(w, h)
  return o === 'portrait' ? [short, long] : [long, short]
}

export interface PageRule {
  min: number
  max: number
  multiple: number
}

export function pageRule(binding: Binding): PageRule {
  return binding === 'saddle'
    ? { min: 8, max: 64, multiple: 4 }
    : { min: 24, max: 200, multiple: 1 }
}

export function validatePageCount(binding: Binding, count: number): string[] {
  const r = pageRule(binding)
  const warnings: string[] = []
  if (count < r.min) warnings.push(`ページ数は${r.min}ページ以上にしてください（現在 ${count}）`)
  if (count > r.max) warnings.push(`ページ数は${r.max}ページ以下にしてください（現在 ${count}）`)
  if (r.multiple > 1 && count % r.multiple !== 0)
    warnings.push(`中綴じはページ数が${r.multiple}の倍数である必要があります（現在 ${count}）`)
  return warnings
}

/** Number of pages added by one "add pages" action. Saddle stitch adds in units of 4. */
export function addUnit(binding: Binding): number {
  return binding === 'saddle' ? 4 : 1
}

/** Round a count up to the nearest valid count (multiple), without exceeding max when possible. */
export function roundToValid(binding: Binding, count: number): number {
  const r = pageRule(binding)
  const rounded = Math.ceil(count / r.multiple) * r.multiple
  return Math.min(r.max, Math.max(r.multiple, rounded))
}

/** Spine width (mm) for perfect binding: leaves = pages/2, width = leaves * per-leaf thickness. */
export function spineWidthMm(pageCount: number, paperId: string): number {
  const perLeaf = paperById(paperId).perLeafMm
  const raw = (pageCount / 2) * perLeaf
  return Math.round(raw * 10) / 10
}

// ---- unit conversion (mm is the source of truth) ----
export function mmToPx(mm: number, pxPerMm: number): number {
  return mm * pxPerMm
}
export function pxToMm(px: number, pxPerMm: number): number {
  return px / pxPerMm
}
export function mmToPt(mm: number): number {
  return (mm * 72) / 25.4
}
export function ptToMm(pt: number): number {
  return (pt * 25.4) / 72
}
/** CSS px per mm at 96dpi — used for the "actual size" zoom reference. */
export const CSS_PX_PER_MM = 96 / 25.4

// ---- smart guides / snapping (all values in mm) ----
export const SNAP_THRESHOLD_MM = 1.5
export const GRID_MM = 5

export interface SnapTargets {
  v: number[] // x positions of vertical guide lines
  h: number[] // y positions of horizontal guide lines
}

/** Guide line positions for a page: edges, center, safety margin, and other elements' edges/centers. */
export function snapTargets(pageW: number, pageH: number, marginMm: number, others: El[]): SnapTargets {
  const v: number[] = [0, pageW / 2, pageW]
  const h: number[] = [0, pageH / 2, pageH]
  if (marginMm > 0) {
    v.push(marginMm, pageW - marginMm)
    h.push(marginMm, pageH - marginMm)
  }
  for (const e of others) {
    v.push(e.x, e.x + e.w / 2, e.x + e.w)
    h.push(e.y, e.y + e.h / 2, e.y + e.h)
  }
  return { v, h }
}

export interface SnapBox {
  x: number
  y: number
  w: number
  h: number
}

export interface SnapResult {
  x: number
  y: number
  vGuides: number[]
  hGuides: number[]
  snappedX: boolean
  snappedY: boolean
}

function snapAxis(pos: number, size: number, targets: number[], threshold: number): { pos: number; guides: number[]; snapped: boolean } {
  const edges = [pos, pos + size / 2, pos + size]
  let best: number | null = null
  for (const t of targets) {
    for (const edge of edges) {
      const adj = t - edge
      if (Math.abs(adj) <= threshold && (best === null || Math.abs(adj) < Math.abs(best))) best = adj
    }
  }
  if (best === null) return { pos, guides: [], snapped: false }
  const next = pos + best
  const nextEdges = [next, next + size / 2, next + size]
  const guides = targets.filter((t) => nextEdges.some((e) => Math.abs(e - t) < 0.01))
  return { pos: next, guides, snapped: true }
}

/** Snap a moving box to the nearest guide lines within the threshold. */
export function snapMove(box: SnapBox, targets: SnapTargets, threshold: number = SNAP_THRESHOLD_MM): SnapResult {
  const sx = snapAxis(box.x, box.w, targets.v, threshold)
  const sy = snapAxis(box.y, box.h, targets.h, threshold)
  return { x: sx.pos, y: sy.pos, vGuides: sx.guides, hGuides: sy.guides, snappedX: sx.snapped, snappedY: sy.snapped }
}

/** Snap a value to the nearest grid step. */
export function snapGridValue(value: number, gridMm: number = GRID_MM): number {
  if (gridMm <= 0) return value
  return Math.round(value / gridMm) * gridMm
}

// ---- ruler ----
/** Major tick step (mm) for a ruler at the given scale: the smallest step that stays readable. */
export function rulerStepMm(pxPerMm: number): number {
  for (const step of [5, 10, 25, 50, 100]) {
    if (step * pxPerMm >= 45) return step
  }
  return 100
}

export interface RulerTick {
  pos: number // mm from origin
  major: boolean
}

/** Tick marks for a ruler of the given length. Minor ticks are 1/5 of the major step. */
export function rulerTicks(lengthMm: number, pxPerMm: number): RulerTick[] {
  const major = rulerStepMm(pxPerMm)
  const minor = major / 5
  const ticks: RulerTick[] = []
  const count = Math.floor(lengthMm / minor + 1e-9)
  for (let i = 0; i <= count; i++) {
    const pos = Math.round(i * minor * 100) / 100
    ticks.push({ pos, major: i % 5 === 0 })
  }
  return ticks
}

/**
 * Spread pairing as in a real book: the cover (page index 0) stands alone,
 * and spreads pair (1,2), (3,4), ... Returns the page indices shown when
 * `current` is the current page.
 */
export function spreadIndices(current: number, total: number): number[] {
  if (total <= 0) return []
  const c = Math.min(Math.max(current, 0), total - 1)
  if (c === 0) return [0]
  const start = c % 2 === 0 ? c - 1 : c
  const out = [start]
  if (start + 1 < total) out.push(start + 1)
  return out
}

/** All spreads of a book in reading order: [[0], [1,2], [3,4], ...]. Used by the web viewer. */
export function viewerSpreads(total: number): number[][] {

  const spreads: number[][] = []
  if (total <= 0) return spreads
  spreads.push([0])
  for (let i = 1; i < total; i += 2) {
    spreads.push(i + 1 < total ? [i, i + 1] : [i])
  }
  return spreads
}

// ---- page labels (§3.13: cover / body / back cover) ----

/**
 * Display label for a page: the first page is the cover (表紙), the last page
 * is the back cover (裏表紙), and body pages are numbered in a sequence that
 * excludes both (12 pages -> 表紙 / 1..10 / 裏表紙). Display only: the data
 * order and the total page count never change.
 */
export function pageLabel(pageIndex: number, total: number): string {
  if (total <= 0 || pageIndex < 0) return String(pageIndex + 1)
  if (pageIndex === 0) return '表紙'
  if (pageIndex === total - 1) return '裏表紙'
  return String(pageIndex)
}

/**
 * Text of an automatic page number on a page, or null when page numbers are
 * not shown there: the cover and the back cover carry no page number, and
 * body numbering matches pageLabel (page index 1 is body page "1").
 */
export function pageNumText(pageIndex: number, total: number): string | null {
  if (total <= 0 || pageIndex < 0) return String(pageIndex + 1)
  if (pageIndex === 0 || pageIndex === total - 1) return null
  return String(pageIndex)
}

// ---- Adobe-style operation helpers ----

/** Arrow-key nudge distance in mm (Shift = 10x). */
export function nudgeStep(shift: boolean): number {
  return shift ? 5 : 0.5
}

/** Snap an angle to the nearest 15 degrees (Shift+rotate). */
export function snapAngle15(deg: number): number {
  return Math.round(deg / 15) * 15
}

/** Convert spread-level guide positions to page-local snap targets for a page starting at originMm. */
export function guideLocalTargets(guides: number[], originMm: number, sizeMm: number): number[] {
  return guides.map((g) => Math.round((g - originMm) * 100) / 100).filter((v) => v >= 0 && v <= sizeMm)
}

// ---- cover preview ----

export interface CoverPanel {
  face: 'back' | 'spine' | 'front'
  /** Index into project.pages whose design fills this panel, or null for the spine. */
  pageIndex: number | null
}

/**
 * Panels of the cover preview, left to right: back cover, spine, front cover.
 * The front cover (page 1) is the right panel and the back cover (last page)
 * is the left panel, for both binding sides: for left-bound books this is the
 * unfolded outside of the cover sheet, and for right-bound books it matches
 * the reading direction — the cover is the first surface, on the right, just
 * as the editor shows right-bound spreads with earlier pages on the right.
 * Saddle-stitched books have no spine panel.
 */
export function coverPanels(binding: Binding, pageCount: number): CoverPanel[] {
  const panels: CoverPanel[] = [
    { face: 'back', pageIndex: Math.max(0, pageCount - 1) },
    { face: 'spine', pageIndex: null },
    { face: 'front', pageIndex: 0 },
  ]
  return binding === 'perfect' ? panels : panels.filter((p) => p.face !== 'spine')
}

// ---- master (parent) pages ----

/** Fill in fields added after v0.2.0 so older saved projects load unchanged in shape. */
export function normalizeProject(p: Project): Project {
  return {
    ...p,
    masters: Array.isArray(p.masters) ? p.masters : [],
    guidesV: Array.isArray(p.guidesV) ? p.guidesV : [],
    guidesH: Array.isArray(p.guidesH) ? p.guidesH : [],
    pages: p.pages.map((pg) => ({ ...pg, masterId: pg.masterId ?? null })),
  }
}

export function masterById(masters: MasterPage[] | undefined, id: string | null | undefined): MasterPage | null {
  if (!id || !masters) return null
  return masters.find((m) => m.id === id) ?? null
}

/**
 * Elements actually shown on a page: the applied master's elements first
 * (locked, with page-number placeholders replaced by the page's number),
 * then the page's own elements. Returns fresh objects; inputs are not mutated.
 *
 * When `totalPages` is given, §3.13 applies: master page-number placeholders
 * are dropped on the cover and the back cover, and body pages are numbered
 * without them (see pageNumText). Without it, the legacy 1-based numbering
 * (String(pageIndex + 1)) is used.
 */
export function resolvePageElements(page: Page, masters: MasterPage[] | undefined, pageIndex: number, totalPages?: number): El[] {
  const master = masterById(masters, page.masterId)
  const numText = totalPages === undefined ? String(pageIndex + 1) : pageNumText(pageIndex, totalPages)
  const base: El[] = master
    ? master.elements.flatMap((e) => {
        if (e.type === 'pagenum') {
          return numText === null ? [] : [{ ...e, locked: true, text: numText }]
        }
        return [{ ...e, locked: true }]
      })
    : []
  return [...base, ...page.elements.map((e) => ({ ...e }))]
}

// ---- web export ----

/** Longest edge (px) for images embedded in the exported web viewer. */
export const WEB_IMAGE_MAX_EDGE = 1600

/** Target pixel size when compressing an image for the web viewer (aspect preserved, never upscaled). */
export function webImageSize(naturalW: number, naturalH: number, maxEdge: number = WEB_IMAGE_MAX_EDGE): { w: number; h: number } {
  if (naturalW <= 0 || naturalH <= 0) return { w: 0, h: 0 }
  const scale = Math.min(1, maxEdge / Math.max(naturalW, naturalH))
  return { w: Math.max(1, Math.round(naturalW * scale)), h: Math.max(1, Math.round(naturalH * scale)) }
}

/** Download file name for the web export, derived from the project name. */
export function exportFileName(projectName: string): string {
  const base = projectName.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_') || 'magazine'
  return `${base}.html`
}

// ---- text formatting (shared by the editor and the web viewer) ----

export interface FontOption {
  id: string
  label: string
  /** CSS font-family stack; web fonts fall back to device fonts when offline. */
  css: string
}

export const FONT_OPTIONS: FontOption[] = [
  { id: 'sans', label: 'ゴシック（端末）', css: "-apple-system, BlinkMacSystemFont, 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', sans-serif" },
  { id: 'noto-sans', label: 'Noto Sans JP', css: "'Noto Sans JP', -apple-system, 'Hiragino Kaku Gothic ProN', sans-serif" },
  { id: 'zenkaku', label: 'Zen Kaku Gothic New', css: "'Zen Kaku Gothic New', 'Hiragino Kaku Gothic ProN', sans-serif" },
  { id: 'serif', label: '明朝（端末）', css: "'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif JP', serif" },
  { id: 'noto-serif', label: 'Noto Serif JP', css: "'Noto Serif JP', 'Hiragino Mincho ProN', serif" },
  { id: 'shippori', label: 'Shippori Mincho', css: "'Shippori Mincho', 'Hiragino Mincho ProN', serif" },
  { id: 'kaisei', label: 'Kaisei Decol', css: "'Kaisei Decol', 'Hiragino Mincho ProN', serif" },
]

/** Google Fonts stylesheet that loads the web fonts above (400/700). Offline use falls back via the stacks. */
export const GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Kaisei+Decol:wght@400;700&family=Noto+Sans+JP:wght@400;700&family=Noto+Serif+JP:wght@400;700&family=Shippori+Mincho:wght@400;700&family=Zen+Kaku+Gothic+New:wght@400;700&display=swap'

export function fontCss(id: string | undefined): string {
  return FONT_OPTIONS.find((f) => f.id === id)?.css ?? FONT_OPTIONS[0].css
}

/** Tracking is stored in 1/1000 em (Adobe-style); CSS letter-spacing wants em. */
export function trackingEm(tracking: number | undefined): number {
  return (tracking ?? 0) / 1000
}

export const DEFAULT_LINE_HEIGHT = 1.4

// ---- text warp & photo mask (shared by the editor and the web viewer) ----

const f2 = (n: number) => Math.round(n * 100) / 100

/**
 * SVG path (in mm coordinates of the element box) that warped text follows.
 * strength is 0..100. Used identically by the editor and the web viewer.
 */
export function warpPath(kind: WarpKind, strength: number, w: number, h: number): string {
  const t = Math.min(100, Math.max(0, strength)) / 100
  switch (kind) {
    case 'arch-up': {
      const base = h * 0.78
      const bend = t * h * 0.9
      return `M 0 ${f2(base)} Q ${f2(w / 2)} ${f2(base - 2 * bend)} ${f2(w)} ${f2(base)}`
    }
    case 'arch-down': {
      const base = h * 0.22
      const bend = t * h * 0.9
      return `M 0 ${f2(base)} Q ${f2(w / 2)} ${f2(base + 2 * bend)} ${f2(w)} ${f2(base)}`
    }
    case 'wave': {
      const cy = h / 2
      const a = t * (h / 2)
      return `M 0 ${f2(cy)} Q ${f2(w / 4)} ${f2(cy - 2 * a)} ${f2(w / 2)} ${f2(cy)} T ${f2(w)} ${f2(cy)}`
    }
    case 'circle': {
      const r = (Math.min(w, h) / 2) * (1 - 0.5 * t)
      const cx = w / 2
      const cy = h / 2
      return `M ${f2(cx)} ${f2(cy - r)} A ${f2(r)} ${f2(r)} 0 1 1 ${f2(cx)} ${f2(cy + r)} A ${f2(r)} ${f2(r)} 0 1 1 ${f2(cx)} ${f2(cy - r)}`
    }
  }
}

/** CSS clip-path for a photo mask, relative to the element box (percent-based, so it scales anywhere). */
export function maskClipPath(mask: MaskSpec, w: number, h: number): string {
  switch (mask.shape) {
    case 'circle':
      return 'circle(50% at 50% 50%)'
    case 'ellipse':
      return 'ellipse(50% 50% at 50% 50%)'
    case 'rounded': {
      const r = Math.min(Math.max(mask.radiusMm ?? 5, 0), Math.min(w, h) / 2)
      if (w <= 0 || h <= 0) return 'inset(0)'
      return `inset(0 round ${f2((r / w) * 100)}% / ${f2((r / h) * 100)}%)`
    }
    case 'star': {
      const pts: string[] = []
      for (let i = 0; i < 10; i++) {
        const ang = ((-90 + i * 36) * Math.PI) / 180
        const rad = i % 2 === 0 ? 50 : 19.1
        pts.push(`${f2(50 + rad * Math.cos(ang))}% ${f2(50 + rad * Math.sin(ang))}%`)
      }
      return `polygon(${pts.join(', ')})`
    }
  }
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export interface ViewerInput {
  title: string
  widthMm: number
  heightMm: number
  bindingSide: BindingSide
  /** Resolved elements per page (masters applied, page numbers substituted). */
  pages: El[][]
}

function viewerElHtml(el: El, pageW: number, pageH: number): string {
  const pct = (v: number, total: number) => `${((v / total) * 100).toFixed(4)}%`
  const base = `position:absolute;left:${pct(el.x, pageW)};top:${pct(el.y, pageH)};width:${pct(el.w, pageW)};height:${el.type === 'line' ? '2px' : pct(el.h, pageH)};transform:rotate(${el.rotation}deg);`
  switch (el.type) {
    case 'image': {
      if (!el.src) return ''
      const clip = el.mask ? `clip-path:${maskClipPath(el.mask, el.w, el.h)};` : ''
      const scale = el.imgScale ?? 1
      const hasTransform = (el.imgX ?? 0) !== 0 || (el.imgY ?? 0) !== 0 || scale !== 1
      const transform = hasTransform
        ? `transform:translate(${f2(((el.imgX ?? 0) / Math.max(el.w, 0.01)) * 100)}%,${f2(((el.imgY ?? 0) / Math.max(el.h, 0.01)) * 100)}%) scale(${scale});`
        : ''
      return `<div style="${base}${clip}overflow:hidden"><img src="${el.src}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;${transform}"></div>`
    }
    case 'rect':
      return `<div style="${base}background:${el.fill ?? '#ccc'}"></div>`
    case 'ellipse':
      return `<div style="${base}background:${el.fill ?? '#ccc'};border-radius:50%"></div>`
    case 'line':
      return `<div style="${base}background:${el.stroke ?? '#222'}"></div>`
    case 'text':
    case 'pagenum': {
      if (el.type === 'text' && el.warp) {
        const d = warpPath(el.warp.kind, el.warp.strength, el.w, el.h)
        const fs = ptToMm(el.fontSizePt ?? 14).toFixed(3)
        const pid = `wp-${el.id.replace(/[^a-zA-Z0-9_-]/g, '')}`
        return `<div style="${base}"><svg viewBox="0 0 ${el.w} ${el.h}" width="100%" height="100%" style="display:block;overflow:visible"><defs><path id="${pid}" d="${d}" fill="none"></path></defs><text font-size="${fs}" font-weight="${el.bold ? 700 : 400}" fill="${el.color ?? '#222'}" style="font-family:${fontCss(el.fontFamily)};letter-spacing:${trackingEm(el.tracking)}em"><textPath href="#${pid}" startOffset="50%" text-anchor="middle">${escapeHtml(el.text ?? '')}</textPath></text></svg></div>`
      }
      const fsCqw = ((ptToMm(el.fontSizePt ?? 14) / pageW) * 100).toFixed(3)
      return `<div style="${base}font-size:${fsCqw}cqw;font-weight:${el.bold ? 700 : 400};color:${el.color ?? '#222'};font-family:${fontCss(el.fontFamily)};letter-spacing:${trackingEm(el.tracking)}em;line-height:${el.lineHeight ?? DEFAULT_LINE_HEIGHT};white-space:pre-wrap;word-break:break-word;overflow:hidden">${escapeHtml(el.text ?? '')}</div>`
    }
  }
}

/**
 * Build the standalone, view-only web photo-book HTML: cover alone, then
 * two-page spreads, with page-turn controls. Images must already be
 * compressed data URLs inside the elements' `src`.
 */
export function buildViewerHtml(input: ViewerInput): string {
  const { widthMm: W, heightMm: H, bindingSide } = input
  const spreads = viewerSpreads(input.pages.length)
  const pageHtml = (pi: number) =>
    `<div class="page" style="aspect-ratio:${W}/${H};container-type:inline-size">` +
    input.pages[pi].map((el) => viewerElHtml(el, W, H)).join('') +
    '</div>'
  const views = spreads
    .map((sp) => {
      const ordered = bindingSide === 'right' && sp.length === 2 ? [...sp].reverse() : sp
      return `<section class="view">${ordered.map(pageHtml).join('')}</section>`
    })
    .join('\n')
  const title = escapeHtml(input.title)
  // §3.13: position labels use the cover / body / back-cover naming.
  const viewLabels = spreads.map((sp) => {
    const ls = sp.map((i) => pageLabel(i, input.pages.length))
    if (ls.length === 2) return ls.every((l) => /^\d+$/.test(l)) ? `${ls[0]} - ${ls[1]} ページ` : ls.join(' - ')
    return /^\d+$/.test(ls[0]) ? `${ls[0]} ページ` : ls[0]
  })
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${GOOGLE_FONTS_HREF}" rel="stylesheet">
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#f5f5f6;color:#222;font-family:-apple-system,BlinkMacSystemFont,'Hiragino Kaku Gothic ProN','Noto Sans JP',sans-serif}
header{display:flex;align-items:center;justify-content:space-between;padding:10px 16px;background:#fff;border-bottom:1px solid #e2e2e6}
header h1{font-size:14px;font-weight:600;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
header .count{font-size:12px;color:#888;flex:none;margin-left:12px}
main{display:flex;align-items:center;justify-content:center;padding:20px 12px 76px;min-height:calc(100vh - 45px)}
.view{display:none;gap:10px;justify-content:center;width:100%}
.view.active{display:flex}
.view .page{flex:1 1 0;min-width:0}
.view .page:only-child{flex:0 1 auto;width:min(92vw,calc((100vh - 160px)*${(W / H).toFixed(4)}))}
.page{position:relative;background:#fff;box-shadow:0 1px 8px rgba(0,0,0,.16);overflow:hidden}
nav{position:fixed;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:rgba(255,255,255,.94);border-top:1px solid #e2e2e6}
nav button{font:inherit;font-size:13px;padding:8px 18px;background:#fff;border:1px solid #d8d8dc;border-radius:6px;cursor:pointer;color:#222}
nav button:disabled{opacity:.35;cursor:default}
nav .pos{font-size:12px;color:#888}
</style>
</head>
<body>
<header><h1>${title}</h1><span class="count">${input.pages.length}ページ</span></header>
<main>
${views}
</main>
<nav>
${bindingSide === 'right'
    ? '<button id="nextBtn" type="button">次へ</button><span class="pos" id="pos"></span><button id="prevBtn" type="button">前へ</button>'
    : '<button id="prevBtn" type="button">前へ</button><span class="pos" id="pos"></span><button id="nextBtn" type="button">次へ</button>'}
</nav>
<script>
var views = document.querySelectorAll('.view');
var idx = 0;
var labels = ${JSON.stringify(viewLabels)};
var prevBtn = document.getElementById('prevBtn');
var nextBtn = document.getElementById('nextBtn');
var pos = document.getElementById('pos');
function show(i) {
  idx = Math.max(0, Math.min(views.length - 1, i));
  views.forEach(function (v, j) { v.classList.toggle('active', j === idx); });
  pos.textContent = labels[idx];
  prevBtn.disabled = idx === 0;
  nextBtn.disabled = idx === views.length - 1;
}
prevBtn.addEventListener('click', function () { show(idx - 1); });
nextBtn.addEventListener('click', function () { show(idx + 1); });
document.addEventListener('keydown', function (e) {
  var nextKey = ${bindingSide === 'right' ? "'ArrowLeft'" : "'ArrowRight'"};
  var prevKey = ${bindingSide === 'right' ? "'ArrowRight'" : "'ArrowLeft'"};
  if (e.key === nextKey) show(idx + 1);
  if (e.key === prevKey) show(idx - 1);
});
var touchX = null;
document.addEventListener('touchstart', function (e) { touchX = e.changedTouches[0].clientX; }, { passive: true });
document.addEventListener('touchend', function (e) {
  if (touchX === null) return;
  var dx = e.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) < 40) return;
  var forward = ${bindingSide === 'right' ? 'dx > 0' : 'dx < 0'};
  show(forward ? idx + 1 : idx - 1);
}, { passive: true });
show(0);
</script>
</body>
</html>
`
}
