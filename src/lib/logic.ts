import type { Binding, BindingSide, CropSpec, El, MaskSpec, MasterPage, Orientation, Page, Project, ShadowSpec, TrackingSpan, WarpKind } from '../types'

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
    : { min: 1, max: 200, multiple: 1 } // perfect binding: no minimum (§6, v0.5.0); thin books warn via spineWarnings instead
}

/**
 * Non-blocking warnings for very thin perfect-bound books: below roughly
 * 3mm of spine, spine text may not fit and the glue binding gets weak.
 */
export function spineWarnings(pageCount: number, paperId: string): string[] {
  const spine = spineWidthMm(pageCount, paperId)
  if (spine >= 3) return []
  return [
    `背幅が ${spine}mm と薄いため、背表紙に文字が入らない可能性があります`,
    '背幅が薄いため、糊付けが弱くなります',
  ]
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
    ? master.elements.filter((e) => !e.hidden).flatMap((e) => {
        if (e.type === 'pagenum') {
          return numText === null ? [] : [{ ...e, locked: true, text: numText }]
        }
        return [{ ...e, locked: true }]
      })
    : []
  return [...base, ...page.elements.filter((e) => !e.hidden).map((e) => ({ ...e }))]
}

// ---- Illustrator-style helpers (v0.5.0) ----

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Axis-aligned bounding box covering all given elements (unrotated boxes), or null when empty. */
export function selectionBox(els: El[]): Box | null {
  if (els.length === 0) return null
  const x1 = Math.min(...els.map((e) => e.x))
  const y1 = Math.min(...els.map((e) => e.y))
  const x2 = Math.max(...els.map((e) => e.x + e.w))
  const y2 = Math.max(...els.map((e) => e.y + e.h))
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

/**
 * Equal-gap distribution (Illustrator's distribute spacing): the first and
 * last elements (by position along the axis) stay put and the gaps between
 * neighbouring boxes become equal. Returns a patch per element id; fewer
 * than 3 elements yields an empty map.
 */
export function distributePatches(els: El[], axis: 'h' | 'v'): Map<string, Partial<El>> {
  const out = new Map<string, Partial<El>>()
  if (els.length < 3) return out
  const pos = (e: El) => (axis === 'h' ? e.x : e.y)
  const size = (e: El) => (axis === 'h' ? e.w : e.h)
  const sorted = [...els].sort((a, b) => pos(a) - pos(b))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const span = pos(last) + size(last) - pos(first)
  const totalSize = sorted.reduce((sum, e) => sum + size(e), 0)
  const gap = (span - totalSize) / (sorted.length - 1)
  let cursor = pos(first)
  for (const e of sorted) {
    const p = Math.round(cursor * 100) / 100
    out.set(e.id, axis === 'h' ? { x: p } : { y: p })
    cursor += size(e) + gap
  }
  return out
}

export type UnitKind = 'mm' | 'pt' | 'deg' | 'percent'

/**
 * Parse a unit-suffixed value the way Illustrator fields accept it:
 * "12mm", "10pt", "1.5cm", "45deg", "45°", "50%", or a bare number in the
 * field's own unit. Returns the value expressed in the field's unit, or null
 * when the input cannot be parsed.
 */
export function parseUnitValue(input: string, kind: UnitKind): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|pt|deg|°|%)?\s*$/i.exec(input)
  if (!m) return null
  const v = Number(m[1])
  if (!Number.isFinite(v)) return null
  const unit = (m[2] ?? '').toLowerCase()
  if (kind === 'mm') {
    if (unit === 'pt') return Math.round(ptToMm(v) * 100) / 100
    if (unit === 'cm') return Math.round(v * 1000) / 100
    return v
  }
  if (kind === 'pt') {
    if (unit === 'mm') return Math.round(mmToPt(v) * 100) / 100
    if (unit === 'cm') return Math.round(mmToPt(v * 10) * 100) / 100
    return v
  }
  return v
}

/** CSS filter string for a drop shadow; `scale` converts mm to the target unit (px per mm). */
export function shadowFilter(shadow: ShadowSpec | undefined, scale: number, unit = 'px'): string | undefined {
  if (!shadow) return undefined
  const a = Math.min(100, Math.max(0, shadow.opacity)) / 100
  const f = (mm: number) => Math.round(mm * scale * 100) / 100
  return `drop-shadow(${f(shadow.dx)}${unit} ${f(shadow.dy)}${unit} ${f(shadow.blur)}${unit} rgba(0,0,0,${a}))`
}

/** CSS transform for horizontal/vertical flips, or undefined when not flipped. */
export function flipTransform(el: Pick<El, 'flipH' | 'flipV'>): string | undefined {
  if (!el.flipH && !el.flipV) return undefined
  return `scale(${el.flipH ? -1 : 1}, ${el.flipV ? -1 : 1})`
}

/** Effective stroke width (pt) for a line element: explicit value or the 2pt default. */
export function lineWidthPt(el: El): number {
  return el.strokeWidthPt && el.strokeWidthPt > 0 ? el.strokeWidthPt : 2
}

/** Effective font weight (v0.5.0): explicit fontWeight wins, else bold ? 700 : 400. */
export function effFontWeight(el: El): number {
  return el.fontWeight ?? (el.bold ? 700 : 400)
}

/** Effective resolution (dpi) of an image at its placed size. Null when unknown. */
export function effectiveDpi(natPx: number | undefined, sizeMm: number): number | null {
  if (!natPx || sizeMm <= 0) return null
  return Math.round(natPx / (sizeMm / 25.4))
}

/** Scale percent of an image relative to its 100% placed size (baseW/baseH). */
export function imageScalePct(el: El): number {
  const base = el.baseW && el.baseW > 0 ? el.baseW : el.w
  if (base <= 0) return 100
  return Math.round((el.w / base) * 1000) / 10
}

// ---- per-range tracking spans (v0.5.0) ----

function normalizeSpans(spans: TrackingSpan[]): TrackingSpan[] {
  const sorted = spans
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start)
  const out: TrackingSpan[] = []
  for (const s of sorted) {
    const prev = out[out.length - 1]
    if (prev && prev.tracking === s.tracking && s.start <= prev.end) {
      prev.end = Math.max(prev.end, s.end)
    } else if (!prev || s.start >= prev.end) {
      out.push({ ...s })
    } else {
      // Overlap with a different value: the later span wins on the overlap.
      prev.end = s.start
      if (prev.end <= prev.start) out.pop()
      out.push({ ...s })
    }
  }
  return out.filter((s) => s.end > s.start)
}

/**
 * Set the tracking of the character range [start, end), replacing any
 * existing span coverage there. Other ranges keep their values.
 */
export function applyTrackingSpan(spans: TrackingSpan[] | undefined, start: number, end: number, tracking: number): TrackingSpan[] {
  if (end <= start) return normalizeSpans(spans ?? [])
  const kept: TrackingSpan[] = []
  for (const s of spans ?? []) {
    if (s.end <= start || s.start >= end) { kept.push({ ...s }); continue }
    if (s.start < start) kept.push({ start: s.start, end: start, tracking: s.tracking })
    if (s.end > end) kept.push({ start: end, end: s.end, tracking: s.tracking })
  }
  kept.push({ start, end, tracking })
  return normalizeSpans(kept)
}

/** Split text into runs of uniform tracking: element-wide value plus span overrides. */
export function trackingSegments(text: string, baseTracking: number, spans: TrackingSpan[] | undefined): { text: string; tracking: number }[] {
  if (!text) return []
  if (!spans || spans.length === 0) return [{ text, tracking: baseTracking }]
  const out: { text: string; tracking: number }[] = []
  const push = (t: string, tracking: number) => {
    if (!t) return
    const prev = out[out.length - 1]
    if (prev && prev.tracking === tracking) prev.text += t
    else out.push({ text: t, tracking })
  }
  let cursor = 0
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const start = Math.max(s.start, cursor)
    const end = Math.min(s.end, text.length)
    if (start > cursor) push(text.slice(cursor, start), baseTracking)
    if (end > start) { push(text.slice(start, end), s.tracking); cursor = end }
  }
  if (cursor < text.length) push(text.slice(cursor), baseTracking)
  return out
}

/**
 * Re-map spans after the text changed, using the common prefix/suffix diff:
 * characters inserted at the diff point join a span only when inserted
 * strictly inside it; deleted characters clip the spans they belonged to.
 */
export function adjustSpansForTextChange(spans: TrackingSpan[] | undefined, oldText: string, newText: string): TrackingSpan[] {
  if (!spans || spans.length === 0) return []
  let prefix = 0
  const maxPrefix = Math.min(oldText.length, newText.length)
  while (prefix < maxPrefix && oldText[prefix] === newText[prefix]) prefix++
  let suffix = 0
  while (
    suffix < Math.min(oldText.length - prefix, newText.length - prefix) &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) suffix++
  const removed = oldText.length - prefix - suffix
  const inserted = newText.length - prefix - suffix
  const delta = inserted - removed
  const delEnd = prefix + removed
  const out: TrackingSpan[] = []
  for (const s of spans) {
    if (s.end <= prefix) { out.push({ ...s }); continue }
    if (s.start >= delEnd) { out.push({ start: s.start + delta, end: s.end + delta, tracking: s.tracking }); continue }
    // Overlapping the changed region: keep the parts outside it.
    if (s.start < prefix) out.push({ start: s.start, end: prefix, tracking: s.tracking })
    if (s.end > delEnd) out.push({ start: prefix + inserted, end: s.end + delta, tracking: s.tracking })
    else if (inserted > 0 && s.start < prefix) {
      // Text inserted at the end edge of a span extends it (typing continues the run).
      const last = out[out.length - 1]
      if (last && last.end === prefix && last.tracking === s.tracking) last.end = prefix + inserted
    }
  }
  return normalizeSpans(out).map((s) => ({ ...s, end: Math.min(s.end, newText.length) })).filter((s) => s.end > s.start)
}

// ---- image crop (v0.7.0, non-destructive) ----

/** Smallest allowed crop edge, as a fraction of the natural image size. */
export const MIN_CROP = 0.05

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const round4 = (n: number) => Math.round(n * 10000) / 10000

/** Clamp a crop region into the unit square, enforcing the minimum size. */
export function clampCrop(c: CropSpec): CropSpec {
  const w = Math.min(1, Math.max(MIN_CROP, c.w))
  const h = Math.min(1, Math.max(MIN_CROP, c.h))
  return {
    x: round4(Math.min(clamp01(c.x), 1 - w)),
    y: round4(Math.min(clamp01(c.y), 1 - h)),
    w: round4(w),
    h: round4(h),
  }
}

export type CropDragMode = 'pan' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/**
 * Apply a crop-mode drag to a crop region. `dxFrac`/`dyFrac` are the pointer
 * movement expressed as fractions of the natural image (the caller divides
 * the mm movement by the displayed full-image size at drag start).
 */
export function adjustCrop(crop: CropSpec, mode: CropDragMode, dxFrac: number, dyFrac: number): CropSpec {
  const c = { ...crop }
  if (mode === 'pan') {
    c.x = crop.x + dxFrac
    c.y = crop.y + dyFrac
    return clampCrop(c)
  }
  if (mode.includes('e')) c.w = crop.w + dxFrac
  if (mode.includes('s')) c.h = crop.h + dyFrac
  if (mode.includes('w')) {
    const right = crop.x + crop.w
    c.x = Math.min(crop.x + dxFrac, right - MIN_CROP)
    c.w = right - c.x
  }
  if (mode.includes('n')) {
    const bottom = crop.y + crop.h
    c.y = Math.min(crop.y + dyFrac, bottom - MIN_CROP)
    c.h = bottom - c.y
  }
  return clampCrop(c)
}

// ---- project ZIP packaging (v0.7.0) ----

const DATA_URL_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
}
const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
}

/** File extension for an image data URL, from its MIME type. */
export function imageExtForDataUrl(src: string): string {
  const m = /^data:([^;,]+)/.exec(src)
  return (m && DATA_URL_MIME_EXT[m[1].toLowerCase()]) || 'jpg'
}

/** MIME type for an image file name inside a project ZIP. */
export function imageMimeForPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return EXT_TO_MIME[ext] ?? 'image/jpeg'
}

export interface ExtractedImages {
  /** Project copy whose image `src` values are ZIP-relative paths (images/img-N.ext). */
  project: Project
  /** The extracted images, in path order. */
  images: { path: string; dataUrl: string }[]
}

function mapProjectElements(p: Project, fn: (el: El) => El): Project {
  const next = JSON.parse(JSON.stringify(p)) as Project
  next.pages = next.pages.map((pg) => ({ ...pg, elements: pg.elements.map(fn) }))
  next.masters = (next.masters ?? []).map((m) => ({ ...m, elements: m.elements.map(fn) }))
  return next
}

/**
 * Replace every embedded image data URL in a project with a ZIP-relative
 * path, collecting the images on the side. Identical data URLs are stored
 * once. The input project is not mutated.
 */
export function extractProjectImages(p: Project): ExtractedImages {
  const bySrc = new Map<string, string>()
  const images: { path: string; dataUrl: string }[] = []
  const project = mapProjectElements(p, (el) => {
    if (el.type !== 'image' || !el.src || !el.src.startsWith('data:')) return el
    let path = bySrc.get(el.src)
    if (!path) {
      path = `images/img-${images.length + 1}.${imageExtForDataUrl(el.src)}`
      bySrc.set(el.src, path)
      images.push({ path, dataUrl: el.src })
    }
    return { ...el, src: path }
  })
  return { project, images }
}

/**
 * Inverse of extractProjectImages: image `src` values that match a key of
 * `dataUrlByPath` are replaced by the data URL. Unknown paths are left as-is.
 */
export function restoreProjectImages(p: Project, dataUrlByPath: Map<string, string>): Project {
  return mapProjectElements(p, (el) => {
    if (el.type !== 'image' || !el.src) return el
    const dataUrl = dataUrlByPath.get(el.src)
    return dataUrl ? { ...el, src: dataUrl } : el
  })
}

/**
 * Give a project a completely fresh set of ids (project, pages, elements,
 * masters; page masterId references are remapped). Used when importing a
 * project file so the import never overwrites an existing project.
 */
export function reassignProjectIds(p: Project, makeId: () => string): Project {
  const next = JSON.parse(JSON.stringify(p)) as Project
  next.id = makeId()
  const masterIdMap = new Map<string, string>()
  next.masters = (next.masters ?? []).map((m) => {
    const nm = { ...m, id: makeId(), elements: m.elements.map((e) => ({ ...e, id: makeId() })) }
    masterIdMap.set(m.id, nm.id)
    return nm
  })
  next.pages = next.pages.map((pg) => ({
    ...pg,
    id: makeId(),
    masterId: pg.masterId ? masterIdMap.get(pg.masterId) ?? null : pg.masterId ?? null,
    elements: pg.elements.map((e) => ({ ...e, id: makeId() })),
  }))
  return next
}

// ---- page templates (v0.7.0, §3.3 補助テンプレート) ----

export interface PageTemplate {
  id: string
  label: string
  /** Build the elements for one page of the given size. Ids come from makeId. */
  build: (pageW: number, pageH: number, marginMm: number, makeId: () => string) => El[]
}

const SAMPLE_BODY =
  'ここに本文が入ります。旅の記録や日々の出来事など、写真にまつわる文章を自由に書くことができます。段落を分けて読みやすく配置しましょう。'
const SAMPLE_BODY_LONG =
  'ここに本文が入ります。旅の記録や日々の出来事など、写真にまつわる文章を自由に書くことができます。\n朝の光の中で見た景色、歩いた道のり、出会った人々のこと。一つひとつの場面を思い出しながら、言葉に残していきます。\n写真だけでは伝わらない空気や音まで届けられるよう、文章にも気を配りましょう。'

const tplImg = (makeId: () => string, x: number, y: number, w: number, h: number): El => ({ id: makeId(), type: 'image', x, y, w, h, rotation: 0 })
const tplText = (makeId: () => string, x: number, y: number, w: number, h: number, text: string, fontSizePt: number, extra: Partial<El> = {}): El => ({
  id: makeId(), type: 'text', x, y, w, h, rotation: 0, text, fontSizePt, bold: false, color: '#222222', ...extra,
})
const r2 = (n: number) => Math.round(n * 100) / 100

/** Auxiliary layout templates applied to a (basically empty) page. */
export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: 'full-photo',
    label: '写真1枚（全面）',
    build: (w, h, _m, makeId) => [tplImg(makeId, 0, 0, w, h)],
  },
  {
    id: 'cover',
    label: '表紙（写真＋タイトル）',
    build: (w, h, _m, makeId) => [
      tplImg(makeId, 0, 0, w, h),
      tplText(makeId, r2(w * 0.08), r2(h * 0.68), r2(w * 0.84), r2(h * 0.14), 'タイトル', 36, { bold: true, color: '#ffffff', shadow: { dx: 0.5, dy: 0.5, blur: 1.5, opacity: 45 } }),
      tplText(makeId, r2(w * 0.08), r2(h * 0.82), r2(w * 0.84), r2(h * 0.08), 'サブタイトル', 14, { color: '#ffffff', shadow: { dx: 0.5, dy: 0.5, blur: 1.5, opacity: 45 } }),
    ],
  },
  {
    id: 'photo-article',
    label: '写真＋見出し＋本文',
    build: (w, h, m, makeId) => {
      const cw = w - m * 2
      const imgH = r2((h - m * 2) * 0.48)
      return [
        tplImg(makeId, m, m, cw, imgH),
        tplText(makeId, m, r2(m + imgH + 6), cw, 12, '見出し', 24, { bold: true }),
        tplText(makeId, m, r2(m + imgH + 24), cw, r2(h - (m + imgH + 24) - m), SAMPLE_BODY, 11, { lineHeight: 1.7 }),
      ]
    },
  },
  {
    id: 'grid2',
    label: '写真2枚＋キャプション',
    build: (w, h, m, makeId) => {
      const cw = w - m * 2
      const ch = h - m * 2
      if (w >= h) {
        const iw = r2((cw - 4) / 2)
        const ih = r2(ch * 0.82)
        return [
          tplImg(makeId, m, m, iw, ih),
          tplImg(makeId, r2(m + iw + 4), m, iw, ih),
          tplText(makeId, m, r2(m + ih + 4), cw, r2(ch - ih - 4), 'キャプション', 10, { color: '#666666' }),
        ]
      }
      const ih = r2((ch - 14) / 2)
      return [
        tplImg(makeId, m, m, cw, ih),
        tplImg(makeId, m, r2(m + ih + 4), cw, ih),
        tplText(makeId, m, r2(m + ih * 2 + 8), cw, 6, 'キャプション', 10, { color: '#666666' }),
      ]
    },
  },
  {
    id: 'photo3',
    label: '写真3枚（大1＋小2）',
    build: (w, h, m, makeId) => {
      const cw = w - m * 2
      const ch = h - m * 2
      const bigW = r2(cw * 0.62)
      const smallW = r2(cw - bigW - 4)
      const smallH = r2((ch - 4) / 2)
      return [
        tplImg(makeId, m, m, bigW, ch),
        tplImg(makeId, r2(m + bigW + 4), m, smallW, smallH),
        tplImg(makeId, r2(m + bigW + 4), r2(m + smallH + 4), smallW, smallH),
      ]
    },
  },
  {
    id: 'article',
    label: '見出し＋本文（2段組）',
    build: (w, h, m, makeId) => {
      const cw = w - m * 2
      return [
        tplText(makeId, m, m, cw, 14, '見出し', 26, { bold: true }),
        tplText(makeId, m, r2(m + 22), cw, r2(h - m * 2 - 22), SAMPLE_BODY_LONG, 11, { lineHeight: 1.8, columns: 2, columnGapMm: 6 }),
      ]
    },
  },
]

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
  const lineH = pct(ptToMm(lineWidthPt(el)), pageH)
  const base = `position:absolute;left:${pct(el.x, pageW)};top:${pct(el.y, pageH)};width:${pct(el.w, pageW)};height:${el.type === 'line' ? lineH : pct(el.h, pageH)};transform:rotate(${el.rotation}deg);`
  // v0.5.0: opacity, drop shadow (cqw = 1% of the page width), flip.
  const cqwPerMm = 100 / pageW
  const fx = [
    el.opacity !== undefined && el.opacity < 100 ? `opacity:${el.opacity / 100}` : '',
    el.shadow ? `filter:${shadowFilter(el.shadow, cqwPerMm, 'cqw')}` : '',
  ].filter(Boolean).join(';')
  const fxStyle = fx ? `${fx};` : ''
  const flip = flipTransform(el)
  const flipStyle = flip ? `transform:${flip};` : ''
  const strokeCss = (el.strokeWidthPt ?? 0) > 0
    ? `border:${((ptToMm(el.strokeWidthPt!) / pageW) * 100).toFixed(3)}cqw ${el.dashed ? 'dashed' : 'solid'} ${el.stroke ?? '#222222'};box-sizing:border-box;`
    : ''
  switch (el.type) {
    case 'image': {
      if (!el.src) return ''
      const clip = el.mask ? `clip-path:${maskClipPath(el.mask, el.w, el.h)};` : ''
      if (el.crop) {
        const c = el.crop
        const cropStyle = `width:${(100 / c.w).toFixed(4)}%;height:${(100 / c.h).toFixed(4)}%;max-width:none;object-fit:fill;display:block;transform:translate(${(-c.x * 100).toFixed(4)}%,${(-c.y * 100).toFixed(4)}%);`
        return `<div style="${base}${fxStyle}"><div style="width:100%;height:100%;${clip}overflow:hidden;${flipStyle}"><img src="${el.src}" alt="" style="${cropStyle}"></div></div>`
      }
      const scale = el.imgScale ?? 1
      const hasTransform = (el.imgX ?? 0) !== 0 || (el.imgY ?? 0) !== 0 || scale !== 1
      const transform = hasTransform
        ? `transform:translate(${f2(((el.imgX ?? 0) / Math.max(el.w, 0.01)) * 100)}%,${f2(((el.imgY ?? 0) / Math.max(el.h, 0.01)) * 100)}%) scale(${scale});`
        : ''
      return `<div style="${base}${fxStyle}"><div style="width:100%;height:100%;${clip}overflow:hidden;${flipStyle}"><img src="${el.src}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;${transform}"></div></div>`
    }
    case 'rect':
      return `<div style="${base}${fxStyle}background:${el.noFill ? 'transparent' : el.fill ?? '#ccc'};${strokeCss}"></div>`
    case 'ellipse':
      return `<div style="${base}${fxStyle}background:${el.noFill ? 'transparent' : el.fill ?? '#ccc'};border-radius:50%;${strokeCss}"></div>`
    case 'line': {
      const bg = el.dashed
        ? `background:repeating-linear-gradient(90deg, ${el.stroke ?? '#222'} 0 6px, transparent 6px 11px)`
        : `background:${el.stroke ?? '#222'}`
      return `<div style="${base}${fxStyle}${bg}"></div>`
    }
    case 'text':
    case 'pagenum': {
      if (el.type === 'text' && el.warp) {
        const d = warpPath(el.warp.kind, el.warp.strength, el.w, el.h)
        const fs = ptToMm(el.fontSizePt ?? 14).toFixed(3)
        const pid = `wp-${el.id.replace(/[^a-zA-Z0-9_-]/g, '')}`
        const wStroke = (el.textStrokePt ?? 0) > 0 ? ` stroke="${el.textStrokeColor ?? el.color ?? '#222'}" stroke-width="${ptToMm(el.textStrokePt!).toFixed(3)}" style="paint-order:stroke"` : ''
        const wShift = el.baselineShiftPt ? ` transform="translate(0 ${(-ptToMm(el.baselineShiftPt)).toFixed(3)})"` : ''
        return `<div style="${base}${fxStyle}"><svg viewBox="0 0 ${el.w} ${el.h}" width="100%" height="100%" style="display:block;overflow:visible"><defs><path id="${pid}" d="${d}" fill="none"></path></defs><text font-size="${fs}" font-weight="${effFontWeight(el)}" fill="${el.color ?? '#222'}"${wStroke}${wShift} style="font-family:${fontCss(el.fontFamily)};letter-spacing:${trackingEm(el.tracking)}em"><textPath href="#${pid}" startOffset="50%" text-anchor="middle">${escapeHtml(el.text ?? '')}</textPath></text></svg></div>`
      }
      const fsCqw = ((ptToMm(el.fontSizePt ?? 14) / pageW) * 100).toFixed(3)
      // Lines (paragraphs) built from tracking segments; \n separates lines.
      const segs = el.type === 'text'
        ? trackingSegments(el.text ?? '', el.tracking ?? 0, el.spans)
        : [{ text: el.text ?? '', tracking: el.tracking ?? 0 }]
      const lines: { text: string; tracking: number }[][] = [[]]
      for (const seg of segs) {
        const parts = seg.text.split('\n')
        parts.forEach((part, i) => {
          if (i > 0) lines.push([])
          if (part) lines[lines.length - 1].push({ text: part, tracking: seg.tracking })
        })
      }
      const gapCqw = (((ptToMm((el.spaceBeforePt ?? 0) + (el.spaceAfterPt ?? 0))) / pageW) * 100).toFixed(3)
      const body = lines
        .map((line, i) => {
          const inner = line.map((seg) => `<span style="letter-spacing:${trackingEm(seg.tracking)}em">${escapeHtml(seg.text)}</span>`).join('') || '<br>'
          return `<div${i > 0 && Number(gapCqw) > 0 ? ` style="margin-top:${gapCqw}cqw"` : ''}>${inner}</div>`
        })
        .join('')
      const deco = [el.underline ? 'underline' : '', el.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ')
      const tStroke = (el.textStrokePt ?? 0) > 0 ? `-webkit-text-stroke:${((ptToMm(el.textStrokePt!) / pageW) * 100).toFixed(3)}cqw ${el.textStrokeColor ?? el.color ?? '#222'};` : ''
      const pads = `${el.indentLeftMm ? `padding-left:${((el.indentLeftMm / pageW) * 100).toFixed(3)}%;` : ''}${el.indentRightMm ? `padding-right:${((el.indentRightMm / pageW) * 100).toFixed(3)}%;` : ''}`
      const innerFx = [
        (el.hScale ?? 100) !== 100 || (el.vScale ?? 100) !== 100 ? `transform:scale(${(el.hScale ?? 100) / 100},${(el.vScale ?? 100) / 100});transform-origin:left top;` : '',
        el.baselineMode ? `font-size:65%;position:relative;top:${el.baselineMode === 'super' ? '-0.35em' : '0.2em'};` : '',
        el.baselineShiftPt ? `position:relative;top:${((-ptToMm(el.baselineShiftPt) / pageW) * 100).toFixed(3)}cqw;` : '',
      ].join('')
      const wrapped = innerFx ? `<div style="${innerFx}">${body}</div>` : body
      // v0.7.0: vertical writing (縦中横) and multi-column body text.
      const verticalCss = el.writingMode === 'vertical' ? 'writing-mode:vertical-rl;text-orientation:upright;' : ''
      const colCss = el.writingMode !== 'vertical' && (el.columns ?? 1) > 1
        ? `column-count:${el.columns};column-gap:${(((el.columnGapMm ?? 4) / pageW) * 100).toFixed(3)}cqw;column-fill:balance;`
        : ''
      return `<div style="${base}${fxStyle}font-size:${fsCqw}cqw;font-weight:${effFontWeight(el)};color:${el.color ?? '#222'};font-family:${fontCss(el.fontFamily)};letter-spacing:${trackingEm(el.tracking)}em;line-height:${el.lineHeight ?? DEFAULT_LINE_HEIGHT};text-align:${el.align ?? 'left'};${deco ? `text-decoration:${deco};` : ''}${tStroke}white-space:pre-wrap;word-break:break-word;overflow:hidden;box-sizing:border-box;${pads}${verticalCss}${colCss}${flipStyle}">${wrapped}</div>`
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
