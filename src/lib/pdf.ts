import type { El, Project } from '../types'
import { BLEED_MM, effectiveDpi, pageLabel, ptToMm, spineWarnings, spineWidthMm, trackingSegments, validatePageCount } from './logic'

/**
 * Phase 4 (v0.6.0) pure logic for PDF export: color conversion, affine
 * matrices, text layout, warp path sampling, trim-mark geometry, cover
 * sheet layout, saddle-stitch imposition and the pre-print checks.
 * Nothing here touches the DOM or pdf-lib, so all of it is unit-testable.
 */

export const PT_PER_MM = 72 / 25.4
export const mmToPt = (mm: number): number => mm * PT_PER_MM

// ---- colors ----

export interface Rgb { r: number; g: number; b: number } // 0..1
export interface Cmyk { c: number; m: number; y: number; k: number } // 0..1

export function hexToRgb(hex: string | undefined, fallback = '#222222'): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim())
  const h = m ? m[1] : fallback.slice(1)
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  }
}

/** Naive RGB -> CMYK (the "simple conversion" of §3.6; no ICC profile). */
export function rgbToCmyk({ r, g, b }: Rgb): Cmyk {
  const k = 1 - Math.max(r, g, b)
  if (k >= 0.9999) return { c: 0, m: 0, y: 0, k: 1 }
  return {
    c: (1 - r - k) / (1 - k),
    m: (1 - g - k) / (1 - k),
    y: (1 - b - k) / (1 - k),
    k,
  }
}

export function hexToCmyk(hex: string | undefined, fallback?: string): Cmyk {
  return rgbToCmyk(hexToRgb(hex, fallback))
}

// ---- affine matrices ----

/** PDF affine [a b c d e f]: (x, y) -> (a*x + c*y + e, b*x + d*y + f). */
export type Mat = [number, number, number, number, number, number]

export const matIdentity: Mat = [1, 0, 0, 1, 0, 0]

/** compose(outer, inner): apply `inner` first, then `outer`. */
export function matCompose(outer: Mat, inner: Mat): Mat {
  const [a1, b1, c1, d1, e1, f1] = outer
  const [a2, b2, c2, d2, e2, f2] = inner
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ]
}

export function matTranslate(x: number, y: number): Mat {
  return [1, 0, 0, 1, x, y]
}

export function matScale(sx: number, sy: number): Mat {
  return [sx, 0, 0, sy, 0, 0]
}

/** Rotation in a y-down coordinate system, degrees, clockwise positive (CSS). */
export function matRotateYDown(deg: number): Mat {
  const rad = (deg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [cos, sin, -sin, cos, 0, 0]
}

/**
 * Placement of one book page onto a PDF page: page-local mm (origin at the
 * page's top-left, y down) -> PDF points (origin bottom-left, y up).
 * (oxPt, topPt) is where the page's top-left corner lands; `scale` zooms.
 */
export function placementMat(oxPt: number, topPt: number, scale: number): Mat {
  const k = PT_PER_MM * scale
  return [k, 0, 0, -k, oxPt, topPt]
}

/**
 * Element transform in page-mm space (y down): rotation about the element
 * centre, then the inner flip about the same centre (the editor applies the
 * flip to the inner wrapper, inside the rotated frame).
 */
export function elementMat(el: Pick<El, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'flipH' | 'flipV'>): Mat {
  const cx = el.x + el.w / 2
  const cy = el.y + el.h / 2
  let m = matTranslate(cx, cy)
  m = matCompose(m, matRotateYDown(el.rotation || 0))
  m = matCompose(m, matScale(el.flipH ? -1 : 1, el.flipV ? -1 : 1))
  m = matCompose(m, matTranslate(-el.w / 2, -el.h / 2))
  return m
}

/** Axis-aligned bounds of an element after rotation (flip does not change the box). */
export function rotatedBounds(el: Pick<El, 'x' | 'y' | 'w' | 'h' | 'rotation'>): { x: number; y: number; w: number; h: number } {
  const rad = ((el.rotation || 0) * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  const w = el.w * cos + el.h * sin
  const h = el.w * sin + el.h * cos
  const cx = el.x + el.w / 2
  const cy = el.y + el.h / 2
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

// ---- font metrics & text layout ----

/** The metrics the layout engine needs, in font units. */
export interface FontMetricsLike {
  unitsPerEm: number
  ascent: number
  descent: number
  underlinePosition: number
  underlineThickness: number
  strikeoutPosition?: number
  strikeoutSize?: number
  /** Advance width of one code point, in font units (0 when the glyph is missing). */
  advanceOf: (codePoint: number) => number
}

export interface LaidChar {
  ch: string
  /** Left edge of the glyph, mm from the element's left (before hScale block transform is NOT applied here; advances already include it). */
  xMm: number
  /** Advance used for this char, mm (glyph advance + tracking, hScale applied). */
  advanceMm: number
}

export interface LaidLine {
  /** Baseline, mm from the element's top (includes baseline shift / super-sub offsets). */
  baselineMm: number
  chars: LaidChar[]
  widthMm: number
  /** Start x of the first char, mm from the element's left. */
  xMm: number
}

export interface TextLayout {
  lines: LaidLine[]
  fontSizeMm: number
  /** Underline band relative to a baseline (mm, positive = below the baseline). */
  underlineOffsetMm: number
  underlineThicknessMm: number
  strikeOffsetMm: number
  strikeThicknessMm: number
}

const isCjk = (cp: number): boolean =>
  (cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x20000 && cp <= 0x2fa1f) ||
  (cp >= 0x3000 && cp <= 0x30ff) || (cp >= 0xff00 && cp <= 0xff60)

function canBreakBetween(a: string, b: string): boolean {
  if (a === ' ') return true
  if (b === ' ') return false
  const ca = a.codePointAt(0) ?? 0
  const cb = b.codePointAt(0) ?? 0
  return isCjk(ca) || isCjk(cb)
}

interface RawChar { ch: string; adv: number }

/**
 * Lay out a text element the way the editor's CSS does: pre-wrap paragraphs
 * split by \n, word-break: break-word wrapping, tracking segments, paragraph
 * indents and spacing, alignment / justification, character scaling and
 * baseline shifts. All output in mm, element-local (origin top-left, y down).
 */
export function layoutText(el: El, metrics: FontMetricsLike, textOverride?: string): TextLayout {
  const rawText = textOverride ?? el.text ?? ''
  const modeScale = el.baselineMode ? 0.65 : 1
  const fsMm = ptToMm((el.fontSizePt ?? 14) * modeScale)
  const hScale = (el.hScale ?? 100) / 100
  const vScale = (el.vScale ?? 100) / 100
  const lh = el.lineHeight ?? 1.4
  const upem = metrics.unitsPerEm || 1000

  const advance = (ch: string, tracking: number): number => {
    const glyph = (metrics.advanceOf(ch.codePointAt(0) ?? 0) / upem) * fsMm
    const track = (tracking / 1000) * fsMm
    return (glyph + track) * hScale
  }

  // Flatten tracking segments into chars, keeping paragraph structure.
  const segs = trackingSegments(rawText, el.tracking ?? 0, el.type === 'text' ? el.spans : undefined)
  const paragraphs: RawChar[][] = [[]]
  for (const seg of segs) {
    const parts = seg.text.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) paragraphs.push([])
      for (const ch of part) paragraphs[paragraphs.length - 1].push({ ch, adv: advance(ch, seg.tracking) })
    })
  }

  const indentL = el.indentLeftMm ?? 0
  const indentR = el.indentRightMm ?? 0
  // Multi-column body text (v0.7.0): wrap into columns of the reduced width,
  // then redistribute the finished lines into columns below.
  const colCount = Math.min(3, Math.max(1, Math.floor(el.columns ?? 1)))
  const colGap = Math.max(0, el.columnGapMm ?? 4)
  const fullAvail = Math.max(1, el.w - indentL - indentR)
  const colWidth = colCount > 1 ? Math.max(1, (fullAvail - colGap * (colCount - 1)) / colCount) : fullAvail
  const avail = colWidth
  const align = el.align ?? 'left'
  const gapMm = ptToMm((el.spaceBeforePt ?? 0) + (el.spaceAfterPt ?? 0)) * vScale

  const halfLeading = ((lh * fsMm - fsMm) / 2) * vScale
  const ascentMm = (metrics.ascent / upem) * fsMm * vScale
  const lineAdvance = lh * fsMm * vScale
  const modeOffset = el.baselineMode === 'super'
    ? -ptToMm(el.fontSizePt ?? 14) * 0.35
    : el.baselineMode === 'sub'
      ? ptToMm(el.fontSizePt ?? 14) * 0.2
      : 0
  const blockTop = modeOffset - ptToMm(el.baselineShiftPt ?? 0)

  const lines: LaidLine[] = []
  let baseline = blockTop + halfLeading + ascentMm

  paragraphs.forEach((para, pi) => {
    if (pi > 0) baseline += gapMm
    // Greedy wrap with remembered break opportunities (break-word fallback).
    const wrapped: RawChar[][] = []
    let cur: RawChar[] = []
    let curW = 0
    let lastBreak = -1 // index in cur after which a break is allowed
    const flush = (upto: number) => {
      wrapped.push(cur.slice(0, upto))
      cur = cur.slice(upto)
      curW = cur.reduce((s, c) => s + c.adv, 0)
      lastBreak = -1
      for (let i = 0; i + 1 < cur.length; i++) if (canBreakBetween(cur[i].ch, cur[i + 1].ch)) lastBreak = i + 1
    }
    for (const rc of para) {
      if (cur.length > 0 && curW + rc.adv > avail) {
        if (canBreakBetween(cur[cur.length - 1].ch, rc.ch)) flush(cur.length)
        else if (lastBreak > 0) flush(lastBreak)
        else flush(cur.length) // single long word: break mid-word
      }
      if (cur.length > 0 && canBreakBetween(cur[cur.length - 1].ch, rc.ch)) lastBreak = cur.length
      cur.push(rc)
      curW += rc.adv
    }
    wrapped.push(cur)

    wrapped.forEach((lineChars, li) => {
      const isLastOfPara = li === wrapped.length - 1
      // Trailing spaces hang at the end of a wrapped line (CSS behaviour).
      let chars = lineChars
      if (!isLastOfPara) {
        let end = chars.length
        while (end > 0 && chars[end - 1].ch === ' ') end--
        chars = chars.slice(0, end)
      }
      let width = chars.reduce((s, c) => s + c.adv, 0)
      let extraPerGap = 0
      if (align === 'justify' && !isLastOfPara && chars.length > 1 && width < avail) {
        extraPerGap = (avail - width) / (chars.length - 1)
        width = avail
      }
      let x = indentL
      if (align === 'center') x += (avail - width) / 2
      else if (align === 'right') x += avail - width
      const laid: LaidChar[] = []
      let cx = x
      chars.forEach((c, i) => {
        laid.push({ ch: c.ch, xMm: cx, advanceMm: c.adv + (i < chars.length - 1 ? extraPerGap : 0) })
        cx += c.adv + (i < chars.length - 1 ? extraPerGap : 0)
      })
      lines.push({ baselineMm: baseline, chars: laid, widthMm: width, xMm: x })
      baseline += lineAdvance
    })
  })

  if (colCount > 1 && lines.length > 0) {
    // Redistribute the wrapped lines into columns (CSS column-fill: balance,
    // capped by the lines that fit the box height). Lines keep their internal
    // spacing; each column restarts at the first line's baseline.
    const firstBaseline = lines[0].baselineMm
    const origBaselines = lines.map((l) => l.baselineMm)
    const maxLines = Math.max(1, Math.floor((el.h - blockTop) / lineAdvance))
    let chunk = Math.ceil(lines.length / colCount)
    if (chunk > maxLines) chunk = maxLines
    lines.forEach((line, i) => {
      const col = Math.floor(i / chunk)
      if (col === 0) return
      line.baselineMm = firstBaseline + (origBaselines[i] - origBaselines[col * chunk])
      const dx = col * (colWidth + colGap)
      line.xMm += dx
      for (const c of line.chars) c.xMm += dx
    })
  }

  return {
    lines,
    fontSizeMm: fsMm,
    underlineOffsetMm: (-metrics.underlinePosition / upem) * fsMm,
    underlineThicknessMm: Math.max(0.2, (metrics.underlineThickness / upem) * fsMm),
    strikeOffsetMm: metrics.strikeoutPosition !== undefined ? (-metrics.strikeoutPosition / upem) * fsMm : fsMm * 0.3,
    strikeThicknessMm: metrics.strikeoutSize !== undefined ? Math.max(0.2, (metrics.strikeoutSize / upem) * fsMm) : Math.max(0.2, fsMm * 0.05),
  }
}

/**
 * Vertical writing layout (v0.7.0), mirroring the editor's CSS
 * `writing-mode: vertical-rl; text-orientation: upright`: every character —
 * kanji, kana, Latin letters and digits alike — stays upright and advances
 * downward (縦中横方式; multi-digit grouping is not performed). Columns
 * progress right to left. Each character is emitted as its own LaidLine so
 * the existing per-char drawing path can place it; underline/strikethrough
 * bands are not drawn for vertical text.
 */
export function layoutVerticalText(el: El, metrics: FontMetricsLike, textOverride?: string): TextLayout {
  const rawText = textOverride ?? el.text ?? ''
  const modeScale = el.baselineMode ? 0.65 : 1
  const fsMm = ptToMm((el.fontSizePt ?? 14) * modeScale)
  const hScale = (el.hScale ?? 100) / 100
  const vScale = (el.vScale ?? 100) / 100
  const lh = el.lineHeight ?? 1.4
  const upem = metrics.unitsPerEm || 1000
  const ascentMm = (metrics.ascent / upem) * fsMm * vScale
  const colW = lh * fsMm * vScale
  const indentL = el.indentLeftMm ?? 0
  const indentR = el.indentRightMm ?? 0
  const align = el.align ?? 'left'

  interface VChar { ch: string; vAdv: number; gw: number }
  const segs = trackingSegments(rawText, el.tracking ?? 0, el.type === 'text' ? el.spans : undefined)
  const paragraphs: VChar[][] = [[]]
  for (const seg of segs) {
    const parts = seg.text.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) paragraphs.push([])
      for (const ch of part) {
        const trackMm = (seg.tracking / 1000) * fsMm * vScale
        paragraphs[paragraphs.length - 1].push({
          ch,
          vAdv: fsMm * vScale + trackMm,
          gw: (metrics.advanceOf(ch.codePointAt(0) ?? 0) / upem) * fsMm * hScale,
        })
      }
    })
  }

  const lines: LaidLine[] = []
  let colIndex = 0
  const colLeft = () => el.w - indentR - (colIndex + 1) * colW
  let column: { vc: VChar; top: number }[] = []
  let y = 0
  const flushColumn = () => {
    if (column.length === 0) return
    const usedH = column[column.length - 1].top + column[column.length - 1].vc.vAdv
    let shift = 0
    if (align === 'center') shift = Math.max(0, (el.h - usedH) / 2)
    else if (align === 'right') shift = Math.max(0, el.h - usedH)
    const left = colLeft()
    for (const { vc, top } of column) {
      const x = left + (colW - vc.gw) / 2
      lines.push({
        baselineMm: top + shift + ascentMm,
        chars: [{ ch: vc.ch, xMm: x, advanceMm: vc.vAdv }],
        widthMm: vc.gw,
        xMm: x,
      })
    }
    column = []
    y = 0
    colIndex++
  }
  for (const para of paragraphs) {
    for (const vc of para) {
      if (column.length > 0 && y + vc.vAdv > el.h + 0.01) flushColumn()
      column.push({ vc, top: y })
      y += vc.vAdv
    }
    flushColumn() // a paragraph break starts a new column
  }
  void indentL

  return {
    lines,
    fontSizeMm: fsMm,
    underlineOffsetMm: (-metrics.underlinePosition / upem) * fsMm,
    underlineThicknessMm: Math.max(0.2, (metrics.underlineThickness / upem) * fsMm),
    strikeOffsetMm: metrics.strikeoutPosition !== undefined ? (-metrics.strikeoutPosition / upem) * fsMm : fsMm * 0.3,
    strikeThicknessMm: metrics.strikeoutSize !== undefined ? Math.max(0.2, (metrics.strikeoutSize / upem) * fsMm) : Math.max(0.2, fsMm * 0.05),
  }
}

// ---- warped text ----

export interface WarpPoint { x: number; y: number; angleDeg: number }

type Pt2 = { x: number; y: number }

function quadAt(p0: Pt2, p1: Pt2, p2: Pt2, t: number): Pt2 {
  const u = 1 - t
  return { x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y }
}

function quadTangent(p0: Pt2, p1: Pt2, p2: Pt2, t: number): Pt2 {
  return { x: 2 * (1 - t) * (p1.x - p0.x) + 2 * t * (p2.x - p1.x), y: 2 * (1 - t) * (p1.y - p0.y) + 2 * t * (p2.y - p1.y) }
}

/** Control points of the warp path, mirroring warpPath() in logic.ts. */
function warpCurves(el: El): { quads: [Pt2, Pt2, Pt2][]; circle?: { cx: number; cy: number; r: number } } {
  const { kind, strength } = el.warp!
  const t = Math.min(100, Math.max(0, strength)) / 100
  const w = el.w
  const h = el.h
  switch (kind) {
    case 'arch-up': {
      const base = h * 0.78
      const bend = t * h * 0.9
      return { quads: [[{ x: 0, y: base }, { x: w / 2, y: base - 2 * bend }, { x: w, y: base }]] }
    }
    case 'arch-down': {
      const base = h * 0.22
      const bend = t * h * 0.9
      return { quads: [[{ x: 0, y: base }, { x: w / 2, y: base + 2 * bend }, { x: w, y: base }]] }
    }
    case 'wave': {
      const cy = h / 2
      const a = t * (h / 2)
      const q1: [Pt2, Pt2, Pt2] = [{ x: 0, y: cy }, { x: w / 4, y: cy - 2 * a }, { x: w / 2, y: cy }]
      // SVG "T" reflects the previous control point across the joint.
      const q2: [Pt2, Pt2, Pt2] = [{ x: w / 2, y: cy }, { x: (3 * w) / 4, y: cy + 2 * a }, { x: w, y: cy }]
      return { quads: [q1, q2] }
    }
    case 'circle': {
      const r = (Math.min(w, h) / 2) * (1 - 0.5 * t)
      return { quads: [], circle: { cx: w / 2, cy: h / 2, r } }
    }
  }
}

const SAMPLES = 240

function buildSampler(el: El): { length: number; at: (s: number) => WarpPoint } {
  const { quads, circle } = warpCurves(el)
  if (circle) {
    const length = 2 * Math.PI * circle.r
    return {
      length,
      at: (s: number) => {
        const th = circle.r > 0 ? s / circle.r : 0
        return {
          x: circle.cx + circle.r * Math.sin(th),
          y: circle.cy - circle.r * Math.cos(th),
          angleDeg: (th * 180) / Math.PI,
        }
      },
    }
  }
  // Sample every quadratic and build a cumulative arc-length table.
  const pts: { p: Pt2; tan: Pt2; acc: number }[] = []
  let acc = 0
  let prev: Pt2 | null = null
  for (const q of quads) {
    for (let i = 0; i <= SAMPLES; i++) {
      const t = i / SAMPLES
      const p = quadAt(q[0], q[1], q[2], t)
      if (prev) acc += Math.hypot(p.x - prev.x, p.y - prev.y)
      pts.push({ p, tan: quadTangent(q[0], q[1], q[2], t), acc })
      prev = p
    }
  }
  const length = acc
  return {
    length,
    at: (s: number) => {
      const target = Math.min(Math.max(s, 0), length)
      let lo = 0
      let hi = pts.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (pts[mid].acc < target) lo = mid + 1
        else hi = mid
      }
      const i = Math.max(1, lo)
      const a = pts[i - 1]
      const b = pts[i]
      const span = b.acc - a.acc || 1
      const f = Math.min(1, Math.max(0, (target - a.acc) / span))
      const x = a.p.x + (b.p.x - a.p.x) * f
      const y = a.p.y + (b.p.y - a.p.y) * f
      const tx = a.tan.x + (b.tan.x - a.tan.x) * f
      const ty = a.tan.y + (b.tan.y - a.tan.y) * f
      return { x, y, angleDeg: (Math.atan2(ty, tx) * 180) / Math.PI }
    },
  }
}

export interface WarpChar { ch: string; point: WarpPoint; advanceMm: number }

/**
 * Per-character positions for warped text, matching the editor's SVG
 * textPath (startOffset 50%, text-anchor middle, element-wide tracking).
 */
export function layoutWarpText(el: El, metrics: FontMetricsLike): { chars: WarpChar[]; fontSizeMm: number } {
  const fsMm = ptToMm(el.fontSizePt ?? 14)
  const upem = metrics.unitsPerEm || 1000
  const tracking = el.tracking ?? 0
  const chars = [...(el.text ?? '')]
  const advances = chars.map((ch) => ((metrics.advanceOf(ch.codePointAt(0) ?? 0) / upem) * fsMm) + (tracking / 1000) * fsMm)
  const total = advances.reduce((s, a) => s + a, 0)
  const sampler = buildSampler(el)
  let cursor = sampler.length / 2 - total / 2
  const out: WarpChar[] = chars.map((ch, i) => {
    const centre = cursor + advances[i] / 2
    cursor += advances[i]
    return { ch, point: sampler.at(centre), advanceMm: advances[i] }
  })
  return { chars: out, fontSizeMm: fsMm }
}

// ---- image cover fit ----

export interface CoverRect { x: number; y: number; w: number; h: number }

/**
 * Where the source image lands inside its frame, in element-local mm:
 * object-fit: cover (centred), then the editor's inner translate/scale
 * about the frame centre (imgX / imgY / imgScale).
 */
export function coverRect(el: El, natW: number, natH: number): CoverRect {
  const fw = el.w
  const fh = el.h
  if (natW <= 0 || natH <= 0 || fw <= 0 || fh <= 0) return { x: 0, y: 0, w: fw, h: fh }
  const cover = Math.max(fw / natW, fh / natH)
  const dw = natW * cover
  const dh = natH * cover
  const ox = (fw - dw) / 2
  const oy = (fh - dh) / 2
  const s = el.imgScale ?? 1
  const cx = fw / 2
  const cy = fh / 2
  const tx = el.imgX ?? 0
  const ty = el.imgY ?? 0
  return {
    x: cx + s * (ox - cx) + tx,
    y: cy + s * (oy - cy) + ty,
    w: dw * s,
    h: dh * s,
  }
}

/**
 * Drawn-image rect (element-local mm) for a cropped image (v0.7.0): the full
 * image is scaled so the crop region maps exactly onto the element frame;
 * the renderer clips to the frame/mask as usual.
 */
export function cropImageRect(el: El): CoverRect {
  const c = el.crop!
  return {
    x: (-c.x / c.w) * el.w,
    y: (-c.y / c.h) * el.h,
    w: el.w / c.w,
    h: el.h / c.h,
  }
}

/**
 * The crop region that reproduces the element's current cover-fit view
 * (coverRect incl. imgX/imgY/imgScale), used when the user first enters crop
 * mode so the picture does not jump. Fractions of the natural image.
 */
export function initialCropFromCover(el: El, natW: number, natH: number): { x: number; y: number; w: number; h: number } {
  if (natW <= 0 || natH <= 0 || el.w <= 0 || el.h <= 0) return { x: 0, y: 0, w: 1, h: 1 }
  const rect = coverRect(el, natW, natH)
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const x = clamp(-rect.x / rect.w)
  const y = clamp(-rect.y / rect.h)
  const w = clamp(Math.min(el.w / rect.w, 1 - x))
  const h = clamp(Math.min(el.h / rect.h, 1 - y))
  const r4 = (n: number) => Math.round(n * 10000) / 10000
  return { x: r4(x), y: r4(y), w: r4(Math.max(0.01, w)), h: r4(Math.max(0.01, h)) }
}

// ---- trim marks (Illustrator-style Japanese marks) ----

export interface MarkSegment { x1: number; y1: number; x2: number; y2: number }
export interface MarkCircle { x: number; y: number; r: number }
export interface ColorPatch { x: number; y: number; w: number; h: number; color: string; cmyk?: Cmyk }

export interface TrimMarks {
  segments: MarkSegment[]
  circles: MarkCircle[]
  patches: ColorPatch[]
  /** Margin (mm) the marks + bleed occupy beyond the trim box on every side. */
  marginMm: number
  lineWidthMm: number
}

/**
 * Japanese crop marks in the Illustrator style, in trim-local coordinates
 * (origin at the trim box's top-left, y down; marks live at negative /
 * overflowing coordinates). Corner marks are double lines, centre marks are
 * crosses with a centre line, and registration marks (circles with a
 * crosshair) sit diagonally outside the corners. A colour bar runs along
 * the top. Bleed is part of the geometry: marks start outside the bleed.
 */
export function trimMarks(wMm: number, hMm: number): TrimMarks {
  const gap = BLEED_MM + 3 // marks begin 3mm outside the bleed edge (6mm from trim)
  const len = 10 // visible length of each mark line
  const dbl = 1.2 // spacing of the double lines
  const segments: MarkSegment[] = []
  const seg = (x1: number, y1: number, x2: number, y2: number) => segments.push({ x1, y1, x2, y2 })

  // Corner marks: double lines pointing outward along both edges.
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      const cx = sx === 1 ? 0 : wMm
      const cy = sy === 1 ? 0 : hMm
      for (const off of [gap, gap + dbl]) {
        // horizontal pair (above/below the page, extending outward in x)
        seg(cx + sx * gap, cy - sy * off, cx + sx * (gap + len), cy - sy * off)
        // vertical pair (left/right of the page, extending outward in y)
        seg(cx - sx * off, cy + sy * gap, cx - sx * off, cy + sy * (gap + len))
      }
    }
  }
  // Centre marks: a centre line out from each edge midpoint + a crossbar.
  const midX = wMm / 2
  const midY = hMm / 2
  const cross = 3.5
  for (const sy of [1, -1]) {
    const yEdge = sy === 1 ? 0 : hMm
    seg(midX, yEdge - sy * gap, midX, yEdge - sy * (gap + len))
    seg(midX - cross, yEdge - sy * (gap + len / 2), midX + cross, yEdge - sy * (gap + len / 2))
  }
  for (const sx of [1, -1]) {
    const xEdge = sx === 1 ? 0 : wMm
    seg(xEdge - sx * gap, midY, xEdge - sx * (gap + len), midY)
    seg(xEdge - sx * (gap + len / 2), midY - cross, xEdge - sx * (gap + len / 2), midY + cross)
  }
  // Registration marks diagonally outside the corners.
  const circles: MarkCircle[] = []
  const regOff = gap + len / 2
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      const cx = (sx === 1 ? 0 : wMm) - sx * regOff
      const cy = (sy === 1 ? 0 : hMm) - sy * regOff
      circles.push({ x: cx, y: cy, r: 3 })
      seg(cx - 4.2, cy, cx + 4.2, cy)
      seg(cx, cy - 4.2, cx, cy + 4.2)
    }
  }
  // Colour bar along the top, centred, inside the marks margin.
  const patchDefs: { color: string; cmyk: Cmyk }[] = [
    { color: '#00a0e9', cmyk: { c: 1, m: 0, y: 0, k: 0 } },
    { color: '#e4007c', cmyk: { c: 0, m: 1, y: 0, k: 0 } },
    { color: '#fff100', cmyk: { c: 0, m: 0, y: 1, k: 0 } },
    { color: '#000000', cmyk: { c: 0, m: 0, y: 0, k: 1 } },
    { color: '#e60012', cmyk: { c: 0, m: 1, y: 1, k: 0 } },
    { color: '#009944', cmyk: { c: 1, m: 0, y: 1, k: 0 } },
    { color: '#1d2088', cmyk: { c: 1, m: 1, y: 0, k: 0 } },
    { color: '#bfbfbf', cmyk: { c: 0, m: 0, y: 0, k: 0.25 } },
    { color: '#808080', cmyk: { c: 0, m: 0, y: 0, k: 0.5 } },
    { color: '#404040', cmyk: { c: 0, m: 0, y: 0, k: 0.75 } },
  ]
  const pw = 8
  const ph = 4
  const totalW = patchDefs.length * pw
  const startX = (wMm - totalW) / 2
  const barY = -(gap + len + 1.5)
  const patches: ColorPatch[] = patchDefs.map((d, i) => ({ x: startX + i * pw, y: barY, w: pw, h: ph, color: d.color, cmyk: d.cmyk }))

  return {
    segments,
    circles,
    patches,
    marginMm: gap + len + ph + 3, // top needs room for the colour bar too; use the max on all sides
    lineWidthMm: 0.1,
  }
}

// ---- press sheets (cover sheet + body pages) ----

export interface PressPlacement {
  /** Index into project.pages, or null for the spine (no design). */
  pageIndex: number | null
  /** Face label for previews. */
  face: 'page' | 'back' | 'spine' | 'front'
  xMm: number
  wMm: number
}

export interface PressSheet {
  label: string
  wMm: number
  hMm: number
  isCover: boolean
  placements: PressPlacement[]
}

/**
 * Sheets of the press PDF: for perfect binding the cover comes first as one
 * sheet (back cover + spine + front cover, left to right — the outside of
 * the unfolded cover), followed by the body pages one per sheet. For saddle
 * stitching every page is its own sheet.
 */
export function pressSheets(project: Project): PressSheet[] {
  const s = project.settings
  const n = project.pages.length
  const sheets: PressSheet[] = []
  if (s.binding === 'perfect' && n >= 2) {
    const spine = spineWidthMm(n, s.paperId)
    sheets.push({
      label: '表紙（裏表紙＋背表紙＋表紙）',
      wMm: s.widthMm * 2 + spine,
      hMm: s.heightMm,
      isCover: true,
      placements: [
        { pageIndex: n - 1, face: 'back', xMm: 0, wMm: s.widthMm },
        { pageIndex: null, face: 'spine', xMm: s.widthMm, wMm: spine },
        { pageIndex: 0, face: 'front', xMm: s.widthMm + spine, wMm: s.widthMm },
      ],
    })
    for (let i = 1; i < n - 1; i++) {
      sheets.push({
        label: pageLabel(i, n),
        wMm: s.widthMm,
        hMm: s.heightMm,
        isCover: false,
        placements: [{ pageIndex: i, face: 'page', xMm: 0, wMm: s.widthMm }],
      })
    }
    return sheets
  }
  for (let i = 0; i < n; i++) {
    sheets.push({
      label: pageLabel(i, n),
      wMm: s.widthMm,
      hMm: s.heightMm,
      isCover: false,
      placements: [{ pageIndex: i, face: 'page', xMm: 0, wMm: s.widthMm }],
    })
  }
  return sheets
}

// ---- home printing: papers & imposition ----

export interface PaperSize { id: string; label: string; wMm: number; hMm: number }

// Landscape sheets: the long side is horizontal.
export const HOME_PAPERS: PaperSize[] = [
  { id: 'a4', label: 'A4（297×210mm）', wMm: 297, hMm: 210 },
  { id: 'a3', label: 'A3（420×297mm）', wMm: 420, hMm: 297 },
]

export function chooseHomePaper(spreadW: number, spreadH: number, prefId?: string): { paper: PaperSize; scale: number } {
  const margin = 10 // 5mm printer margin on every side
  const fits = (p: PaperSize) => spreadW <= p.wMm - margin && spreadH <= p.hMm - margin
  if (prefId) {
    const p = HOME_PAPERS.find((x) => x.id === prefId) ?? HOME_PAPERS[0]
    const scale = Math.min(1, (p.wMm - margin) / spreadW, (p.hMm - margin) / spreadH)
    return { paper: p, scale }
  }
  for (const p of HOME_PAPERS) if (fits(p)) return { paper: p, scale: 1 }
  const p = HOME_PAPERS[HOME_PAPERS.length - 1]
  return { paper: p, scale: Math.min((p.wMm - margin) / spreadW, (p.hMm - margin) / spreadH) }
}

export interface ImposedSheet {
  /** [left, right] page indices (0-based) or -1 for a padded blank. */
  front: [number, number]
  back: [number, number]
}

/**
 * Saddle-stitch booklet imposition. Page counts are padded with blanks up
 * to a multiple of 4. For right-bound books each spread is mirrored.
 * Sheet s (0-based), 1-based page numbers: front = [N-2s, 2s+1],
 * back = [2s+2, N-2s-1].
 */
export function imposition(pageCount: number, bindingSide: 'left' | 'right'): { sheets: ImposedSheet[]; paddedCount: number } {
  const padded = Math.max(4, Math.ceil(pageCount / 4) * 4)
  const sheets: ImposedSheet[] = []
  const idx = (oneBased: number) => (oneBased >= 1 && oneBased <= pageCount ? oneBased - 1 : -1)
  for (let s = 0; s < padded / 4; s++) {
    let front: [number, number] = [idx(padded - 2 * s), idx(2 * s + 1)]
    let back: [number, number] = [idx(2 * s + 2), idx(padded - 2 * s - 1)]
    if (bindingSide === 'right') {
      front = [front[1], front[0]]
      back = [back[1], back[0]]
    }
    sheets.push({ front, back })
  }
  return { sheets, paddedCount: padded }
}

/** Notes printed on the first sheet of the home PDF (also the subsetting source for its glyphs). */
export const HOME_NOTES_LINES = [
  '自宅印刷用・面付けPDFの印刷方法',
  '・プリンター設定で「両面印刷」を選び、綴じ方向は「短辺綴じ」にしてください（横向きの用紙を縦にめくる設定です）。',
  '・拡大縮小は「実際のサイズ（100%）」にしてください。「用紙に合わせる」を選ぶとサイズが変わります。',
  '・印刷した用紙をすべて重ね、中央で二つ折りにして、折り目をホチキス等で留めると中綴じの冊子になります。',
  '・ページ順は面付け済みです。印刷された順序を変えずに重ねてください。',
]
export const HOME_NOTES_PERFECT_LINES = [
  '自宅印刷用PDFの印刷方法（無線綴じ）',
  '・単ページ順に印刷されます。拡大縮小は「実際のサイズ（100%）」にしてください。',
  '・無線綴じの製本（背表紙の糊付け）は家庭では難しいため、印刷見本・確認用としてご利用ください。',
]

// ---- print checks ----

export type PrintCheckKind = 'dpi' | 'bleed' | 'margin' | 'pages' | 'spine'

export interface PrintCheck {
  kind: PrintCheckKind
  /** 0-based page index, or null for project-wide warnings. */
  pageIndex: number | null
  message: string
}

const KIND_LABEL: Record<El['type'], string> = {
  image: '画像',
  text: 'テキスト',
  rect: '矩形',
  ellipse: '楕円',
  line: '線',
  pagenum: 'ページ番号',
}

/**
 * Pre-print warnings (§3.6): images below 300dpi effective resolution,
 * elements that cross the trim edge without reaching the bleed edge
 * (bleed shortage), text outside the safety margin, and the page-count /
 * spine rules. Warnings never block the export.
 */
export function printChecks(project: Project, resolvedPages: El[][]): PrintCheck[] {
  const s = project.settings
  const out: PrintCheck[] = []
  for (const message of validatePageCount(s.binding, project.pages.length)) {
    out.push({ kind: 'pages', pageIndex: null, message })
  }
  if (s.binding === 'perfect') {
    for (const message of spineWarnings(project.pages.length, s.paperId)) {
      out.push({ kind: 'spine', pageIndex: null, message })
    }
  }
  const n = project.pages.length
  resolvedPages.forEach((els, pi) => {
    const label = pageLabel(pi, n)
    for (const el of els) {
      if (el.type === 'image') {
        const dpiW = effectiveDpi(el.natW, el.w / (el.imgScale ?? 1))
        const dpiH = effectiveDpi(el.natH, el.h / (el.imgScale ?? 1))
        const dpi = dpiW !== null && dpiH !== null ? Math.min(dpiW, dpiH) : dpiW ?? dpiH
        if (dpi !== null && dpi < 300) {
          out.push({
            kind: 'dpi',
            pageIndex: pi,
            message: `${label}ページの画像「${el.fileName ?? '画像'}」の実効解像度が約${dpi}dpiです（300dpi未満）`,
          })
        }
      }
      const b = rotatedBounds(el)
      // Bleed shortage: on any edge the element crosses the trim line but
      // ends inside the 3mm bleed zone, a white sliver may survive trimming.
      const shortage =
        (b.x < 0 && b.x > -BLEED_MM) ||
        (b.x + b.w > s.widthMm && b.x + b.w < s.widthMm + BLEED_MM) ||
        (b.y < 0 && b.y > -BLEED_MM) ||
        (b.y + b.h > s.heightMm && b.y + b.h < s.heightMm + BLEED_MM)
      const fullyOutside = b.x + b.w <= 0 || b.y + b.h <= 0 || b.x >= s.widthMm || b.y >= s.heightMm
      if (shortage || fullyOutside) {
        out.push({
          kind: 'bleed',
          pageIndex: pi,
          message: fullyOutside
            ? `${label}ページの${KIND_LABEL[el.type]}がページの外にあります（印刷されません）`
            : `${label}ページの${KIND_LABEL[el.type]}が仕上がり線をまたいでいますが、塗り足し（3mm）まで届いていません`,
        })
      } else if (el.type === 'text' || el.type === 'pagenum') {
        const m = s.marginMm
        if (b.x < m || b.y < m || b.x + b.w > s.widthMm - m || b.y + b.h > s.heightMm - m) {
          out.push({
            kind: 'margin',
            pageIndex: pi,
            message: `${label}ページの${KIND_LABEL[el.type]}が安全マージン（${m}mm）の外に出ています`,
          })
        }
      }
    }
  })
  return out
}

// ---- misc helpers ----

/** Decode a data URL into bytes + mime type. */
export function dataUrlToBytes(src: string): { bytes: Uint8Array; mime: string } | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(src)
  if (!m) return null
  const mime = m[1] ?? 'application/octet-stream'
  if (m[2]) {
    const bin = atob(m[3])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { bytes, mime }
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(m[3])), mime }
}

/** Characters that renderer-generated text (home-PDF notes) needs in the subsets. */
export const RENDERER_TEXT = [...HOME_NOTES_LINES, ...HOME_NOTES_PERFECT_LINES].join('')
