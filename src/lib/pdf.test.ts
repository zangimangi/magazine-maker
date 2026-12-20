import { describe, it, expect } from 'vitest'
import type { El, Project } from '../types'
import {
  chooseHomePaper,
  coverRect,
  cropImageRect,
  initialCropFromCover,
  layoutVerticalText,
  elementMat,
  hexToRgb,
  imposition,
  layoutText,
  layoutWarpText,
  matCompose,
  placementMat,
  pressSheets,
  printChecks,
  rgbToCmyk,
  rotatedBounds,
  trimMarks,
  type FontMetricsLike,
} from './pdf'

const el = (patch: Partial<El>): El => ({ id: 'e1', type: 'rect', x: 0, y: 0, w: 10, h: 10, rotation: 0, ...patch })

/** Fake metrics: CJK advances 1000 units, ASCII 500, space 250; upem 1000. */
const fakeMetrics: FontMetricsLike = {
  unitsPerEm: 1000,
  ascent: 800,
  descent: -200,
  underlinePosition: -100,
  underlineThickness: 50,
  advanceOf: (cp: number) => (cp === 0x20 ? 250 : cp < 0x80 ? 500 : 1000),
}

const project = (patch: Partial<Project> = {}): Project => ({
  id: 'p1',
  name: 'テスト',
  settings: { widthMm: 210, heightMm: 297, orientation: 'portrait', bindingSide: 'left', binding: 'saddle', paperId: 'standard', marginMm: 5 },
  pages: Array.from({ length: 8 }, (_, i) => ({ id: `pg${i}`, elements: [] })),
  createdAt: 0,
  updatedAt: 0,
  ...patch,
})

describe('colors', () => {
  it('hexToRgb parses and falls back', () => {
    expect(hexToRgb('#ff0000')).toEqual({ r: 1, g: 0, b: 0 })
    expect(hexToRgb(undefined)).toEqual(hexToRgb('#222222'))
    expect(hexToRgb('zzz')).toEqual(hexToRgb('#222222'))
  })
  it('rgbToCmyk converts primaries, white and black', () => {
    expect(rgbToCmyk({ r: 1, g: 0, b: 0 })).toEqual({ c: 0, m: 1, y: 1, k: 0 })
    expect(rgbToCmyk({ r: 0, g: 0, b: 0 })).toEqual({ c: 0, m: 0, y: 0, k: 1 })
    expect(rgbToCmyk({ r: 1, g: 1, b: 1 })).toEqual({ c: 0, m: 0, y: 0, k: 0 })
    const gray = rgbToCmyk({ r: 0.5, g: 0.5, b: 0.5 })
    expect(gray.c).toBe(0)
    expect(gray.k).toBeCloseTo(0.5)
  })
})

describe('matrices', () => {
  it('placementMat maps page mm (y down) to PDF pt (y up)', () => {
    const m = placementMat(0, 297 * (72 / 25.4), 1)
    const apply = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    expect(apply(0, 0)[1]).toBeCloseTo(297 * (72 / 25.4)) // top-left -> top
    expect(apply(0, 297)[1]).toBeCloseTo(0) // bottom-left -> 0
    expect(apply(210, 0)[0]).toBeCloseTo(210 * (72 / 25.4))
  })
  it('elementMat is a pure translation when unrotated and unflipped', () => {
    const m = elementMat(el({ x: 10, y: 20, w: 30, h: 40 }))
    expect(m[0]).toBeCloseTo(1)
    expect(m[3]).toBeCloseTo(1)
    expect(m[4]).toBeCloseTo(10)
    expect(m[5]).toBeCloseTo(20)
  })
  it('elementMat rotates 90 degrees about the centre', () => {
    const m = elementMat(el({ x: 0, y: 0, w: 20, h: 10, rotation: 90 }))
    const apply = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    // centre stays put
    expect(apply(10, 5)[0]).toBeCloseTo(10)
    expect(apply(10, 5)[1]).toBeCloseTo(5)
    // top-left corner (0,0) rotates clockwise (y down) to (15, -5)
    expect(apply(0, 0)[0]).toBeCloseTo(15)
    expect(apply(0, 0)[1]).toBeCloseTo(-5)
  })
  it('elementMat flips horizontally about the centre', () => {
    const m = elementMat(el({ x: 0, y: 0, w: 20, h: 10, flipH: true }))
    const apply = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    expect(apply(0, 0)[0]).toBeCloseTo(20)
    expect(apply(20, 0)[0]).toBeCloseTo(0)
    expect(apply(0, 0)[1]).toBeCloseTo(0)
  })
  it('matCompose applies the inner matrix first', () => {
    const m = matCompose(placementMat(0, 100, 1), elementMat(el({ x: 10, y: 10, w: 10, h: 10 })))
    // element-local (0,0) -> page mm (10,10) -> pt (10k, 100 - 10k)
    expect(m[4]).toBeCloseTo(10 * (72 / 25.4))
    expect(m[5]).toBeCloseTo(100 - 10 * (72 / 25.4))
  })
  it('rotatedBounds grows a 45-degree box', () => {
    const b = rotatedBounds(el({ x: 0, y: 0, w: 10, h: 10, rotation: 45 }))
    expect(b.w).toBeCloseTo(10 * Math.SQRT2, 1)
    expect(b.x).toBeCloseTo(5 - 5 * Math.SQRT2, 1)
  })
})

describe('layoutText', () => {
  const textEl = (patch: Partial<El>): El => el({ type: 'text', w: 50, h: 30, fontSizePt: 10, text: '', ...patch })
  // 10pt = 3.5278mm per em; CJK char advance = 3.5278mm; line advance = 1.4 * 3.5278 = 4.9389mm

  it('wraps CJK text at the box width', () => {
    const layout = layoutText(textEl({ text: 'あ'.repeat(30) }), fakeMetrics)
    // 50mm / 3.5278mm = 14 chars per line -> 3 lines (14, 14, 2)
    expect(layout.lines.length).toBe(3)
    expect(layout.lines[0].chars.length).toBe(14)
    expect(layout.lines[2].chars.length).toBe(2)
  })
  it('breaks paragraphs on newlines and adds paragraph gap', () => {
    const one = layoutText(textEl({ text: 'あ\nあ' }), fakeMetrics)
    const two = layoutText(textEl({ text: 'あ\nあ', spaceBeforePt: 10, spaceAfterPt: 10 }), fakeMetrics)
    expect(one.lines.length).toBe(2)
    const gap = two.lines[1].baselineMm - one.lines[1].baselineMm
    expect(gap).toBeCloseTo((20 * 25.4) / 72, 2) // 20pt combined
  })
  it('applies tracking to advances', () => {
    const plain = layoutText(textEl({ text: 'ああ' }), fakeMetrics)
    const wide = layoutText(textEl({ text: 'ああ', tracking: 1000 }), fakeMetrics)
    expect(wide.lines[0].widthMm - plain.lines[0].widthMm).toBeCloseTo(2 * ((10 * 25.4) / 72), 2)
  })
  it('honours per-range tracking spans', () => {
    const layout = layoutText(textEl({ text: 'あああ', spans: [{ start: 0, end: 1, tracking: 1000 }] }), fakeMetrics)
    const [a, b] = layout.lines[0].chars
    expect(b.xMm - a.xMm).toBeGreaterThan(layout.lines[0].chars[2].xMm - b.xMm)
  })
  it('centres and right-aligns lines', () => {
    const c = layoutText(textEl({ text: 'あ', align: 'center' }), fakeMetrics)
    const r = layoutText(textEl({ text: 'あ', align: 'right' }), fakeMetrics)
    const charMm = (10 * 25.4) / 72
    expect(c.lines[0].xMm).toBeCloseTo((50 - charMm) / 2, 2)
    expect(r.lines[0].xMm).toBeCloseTo(50 - charMm, 2)
  })
  it('justifies wrapped lines but not the last line', () => {
    const layout = layoutText(textEl({ text: 'あ'.repeat(20), align: 'justify' }), fakeMetrics)
    expect(layout.lines[0].widthMm).toBeCloseTo(50, 1)
    expect(layout.lines[1].widthMm).toBeLessThan(50)
  })
  it('respects indents', () => {
    const layout = layoutText(textEl({ text: 'あ'.repeat(30), indentLeftMm: 10, indentRightMm: 10 }), fakeMetrics)
    expect(layout.lines[0].xMm).toBe(10)
    expect(layout.lines[0].chars.length).toBe(8) // 30mm / 3.5278 = 8
  })
  it('keeps Latin words together but breaks overlong words', () => {
    const layout = layoutText(textEl({ text: 'hello world foo', w: 20 }), fakeMetrics)
    // ASCII advance = 1.7639mm; "hello world" = 18.5mm fits in 20mm, +" foo" (24.7mm) breaks after "world"
    expect(layout.lines.map((l) => l.chars.map((c) => c.ch).join(''))).toEqual(['hello world', 'foo'])
    const long = layoutText(textEl({ text: 'a'.repeat(40) }), fakeMetrics)
    expect(long.lines.length).toBeGreaterThan(1)
  })
  it('baseline of the first line sits inside the box', () => {
    const layout = layoutText(textEl({ text: 'あ' }), fakeMetrics)
    expect(layout.lines[0].baselineMm).toBeGreaterThan(0)
    expect(layout.lines[0].baselineMm).toBeLessThan(3.6)
  })
})

describe('layoutWarpText', () => {
  it('centres arch text on the path and lifts the middle', () => {
    const w = layoutWarpText(el({ type: 'text', w: 100, h: 40, fontSizePt: 10, text: 'あああ', warp: { kind: 'arch-up', strength: 50 } }), fakeMetrics)
    expect(w.chars.length).toBe(3)
    const mid = w.chars[1].point
    expect(mid.x).toBeCloseTo(50, 0)
    expect(mid.y).toBeLessThan(w.chars[0].point.y) // arch rises in the middle
  })
  it('places circle text around the centre', () => {
    const w = layoutWarpText(el({ type: 'text', w: 60, h: 60, fontSizePt: 10, text: 'あ', warp: { kind: 'circle', strength: 0 } }), fakeMetrics)
    // single char centred at the top of the circle (startOffset 50% of a closed path = bottom in SVG arc terms;
    // the sampler starts at the top and the char centre lands half a turn from the start only when text is long;
    // a single centred char sits at pathLength/2 -> bottom of the circle)
    expect(w.chars[0].point.x).toBeCloseTo(30, 0)
    expect(w.chars[0].point.y).toBeCloseTo(60, 0)
  })
})

describe('coverRect', () => {
  it('cover-fits a landscape image into a square frame', () => {
    const r = coverRect(el({ type: 'image', w: 100, h: 100 }), 1200, 900)
    expect(r.w).toBeCloseTo(133.33, 1)
    expect(r.h).toBeCloseTo(100)
    expect(r.x).toBeCloseTo(-16.67, 1)
    expect(r.y).toBeCloseTo(0)
  })
  it('applies inner offset and scale about the centre', () => {
    const base = coverRect(el({ type: 'image', w: 100, h: 100 }), 1200, 900)
    const moved = coverRect(el({ type: 'image', w: 100, h: 100, imgX: 5, imgY: 3, imgScale: 2 }), 1200, 900)
    expect(moved.w).toBeCloseTo(base.w * 2)
    expect(moved.x).toBeCloseTo(50 + 2 * (base.x - 50) + 5)
    expect(moved.y).toBeCloseTo(50 + 2 * (base.y - 50) + 3)
  })
})

describe('trimMarks', () => {
  it('draws double-line corner marks, centre marks and registration circles', () => {
    const m = trimMarks(210, 297)
    // 4 corners x 2 directions x 2 (double) = 16 corner segments
    // + 4 centre lines + 4 crossbars + 4 reg circles x 2 cross segments = 8
    expect(m.segments.length).toBe(16 + 8 + 8)
    expect(m.circles.length).toBe(4)
    expect(m.patches.length).toBe(10)
  })
  it('keeps marks outside the bleed zone', () => {
    const m = trimMarks(210, 297)
    for (const s of m.segments) {
      const insideX = s.x1 > 0 && s.x1 < 210 && s.x2 > 0 && s.x2 < 210
      const insideY = s.y1 > 0 && s.y1 < 297 && s.y2 > 0 && s.y2 < 297
      expect(insideX && insideY).toBe(false)
    }
    // corner double lines start 6mm (bleed 3 + gap 3) from the trim edge
    const topSegs = m.segments.filter((s) => s.y1 === s.y2 && s.y1 < 0)
    expect(Math.max(...topSegs.map((s) => s.y1))).toBeCloseTo(-6)
  })
  it('margin covers marks and the colour bar', () => {
    const m = trimMarks(210, 297)
    expect(m.marginMm).toBeGreaterThanOrEqual(6 + 10 + 4)
  })
})

describe('pressSheets', () => {
  it('saddle: one sheet per page', () => {
    const sheets = pressSheets(project())
    expect(sheets.length).toBe(8)
    expect(sheets[0].isCover).toBe(false)
  })
  it('perfect: cover sheet first (back + spine + front), then body pages', () => {
    const p = project({
      settings: { widthMm: 210, heightMm: 297, orientation: 'portrait', bindingSide: 'left', binding: 'perfect', paperId: 'standard', marginMm: 5 },
      pages: Array.from({ length: 24 }, (_, i) => ({ id: `pg${i}`, elements: [] })),
    })
    const sheets = pressSheets(p)
    expect(sheets.length).toBe(1 + 22)
    const cover = sheets[0]
    expect(cover.isCover).toBe(true)
    expect(cover.wMm).toBeCloseTo(210 * 2 + 1.2) // spine = 24/2 * 0.10 = 1.2mm
    expect(cover.placements.map((pl) => pl.face)).toEqual(['back', 'spine', 'front'])
    expect(cover.placements[0].pageIndex).toBe(23)
    expect(cover.placements[2].pageIndex).toBe(0)
    expect(sheets[1].placements[0].pageIndex).toBe(1)
  })
})

describe('imposition', () => {
  it('orders an 8-page booklet (left bound)', () => {
    const { sheets, paddedCount } = imposition(8, 'left')
    expect(paddedCount).toBe(8)
    expect(sheets.length).toBe(2)
    expect(sheets[0].front).toEqual([7, 0]) // pages 8 | 1
    expect(sheets[0].back).toEqual([1, 6]) // pages 2 | 7
    expect(sheets[1].front).toEqual([5, 2]) // pages 6 | 3
    expect(sheets[1].back).toEqual([3, 4]) // pages 4 | 5
  })
  it('mirrors spreads for right-bound books', () => {
    const { sheets } = imposition(8, 'right')
    expect(sheets[0].front).toEqual([0, 7])
    expect(sheets[0].back).toEqual([6, 1])
  })
  it('pads to a multiple of 4 with blanks (-1)', () => {
    const { sheets, paddedCount } = imposition(6, 'left')
    expect(paddedCount).toBe(8)
    expect(sheets[0].front).toEqual([-1, 0])
    expect(sheets[0].back).toEqual([1, -1])
  })
  it('chooseHomePaper picks A4 when the spread fits, else A3 or scaling', () => {
    expect(chooseHomePaper(280, 190).paper.id).toBe('a4')
    expect(chooseHomePaper(400, 280).paper.id).toBe('a3')
    const big = chooseHomePaper(594, 420)
    expect(big.paper.id).toBe('a3')
    expect(big.scale).toBeLessThan(1)
    expect(chooseHomePaper(400, 280, 'a4').scale).toBeLessThan(1)
  })
})

describe('printChecks', () => {
  const resolved = (p: Project) => p.pages.map(() => [] as El[])
  it('warns about saddle page counts that are not multiples of 4', () => {
    const p = project({ pages: Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, elements: [] })) })
    const checks = printChecks(p, resolved(p))
    expect(checks.some((c) => c.kind === 'pages')).toBe(true)
  })
  it('flags low-dpi images only', () => {
    const p = project()
    const pages = resolved(p)
    pages[1] = [el({ type: 'image', w: 100, h: 100, natW: 400, natH: 400, fileName: 'a.jpg' })] // ~102dpi
    pages[2] = [el({ type: 'image', w: 100, h: 100, natW: 2000, natH: 2000, fileName: 'b.jpg' })] // ~508dpi
    const checks = printChecks(p, pages)
    const dpiChecks = checks.filter((c) => c.kind === 'dpi')
    expect(dpiChecks.length).toBe(1)
    expect(dpiChecks[0].pageIndex).toBe(1)
  })
  it('uses a 300dpi threshold for the dpi warning (spec §3.6)', () => {
    const p = project()
    const pages = resolved(p)
    // 1000px over 100mm = 254dpi: inside the 200–300 band, must be flagged.
    pages[1] = [el({ type: 'image', w: 100, h: 100, natW: 1000, natH: 1000, fileName: 'mid.jpg' })]
    // 1200px over 100mm = 305dpi: just above the threshold, must not be flagged.
    pages[2] = [el({ type: 'image', w: 100, h: 100, natW: 1200, natH: 1200, fileName: 'hi.jpg' })]
    const dpiChecks = printChecks(p, pages).filter((c) => c.kind === 'dpi')
    expect(dpiChecks.length).toBe(1)
    expect(dpiChecks[0].pageIndex).toBe(1)
    expect(dpiChecks[0].message).toContain('約254dpi')
    expect(dpiChecks[0].message).toContain('300dpi未満')
  })
  it('flags bleed shortage but not full-bleed images', () => {
    const p = project()
    const pages = resolved(p)
    pages[0] = [el({ type: 'image', x: -1, y: 0, w: 211, h: 297, natW: 3000, natH: 3000 })] // ends 1mm into the bleed
    pages[1] = [el({ type: 'image', x: -3, y: -3, w: 216, h: 303, natW: 3000, natH: 3000 })] // full bleed
    const checks = printChecks(p, pages).filter((c) => c.kind === 'bleed')
    expect(checks.length).toBe(1)
    expect(checks[0].pageIndex).toBe(0)
  })
  it('flags text outside the safety margin', () => {
    const p = project()
    const pages = resolved(p)
    pages[3] = [el({ type: 'text', x: 2, y: 10, w: 50, h: 10, text: 'x' })]
    pages[4] = [el({ type: 'text', x: 20, y: 20, w: 50, h: 10, text: 'x' })]
    const checks = printChecks(p, pages).filter((c) => c.kind === 'margin')
    expect(checks.length).toBe(1)
    expect(checks[0].pageIndex).toBe(3)
  })
  it('includes thin-spine warnings for perfect binding', () => {
    const p = project({
      settings: { widthMm: 210, heightMm: 297, orientation: 'portrait', bindingSide: 'left', binding: 'perfect', paperId: 'standard', marginMm: 5 },
      pages: Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, elements: [] })),
    })
    const checks = printChecks(p, resolved(p))
    expect(checks.some((c) => c.kind === 'spine')).toBe(true)
  })
})

describe('v0.7.0 crop / columns / vertical layout', () => {
  it('cropImageRect maps the crop region onto the frame', () => {
    const e = el({ type: 'image', w: 100, h: 50, crop: { x: 0.25, y: 0.5, w: 0.5, h: 0.25 } })
    expect(cropImageRect(e)).toEqual({ x: -50, y: -100, w: 200, h: 200 })
  })
  it('initialCropFromCover reproduces the cover view of a wide image in a square frame', () => {
    const e = el({ type: 'image', w: 100, h: 100 })
    const c = initialCropFromCover(e, 2000, 1000)
    // cover: image drawn 200x100, visible x range is the middle half
    expect(c).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 })
  })
  it('layoutText with columns wraps narrower and redistributes lines into 2 columns', () => {
    const text = 'あ'.repeat(200)
    const one = layoutText(el({ type: 'text', w: 100, h: 100, text, fontSizePt: 10 }), fakeMetrics)
    const two = layoutText(el({ type: 'text', w: 100, h: 100, text, fontSizePt: 10, columns: 2, columnGapMm: 4 }), fakeMetrics)
    expect(two.lines.length).toBeGreaterThan(one.lines.length) // narrower lines -> more lines
    const xs = new Set(two.lines.map((l) => Math.round(l.xMm)))
    expect(xs.size).toBe(2) // lines live in two distinct columns
    const colWidth = (100 - 4) / 2
    for (const l of two.lines) expect(l.xMm).toBeLessThan(colWidth + 4 + 0.01)
    // second column restarts near the top
    const secondColFirst = two.lines[Math.ceil(two.lines.length / 2)]
    expect(secondColFirst.baselineMm).toBeCloseTo(two.lines[0].baselineMm, 1)
    expect(secondColFirst.xMm).toBeCloseTo(colWidth + 4, 1)
  })
  it('layoutVerticalText stacks characters downward and starts columns from the right', () => {
    const layout = layoutVerticalText(el({ type: 'text', w: 60, h: 30, text: 'あいうえお', fontSizePt: 10, writingMode: 'vertical' }), fakeMetrics)
    expect(layout.lines).toHaveLength(5)
    const tops = layout.lines.map((l) => l.baselineMm)
    expect([...tops].sort((a, b) => a - b)).toEqual(tops) // baselines descend in order
    expect(layout.lines[0].xMm).toBeGreaterThan(30) // first column is on the right half
  })
  it('layoutVerticalText wraps to a new column on the left when the column fills', () => {
    const layout = layoutVerticalText(el({ type: 'text', w: 60, h: 12, text: 'あいうえおかき', fontSizePt: 10, writingMode: 'vertical' }), fakeMetrics)
    expect(layout.lines).toHaveLength(7)
    const firstColX = layout.lines[0].xMm
    const later = layout.lines[layout.lines.length - 1]
    expect(later.xMm).toBeLessThan(firstColX)
  })
})
