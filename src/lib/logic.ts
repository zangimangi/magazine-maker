import type { Binding, Orientation } from '../types'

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

/** Spread pairing: returns the page indices shown for a given current page in spread mode. */
export function spreadIndices(current: number, total: number): number[] {
  if (total <= 0) return []
  const start = Math.floor(Math.min(current, total - 1) / 2) * 2
  const out = [start]
  if (start + 1 < total) out.push(start + 1)
  return out
}
