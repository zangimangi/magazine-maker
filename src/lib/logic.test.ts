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
  coverPanels,
  CSS_PX_PER_MM,
  snapTargets,
  snapMove,
  snapGridValue,
  rulerStepMm,
  rulerTicks,
  viewerSpreads,
  pageLabel,
  pageNumText,
  normalizeProject,
  masterById,
  resolvePageElements,
  webImageSize,
  exportFileName,
  escapeHtml,
  buildViewerHtml,
  WEB_IMAGE_MAX_EDGE,
  warpPath,
  maskClipPath,
  nudgeStep,
  snapAngle15,
  guideLocalTargets,
  FONT_OPTIONS,
  fontCss,
  trackingEm,
  GOOGLE_FONTS_HREF,
  selectionBox,
  distributePatches,
  parseUnitValue,
  shadowFilter,
  flipTransform,
  applyTrackingSpan,
  trackingSegments,
  adjustSpansForTextChange,
  effFontWeight,
  effectiveDpi,
  imageScalePct,
  spineWarnings,
  adjustCrop,
  clampCrop,
  MIN_CROP,
  extractProjectImages,
  restoreProjectImages,
  reassignProjectIds,
  imageExtForDataUrl,
  imageMimeForPath,
  PAGE_TEMPLATES,
} from './logic'
import type { El, MasterPage, Page, Project } from '../types'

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
  it('perfect: no minimum (v0.5.0), only the 200-page cap warns', () => {
    expect(validatePageCount('perfect', 24)).toEqual([])
    expect(validatePageCount('perfect', 200)).toEqual([])
    expect(validatePageCount('perfect', 8)).toEqual([])
    expect(validatePageCount('perfect', 1)).toEqual([])
    expect(validatePageCount('perfect', 201).length).toBeGreaterThan(0)
  })
  it('spineWarnings fires below 3mm of spine and stays quiet above', () => {
    expect(spineWarnings(8, 'standard').length).toBe(2) // 4 leaves * 0.10 = 0.4mm
    expect(spineWarnings(24, 'standard').length).toBe(2) // 1.2mm
    expect(spineWarnings(60, 'standard')).toEqual([]) // 3.0mm
    expect(spineWarnings(200, 'thick')).toEqual([])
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
  it('cover (page 1) stands alone', () => {
    expect(spreadIndices(0, 16)).toEqual([0])
    expect(spreadIndices(0, 1)).toEqual([0])
  })
  it('spreads pair (2,3), (4,5), ... in 1-based pages', () => {
    expect(spreadIndices(1, 16)).toEqual([1, 2])
    expect(spreadIndices(2, 16)).toEqual([1, 2])
    expect(spreadIndices(3, 16)).toEqual([3, 4])
    expect(spreadIndices(4, 16)).toEqual([3, 4])
    expect(spreadIndices(14, 16)).toEqual([13, 14])
  })
  it('last page stands alone when the count leaves it unpaired', () => {
    expect(spreadIndices(15, 16)).toEqual([15])
    expect(spreadIndices(14, 15)).toEqual([13, 14])
  })
  it('clamps out-of-range current pages', () => {
    expect(spreadIndices(99, 16)).toEqual([15])
    expect(spreadIndices(0, 0)).toEqual([])
  })
})

describe('cover panels', () => {
  it('perfect binding: back cover (last page), spine, front cover (page 1), left to right', () => {
    const panels = coverPanels('perfect', 24)
    expect(panels.map((p) => p.face)).toEqual(['back', 'spine', 'front'])
    expect(panels[0].pageIndex).toBe(23)
    expect(panels[1].pageIndex).toBeNull()
    expect(panels[2].pageIndex).toBe(0)
  })
  it('saddle stitch: no spine panel, front cover (page 1) stays on the right', () => {
    const panels = coverPanels('saddle', 12)
    expect(panels.map((p) => p.face)).toEqual(['back', 'front'])
    expect(panels[0].pageIndex).toBe(11)
    expect(panels[1].pageIndex).toBe(0)
  })
  it('front cover is always the rightmost panel and shows page 1', () => {
    for (const b of ['saddle', 'perfect'] as const) {
      const panels = coverPanels(b, 8)
      const lastPanel = panels[panels.length - 1]
      expect(lastPanel.face).toBe('front')
      expect(lastPanel.pageIndex).toBe(0)
      expect(panels[0].face).toBe('back')
      expect(panels[0].pageIndex).toBe(7)
    }
  })
})

describe('viewer spreads', () => {
  it('cover alone, then pairs', () => {
    expect(viewerSpreads(1)).toEqual([[0]])
    expect(viewerSpreads(2)).toEqual([[0], [1]])
    expect(viewerSpreads(5)).toEqual([[0], [1, 2], [3, 4]])
    expect(viewerSpreads(6)).toEqual([[0], [1, 2], [3, 4], [5]])
    expect(viewerSpreads(0)).toEqual([])
  })
})

const master = (patch: Partial<MasterPage> = {}): MasterPage => ({
  id: 'm1',
  name: '親A',
  elements: [
    { id: 'me1', type: 'text', x: 10, y: 280, w: 60, h: 8, rotation: 0, text: 'ヘッダー', fontSizePt: 10 },
    { id: 'me2', type: 'pagenum', x: 190, y: 280, w: 10, h: 8, rotation: 0, fontSizePt: 10 },
  ],
  ...patch,
})

describe('page labels (§3.13)', () => {
  it('first page is 表紙, last is 裏表紙, body pages are numbered without them', () => {
    const labels = Array.from({ length: 12 }, (_, i) => pageLabel(i, 12))
    expect(labels).toEqual(['表紙', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '裏表紙'])
  })
  it('tiny books: 1 page is just the cover, 2 pages are cover + back cover', () => {
    expect(pageLabel(0, 1)).toBe('表紙')
    expect(pageLabel(0, 2)).toBe('表紙')
    expect(pageLabel(1, 2)).toBe('裏表紙')
    expect(pageLabel(1, 3)).toBe('1')
  })
  it('page numbers are hidden on cover and back cover and match body labels', () => {
    expect(pageNumText(0, 12)).toBeNull()
    expect(pageNumText(11, 12)).toBeNull()
    expect(pageNumText(1, 12)).toBe('1')
    expect(pageNumText(10, 12)).toBe('10')
    expect(pageNumText(0, 1)).toBeNull()
    expect(pageNumText(0, 2)).toBeNull()
    expect(pageNumText(1, 2)).toBeNull()
  })
  it('resolvePageElements with totalPages drops the master page number on cover/back cover', () => {
    const page: Page = { id: 'pg', masterId: 'm1', elements: [] }
    const cover = resolvePageElements(page, [master()], 0, 12)
    expect(cover.map((e) => e.id)).toEqual(['me1']) // header stays, page number gone
    const back = resolvePageElements(page, [master()], 11, 12)
    expect(back.map((e) => e.id)).toEqual(['me1'])
  })
  it('resolvePageElements with totalPages numbers body pages without cover/back cover', () => {
    const page: Page = { id: 'pg', masterId: 'm1', elements: [] }
    expect(resolvePageElements(page, [master()], 1, 12)[1].text).toBe('1')
    expect(resolvePageElements(page, [master()], 5, 12)[1].text).toBe('5')
    expect(resolvePageElements(page, [master()], 10, 12)[1].text).toBe('10')
  })
  it('buildViewerHtml labels positions with cover / body / back cover', () => {
    const html = buildViewerHtml({
      title: 'ラベル',
      widthMm: 210,
      heightMm: 297,
      bindingSide: 'left',
      pages: Array.from({ length: 12 }, () => [] as El[]),
    })
    expect(html).toContain('"表紙"')
    expect(html).toContain('"1 - 2 ページ"')
    expect(html).toContain('"9 - 10 ページ"')
    expect(html).toContain('"裏表紙"')
    expect(html).toContain('12ページ') // header total stays the raw page count
  })
})

describe('master pages', () => {
  it('normalizeProject fills masters/masterId for pre-v0.3 projects', () => {
    const old = {
      id: 'p', name: '旧', settings: {} as Project['settings'],
      pages: [{ id: 'pg1', elements: [] }],
      createdAt: 1, updatedAt: 1,
    } as unknown as Project
    const n = normalizeProject(old)
    expect(n.masters).toEqual([])
    expect(n.pages[0].masterId).toBeNull()
  })
  it('masterById finds by id and tolerates missing data', () => {
    expect(masterById([master()], 'm1')?.name).toBe('親A')
    expect(masterById([master()], 'nope')).toBeNull()
    expect(masterById(undefined, 'm1')).toBeNull()
    expect(masterById([master()], null)).toBeNull()
  })
  it('resolvePageElements puts locked master elements under page elements', () => {
    const page: Page = { id: 'pg', masterId: 'm1', elements: [el({ id: 'own', x: 5 })] }
    const out = resolvePageElements(page, [master()], 0)
    expect(out.map((e) => e.id)).toEqual(['me1', 'me2', 'own'])
    expect(out[0].locked).toBe(true)
    expect(out[1].locked).toBe(true)
    expect(out[2].locked).toBeUndefined()
  })
  it('page number placeholder shows the 1-based page number', () => {
    const page: Page = { id: 'pg', masterId: 'm1', elements: [] }
    expect(resolvePageElements(page, [master()], 0)[1].text).toBe('1')
    expect(resolvePageElements(page, [master()], 41)[1].text).toBe('42')
  })
  it('no master applied (or master deleted) returns only the page elements', () => {
    const own = [el({ id: 'own' })]
    expect(resolvePageElements({ id: 'pg', masterId: null, elements: own }, [master()], 3).map((e) => e.id)).toEqual(['own'])
    expect(resolvePageElements({ id: 'pg', masterId: 'gone', elements: own }, [master()], 3).map((e) => e.id)).toEqual(['own'])
    expect(resolvePageElements({ id: 'pg', elements: own }, undefined, 3).map((e) => e.id)).toEqual(['own'])
  })
  it('resolvePageElements does not mutate the master or the page', () => {
    const m = master()
    const page: Page = { id: 'pg', masterId: 'm1', elements: [] }
    const out = resolvePageElements(page, [m], 7)
    out[0].x = 999
    expect(m.elements[0].x).toBe(10)
    expect(m.elements[1].text).toBeUndefined()
  })
})

describe('text warp paths', () => {
  it('arch-up starts and ends at the same baseline and bends upward', () => {
    const d = warpPath('arch-up', 50, 100, 40)
    expect(d.startsWith('M 0 31.2')).toBe(true)
    expect(d).toContain('Q 50 -4.8 100 31.2')
  })
  it('arch-down bends downward', () => {
    const d = warpPath('arch-down', 50, 100, 40)
    expect(d).toContain('Q 50 44.8 100 8.8')
  })
  it('strength 0 keeps arches flat', () => {
    expect(warpPath('arch-up', 0, 100, 40)).toBe('M 0 31.2 Q 50 31.2 100 31.2')
  })
  it('wave uses two humps via Q + T', () => {
    const d = warpPath('wave', 100, 100, 40)
    expect(d).toBe('M 0 20 Q 25 -20 50 20 T 100 20')
  })
  it('circle radius shrinks as strength grows', () => {
    const d0 = warpPath('circle', 0, 100, 80)
    const d100 = warpPath('circle', 100, 100, 80)
    expect(d0).toContain('A 40 40')
    expect(d100).toContain('A 20 20')
    expect(d0).toContain('M 50 0')
  })
  it('strength is clamped to 0..100', () => {
    expect(warpPath('arch-up', 250, 100, 40)).toBe(warpPath('arch-up', 100, 100, 40))
    expect(warpPath('arch-up', -5, 100, 40)).toBe(warpPath('arch-up', 0, 100, 40))
  })
})

describe('photo mask clip paths', () => {
  it('circle and ellipse', () => {
    expect(maskClipPath({ shape: 'circle' }, 80, 60)).toBe('circle(50% at 50% 50%)')
    expect(maskClipPath({ shape: 'ellipse' }, 80, 60)).toBe('ellipse(50% 50% at 50% 50%)')
  })
  it('rounded converts radius mm to box percentages', () => {
    expect(maskClipPath({ shape: 'rounded', radiusMm: 10 }, 100, 50)).toBe('inset(0 round 10% / 20%)')
    expect(maskClipPath({ shape: 'rounded' }, 100, 50)).toBe('inset(0 round 5% / 10%)')
  })
  it('rounded radius is clamped to half the short side', () => {
    expect(maskClipPath({ shape: 'rounded', radiusMm: 999 }, 100, 50)).toBe('inset(0 round 25% / 50%)')
  })
  it('star is a 10-point polygon starting at the top', () => {
    const p = maskClipPath({ shape: 'star' }, 100, 100)
    expect(p.startsWith('polygon(50% 0%')).toBe(true)
    expect(p.split(',').length).toBe(10)
  })
})

describe('adobe-style operation helpers', () => {
  it('nudge step is 0.5mm, 5mm with shift', () => {
    expect(nudgeStep(false)).toBe(0.5)
    expect(nudgeStep(true)).toBe(5)
  })
  it('snapAngle15 snaps to 15 degree steps', () => {
    expect(snapAngle15(7)).toBe(0)
    expect(snapAngle15(8)).toBe(15)
    expect(snapAngle15(44)).toBe(45)
    expect(snapAngle15(-20)).toBe(-15)
  })
  it('guideLocalTargets converts spread guides to page-local and clips to the page', () => {
    expect(guideLocalTargets([10, 100, 230], 0, 210)).toEqual([10, 100])
    expect(guideLocalTargets([10, 100, 230], 220, 210)).toEqual([10])
    expect(guideLocalTargets([], 0, 210)).toEqual([])
  })
  it('normalizeProject fills guides for older saves', () => {
    const old = { id: 'p', name: 'x', settings: {} as Project['settings'], pages: [], createdAt: 1, updatedAt: 1 } as unknown as Project
    const n = normalizeProject(old)
    expect(n.guidesV).toEqual([])
    expect(n.guidesH).toEqual([])
  })
})

describe('text formatting', () => {
  it('fontCss resolves known ids and falls back to the default stack', () => {
    expect(fontCss('noto-serif')).toContain("'Noto Serif JP'")
    expect(fontCss('shippori')).toContain("'Shippori Mincho'")
    expect(fontCss('kaisei')).toContain("'Kaisei Decol'")
    expect(fontCss(undefined)).toBe(FONT_OPTIONS[0].css)
    expect(fontCss('unknown-id')).toBe(FONT_OPTIONS[0].css)
  })
  it('offers at least 5 fonts including device fonts', () => {
    expect(FONT_OPTIONS.length).toBeGreaterThanOrEqual(5)
    expect(FONT_OPTIONS.map((f) => f.id)).toEqual(expect.arrayContaining(['sans', 'serif', 'noto-sans', 'noto-serif']))
  })
  it('trackingEm converts 1/1000 em units', () => {
    expect(trackingEm(200)).toBe(0.2)
    expect(trackingEm(-50)).toBe(-0.05)
    expect(trackingEm(undefined)).toBe(0)
  })
  it('buildViewerHtml reproduces font, tracking and line height', () => {
    const html = buildViewerHtml({
      title: '書式',
      widthMm: 210,
      heightMm: 297,
      bindingSide: 'left',
      pages: [[{ id: 't1', type: 'text', x: 10, y: 10, w: 100, h: 30, rotation: 0, text: '書式テスト', fontSizePt: 12, fontFamily: 'noto-serif', tracking: 200, lineHeight: 2 }]],
    })
    expect(html).toContain("font-family:'Noto Serif JP'")
    expect(html).toContain('letter-spacing:0.2em')
    expect(html).toContain('line-height:2')
    expect(html).toContain(GOOGLE_FONTS_HREF)
  })
  it('buildViewerHtml keeps formatting on warped text too', () => {
    const html = buildViewerHtml({
      title: '変形と書式',
      widthMm: 210,
      heightMm: 210,
      bindingSide: 'left',
      pages: [[{ id: 't2', type: 'text', x: 10, y: 10, w: 100, h: 30, rotation: 0, text: '曲がる文字', fontSizePt: 20, fontFamily: 'kaisei', tracking: 100, warp: { kind: 'wave', strength: 50 } }]],
    })
    expect(html).toContain('<textPath')
    expect(html).toContain("'Kaisei Decol'")
    expect(html).toContain('letter-spacing:0.1em')
  })
})

describe('web export', () => {
  it('webImageSize caps the long edge at 1600px and keeps aspect', () => {
    expect(WEB_IMAGE_MAX_EDGE).toBe(1600)
    expect(webImageSize(3200, 1600)).toEqual({ w: 1600, h: 800 })
    expect(webImageSize(1200, 2400)).toEqual({ w: 800, h: 1600 })
    expect(webImageSize(800, 600)).toEqual({ w: 800, h: 600 })
    expect(webImageSize(0, 100)).toEqual({ w: 0, h: 0 })
  })
  it('exportFileName derives a safe .html name from the project name', () => {
    expect(exportFileName('山の写真集')).toBe('山の写真集.html')
    expect(exportFileName('a/b:c d')).toBe('a_b_c_d.html')
    expect(exportFileName('  ')).toBe('magazine.html')
  })
  it('escapeHtml escapes markup characters', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;')
  })
  it('buildViewerHtml renders cover alone then spreads, with escaped text', () => {
    const html = buildViewerHtml({
      title: 'テスト<本>',
      widthMm: 210,
      heightMm: 297,
      bindingSide: 'left',
      pages: [
        [{ id: 'a', type: 'text', x: 10, y: 10, w: 80, h: 10, rotation: 0, text: '表紙<タイトル>', fontSizePt: 20 }],
        [],
        [{ id: 'b', type: 'rect', x: 0, y: 0, w: 50, h: 50, rotation: 0, fill: '#f00' }],
      ],
    })
    expect(html).toContain('<title>テスト&lt;本&gt;</title>')
    expect(html).toContain('表紙&lt;タイトル&gt;')
    expect(html).not.toContain('表紙<タイトル>')
    expect((html.match(/class="view"/g) ?? []).length).toBe(2) // [0] and [1,2]
    expect((html.match(/class="page"/g) ?? []).length).toBe(3)
    expect(html).toContain('3ページ')
  })
  it('buildViewerHtml reproduces warped text as SVG textPath', () => {
    const html = buildViewerHtml({
      title: '変形',
      widthMm: 210,
      heightMm: 210,
      bindingSide: 'left',
      pages: [[{ id: 'w1', type: 'text', x: 10, y: 10, w: 100, h: 30, rotation: 0, text: 'アーチ文字', fontSizePt: 24, warp: { kind: 'arch-up', strength: 60 } }]],
    })
    expect(html).toContain('<textPath')
    expect(html).toContain('startOffset="50%"')
    expect(html).toContain(warpPath('arch-up', 60, 100, 30))
    expect(html).toContain('アーチ文字')
  })
  it('buildViewerHtml reproduces masked images with clip-path and inner transform', () => {
    const html = buildViewerHtml({
      title: 'マスク',
      widthMm: 210,
      heightMm: 210,
      bindingSide: 'left',
      pages: [[{ id: 'i1', type: 'image', x: 10, y: 10, w: 80, h: 80, rotation: 0, src: 'data:image/jpeg;base64,AAAA', mask: { shape: 'circle' }, imgX: 8, imgScale: 1.5 }]],
    })
    expect(html).toContain('clip-path:circle(50% at 50% 50%)')
    expect(html).toContain('translate(10%,0%) scale(1.5)')
  })
  it('buildViewerHtml mirrors spread order and next key for right binding', () => {
    const html = buildViewerHtml({
      title: '右綴じ',
      widthMm: 210,
      heightMm: 210,
      bindingSide: 'right',
      pages: [[], [{ id: 'l', type: 'text', x: 0, y: 0, w: 10, h: 10, rotation: 0, text: 'ひだり' }], [{ id: 'r', type: 'text', x: 0, y: 0, w: 10, h: 10, rotation: 0, text: 'みぎ' }]],
    })
    // in the DOM the right page (index 2) comes before the left page (index 1)
    expect(html.indexOf('みぎ')).toBeLessThan(html.indexOf('ひだり'))
    expect(html).toContain("var nextKey = 'ArrowLeft'")
  })
})

describe('v0.5.0 illustrator-style helpers', () => {
  const el = (patch: Partial<El>): El => ({ id: Math.random().toString(36).slice(2), type: 'rect', x: 0, y: 0, w: 10, h: 10, rotation: 0, ...patch })
  it('selectionBox covers all elements', () => {
    expect(selectionBox([el({ x: 10, y: 5, w: 20, h: 10 }), el({ x: 0, y: 20, w: 5, h: 5 })])).toEqual({ x: 0, y: 5, w: 30, h: 20 })
    expect(selectionBox([])).toBeNull()
  })
  it('distributePatches equalizes gaps horizontally and keeps first/last', () => {
    const a = el({ x: 0, w: 10 }); const b = el({ x: 15, w: 10 }); const c = el({ x: 60, w: 10 })
    const m = distributePatches([c, a, b], 'h')
    expect(m.get(a.id)).toEqual({ x: 0 })
    expect(m.get(b.id)).toEqual({ x: 30 }) // gap = (70-30)/2 = 20 -> 0+10+20=30
    expect(m.get(c.id)).toEqual({ x: 60 })
  })
  it('distributePatches works vertically and ignores fewer than 3', () => {
    const a = el({ y: 0, h: 10 }); const b = el({ y: 12, h: 10 }); const c = el({ y: 40, h: 10 })
    const m = distributePatches([a, b, c], 'v')
    expect(m.get(b.id)).toEqual({ y: 20 })
    expect(distributePatches([a, b], 'v').size).toBe(0)
  })
  it('parseUnitValue interprets units per field kind', () => {
    expect(parseUnitValue('12mm', 'mm')).toBe(12)
    expect(parseUnitValue('72pt', 'mm')).toBe(25.4)
    expect(parseUnitValue('25.4mm', 'pt')).toBe(72)
    expect(parseUnitValue('1cm', 'mm')).toBe(10)
    expect(parseUnitValue('45°', 'deg')).toBe(45)
    expect(parseUnitValue('50%', 'percent')).toBe(50)
    expect(parseUnitValue('33', 'mm')).toBe(33)
    expect(parseUnitValue('abc', 'mm')).toBeNull()
    expect(parseUnitValue('', 'mm')).toBeNull()
  })
  it('shadowFilter and flipTransform produce CSS', () => {
    expect(shadowFilter({ dx: 1, dy: 2, blur: 3, opacity: 40 }, 2)).toBe('drop-shadow(2px 4px 6px rgba(0,0,0,0.4))')
    expect(shadowFilter(undefined, 2)).toBeUndefined()
    expect(flipTransform({ flipH: true })).toBe('scale(-1, 1)')
    expect(flipTransform({ flipV: true })).toBe('scale(1, -1)')
    expect(flipTransform({})).toBeUndefined()
  })
  it('resolvePageElements drops hidden elements but keeps visible ones', () => {
    const page: Page = { id: 'p', elements: [el({}), el({ hidden: true })] }
    const out = resolvePageElements(page, [], 1, 3)
    expect(out.length).toBe(1)
  })
  it('buildViewerHtml reproduces opacity, shadow, stroke and flip', () => {
    const html = buildViewerHtml({
      title: 't', widthMm: 100, heightMm: 100, bindingSide: 'left',
      pages: [[
        el({ type: 'rect', fill: '#ff0000', opacity: 50, stroke: '#0000ff', strokeWidthPt: 3, dashed: true, shadow: { dx: 1, dy: 1, blur: 2, opacity: 30 } }),
        el({ type: 'text', text: 'ab', flipH: true, underline: true, fontWeight: 300, align: 'center' }),
      ]],
    })
    expect(html).toContain('opacity:0.5')
    expect(html).toContain('drop-shadow(')
    expect(html).toContain('dashed')
    expect(html).toContain('scale(-1, 1)')
    expect(html).toContain('text-decoration:underline')
    expect(html).toContain('font-weight:300')
    expect(html).toContain('text-align:center')
  })
  it('effFontWeight prefers explicit weight over bold', () => {
    expect(effFontWeight(el({ type: 'text', bold: true }))).toBe(700)
    expect(effFontWeight(el({ type: 'text', fontWeight: 300, bold: true }))).toBe(300)
    expect(effFontWeight(el({ type: 'text' }))).toBe(400)
  })
  it('effectiveDpi and imageScalePct', () => {
    expect(effectiveDpi(1200, 101.6)).toBe(300) // 1200px over 4 inches
    expect(effectiveDpi(undefined, 100)).toBeNull()
    expect(imageScalePct(el({ type: 'image', w: 50, baseW: 100 }))).toBe(50)
    expect(imageScalePct(el({ type: 'image', w: 80 }))).toBe(100)
  })
})

describe('per-range tracking spans', () => {
  it('applyTrackingSpan sets a range and splits existing spans', () => {
    const s1 = applyTrackingSpan(undefined, 2, 5, 200)
    expect(s1).toEqual([{ start: 2, end: 5, tracking: 200 }])
    const s2 = applyTrackingSpan(s1, 4, 8, 300)
    expect(s2).toEqual([
      { start: 2, end: 4, tracking: 200 },
      { start: 4, end: 8, tracking: 300 },
    ])
    const s3 = applyTrackingSpan(s2, 3, 6, 200)
    expect(s3).toEqual([
      { start: 2, end: 6, tracking: 200 },
      { start: 6, end: 8, tracking: 300 },
    ])
  })
  it('trackingSegments mixes base and span values', () => {
    const segs = trackingSegments('abcdef', 0, [{ start: 2, end: 4, tracking: 250 }])
    expect(segs).toEqual([
      { text: 'ab', tracking: 0 },
      { text: 'cd', tracking: 250 },
      { text: 'ef', tracking: 0 },
    ])
  })
  it('adjustSpansForTextChange shifts spans after an insertion before them', () => {
    const out = adjustSpansForTextChange([{ start: 4, end: 6, tracking: 100 }], 'abcdef', 'abXcdef')
    expect(out).toEqual([{ start: 5, end: 7, tracking: 100 }])
  })
  it('adjustSpansForTextChange clips spans on deletion', () => {
    const out = adjustSpansForTextChange([{ start: 1, end: 5, tracking: 100 }], 'abcdef', 'abf')
    expect(out).toEqual([{ start: 1, end: 2, tracking: 100 }])
  })
  it('buildViewerHtml reproduces per-range tracking', () => {
    const html = buildViewerHtml({
      title: 't', widthMm: 100, heightMm: 100, bindingSide: 'left',
      pages: [[{ id: 'x', type: 'text', x: 0, y: 0, w: 50, h: 10, rotation: 0, text: 'abcdef', tracking: 0, spans: [{ start: 2, end: 4, tracking: 250 }] }]],
    })
    expect(html).toContain('letter-spacing:0.25em')
    expect(html).toContain('>cd</span>')
  })
})

describe('v0.7.0 image crop', () => {
  it('clampCrop keeps the region inside the unit square with a minimum size', () => {
    expect(clampCrop({ x: -0.2, y: 0.5, w: 0.4, h: 0.9 })).toEqual({ x: 0, y: 0.1, w: 0.4, h: 0.9 })
    expect(clampCrop({ x: 0.99, y: 0.99, w: 0.01, h: 0.01 })).toEqual({ x: 1 - MIN_CROP, y: 1 - MIN_CROP, w: MIN_CROP, h: MIN_CROP })
  })
  it('adjustCrop pans and clamps at the image edges', () => {
    const c = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }
    expect(adjustCrop(c, 'pan', 0.1, -0.05)).toEqual({ x: 0.3, y: 0.15, w: 0.5, h: 0.5 })
    expect(adjustCrop(c, 'pan', 0.9, 0)).toEqual({ x: 0.5, y: 0.2, w: 0.5, h: 0.5 })
    expect(adjustCrop(c, 'pan', -0.9, 0).x).toBe(0)
  })
  it('adjustCrop resizes from edges and corners', () => {
    const c = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }
    expect(adjustCrop(c, 'e', 0.2, 0)).toEqual({ x: 0.2, y: 0.2, w: 0.7, h: 0.5 })
    expect(adjustCrop(c, 'w', 0.1, 0)).toEqual({ x: 0.3, y: 0.2, w: 0.4, h: 0.5 })
    expect(adjustCrop(c, 'nw', 0.1, -0.1)).toEqual({ x: 0.3, y: 0.1, w: 0.4, h: 0.6 })
    expect(adjustCrop(c, 'se', -0.49, 0).w).toBe(MIN_CROP)
    expect(adjustCrop(c, 'n', 0, 0.49).h).toBe(MIN_CROP)
  })
})

describe('v0.7.0 project ZIP packaging', () => {
  const img = (id: string, src?: string): El => ({ id, type: 'image', x: 0, y: 0, w: 10, h: 10, rotation: 0, src })
  const proj = (): Project => ({
    id: 'p1', name: 'zipテスト',
    settings: { widthMm: 210, heightMm: 297, orientation: 'portrait', bindingSide: 'left', binding: 'saddle', paperId: 'standard', marginMm: 5 },
    pages: [{ id: 'pg1', elements: [img('a', 'data:image/jpeg;base64,AAAA'), img('b', 'data:image/jpeg;base64,AAAA'), img('c', 'data:image/png;base64,BBBB')] }],
    masters: [{ id: 'm1', name: '親1', elements: [img('d', 'data:image/webp;base64,CCCC')] }],
    createdAt: 1, updatedAt: 2,
  })
  it('extractProjectImages replaces data URLs with paths and dedupes', () => {
    const { project, images } = extractProjectImages(proj())
    expect(images).toHaveLength(3)
    expect(images.map((i) => i.path)).toEqual(['images/img-1.jpg', 'images/img-2.png', 'images/img-3.webp'])
    const els = project.pages[0].elements
    expect(els[0].src).toBe('images/img-1.jpg')
    expect(els[1].src).toBe('images/img-1.jpg') // same data URL stored once
    expect(project.masters?.[0].elements[0].src).toBe('images/img-3.webp')
    // input not mutated
    expect(proj().pages[0].elements[0].src).toContain('data:')
  })
  it('restoreProjectImages round-trips the extraction', () => {
    const original = proj()
    const { project, images } = extractProjectImages(original)
    const restored = restoreProjectImages(project, new Map(images.map((i) => [i.path, i.dataUrl])))
    expect(restored).toEqual(original)
  })
  it('imageExtForDataUrl / imageMimeForPath map the supported types', () => {
    expect(imageExtForDataUrl('data:image/png;base64,x')).toBe('png')
    expect(imageExtForDataUrl('data:image/jpeg;base64,x')).toBe('jpg')
    expect(imageMimeForPath('images/img-2.png')).toBe('image/png')
    expect(imageMimeForPath('images/img-3.webp')).toBe('image/webp')
  })
  it('reassignProjectIds refreshes every id and remaps master references', () => {
    let n = 0
    const out = reassignProjectIds(proj(), () => `new-${++n}`)
    expect(out.id).toBe('new-1')
    const allIds = [out.id, ...out.pages.map((p) => p.id), ...out.pages.flatMap((p) => p.elements.map((e) => e.id)), ...(out.masters ?? []).map((m) => m.id)]
    expect(new Set(allIds).size).toBe(allIds.length)
    const withMaster: Project = { ...proj(), pages: [{ id: 'pg9', masterId: 'm1', elements: [] }] }
    let k = 0
    const out2 = reassignProjectIds(withMaster, () => `id-${++k}`)
    expect(out2.pages[0].masterId).toBe(out2.masters?.[0].id)
    expect(out2.pages[0].masterId).not.toBe('m1')
  })
})

describe('v0.7.0 page templates', () => {
  let n = 0
  const makeId = () => `t-${++n}`
  it('provides 4-6 templates', () => {
    expect(PAGE_TEMPLATES.length).toBeGreaterThanOrEqual(4)
    expect(PAGE_TEMPLATES.length).toBeLessThanOrEqual(6)
  })
  it('every template stays inside the page and has unique ids', () => {
    for (const t of PAGE_TEMPLATES) {
      const els = t.build(210, 297, 5, makeId)
      expect(els.length).toBeGreaterThan(0)
      expect(new Set(els.map((e) => e.id)).size).toBe(els.length)
      for (const e of els) {
        expect(e.x).toBeGreaterThanOrEqual(0)
        expect(e.y).toBeGreaterThanOrEqual(0)
        expect(e.x + e.w).toBeLessThanOrEqual(210.01)
        expect(e.y + e.h).toBeLessThanOrEqual(297.01)
      }
    }
  })
  it('full-photo is one full-bleed image; article body uses 2 columns', () => {
    const full = PAGE_TEMPLATES.find((t) => t.id === 'full-photo')!.build(148, 148, 5, makeId)
    expect(full).toHaveLength(1)
    expect(full[0]).toMatchObject({ type: 'image', x: 0, y: 0, w: 148, h: 148 })
    const article = PAGE_TEMPLATES.find((t) => t.id === 'article')!.build(210, 297, 5, makeId)
    const body = article.find((e) => e.type === 'text' && (e.columns ?? 1) > 1)
    expect(body).toBeTruthy()
    expect(body?.columns).toBe(2)
  })
  it('buildViewerHtml renders vertical writing and columns', () => {
    const html = buildViewerHtml({
      title: 't', widthMm: 100, heightMm: 100, bindingSide: 'left',
      pages: [[
        { id: 'v', type: 'text', x: 0, y: 0, w: 50, h: 80, rotation: 0, text: '縦書き', writingMode: 'vertical' },
        { id: 'c', type: 'text', x: 0, y: 0, w: 90, h: 80, rotation: 0, text: '段組', columns: 2, columnGapMm: 6 },
        { id: 'i', type: 'image', x: 0, y: 0, w: 50, h: 50, rotation: 0, src: 'data:image/jpeg;base64,x', crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
      ]],
    })
    expect(html).toContain('writing-mode:vertical-rl')
    expect(html).toContain('column-count:2')
    expect(html).toContain('width:200.0000%') // crop: full image is 1/0.5 = 2x the frame
  })
})
