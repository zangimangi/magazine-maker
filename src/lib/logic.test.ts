import { describe, it, expect } from 'vitest'
import {
  validatePageCount,
  addUnit,
  roundToValid,
  spineWidthMm,
  mmToPx,
  pxToMm,
  mmToPt,
  ptToMm,
  applyOrientation,
  clampCustomSize,
  spreadIndices,
  CSS_PX_PER_MM,
  snapTargets,
  snapMove,
  snapGridValue,
  rulerStepMm,
  rulerTicks,
} from './logic'
import type { El } from '../types'

describe('page count rules', () => {
  it('saddle: multiples of 4 within 8..64 are valid', () => {
    expect(validatePageCount('saddle', 8)).toEqual([])
    expect(validatePageCount('saddle', 16)).toEqual([])
    expect(validatePageCount('saddle', 64)).toEqual([])
  })
  it('saddle: non-multiple of 4 warns', () => {
    expect(validatePageCount('saddle', 10).length).toBeGreaterThan(0)
    expect(validatePageCount('saddle', 9).some((w) => w.includes('4の倍数'))).toBe(true)
  })
  it('saddle: below min and above max warn', () => {
    expect(validatePageCount('saddle', 4).length).toBeGreaterThan(0)
    expect(validatePageCount('saddle', 68).length).toBeGreaterThan(0)
  })
  it('perfect: 24..200 valid, outside warns', () => {
    expect(validatePageCount('perfect', 24)).toEqual([])
    expect(validatePageCount('perfect', 200)).toEqual([])
    expect(validatePageCount('perfect', 23).length).toBeGreaterThan(0)
    expect(validatePageCount('perfect', 201).length).toBeGreaterThan(0)
  })
  it('add unit: saddle adds 4, perfect adds 1', () => {
    expect(addUnit('saddle')).toBe(4)
    expect(addUnit('perfect')).toBe(1)
  })
  it('roundToValid rounds saddle counts up to a multiple of 4', () => {
    expect(roundToValid('saddle', 9)).toBe(12)
    expect(roundToValid('saddle', 16)).toBe(16)
    expect(roundToValid('perfect', 30)).toBe(30)
  })
})

describe('spine width', () => {
  it('standard paper: 100 pages = 50 leaves * 0.10 = 5.0mm', () => {
    expect(spineWidthMm(100, 'standard')).toBe(5)
  })
  it('thin paper: 48 pages = 24 leaves * 0.08 = 1.9mm', () => {
    expect(spineWidthMm(48, 'thin')).toBe(1.9)
  })
  it('thick paper: 200 pages = 100 leaves * 0.14 = 14mm', () => {
    expect(spineWidthMm(200, 'thick')).toBe(14)
  })
})

describe('unit conversion', () => {
  it('mm <-> px round trip', () => {
    expect(mmToPx(10, 3)).toBe(30)
    expect(pxToMm(30, 3)).toBe(10)
    expect(pxToMm(mmToPx(123.4, 2.7), 2.7)).toBeCloseTo(123.4)
  })
  it('mm <-> pt round trip (25.4mm = 72pt)', () => {
    expect(mmToPt(25.4)).toBeCloseTo(72)
    expect(ptToMm(72)).toBeCloseTo(25.4)
  })
  it('CSS px per mm is 96dpi based', () => {
    expect(CSS_PX_PER_MM).toBeCloseTo(3.7795, 3)
  })
})

describe('size helpers', () => {
  it('orientation swaps A4 correctly', () => {
    expect(applyOrientation(210, 297, 'portrait')).toEqual([210, 297])
    expect(applyOrientation(210, 297, 'landscape')).toEqual([297, 210])
    expect(applyOrientation(297, 210, 'portrait')).toEqual([210, 297])
    expect(applyOrientation(210, 210, 'landscape')).toEqual([210, 210])
  })
  it('custom size clamps to 50..310', () => {
    expect(clampCustomSize(10)).toBe(50)
    expect(clampCustomSize(500)).toBe(310)
    expect(clampCustomSize(200)).toBe(200)
  })
})

const el = (patch: Partial<El>): El => ({ id: 'x', type: 'rect', x: 0, y: 0, w: 10, h: 10, rotation: 0, ...patch })

describe('smart guide snapping', () => {
  const page = { w: 210, h: 297 }
  it('targets include page edges, center, margin and other elements', () => {
    const t = snapTargets(page.w, page.h, 5, [el({ x: 30, y: 40, w: 20, h: 10 })])
    expect(t.v).toEqual(expect.arrayContaining([0, 105, 210, 5, 205, 30, 40, 50]))
    expect(t.h).toEqual(expect.arrayContaining([0, 148.5, 297, 5, 292, 40, 45, 50]))
  })
  it('targets omit margin lines when margin is 0', () => {
    const t = snapTargets(page.w, page.h, 0, [])
    expect(t.v).toEqual([0, 105, 210])
  })
  it('snaps the left edge to the page center', () => {
    const t = snapTargets(page.w, page.h, 5, [])
    const r = snapMove({ x: 104, y: 20, w: 30, h: 20 }, t)
    expect(r.x).toBe(105)
    expect(r.vGuides).toContain(105)
    expect(r.snappedX).toBe(true)
  })
  it('snaps an element edge to another element edge', () => {
    const other = el({ x: 60, y: 80, w: 40, h: 30 })
    const t = snapTargets(page.w, page.h, 5, [other])
    // moving box right edge (x+20) near other left edge 60 -> x = 40
    const r = snapMove({ x: 41, y: 10, w: 20, h: 10 }, t)
    expect(r.x).toBe(40)
    expect(r.vGuides).toContain(60)
  })
  it('snaps to the safety margin line', () => {
    const t = snapTargets(page.w, page.h, 5, [])
    const r = snapMove({ x: 6, y: 6, w: 20, h: 20 }, t)
    expect(r.x).toBe(5)
    expect(r.y).toBe(5)
    expect(r.hGuides).toContain(5)
  })
  it('does not snap beyond the threshold', () => {
    const t = snapTargets(page.w, page.h, 5, [])
    const r = snapMove({ x: 100, y: 20, w: 30, h: 20 }, t)
    expect(r.x).toBe(100)
    expect(r.snappedX).toBe(false)
    expect(r.vGuides).toEqual([])
  })
  it('prefers the nearest target when several are in range', () => {
    const t = { v: [50, 52], h: [] as number[] }
    const r = snapMove({ x: 51.4, y: 0, w: 10, h: 10 }, t)
    expect(r.x).toBe(52)
  })
})

describe('grid snapping', () => {
  it('rounds to the nearest 5mm by default', () => {
    expect(snapGridValue(12)).toBe(10)
    expect(snapGridValue(13)).toBe(15)
    expect(snapGridValue(0)).toBe(0)
    expect(snapGridValue(-3)).toBe(-5)
  })
  it('supports a custom step and ignores a non-positive step', () => {
    expect(snapGridValue(13, 10)).toBe(10)
    expect(snapGridValue(13, 0)).toBe(13)
  })
})

describe('ruler', () => {
  it('step grows as the scale shrinks', () => {
    expect(rulerStepMm(2.2)).toBe(25)
    expect(rulerStepMm(5)).toBe(10)
    expect(rulerStepMm(10)).toBe(5)
    expect(rulerStepMm(0.3)).toBe(100)
  })
  it('ticks mark every 5th tick as major and stay within the length', () => {
    const ticks = rulerTicks(50, 5) // step 10, minor 2
    expect(ticks[0]).toEqual({ pos: 0, major: true })
    expect(ticks[5]).toEqual({ pos: 10, major: true })
    expect(ticks[1].major).toBe(false)
    expect(ticks[ticks.length - 1].pos).toBeLessThanOrEqual(50)
  })
})

describe('spread indices', () => {
  it('pairs pages from the current page', () => {
    expect(spreadIndices(0, 16)).toEqual([0, 1])
    expect(spreadIndices(3, 16)).toEqual([2, 3])
    expect(spreadIndices(15, 16)).toEqual([14, 15])
    expect(spreadIndices(14, 15)).toEqual([14])
  })
})
