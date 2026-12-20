import type { Binding, El, Orientation } from '../types'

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

/** Spread pairing: returns the page indices shown for a given current page in spread mode. */
export function spreadIndices(current: number, total: number): number[] {
  if (total <= 0) return []
  const start = Math.floor(Math.min(current, total - 1) / 2) * 2
  const out = [start]
  if (start + 1 < total) out.push(start + 1)
  return out
}
