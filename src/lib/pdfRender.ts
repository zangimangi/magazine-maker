import {
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFPage,
  PDFName,
  PDFDict,
  PDFRef,
  rgb,
  cmyk,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
  setFillingRgbColor,
  setStrokingRgbColor,
  setFillingCmykColor,
  setStrokingCmykColor,
  setGraphicsState,
  setLineWidth,
  setDashPattern,
  moveTo,
  lineTo,
  appendBezierCurve,
  closePath,
  rectangle,
  fill,
  stroke,
  clip,
  endPath,
  drawObject,
  beginText,
  endText,
  setFontAndSize,
  setTextMatrix,
  showText,
  setTextRenderingMode,
  type PDFOperator,
} from 'pdf-lib'
import type { El, Project } from '../types'
import { BLEED_MM, effFontWeight, lineWidthPt, ptToMm } from './logic'
import {
  PT_PER_MM,
  coverRect,
  cropImageRect,
  elementMat,
  hexToRgb,
  hexToCmyk,
  layoutText,
  layoutVerticalText,
  layoutWarpText,
  matCompose,
  matScale,
  matTranslate,
  placementMat,
  pressSheets,
  trimMarks,
  chooseHomePaper,
  imposition,
  HOME_NOTES_LINES,
  HOME_NOTES_PERFECT_LINES,
  type FontMetricsLike,
  type Mat,
} from './pdf'

/**
 * Phase 4 (v0.6.0) PDF rendering on top of pdf-lib. Everything is drawn in
 * element-local millimetre coordinates (origin top-left, y down — exactly
 * like the editor) under a composed placement ∘ element transformation
 * matrix, so rotation / flip / scaling behave identically to the canvas.
 */

export type ColorMode = 'rgb' | 'cmyk'

export interface FontAsset {
  font: PDFFont
  metrics: FontMetricsLike
}

export type ImageAsset =
  | { kind: 'lib'; image: PDFImage }
  | { kind: 'raw'; ref: PDFRef; w: number; h: number }

export interface RenderAssets {
  /** Key: `${familyId}:${400|700}`. */
  fonts: Map<string, FontAsset>
  images: Map<string, ImageAsset>
  mode: ColorMode
}

/** PDF family id for an element's fontFamily value. */
export function pdfFamilyId(fontFamily: string | undefined): string {
  switch (fontFamily) {
    case 'noto-sans': return 'noto-sans'
    case 'noto-serif': return 'noto-serif'
    case 'zenkaku': return 'zenkaku'
    case 'shippori': return 'shippori'
    case 'kaisei': return 'kaisei'
    case 'serif': return 'noto-serif' // device serif falls back to Noto Serif JP in PDF
    case 'sans':
    default: return 'noto-sans' // device sans falls back to Noto Sans JP in PDF
  }
}

export function fontKeyFor(el: Pick<El, 'fontFamily' | 'fontWeight' | 'bold'>): string {
  const bucket = effFontWeight(el as El) >= 600 ? 700 : 400
  return `${pdfFamilyId(el.fontFamily)}:${bucket}`
}

function fontAssetFor(ctx: RenderAssets, el: Pick<El, 'fontFamily' | 'fontWeight' | 'bold'>): FontAsset {
  const asset = ctx.fonts.get(fontKeyFor(el)) ?? ctx.fonts.get('noto-sans:400') ?? [...ctx.fonts.values()][0]
  if (!asset) throw new Error('埋め込みフォントがありません')
  return asset
}

// ---- low-level helpers ----

type Ops = PDFOperator[]

function fillColorOps(ctx: RenderAssets, hex: string | undefined, fallback = '#222222'): Ops {
  if (ctx.mode === 'cmyk') {
    const c = hexToCmyk(hex, fallback)
    return [setFillingCmykColor(c.c, c.m, c.y, c.k)]
  }
  const c = hexToRgb(hex, fallback)
  return [setFillingRgbColor(c.r, c.g, c.b)]
}

function strokeColorOps(ctx: RenderAssets, hex: string | undefined, fallback = '#222222'): Ops {
  if (ctx.mode === 'cmyk') {
    const c = hexToCmyk(hex, fallback)
    return [setStrokingCmykColor(c.c, c.m, c.y, c.k)]
  }
  const c = hexToRgb(hex, fallback)
  return [setStrokingRgbColor(c.r, c.g, c.b)]
}

function regColorStrokeOps(ctx: RenderAssets): Ops {
  // Registration colour: 100% of every plate in CMYK, plain black in RGB.
  return ctx.mode === 'cmyk' ? [setStrokingCmykColor(1, 1, 1, 1)] : [setStrokingRgbColor(0, 0, 0)]
}

/** The page's Resources dict, created when missing. */
function pageResources(page: PDFPage): PDFDict {
  let resources = page.node.Resources()
  if (!(resources instanceof PDFDict)) {
    resources = page.doc.context.obj({})
    page.node.set(PDFName.of('Resources'), resources)
  }
  return resources
}

/** Find or create the resource name for a ref under a resource category. */
function ensureResourceName(page: PDFPage, category: 'XObject' | 'ExtGState' | 'Font', ref: PDFRef, prefix: string): string {
  const doc = page.doc
  const resources = pageResources(page)
  let dict = resources.get(PDFName.of(category))
  if (!(dict instanceof PDFDict)) {
    dict = doc.context.obj({})
    resources.set(PDFName.of(category), dict)
  }
  const d = dict as PDFDict
  for (const [key, val] of d.entries()) {
    if (val === ref) return key.decodeText()
  }
  let i = 0
  let name = `${prefix}${i}`
  while (d.get(PDFName.of(name))) name = `${prefix}${++i}`
  d.set(PDFName.of(name), ref)
  return name
}

const gsCache = new WeakMap<PDFPage, Map<string, string>>()

/** ExtGState name for a constant alpha on this page (ca = CA = alpha). */
function opacityStateName(page: PDFPage, alpha: number): string {
  let per = gsCache.get(page)
  if (!per) { per = new Map(); gsCache.set(page, per) }
  const key = alpha.toFixed(3)
  const hit = per.get(key)
  if (hit) return hit
  const doc = page.doc
  const ref = doc.context.register(doc.context.obj({ Type: 'ExtGState', ca: alpha, CA: alpha }))
  const name = ensureResourceName(page, 'ExtGState', ref, 'GsA')
  per.set(key, name)
  return name
}

const fontKeyCache = new WeakMap<PDFPage, Map<string, string>>()

/**
 * Resource name of an embedded font on this page. pdf-lib registers the
 * font in the page resources the first time drawText uses it, so probe with
 * an invisible space off-page, then look the name up by ref.
 */
function fontResourceName(page: PDFPage, asset: FontAsset, probe: string): string {
  let per = fontKeyCache.get(page)
  if (!per) { per = new Map(); fontKeyCache.set(page, per) }
  const id = asset.font.ref.toString()
  const hit = per.get(id)
  if (hit) return hit
  page.drawText(probe || ' ', { font: asset.font, size: 1, x: -500, y: -500 })
  const dict = pageResources(page).get(PDFName.of('Font'))
  let name = ''
  if (dict instanceof PDFDict) {
    for (const [key, val] of dict.entries()) {
      if (val === asset.font.ref) { name = key.decodeText(); break }
    }
  }
  if (!name) throw new Error('フォントのリソース登録に失敗しました')
  per.set(id, name)
  return name
}

// ---- paths (element-local mm, y down) ----

const KAPPA = 0.5522847498

function ellipsePathOps(cx: number, cy: number, rx: number, ry: number): Ops {
  const kx = KAPPA * rx
  const ky = KAPPA * ry
  return [
    moveTo(cx + rx, cy),
    appendBezierCurve(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
    appendBezierCurve(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
    appendBezierCurve(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
    appendBezierCurve(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
    closePath(),
  ]
}

function roundedRectPathOps(x: number, y: number, w: number, h: number, r: number): Ops {
  const rr = Math.min(r, w / 2, h / 2)
  if (rr <= 0) return [rectangle(x, y, w, h)]
  const k = KAPPA * rr
  return [
    moveTo(x + rr, y),
    lineTo(x + w - rr, y),
    appendBezierCurve(x + w - rr + k, y, x + w, y + rr - k, x + w, y + rr),
    lineTo(x + w, y + h - rr),
    appendBezierCurve(x + w, y + h - rr + k, x + w - rr + k, y + h, x + w - rr, y + h),
    lineTo(x + rr, y + h),
    appendBezierCurve(x + rr - k, y + h, x, y + h - rr + k, x, y + h - rr),
    lineTo(x, y + rr),
    appendBezierCurve(x, y + rr - k, x + rr - k, y, x + rr, y),
    closePath(),
  ]
}

function starPathOps(w: number, h: number): Ops {
  const ops: Ops = []
  for (let i = 0; i < 10; i++) {
    const ang = ((-90 + i * 36) * Math.PI) / 180
    const rad = i % 2 === 0 ? 0.5 : 0.191
    const px = w * (0.5 + rad * Math.cos(ang))
    const py = h * (0.5 + rad * Math.sin(ang))
    ops.push(i === 0 ? moveTo(px, py) : lineTo(px, py))
  }
  ops.push(closePath())
  return ops
}

/** Clip / silhouette path for an image frame or mask shape, element-local. */
function framePathOps(el: El, rect: { x: number; y: number; w: number; h: number }): Ops {
  if (!el.mask) return [rectangle(rect.x, rect.y, rect.w, rect.h)]
  switch (el.mask.shape) {
    case 'circle': {
      // CSS circle(50%): radius resolves against sqrt(w^2+h^2)/sqrt(2).
      const r = Math.sqrt(el.w * el.w + el.h * el.h) / (2 * Math.SQRT2)
      return ellipsePathOps(el.w / 2, el.h / 2, r, r)
    }
    case 'ellipse':
      return ellipsePathOps(el.w / 2, el.h / 2, el.w / 2, el.h / 2)
    case 'rounded':
      return roundedRectPathOps(0, 0, el.w, el.h, el.mask.radiusMm ?? 5)
    case 'star':
      return starPathOps(el.w, el.h)
  }
}

// ---- element drawing (all in element-local mm coordinates) ----

interface DrawOpts {
  /** Press mode: extend edge-touching frames into the bleed (rotation 0 only). */
  bleedExtend: boolean
  pageW: number
  pageH: number
}

function bleedFrame(el: El, opts: DrawOpts): { x: number; y: number; w: number; h: number } {
  const frame = { x: 0, y: 0, w: el.w, h: el.h }
  if (!opts.bleedExtend || el.rotation !== 0) return frame
  const tol = 0.5
  if (el.x <= tol) { frame.x = -BLEED_MM; frame.w += BLEED_MM }
  if (el.y <= tol) { frame.y = -BLEED_MM; frame.h += BLEED_MM }
  if (el.x + el.w >= opts.pageW - tol) frame.w += BLEED_MM
  if (el.y + el.h >= opts.pageH - tol) frame.h += BLEED_MM
  return frame
}

function shadowSilhouette(page: PDFPage, ctx: RenderAssets, el: El, opts: DrawOpts) {
  if (!el.shadow) return
  const alpha = (Math.min(100, Math.max(0, el.shadow.opacity)) / 100) * ((el.opacity ?? 100) / 100)
  if (alpha <= 0) return
  const frame = bleedFrame(el, opts)
  const ops: Ops = [
    pushGraphicsState(),
    concatTransformationMatrix(...matTranslate(el.shadow.dx, el.shadow.dy)),
    setGraphicsState(opacityStateName(page, alpha)),
    ...(ctx.mode === 'cmyk' ? [setFillingCmykColor(0, 0, 0, 1)] : [setFillingRgbColor(0, 0, 0)]),
  ]
  if (el.type === 'image') ops.push(...framePathOps(el, frame))
  else if (el.type === 'ellipse') ops.push(...ellipsePathOps(el.w / 2, el.h / 2, el.w / 2, el.h / 2))
  else if (el.type === 'line') ops.push(rectangle(0, -ptToMm(lineWidthPt(el)) / 2, el.w, ptToMm(lineWidthPt(el))))
  else ops.push(rectangle(frame.x, frame.y, frame.w, frame.h)) // rect & text: box silhouette
  ops.push(fill(), popGraphicsState())
  page.pushOperators(...ops)
}

function drawImageEl(page: PDFPage, ctx: RenderAssets, el: El, opts: DrawOpts) {
  if (!el.src) return
  const asset = ctx.images.get(el.src)
  if (!asset) return
  const ref = asset.kind === 'lib' ? asset.image.ref : asset.ref
  const natW = el.natW ?? (asset.kind === 'lib' ? asset.image.width : asset.w)
  const natH = el.natH ?? (asset.kind === 'lib' ? asset.image.height : asset.h)
  const rect = el.crop ? cropImageRect(el) : coverRect(el, natW, natH)
  const frame = bleedFrame(el, opts)
  const name = ensureResourceName(page, 'XObject', ref, 'Im')
  const ops: Ops = [pushGraphicsState(), ...framePathOps(el, frame), clip(), endPath(), pushGraphicsState()]
  if ((el.opacity ?? 100) < 100) ops.push(setGraphicsState(opacityStateName(page, (el.opacity ?? 100) / 100)))
  // Unit square -> cover rect, with the image's top edge at rect.y (y-down space).
  const cm: Mat = [rect.w, 0, 0, -rect.h, rect.x, rect.y + rect.h]
  ops.push(concatTransformationMatrix(...cm), drawObject(name), popGraphicsState(), popGraphicsState())
  page.pushOperators(...ops)
}

function drawShapeEl(page: PDFPage, ctx: RenderAssets, el: El, opts: DrawOpts) {
  const frame = bleedFrame(el, opts)
  const isEllipse = el.type === 'ellipse'
  const hasFill = !el.noFill
  const swPt = el.strokeWidthPt ?? 0
  const hasStroke = swPt > 0
  if (!hasFill && !hasStroke) return
  const swMm = ptToMm(swPt)
  const path: Ops = isEllipse
    ? ellipsePathOps(frame.x + frame.w / 2, frame.y + frame.h / 2, frame.w / 2, frame.h / 2)
    : [rectangle(frame.x, frame.y, frame.w, frame.h)]
  // CSS borders sit inside the box (border-box), so the stroke path is
  // inset by half the stroke width instead of centred on the edge.
  const inset = swMm / 2
  const strokePath: Ops = isEllipse
    ? ellipsePathOps(frame.x + frame.w / 2, frame.y + frame.h / 2, Math.max(0.1, frame.w / 2 - inset), Math.max(0.1, frame.h / 2 - inset))
    : [rectangle(frame.x + inset, frame.y + inset, Math.max(0.1, frame.w - swMm), Math.max(0.1, frame.h - swMm))]
  const ops: Ops = [pushGraphicsState()]
  if ((el.opacity ?? 100) < 100) ops.push(setGraphicsState(opacityStateName(page, (el.opacity ?? 100) / 100)))
  if (hasFill) {
    ops.push(...path, ...fillColorOps(ctx, el.fill, '#cccccc'), fill())
  }
  if (hasStroke) {
    ops.push(...strokePath, ...strokeColorOps(ctx, el.stroke), setLineWidth(swMm))
    if (el.dashed) ops.push(setDashPattern([swMm * 2.2, swMm * 1.6], 0))
    ops.push(stroke())
  }
  ops.push(popGraphicsState())
  page.pushOperators(...ops)
}

function drawLineEl(page: PDFPage, ctx: RenderAssets, el: El) {
  const lwMm = ptToMm(lineWidthPt(el))
  const ops: Ops = [pushGraphicsState()]
  if ((el.opacity ?? 100) < 100) ops.push(setGraphicsState(opacityStateName(page, (el.opacity ?? 100) / 100)))
  ops.push(...strokeColorOps(ctx, el.stroke))
  ops.push(setLineWidth(lwMm))
  // The editor paints the dash as a 6px-on / 5px-off gradient at 96dpi.
  if (el.dashed) ops.push(setDashPattern([1.59, 1.32], 0))
  ops.push(moveTo(0, el.h / 2), lineTo(el.w, el.h / 2), stroke(), popGraphicsState())
  page.pushOperators(...ops)
}

interface CharDraw { ch: string; mat: Mat }

function drawTextOps(
  page: PDFPage,
  ctx: RenderAssets,
  el: El,
  asset: FontAsset,
  chars: CharDraw[],
  fontSizeMm: number,
  colorHex: string | undefined,
  alpha: number,
  colorOverride?: string,
) {
  if (chars.length === 0) return
  const name = fontResourceName(page, asset, chars[0].ch)
  const ops: Ops = [pushGraphicsState()]
  if (alpha < 1) ops.push(setGraphicsState(opacityStateName(page, alpha)))
  ops.push(...fillColorOps(ctx, colorOverride ?? colorHex))
  const strokeW = colorOverride ? 0 : (el.textStrokePt ?? 0)
  if (strokeW > 0) {
    ops.push(...strokeColorOps(ctx, el.textStrokeColor ?? colorHex))
    ops.push(setLineWidth(ptToMm(strokeW)))
    ops.push(setTextRenderingMode(2)) // fill + stroke
  }
  ops.push(beginText(), setFontAndSize(name, fontSizeMm))
  for (const c of chars) {
    ops.push(setTextMatrix(...c.mat), showText(asset.font.encodeText(c.ch)))
  }
  ops.push(endText())
  if (strokeW > 0) ops.push(setTextRenderingMode(0))
  ops.push(popGraphicsState())
  page.pushOperators(...ops)
}

function drawTextEl(page: PDFPage, ctx: RenderAssets, el: El, pagenumText?: string) {
  const asset = fontAssetFor(ctx, el)
  const alpha = (el.opacity ?? 100) / 100
  const hScale = (el.hScale ?? 100) / 100
  const vScale = (el.vScale ?? 100) / 100

  const buildChars = (layout: ReturnType<typeof layoutText>): CharDraw[] => {
    const out: CharDraw[] = []
    for (const line of layout.lines) {
      for (const c of line.chars) {
        const m = matCompose(matTranslate(c.xMm, line.baselineMm), matScale(hScale, -vScale))
        out.push({ ch: c.ch, mat: m })
      }
    }
    return out
  }

  if (el.warp) {
    const { chars, fontSizeMm } = layoutWarpText(el, asset.metrics)
    const shiftMm = ptToMm(el.baselineShiftPt ?? 0)
    const draws: CharDraw[] = chars.map((c) => {
      const glyphAdv = c.advanceMm - ((el.tracking ?? 0) / 1000) * fontSizeMm
      let m = matTranslate(c.point.x, c.point.y - shiftMm)
      m = matCompose(m, [Math.cos((c.point.angleDeg * Math.PI) / 180), Math.sin((c.point.angleDeg * Math.PI) / 180), -Math.sin((c.point.angleDeg * Math.PI) / 180), Math.cos((c.point.angleDeg * Math.PI) / 180), 0, 0])
      m = matCompose(m, matScale(1, -1))
      m = matCompose(m, matTranslate(-glyphAdv / 2, 0))
      return { ch: c.ch, mat: m }
    })
    if (el.shadow && alpha > 0) {
      const sAlpha = (Math.min(100, Math.max(0, el.shadow.opacity)) / 100) * alpha
      const shifted = draws.map((d) => ({ ch: d.ch, mat: matCompose(matTranslate(el.shadow!.dx, el.shadow!.dy), d.mat) }))
      drawTextOps(page, ctx, el, asset, shifted, fontSizeMm, el.color, sAlpha, '#000000')
    }
    drawTextOps(page, ctx, el, asset, draws, fontSizeMm, el.color, alpha)
    return
  }

  const layout = el.writingMode === 'vertical'
    ? layoutVerticalText(el, asset.metrics, el.type === 'pagenum' ? pagenumText : undefined)
    : layoutText(el, asset.metrics, el.type === 'pagenum' ? pagenumText : undefined)
  const draws = buildChars(layout)
  if (el.shadow && alpha > 0) {
    const sAlpha = (Math.min(100, Math.max(0, el.shadow.opacity)) / 100) * alpha
    const shifted = draws.map((d) => ({ ch: d.ch, mat: matCompose(matTranslate(el.shadow!.dx, el.shadow!.dy), d.mat) }))
    drawTextOps(page, ctx, el, asset, shifted, layout.fontSizeMm, el.color, sAlpha, '#000000')
  }
  drawTextOps(page, ctx, el, asset, draws, layout.fontSizeMm, el.color, alpha)

  // Underline / strikethrough bands. (Not drawn for vertical text: the bands
  // would run along the column side in CSS, which this layout does not model.)
  if ((el.underline || el.strikethrough) && alpha > 0 && el.writingMode !== 'vertical') {
    const ops: Ops = [pushGraphicsState()]
    if (alpha < 1) ops.push(setGraphicsState(opacityStateName(page, alpha)))
    ops.push(...fillColorOps(ctx, el.color))
    for (const line of layout.lines) {
      if (line.chars.length === 0) continue
      if (el.underline) ops.push(rectangle(line.xMm, line.baselineMm + layout.underlineOffsetMm, line.widthMm, layout.underlineThicknessMm))
      if (el.strikethrough) ops.push(rectangle(line.xMm, line.baselineMm - layout.strikeOffsetMm, line.widthMm, layout.strikeThicknessMm))
    }
    ops.push(fill(), popGraphicsState())
    page.pushOperators(...ops)
  }
}

/** Draw one page's resolved elements under the given placement matrix. */
export function drawPageContent(
  page: PDFPage,
  ctx: RenderAssets,
  els: El[],
  placement: Mat,
  opts: DrawOpts,
  pagenumTextFor?: (el: El) => string | undefined,
) {
  for (const el of els) {
    const total = matCompose(placement, elementMat(el))
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...total))
    if (el.type !== 'text' && el.type !== 'pagenum') shadowSilhouette(page, ctx, el, opts)
    switch (el.type) {
      case 'image': drawImageEl(page, ctx, el, opts); break
      case 'rect':
      case 'ellipse': drawShapeEl(page, ctx, el, opts); break
      case 'line': drawLineEl(page, ctx, el); break
      case 'text':
      case 'pagenum': drawTextEl(page, ctx, el, el.type === 'pagenum' ? pagenumTextFor?.(el) : undefined); break
    }
    page.pushOperators(popGraphicsState())
  }
}

// ---- trim marks drawing ----

/**
 * Draw the Illustrator-style Japanese trim marks around a trim box whose
 * top-left corner sits at (trimXPt, trimTopPt) in PDF points.
 */
export function drawTrimMarks(page: PDFPage, ctx: RenderAssets, trimXPt: number, trimTopPt: number, wMm: number, hMm: number) {
  const marks = trimMarks(wMm, hMm)
  const k = PT_PER_MM
  const px = (xMm: number) => trimXPt + xMm * k
  const py = (yMm: number) => trimTopPt - yMm * k
  const ops: Ops = [pushGraphicsState(), ...regColorStrokeOps(ctx), setLineWidth(marks.lineWidthMm * k)]
  for (const s of marks.segments) ops.push(moveTo(px(s.x1), py(s.y1)), lineTo(px(s.x2), py(s.y2)), stroke())
  for (const c of marks.circles) ops.push(...ellipsePathOps(px(c.x), py(c.y), c.r * k, c.r * k), stroke())
  ops.push(popGraphicsState())
  page.pushOperators(...ops)
  // Colour bar patches.
  for (const p of marks.patches) {
    const ops2: Ops = [pushGraphicsState()]
    if (ctx.mode === 'cmyk' && p.cmyk) ops2.push(setFillingCmykColor(p.cmyk.c, p.cmyk.m, p.cmyk.y, p.cmyk.k))
    else {
      const c = hexToRgb(p.color)
      ops2.push(setFillingRgbColor(c.r, c.g, c.b))
    }
    ops2.push(rectangle(px(p.x), py(p.y + p.h), p.w * k, p.h * k), fill(), popGraphicsState())
    page.pushOperators(...ops2)
  }
}

// ---- document builders ----

function setMetadata(doc: PDFDocument, project: Project, ctx: RenderAssets, kindLabel: string) {
  doc.setTitle(project.name)
  doc.setCreator('Magazine Maker')
  doc.setProducer('Magazine Maker v0.6.1')
  doc.setSubject(
    ctx.mode === 'cmyk'
      ? `${kindLabel}（簡易CMYK変換で出力: 写真は近似変換のため色再現は保証されません）`
      : kindLabel,
  )
}

/** 1. Viewing PDF: every page at trim size, in order. */
export function buildViewingPdf(doc: PDFDocument, project: Project, resolved: El[][], ctx: RenderAssets) {
  const s = project.settings
  const wPt = s.widthMm * PT_PER_MM
  const hPt = s.heightMm * PT_PER_MM
  resolved.forEach((els) => {
    const page = doc.addPage([wPt, hPt])
    drawPageContent(page, ctx, els, placementMat(0, hPt, 1), { bleedExtend: false, pageW: s.widthMm, pageH: s.heightMm })
  })
  setMetadata(doc, project, ctx, '閲覧用PDF')
}

/** 2. Press PDF: bleed + Japanese trim marks; perfect binding gets a cover sheet. */
export function buildPressPdf(doc: PDFDocument, project: Project, resolved: El[][], ctx: RenderAssets) {
  const s = project.settings
  const sheets = pressSheets(project)
  for (const sheet of sheets) {
    const marks = trimMarks(sheet.wMm, sheet.hMm)
    const pageW = (sheet.wMm + marks.marginMm * 2) * PT_PER_MM
    const pageH = (sheet.hMm + marks.marginMm * 2) * PT_PER_MM
    const page = doc.addPage([pageW, pageH])
    const trimX = marks.marginMm * PT_PER_MM
    const trimTop = pageH - marks.marginMm * PT_PER_MM
    const sheetPlacement = placementMat(trimX, trimTop, 1)
    for (const pl of sheet.placements) {
      if (pl.pageIndex === null) continue
      const facePlacement = matCompose(sheetPlacement, matTranslate(pl.xMm, 0))
      drawPageContent(page, ctx, resolved[pl.pageIndex], facePlacement, { bleedExtend: true, pageW: s.widthMm, pageH: s.heightMm })
    }
    drawTrimMarks(page, ctx, trimX, trimTop, sheet.wMm, sheet.hMm)
  }
  setMetadata(doc, project, ctx, '入稿用PDF')
}

/** One notes page (A4 portrait) for the home PDF, drawn with the sans font. */
function drawNotesPage(doc: PDFDocument, ctx: RenderAssets, lines: string[], scaleNote?: string) {
  const wMm = 210
  const hMm = 297
  const page = doc.addPage([wMm * PT_PER_MM, hMm * PT_PER_MM])
  const placement = placementMat(0, hMm * PT_PER_MM, 1)
  const title: El = {
    id: 'notes-title', type: 'text', x: 20, y: 20, w: 170, h: 12, rotation: 0,
    text: lines[0], fontSizePt: 16, bold: true, color: '#222222',
  }
  const bodyLines = [...lines.slice(1)]
  if (scaleNote) bodyLines.push(scaleNote)
  const body: El = {
    id: 'notes-body', type: 'text', x: 20, y: 36, w: 170, h: 200, rotation: 0,
    text: bodyLines.join('\n'), fontSizePt: 11, color: '#222222', lineHeight: 1.9,
  }
  drawPageContent(page, ctx, [title, body], placement, { bleedExtend: false, pageW: wMm, pageH: hMm })
}

/** 3. Home / imposition PDF. */
export function buildHomePdf(doc: PDFDocument, project: Project, resolved: El[][], ctx: RenderAssets, paperPref?: string) {
  const s = project.settings
  if (s.binding === 'perfect') {
    const { paper, scale } = chooseHomePaper(s.widthMm, s.heightMm, paperPref)
    drawNotesPage(doc, ctx, HOME_NOTES_PERFECT_LINES, scale < 1 ? `※ この用紙では ${Math.round(scale * 100)}% に縮小されています。` : undefined)
    const pwPt = paper.wMm * PT_PER_MM
    const phPt = paper.hMm * PT_PER_MM
    resolved.forEach((els) => {
      const page = doc.addPage([pwPt, phPt])
      const ox = (pwPt - s.widthMm * PT_PER_MM * scale) / 2
      const top = (phPt + s.heightMm * PT_PER_MM * scale) / 2
      drawPageContent(page, ctx, els, placementMat(ox, top, scale), { bleedExtend: false, pageW: s.widthMm, pageH: s.heightMm })
    })
    setMetadata(doc, project, ctx, '自宅用PDF（無線綴じ・単ページ順）')
    return
  }
  const spreadW = s.widthMm * 2
  const { paper, scale } = chooseHomePaper(spreadW, s.heightMm, paperPref)
  const { sheets } = imposition(project.pages.length, s.bindingSide)
  drawNotesPage(doc, ctx, HOME_NOTES_LINES, scale < 1 ? `※ この用紙では ${Math.round(scale * 100)}% に縮小されています。` : undefined)
  const pwPt = paper.wMm * PT_PER_MM
  const phPt = paper.hMm * PT_PER_MM
  const ox = (pwPt - spreadW * PT_PER_MM * scale) / 2
  const top = (phPt + s.heightMm * PT_PER_MM * scale) / 2
  for (const sheet of sheets) {
    for (const side of [sheet.front, sheet.back]) {
      const page = doc.addPage([pwPt, phPt])
      side.forEach((pi, slot) => {
        if (pi < 0) return
        const place = placementMat(ox + slot * s.widthMm * PT_PER_MM * scale, top, scale)
        drawPageContent(page, ctx, resolved[pi], place, { bleedExtend: false, pageW: s.widthMm, pageH: s.heightMm })
      })
    }
  }
  setMetadata(doc, project, ctx, '自宅用PDF（中綴じ面付け）')
}

export { rgb, cmyk, PDFDocument }
