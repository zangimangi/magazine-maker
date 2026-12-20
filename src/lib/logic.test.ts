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
} from './logic'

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

describe('spread indices', () => {
  it('pairs pages from the current page', () => {
    expect(spreadIndices(0, 16)).toEqual([0, 1])
    expect(spreadIndices(3, 16)).toEqual([2, 3])
    expect(spreadIndices(15, 16)).toEqual([14, 15])
    expect(spreadIndices(14, 15)).toEqual([14])
  })
})
