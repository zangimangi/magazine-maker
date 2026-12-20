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
