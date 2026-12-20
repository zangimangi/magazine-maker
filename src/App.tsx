import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Binding, BindingSide, El, ElType, MasterPage, Orientation, Page, Project, Settings } from './types'
import {
  BLEED_MM,
  DEFAULT_LINE_HEIGHT,
  FONT_OPTIONS,
  GRID_MM,
  PAPER_PRESETS,
  SIZE_PRESETS,
  addUnit,
  applyOrientation,
  buildViewerHtml,
  clampCustomSize,
  exportFileName,
  fontCss,
  guideLocalTargets,
  maskClipPath,
  masterById,
  mmToPx,
  normalizeProject,
  nudgeStep,
  pageLabel,
  pageNumText,
  pageRule,
  paperById,
  ptToMm,
  coverPanels,
  resolvePageElements,
  roundToValid,
  rulerTicks,
  snapAngle15,
  snapGridValue,
  snapMove,
  snapTargets,
  spineWidthMm,
  spreadIndices,
  trackingEm,
  validatePageCount,
  warpPath,
  webImageSize,
  type SnapTargets,
} from './lib/logic'
import { deleteProject, listProjects, saveProject } from './lib/db'

const VERSION = 'v0.4.0'
const PALETTE_DND_TYPE = 'application/x-mm-palette'

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
const blankPage = (): Page => ({ id: uid(), elements: [] })
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const round2 = (n: number) => Math.round(n * 100) / 100

// ---------- small SVG line icons ----------
const Icon = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const I = {
  image: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M8.5 10a1.5 1.5 0 1 0 0-.01',
  text: 'M5 5h14 M12 5v14',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 5c5 0 8 3.1 8 7s-3 7-8 7-8-3.1-8-7 3-7 8-7z',
  line: 'M4 20L20 4',
  pagenum: 'M9 4L7 20 M17 4l-2 16 M4 9h17 M3 15h17',
  select: 'M6.5 3.5 L19.5 11.5 L12.2 13.2 L9.8 19.8 Z',
  hand: 'M8.5 11.5v-5a1.6 1.6 0 0 1 3.2 0V5a1.6 1.6 0 0 1 3.2 0v1.5a1.6 1.6 0 0 1 3.2 0V13a7 7 0 0 1-7 7h-.6a7 7 0 0 1-5.6-3.4L3 13.6c-.6-1 .8-2.1 1.7-1.3l3.8 3.4z',
  chevD: 'M5 9l7 7 7-7',
  undo: 'M8 5L3 10l5 5 M3 10h11a6 6 0 0 1 0 12h-3',
  redo: 'M16 5l5 5-5 5 M21 10H10a6 6 0 0 0 0 12h3',
  plus: 'M12 5v14M5 12h14',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  back: 'M15 5l-7 7 7 7',
}

// ================= App =================
export default function App() {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  const refresh = useCallback(async () => setProjects(await listProjects()), [])
  useEffect(() => { void refresh() }, [refresh])

  const current = projects?.find((p) => p.id === openId) ?? null

  if (current) {
    return (
      <Editor
        key={current.id}
        initial={current}
        onClose={() => { setOpenId(null); void refresh() }}
      />
    )
  }
  return <Home projects={projects} onOpen={setOpenId} onChanged={refresh} />
}

// ================= Home / creation =================
function Home({ projects, onOpen, onChanged }: { projects: Project[] | null; onOpen: (id: string) => void; onChanged: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [presetId, setPresetId] = useState('a4')
  const [customW, setCustomW] = useState(180)
  const [customH, setCustomH] = useState(240)
  const [orientation, setOrientation] = useState<Orientation>('portrait')
  const [side, setSide] = useState<BindingSide>('left')
  const [binding, setBinding] = useState<Binding>('saddle')
  const [paperId, setPaperId] = useState('standard')
  const [pageCount, setPageCount] = useState(16)

  const rule = pageRule(binding)
  useEffect(() => { setPageCount(binding === 'saddle' ? 16 : 24) }, [binding])

  const create = async () => {
    const preset = SIZE_PRESETS.find((p) => p.id === presetId) ?? SIZE_PRESETS[0]
    const baseW = presetId === 'custom' ? clampCustomSize(customW) : preset.w
    const baseH = presetId === 'custom' ? clampCustomSize(customH) : preset.h
    const [w, h] = applyOrientation(baseW, baseH, orientation)
    const count = Math.min(rule.max, Math.max(rule.min, roundToValid(binding, pageCount || rule.min)))
    const settings: Settings = { widthMm: w, heightMm: h, orientation, bindingSide: side, binding, paperId, marginMm: 5 }
    const project: Project = {
      id: uid(),
      name: name.trim() || '無題の雑誌',
      settings,
      pages: Array.from({ length: count }, blankPage),
      masters: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    await saveProject(project)
    await onChanged()
    onOpen(project.id)
  }

  const duplicate = async (p: Project) => {
    const copy = normalizeProject(clone(p))
    copy.id = uid()
    copy.name = p.name + ' のコピー'
    copy.createdAt = Date.now()
    copy.updatedAt = Date.now()
    const masterIdMap = new Map<string, string>()
    copy.masters = (copy.masters ?? []).map((m) => {
      const nm: MasterPage = { ...m, id: uid(), elements: m.elements.map((e) => ({ ...e, id: uid() })) }
      masterIdMap.set(m.id, nm.id)
      return nm
    })
    copy.pages.forEach((pg) => {
      pg.id = uid()
      pg.elements.forEach((e) => (e.id = uid()))
      pg.masterId = pg.masterId ? masterIdMap.get(pg.masterId) ?? null : null
    })
    await saveProject(copy)
    await onChanged()
  }

  const remove = async (p: Project) => {
    if (!confirm(`「${p.name}」を削除しますか？`)) return
    await deleteProject(p.id)
    await onChanged()
  }

  return (
    <div className="home">
      <header className="home-head">
        <span className="logo">Magazine Maker</span>
        <span className="version">{VERSION}</span>
      </header>
      <main className="home-main">
        <section className="create-box">
          <h2>新規作成</h2>
          <label className="field"><span>タイトル</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="無題の雑誌" />
          </label>
          <label className="field"><span>サイズ</span>
            <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {SIZE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          {presetId === 'custom' && (
            <div className="field-row">
              <label className="field"><span>幅 mm（50〜310）</span>
                <input type="number" value={customW} min={50} max={310} onChange={(e) => setCustomW(Number(e.target.value))} />
              </label>
              <label className="field"><span>高さ mm（50〜310）</span>
                <input type="number" value={customH} min={50} max={310} onChange={(e) => setCustomH(Number(e.target.value))} />
              </label>
            </div>
          )}
          <div className="field-row">
            <label className="field"><span>向き</span>
              <select value={orientation} onChange={(e) => setOrientation(e.target.value as Orientation)}>
                <option value="portrait">縦</option><option value="landscape">横</option>
              </select>
            </label>
            <label className="field"><span>綴じ方向</span>
              <select value={side} onChange={(e) => setSide(e.target.value as BindingSide)}>
                <option value="left">左綴じ</option><option value="right">右綴じ</option>
              </select>
            </label>
          </div>
          <div className="field-row">
            <label className="field"><span>製本形式</span>
              <select value={binding} onChange={(e) => setBinding(e.target.value as Binding)}>
                <option value="saddle">中綴じ</option><option value="perfect">無線綴じ</option>
              </select>
            </label>
            <label className="field"><span>ページ数（{rule.min}〜{rule.max}{binding === 'saddle' ? '、4の倍数' : ''}）</span>
              <input type="number" value={pageCount} min={rule.min} max={rule.max} step={addUnit(binding)} onChange={(e) => setPageCount(Number(e.target.value))} />
            </label>
          </div>
          {binding === 'perfect' && (
            <label className="field"><span>紙厚（背幅計算用）</span>
              <select value={paperId} onChange={(e) => setPaperId(e.target.value)}>
                {PAPER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
          <button className="primary" onClick={create}>作成して編集をはじめる</button>
        </section>

        <section className="list-box">
          <h2>プロジェクト</h2>
          {projects === null && <p className="muted">読み込み中…</p>}
          {projects?.length === 0 && <p className="muted">まだありません</p>}
          {projects?.map((p) => (
            <div className="proj-row" key={p.id}>
              <button className="proj-main" onClick={() => onOpen(p.id)}>
                <span className="proj-name">{p.name}</span>
                <span className="proj-meta">{p.settings.widthMm}×{p.settings.heightMm}mm / {p.pages.length}ページ / {p.settings.binding === 'saddle' ? '中綴じ' : '無線綴じ'}</span>
              </button>
              <button className="icon-btn" title="複製" onClick={() => duplicate(p)}><Icon d={I.copy} size={16} /></button>
              <button className="icon-btn" title="削除" onClick={() => remove(p)}><Icon d={I.trash} size={16} /></button>
            </div>
          ))}
        </section>
      </main>
    </div>
  )
}

const EL_TYPE_LABEL: Record<ElType, string> = { image: '画像', text: 'テキスト', rect: '矩形', ellipse: '円', line: '線', pagenum: 'ページ番号' }
function layerName(el: El): string {
  if (el.type === 'pagenum') return 'ページ番号'
  if (el.type === 'text') {
    const t = (el.text ?? '').split('\n')[0].trim()
    return t ? `テキスト：${t.slice(0, 10)}` : 'テキスト'
  }
  return EL_TYPE_LABEL[el.type]
}

// ================= Editor =================
interface Sel { page: number; id: string }

function Editor({ initial, onClose }: { initial: Project; onClose: () => void }) {
  const [project, setProject] = useState<Project>(() => normalizeProject(clone(initial)))
  const [pageIdx, setPageIdx] = useState(0)
  const [editingMasterId, setEditingMasterId] = useState<string | null>(null)
  const [msel, setMsel] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [spread, setSpread] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [sel, setSel] = useState<Sel | null>(null)
  const [showBleed, setShowBleed] = useState(true)
  const [showMargin, setShowMargin] = useState(true)
  const [showGutter, setShowGutter] = useState(true)
  const [showCover, setShowCover] = useState(false)
  const [snapOn, setSnapOn] = useState(true)
  const [gridOn, setGridOn] = useState(false)
  const [gridSnap, setGridSnap] = useState(false)
  const [editingText, setEditingText] = useState<string | null>(null)
  const [maskEditId, setMaskEditId] = useState<string | null>(null)
  const [tool, setTool] = useState<'select' | 'hand' | ElType>('select')
  const [spaceDown, setSpaceDown] = useState(false)
  const [selectedGuide, setSelectedGuide] = useState<{ axis: 'v' | 'h'; index: number } | null>(null)
  const [dragGuide, setDragGuide] = useState<{ axis: 'v' | 'h'; mm: number } | null>(null)
  const canvasWrapRef = useRef<HTMLDivElement>(null)
  const spreadRowRef = useRef<HTMLDivElement>(null)
  const pxPerMmRef = useRef(2.2)
  const bleedPxRef = useRef(0)
  const spreadWidthMmRef = useRef(0)
  const pendingImg = useRef<{ page: number; x: number; y: number } | null>(null)
  const undoRef = useRef<string[]>([])
  const redoRef = useRef<string[]>([])
  const [, force] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const s = project.settings
  const masters = project.masters ?? []
  const editingMaster = masterById(masters, editingMasterId)
  const pxPerMm = 2.2 * zoom
  const warnings = useMemo(() => validatePageCount(s.binding, project.pages.length), [s.binding, project.pages.length])
  const spine = s.binding === 'perfect' ? spineWidthMm(project.pages.length, s.paperId) : 0

  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { void saveProject({ ...project, updatedAt: Date.now() }) }, 500)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [project])

  const snapshot = useCallback(() => {
    undoRef.current.push(JSON.stringify(project))
    if (undoRef.current.length > 60) undoRef.current.shift()
    redoRef.current = []
    force((n) => n + 1)
  }, [project])

  const undo = useCallback(() => {
    const prev = undoRef.current.pop()
    if (!prev) return
    redoRef.current.push(JSON.stringify(project))
    setProject(normalizeProject(JSON.parse(prev) as Project))
    setSel(null)
    setMsel(null)
    force((n) => n + 1)
  }, [project])

  const redo = useCallback(() => {
    const next = redoRef.current.pop()
    if (!next) return
    undoRef.current.push(JSON.stringify(project))
    setProject(normalizeProject(JSON.parse(next) as Project))
    setSel(null)
    setMsel(null)
    force((n) => n + 1)
  }, [project])

  const updateEl = useCallback((page: number, id: string, patch: Partial<El>, record = false) => {
    setProject((cur) => {
      if (record) {
        undoRef.current.push(JSON.stringify(cur))
        if (undoRef.current.length > 60) undoRef.current.shift()
        redoRef.current = []
      }
      const next = clone(cur)
      const el = next.pages[page].elements.find((e) => e.id === id)
      if (!el) return cur
      Object.assign(el, patch)
      return next
    })
  }, [])

  const updateMasterEl = useCallback((masterId: string, id: string, patch: Partial<El>, record = false) => {
    setProject((cur) => {
      if (record) {
        undoRef.current.push(JSON.stringify(cur))
        if (undoRef.current.length > 60) undoRef.current.shift()
        redoRef.current = []
      }
      const next = clone(cur)
      const el = next.masters?.find((m) => m.id === masterId)?.elements.find((e) => e.id === id)
      if (!el) return cur
      Object.assign(el, patch)
      return next
    })
  }, [])

  const selectedEl = sel ? project.pages[sel.page]?.elements.find((e) => e.id === sel.id) ?? null : null
  const selectedMasterEl = editingMaster && msel ? editingMaster.elements.find((e) => e.id === msel) ?? null : null

  const deleteSelected = useCallback(() => {
    if (editingMaster) {
      if (!msel) return
      snapshot()
      const next = clone(project)
      const m = next.masters?.find((mm) => mm.id === editingMaster.id)
      if (!m) return
      m.elements = m.elements.filter((e) => e.id !== msel)
      setProject(next)
      setMsel(null)
      return
    }
    if (!sel) return
    snapshot()
    const next = clone(project)
    next.pages[sel.page].elements = next.pages[sel.page].elements.filter((e) => e.id !== sel.id)
    setProject(next)
    setSel(null)
  }, [sel, project, snapshot, editingMaster, msel])

  const deleteGuide = useCallback((g: { axis: 'v' | 'h'; index: number }) => {
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      if (g.axis === 'v') next.guidesV = (next.guidesV ?? []).filter((_, i) => i !== g.index)
      else next.guidesH = (next.guidesH ?? []).filter((_, i) => i !== g.index)
      return next
    })
    setSelectedGuide(null)
  }, [snapshot])

  const fitZoom = useCallback(() => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const count = editingMaster ? 1 : spread ? spreadIndices(pageIdx, project.pages.length).length : 1
    const totalWmm = count * s.widthMm + (count - 1) * 5 + BLEED_MM * 2
    const totalHmm = s.heightMm + BLEED_MM * 2
    const ppm = Math.min((wrap.clientWidth - 56) / totalWmm, (wrap.clientHeight - 56) / totalHmm)
    setZoom(Math.min(3, Math.max(0.3, Math.round((ppm / 2.2) * 100) / 100)))
  }, [editingMaster, spread, pageIdx, project.pages.length, s.widthMm, s.heightMm])

  // Ctrl/Cmd + wheel zoom (native listener: React wheel handlers are passive at the root)
  useEffect(() => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        setZoom((z) => Math.min(3, Math.max(0.3, Math.round(z * (e.deltaY < 0 ? 1.1 : 0.9) * 100) / 100)))
      }
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => wrap.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const tag = target.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if (e.key === 'Escape') {
        if (editingText !== null) { setEditingText(null); target.blur?.(); return }
        if (typing) return
        if (maskEditId) { setMaskEditId(null); return }
        setSel(null); setMsel(null); setSelectedGuide(null); setTool('select')
        return
      }
      if (e.key === ' ' && !typing) { e.preventDefault(); setSpaceDown(true); return }
      if (typing) return
      if ((e.metaKey || e.ctrlKey) && (e.key === '+' || e.key === '=')) { e.preventDefault(); setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2))); return }
      if ((e.metaKey || e.ctrlKey) && e.key === '-') { e.preventDefault(); setZoom((z) => Math.max(0.3, +(z - 0.1).toFixed(2))); return }
      if ((e.metaKey || e.ctrlKey) && e.key === '0') { e.preventDefault(); fitZoom(); return }
      if (e.key.startsWith('Arrow')) {
        const el = editingMaster ? selectedMasterEl : selectedEl
        if (!el) return
        e.preventDefault()
        const step = nudgeStep(e.shiftKey)
        const patch: Partial<El> = {}
        if (e.key === 'ArrowLeft') patch.x = round2(el.x - step)
        if (e.key === 'ArrowRight') patch.x = round2(el.x + step)
        if (e.key === 'ArrowUp') patch.y = round2(el.y - step)
        if (e.key === 'ArrowDown') patch.y = round2(el.y + step)
        snapshot()
        if (editingMaster && msel) updateMasterEl(editingMaster.id, msel, patch)
        else if (sel) updateEl(sel.page, sel.id, patch)
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedGuide) { e.preventDefault(); deleteGuide(selectedGuide); return }
        if (sel || msel) { e.preventDefault(); deleteSelected() }
        return
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const k = e.key.toLowerCase()
        if (k === 'v') setTool('select')
        else if (k === 'h') setTool('hand')
        else if (k === 't') setTool('text')
        else if (k === 'm') setTool('rect')
        else if (k === 'l') setTool('ellipse')
        else if (k === 'p') setTool('pagenum')
        else if (e.key === '\\' || e.key === '¥') setTool('line')
      }
    }
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === ' ') setSpaceDown(false) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp) }
  }, [sel, msel, editingText, maskEditId, selectedGuide, undo, redo, deleteSelected, deleteGuide, editingMaster, selectedEl, selectedMasterEl, snapshot, updateEl, updateMasterEl, fitZoom])

  const addEl = (el: El, page = pageIdx) => {
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      next.pages[page]?.elements.push(el)
      return next
    })
    setSel({ page, id: el.id })
  }

  const addMasterEl = (el: El) => {
    if (!editingMaster) return
    const mid = editingMaster.id
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      next.masters?.find((m) => m.id === mid)?.elements.push(el)
      return next
    })
    setMsel(el.id)
  }

  /** Add to the master being edited, or to a page when not editing a master. */
  const addAnyEl = (el: El, page = pageIdx) => {
    if (editingMaster) addMasterEl(el)
    else addEl(el, page)
  }

  const makeEl = (type: ElType): El => {
    switch (type) {
      case 'text': return { id: uid(), type, x: 20, y: 20, w: 80, h: 15, rotation: 0, text: 'テキスト', fontSizePt: 14, bold: false, color: '#222222' }
      case 'pagenum': return { id: uid(), type, x: 20, y: 20, w: 20, h: 10, rotation: 0, fontSizePt: 10, bold: false, color: '#222222' }
      case 'rect': return { id: uid(), type, x: 20, y: 20, w: 60, h: 40, rotation: 0, fill: '#dbe7ff' }
      case 'ellipse': return { id: uid(), type, x: 20, y: 20, w: 50, h: 50, rotation: 0, fill: '#dbe7ff' }
      case 'line': return { id: uid(), type, x: 20, y: 30, w: 70, h: 0, rotation: 0, stroke: '#222222' }
      case 'image': return { id: uid(), type, x: 20, y: 20, w: 60, h: 40, rotation: 0 }
    }
  }

  const addText = () => addAnyEl(makeEl('text'))
  const addRect = () => addAnyEl(makeEl('rect'))
  const addEllipse = () => addAnyEl(makeEl('ellipse'))
  const addLine = () => addAnyEl(makeEl('line'))
  const addPageNum = () => addAnyEl(makeEl('pagenum'))

  /** Add an element of the given type so its center lands on (cxMm, cyMm) of the given page. */
  const addElAt = (type: ElType, page: number, cxMm: number, cyMm: number) => {
    const el = makeEl(type)
    el.x = round2(Math.min(Math.max(cxMm - el.w / 2, 0), Math.max(0, s.widthMm - el.w)))
    el.y = round2(Math.min(Math.max(cyMm - el.h / 2, 0), Math.max(0, s.heightMm - el.h)))
    addAnyEl(el, page)
  }

  const loadImageEl = (f: File, cx: number, cy: number): Promise<El | null> =>
    new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => {
        const src = String(reader.result)
        const img = new Image()
        img.onload = () => {
          const maxW = s.widthMm - 20
          const maxH = s.heightMm - 20
          let w = maxW
          let h = (w * img.naturalHeight) / img.naturalWidth
          if (h > maxH) { h = maxH; w = (h * img.naturalWidth) / img.naturalHeight }
          const x = Math.min(Math.max(cx - w / 2, 0), Math.max(0, s.widthMm - w))
          const y = Math.min(Math.max(cy - h / 2, 0), Math.max(0, s.heightMm - h))
          resolve({ id: uid(), type: 'image', x: round2(x), y: round2(y), w: round2(w), h: round2(h), rotation: 0, src })
        }
        img.onerror = () => resolve(null)
        img.src = src
      }
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(f)
    })

  /** Place one or more image files in order, cascading by 8mm when several are given. */
  const placeImages = async (files: File[], at?: { page: number; x: number; y: number }) => {
    for (let i = 0; i < files.length; i++) {
      const cx = (at?.x ?? s.widthMm / 2) + i * 8
      const cy = (at?.y ?? s.heightMm / 2) + i * 8
      const el = await loadImageEl(files[i], cx, cy)
      if (el) addAnyEl(el, at?.page ?? pageIdx)
    }
  }

  const onImageFiles = (files: File[]) => {
    const at = pendingImg.current ?? undefined
    pendingImg.current = null
    void placeImages(files, at)
  }

  /** Palette item dropped on a page. Images go through the file picker, placed at the drop point. */
  const onPaletteDrop = (type: ElType, page: number, xMm: number, yMm: number) => {
    if (type === 'image') {
      pendingImg.current = { page, x: xMm, y: yMm }
      fileRef.current?.click()
      return
    }
    addElAt(type, page, xMm, yMm)
  }

  const onDropFiles = (page: number, files: File[], xMm: number, yMm: number) => { void placeImages(files, { page, x: xMm, y: yMm }) }

  const moveLayerFor = (page: number, id: string, dir: 1 | -1) => {
    const next = clone(project)
    const arr = next.pages[page].elements
    const i = arr.findIndex((e) => e.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= arr.length) return
    snapshot()
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    setProject(next)
  }

  const moveLayer = (dir: 1 | -1) => {
    if (!sel) return
    moveLayerFor(sel.page, sel.id, dir)
  }

  const duplicateSelected = () => {
    if (editingMaster) {
      if (!selectedMasterEl) return
      const copy = clone(selectedMasterEl)
      delete copy.locked
      copy.id = uid()
      copy.x += 5; copy.y += 5
      addMasterEl(copy)
      return
    }
    if (!sel || !selectedEl) return
    const copy = clone(selectedEl)
    copy.id = uid()
    copy.x += 5; copy.y += 5
    addEl(copy, sel.page)
  }

  const alignPatch = (el: El, kind: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'): Partial<El> => {
    const patch: Partial<El> = {}
    if (kind === 'left') patch.x = 0
    if (kind === 'hcenter') patch.x = round2((s.widthMm - el.w) / 2)
    if (kind === 'right') patch.x = round2(s.widthMm - el.w)
    if (kind === 'top') patch.y = 0
    if (kind === 'vcenter') patch.y = round2((s.heightMm - el.h) / 2)
    if (kind === 'bottom') patch.y = round2(s.heightMm - el.h)
    return patch
  }

  const align = (kind: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => {
    if (editingMaster) {
      if (!selectedMasterEl || !msel) return
      snapshot()
      updateMasterEl(editingMaster.id, msel, alignPatch(selectedMasterEl, kind))
      return
    }
    if (!sel || !selectedEl) return
    snapshot()
    updateEl(sel.page, sel.id, alignPatch(selectedEl, kind))
  }

  const moveMasterLayerFor = (id: string, dir: 1 | -1) => {
    if (!editingMaster) return
    const next = clone(project)
    const arr = next.masters?.find((m) => m.id === editingMaster.id)?.elements
    if (!arr) return
    const i = arr.findIndex((e) => e.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= arr.length) return
    snapshot()
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    setProject(next)
  }

  // ---- master (parent) page ops ----
  const addMaster = () => {
    const m: MasterPage = { id: uid(), name: `親ページ${masters.length + 1}`, elements: [] }
    snapshot()
    const next = clone(project)
    next.masters = [...(next.masters ?? []), m]
    setProject(next)
    setEditingMasterId(m.id)
    setMsel(null)
    setSel(null)
  }
  const duplicateMaster = (id: string) => {
    const src = masterById(masters, id)
    if (!src) return
    snapshot()
    const next = clone(project)
    const copy = clone(src)
    copy.id = uid()
    copy.name = src.name + ' のコピー'
    copy.elements.forEach((e) => (e.id = uid()))
    next.masters = [...(next.masters ?? []), copy]
    setProject(next)
  }
  const deleteMaster = (id: string) => {
    const src = masterById(masters, id)
    if (!src) return
    if (!confirm(`親ページ「${src.name}」を削除しますか？適用中のページからは解除されます。`)) return
    snapshot()
    const next = clone(project)
    next.masters = (next.masters ?? []).filter((m) => m.id !== id)
    next.pages.forEach((pg) => { if (pg.masterId === id) pg.masterId = null })
    setProject(next)
    if (editingMasterId === id) { setEditingMasterId(null); setMsel(null) }
  }
  const renameMaster = (id: string, name: string) => {
    setProject((cur) => {
      const next = clone(cur)
      const m = next.masters?.find((mm) => mm.id === id)
      if (m) m.name = name
      return next
    })
  }
  const applyMasterToPage = (page: number, masterId: string | null) => {
    snapshot()
    const next = clone(project)
    next.pages[page].masterId = masterId
    setProject(next)
  }
  const enterMaster = (id: string) => {
    setEditingMasterId(id)
    setMsel(null)
    setSel(null)
    setMaskEditId(null)
  }
  const exitMaster = () => {
    setEditingMasterId(null)
    setMsel(null)
    setMaskEditId(null)
  }

  // ---- web export ----
  const compressImageForWeb = (src: string): Promise<string> =>
    new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const { w, h } = webImageSize(img.naturalWidth, img.naturalHeight)
        if (w === img.naturalWidth && h === img.naturalHeight && src.startsWith('data:image/jpeg')) { resolve(src); return }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) { resolve(src); return }
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      }
      img.onerror = () => resolve(src)
      img.src = src
    })

  const exportWeb = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const srcs = new Set<string>()
      const collect = (els: El[]) => els.forEach((e) => { if (e.type === 'image' && e.src) srcs.add(e.src) })
      project.pages.forEach((pg) => collect(pg.elements))
      masters.forEach((m) => collect(m.elements))
      const map = new Map<string, string>()
      for (const src of srcs) map.set(src, await compressImageForWeb(src))
      const pages = project.pages.map((pg, i) =>
        resolvePageElements(pg, masters, i, project.pages.length).map((e) =>
          e.type === 'image' && e.src ? { ...e, src: map.get(e.src) ?? e.src } : e,
        ),
      )
      const html = buildViewerHtml({ title: project.name, widthMm: s.widthMm, heightMm: s.heightMm, bindingSide: s.bindingSide, pages })
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
      const a = document.createElement('a')
      a.href = url
      a.download = exportFileName(project.name)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } finally {
      setExporting(false)
    }
  }

  // ---- page ops ----
  const addPages = () => {
    snapshot()
    const next = clone(project)
    const n = addUnit(s.binding)
    for (let i = 0; i < n; i++) next.pages.push(blankPage())
    setProject(next)
    setPageIdx(next.pages.length - n)
    setSel(null)
  }
  const duplicatePage = (i: number) => {
    snapshot()
    const next = clone(project)
    const copy = clone(next.pages[i])
    copy.id = uid()
    copy.elements.forEach((e) => (e.id = uid()))
    next.pages.splice(i + 1, 0, copy)
    setProject(next)
    setPageIdx(i + 1)
  }
  const deletePage = (i: number) => {
    if (project.pages.length <= 1) return
    snapshot()
    const next = clone(project)
    next.pages.splice(i, 1)
    setProject(next)
    setPageIdx(Math.min(pageIdx, next.pages.length - 1))
    setSel(null)
  }
  const movePage = (i: number, dir: 1 | -1) => {
    const j = i + dir
    if (j < 0 || j >= project.pages.length) return
    snapshot()
    const next = clone(project)
    ;[next.pages[i], next.pages[j]] = [next.pages[j], next.pages[i]]
    setProject(next)
    setPageIdx(j)
  }

  // ---- Alt+drag duplicate ----
  const altDuplicatePage = (page: number, el: El): string | null => {
    const copy = clone(el)
    delete copy.locked
    copy.id = uid()
    setProject((cur) => {
      const next = clone(cur)
      next.pages[page]?.elements.push(copy)
      return next
    })
    setSel({ page, id: copy.id })
    return copy.id
  }
  const altDuplicateMaster = (el: El): string | null => {
    if (!editingMaster) return null
    const mid = editingMaster.id
    const copy = clone(el)
    delete copy.locked
    copy.id = uid()
    setProject((cur) => {
      const next = clone(cur)
      next.masters?.find((m) => m.id === mid)?.elements.push(copy)
      return next
    })
    setMsel(copy.id)
    return copy.id
  }

  // ---- ruler guides ----
  const spreadMmFromClientX = (clientX: number): number => {
    const row = spreadRowRef.current
    if (!row) return 0
    return (clientX - row.getBoundingClientRect().left - bleedPxRef.current) / pxPerMmRef.current
  }
  const spreadMmFromClientY = (clientY: number): number => {
    const row = spreadRowRef.current
    if (!row) return 0
    return (clientY - row.getBoundingClientRect().top - bleedPxRef.current) / pxPerMmRef.current
  }
  const beginGuideCreate = (axis: 'v' | 'h') => (e: React.PointerEvent) => {
    e.preventDefault()
    const pos = (ev: PointerEvent) => round2(axis === 'v' ? spreadMmFromClientX(ev.clientX) : spreadMmFromClientY(ev.clientY))
    setDragGuide({ axis, mm: pos(e.nativeEvent) })
    const move = (ev: PointerEvent) => setDragGuide({ axis, mm: pos(ev) })
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const mm = pos(ev)
      setDragGuide(null)
      const max = axis === 'v' ? spreadWidthMmRef.current : s.heightMm
      if (mm < 0 || mm > max) return
      snapshot()
      setProject((cur) => {
        const next = clone(cur)
        if (axis === 'v') next.guidesV = [...(next.guidesV ?? []), mm]
        else next.guidesH = [...(next.guidesH ?? []), mm]
        return next
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const beginGuideMove = (axis: 'v' | 'h', index: number) => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    setSelectedGuide({ axis, index })
    setSel(null)
    setMsel(null)
    snapshot()
    const move = (ev: PointerEvent) => {
      const mm = round2(axis === 'v' ? spreadMmFromClientX(ev.clientX) : spreadMmFromClientY(ev.clientY))
      setProject((cur) => {
        const next = clone(cur)
        const arr = [...((axis === 'v' ? next.guidesV : next.guidesH) ?? [])]
        if (index < 0 || index >= arr.length) return cur
        arr[index] = mm
        if (axis === 'v') next.guidesV = arr
        else next.guidesH = arr
        return next
      })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---- Space+drag pan (capture phase, ahead of element drags) ----
  const onWrapPointerDownCapture = (e: React.PointerEvent) => {
    if (!spaceDown && tool !== 'hand') return
    e.stopPropagation()
    e.preventDefault()
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const startX = e.clientX
    const startY = e.clientY
    const sl = wrap.scrollLeft
    const st = wrap.scrollTop
    const move = (ev: PointerEvent) => {
      wrap.scrollLeft = sl - (ev.clientX - startX)
      wrap.scrollTop = st - (ev.clientY - startY)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Click on empty page area: place with the active tool, or just deselect with the select tool. */
  const onPagePress = (page: number, xMm: number, yMm: number) => {
    if (tool === 'hand') return
    if (tool === 'select') {
      setSel(null)
      setMsel(null)
      setMaskEditId(null)
      setSelectedGuide(null)
      return
    }
    if (tool === 'image') {
      pendingImg.current = { page, x: xMm, y: yMm }
      fileRef.current?.click()
      return
    }
    addElAt(tool, page, xMm, yMm)
  }

  const visible = spread ? spreadIndices(pageIdx, project.pages.length) : [pageIdx]
  const displayPages = s.bindingSide === 'right' && visible.length === 2 ? [...visible].reverse() : visible

  // ruler geometry: origin at the first page's trim corner, scale follows zoom
  const bleedPx = mmToPx(BLEED_MM, pxPerMm)
  const pageWPx = mmToPx(s.widthMm, pxPerMm)
  const pageHPx = mmToPx(s.heightMm, pxPerMm)
  const gapPx = 10
  const gapMm = (gapPx + bleedPx * 2) / pxPerMm
  const canvasCount = editingMaster ? 1 : displayPages.length
  const spreadWidthMm = canvasCount * s.widthMm + Math.max(0, canvasCount - 1) * gapMm
  const spreadRowW = canvasCount * (pageWPx + bleedPx * 2) + Math.max(0, canvasCount - 1) * gapPx
  const spreadRowH = pageHPx + bleedPx * 2
  pxPerMmRef.current = pxPerMm
  bleedPxRef.current = bleedPx
  spreadWidthMmRef.current = spreadWidthMm
  const layerPage = sel?.page ?? pageIdx
  const panelEl = editingMaster ? selectedMasterEl : selectedEl

  /** §3.13 display name for a page: 表紙 / 裏表紙 / Nページ目 (body numbering). */
  const pageName = (i: number) => {
    const l = pageLabel(i, project.pages.length)
    return l === '表紙' || l === '裏表紙' ? l : `${l}ページ目`
  }

  const panelChange = (patch: Partial<El>) => {
    snapshot()
    if (editingMaster && msel) updateMasterEl(editingMaster.id, msel, patch)
    else if (sel) updateEl(sel.page, sel.id, patch)
  }
  const panelLive = (patch: Partial<El>) => {
    if (editingMaster && msel) updateMasterEl(editingMaster.id, msel, patch)
    else if (sel) updateEl(sel.page, sel.id, patch)
  }

  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>({})
  const togglePanel = (id: string) => setCollapsedPanels((c) => ({ ...c, [id]: !c[id] }))

  return (
    <div className="editor">
      <header className="control-bar">
        <button className="icon-btn" title="戻る" onClick={onClose}><Icon d={I.back} /></button>
        <input className="title-input" value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} />
        <div className="control-context">
          {panelEl ? (
            <ControlProps el={panelEl} onChange={panelChange} onLive={panelLive} />
          ) : (
            <>
              <div className="head-group">
                <button className={spread ? 'toggle on' : 'toggle'} onClick={() => setSpread(true)}>見開き</button>
                <button className={!spread ? 'toggle on' : 'toggle'} onClick={() => setSpread(false)}>単ページ</button>
              </div>
              <div className="head-group guides">
                <label><input type="checkbox" checked={showBleed} onChange={(e) => setShowBleed(e.target.checked)} />塗り足し</label>
                <label><input type="checkbox" checked={showMargin} onChange={(e) => setShowMargin(e.target.checked)} />マージン</label>
                <label><input type="checkbox" checked={showGutter} onChange={(e) => setShowGutter(e.target.checked)} />ノド</label>
              </div>
              <div className="head-group guides">
                <label><input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} />スマートガイド</label>
                <label><input type="checkbox" checked={gridOn} onChange={(e) => setGridOn(e.target.checked)} />グリッド</label>
                <label><input type="checkbox" checked={gridSnap} onChange={(e) => setGridSnap(e.target.checked)} />グリッド吸着</label>
              </div>
            </>
          )}
        </div>
        <div className="control-global">
          <div className="head-group">
            <button className="icon-btn" title="縮小" onClick={() => setZoom((z) => Math.max(0.3, +(z - 0.1).toFixed(2)))}>−</button>
            <span className="zoom-label">{Math.round(zoom * 100)}%</span>
            <button className="icon-btn" title="拡大" onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))}>＋</button>
          </div>
          <button className="toggle" onClick={() => setShowCover(true)}>表紙プレビュー</button>
          <button className="toggle" onClick={() => { void exportWeb() }} disabled={exporting}>{exporting ? '書き出し中…' : 'Web書き出し'}</button>
          <span className="version">{VERSION}</span>
        </div>
      </header>
      {editingMaster && (
        <div className="master-strip">
          <span>親ページ編集中：{editingMaster.name}</span>
          <button className="toggle on" onClick={exitMaster}>完了</button>
        </div>
      )}

      <div className="ed-body">
        <nav className="tool-bar">
          <button title="選択 (V)" className={tool === 'select' ? 'tool-on' : ''} onClick={() => setTool('select')}><Icon d={I.select} /></button>
          <button title="手のひら (H)" className={tool === 'hand' ? 'tool-on' : ''} onClick={() => setTool('hand')}><Icon d={I.hand} /></button>
          <div className="tools-sep" />
          <button
            title="画像を追加（ページへドラッグ／ここへファイルをドロップ）"
            draggable
            onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'image'); e.dataTransfer.effectAllowed = 'copy' }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
            onDrop={(e) => { const files = [...(e.dataTransfer.files ?? [])].filter((f) => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); pendingImg.current = null; void placeImages(files) } }}
            onClick={() => { pendingImg.current = null; fileRef.current?.click() }}
          ><Icon d={I.image} /></button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { const files = [...(e.target.files ?? [])]; if (files.length) onImageFiles(files); e.target.value = '' }} />
          <button title="テキストを追加 (T)" className={tool === 'text' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'text'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { setTool('text'); addText() }}><Icon d={I.text} /></button>
          <button title="矩形を追加 (M)" className={tool === 'rect' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'rect'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { setTool('rect'); addRect() }}><Icon d={I.rect} /></button>
          <button title="円を追加 (L)" className={tool === 'ellipse' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'ellipse'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { setTool('ellipse'); addEllipse() }}><Icon d={I.ellipse} /></button>
          <button title="線を追加 (\)" className={tool === 'line' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'line'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { setTool('line'); addLine() }}><Icon d={I.line} /></button>
          <button title="ページ番号を追加 (P)" className={tool === 'pagenum' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'pagenum'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { setTool('pagenum'); addPageNum() }}><Icon d={I.pagenum} /></button>
          <div className="tools-sep" />
          <button title="元に戻す" onClick={undo} disabled={undoRef.current.length === 0}><Icon d={I.undo} /></button>
          <button title="やり直し" onClick={redo} disabled={redoRef.current.length === 0}><Icon d={I.redo} /></button>
        </nav>

        <div
          ref={canvasWrapRef}
          className={spaceDown ? 'canvas-wrap panning' : tool === 'hand' ? 'canvas-wrap hand' : 'canvas-wrap'}
          onPointerDownCapture={onWrapPointerDownCapture}
          onPointerDown={(e) => { if (e.target === e.currentTarget) { setSel(null); setMsel(null); setMaskEditId(null); setSelectedGuide(null) } }}
        >
          <div className="canvas-grid">
            <div className="ruler-corner" />
            <div className="ruler ruler-top" style={{ width: spreadRowW }} onPointerDown={beginGuideCreate('v')} title="ドラッグで縦ガイドを作成">
              <div className="ruler-track" style={{ left: bleedPx, width: spreadWidthMm * pxPerMm }}>
                {rulerTicks(spreadWidthMm, pxPerMm).map((t) => (
                  <span key={t.pos} className={t.major ? 'rtick major' : 'rtick'} style={{ left: t.pos * pxPerMm }}>
                    {t.major && <span className="rtick-label">{t.pos}</span>}
                  </span>
                ))}
              </div>
            </div>
            <div className="ruler ruler-left" style={{ height: spreadRowH }} onPointerDown={beginGuideCreate('h')} title="ドラッグで横ガイドを作成">
              <div className="ruler-track-v" style={{ top: bleedPx, height: pageHPx }}>
                {rulerTicks(s.heightMm, pxPerMm).map((t) => (
                  <span key={t.pos} className={t.major ? 'rtick major' : 'rtick'} style={{ top: t.pos * pxPerMm }}>
                    {t.major && t.pos > 0 && <span className="rtick-label">{t.pos}</span>}
                  </span>
                ))}
              </div>
            </div>
            <div className="spread-row" ref={spreadRowRef}>
              {(project.guidesV ?? []).map((g, i) => (
                <div
                  key={`gv-${i}`}
                  className={selectedGuide?.axis === 'v' && selectedGuide.index === i ? 'user-guide v selected' : 'user-guide v'}
                  style={{ left: bleedPx + mmToPx(g, pxPerMm) }}
                  onPointerDown={beginGuideMove('v', i)}
                />
              ))}
              {(project.guidesH ?? []).map((g, i) => (
                <div
                  key={`gh-${i}`}
                  className={selectedGuide?.axis === 'h' && selectedGuide.index === i ? 'user-guide h selected' : 'user-guide h'}
                  style={{ top: bleedPx + mmToPx(g, pxPerMm) }}
                  onPointerDown={beginGuideMove('h', i)}
                />
              ))}
              {dragGuide?.axis === 'v' && <div className="user-guide v temp" style={{ left: bleedPx + mmToPx(dragGuide.mm, pxPerMm) }} />}
              {dragGuide?.axis === 'h' && <div className="user-guide h temp" style={{ top: bleedPx + mmToPx(dragGuide.mm, pxPerMm) }} />}
              {editingMaster ? (
                <PageCanvas
                  key={editingMaster.id}
                  page={{ id: editingMaster.id, elements: editingMaster.elements }}
                  pageIdx={0}
                  settings={s}
                  pxPerMm={pxPerMm}
                  sel={msel ? { page: 0, id: msel } : null}
                  showBleed={showBleed}
                  showMargin={showMargin}
                  snapOn={snapOn}
                  gridOn={gridOn}
                  gridSnap={gridSnap}
                  editingText={editingText}
                  pagenumText="#"
                  maskEditId={maskEditId}
                  extraSnapV={guideLocalTargets(project.guidesV ?? [], 0, s.widthMm)}
                  extraSnapH={guideLocalTargets(project.guidesH ?? [], 0, s.heightMm)}
                  onSelect={(id) => setMsel(id)}
                  onBeginChange={snapshot}
                  onUpdate={(id, patch) => updateMasterEl(editingMaster.id, id, patch)}
                  onEditText={setEditingText}
                  onAltDrag={altDuplicateMaster}
                  onPagePress={(x, y) => onPagePress(pageIdx, x, y)}
                  onPaletteDrop={(type, _page, x, y) => {
                    if (type === 'image') { pendingImg.current = { page: pageIdx, x, y }; fileRef.current?.click(); return }
                    addElAt(type, pageIdx, x, y)
                  }}
                  onDropFiles={(_page, files, x, y) => { void placeImages(files, { page: pageIdx, x, y }) }}
                  onMaskEdit={setMaskEditId}
                />
              ) : (
                displayPages.map((pi, k) => {
                  const resolved = resolvePageElements(project.pages[pi], masters, pi, project.pages.length)
                  const extra = resolved.slice(0, resolved.length - project.pages[pi].elements.length)
                  const originMm = k * (s.widthMm + gapMm)
                  return (
                    <PageCanvas
                      key={project.pages[pi].id}
                      page={project.pages[pi]}
                      pageIdx={pi}
                      settings={s}
                      pxPerMm={pxPerMm}
                      sel={sel}
                      showBleed={showBleed}
                      showMargin={showMargin}
                      snapOn={snapOn}
                      gridOn={gridOn}
                      gridSnap={gridSnap}
                      editingText={editingText}
                      extraElements={extra}
                      pagenumText={pageNumText(pi, project.pages.length) ?? ''}
                      maskEditId={maskEditId}
                      extraSnapV={guideLocalTargets(project.guidesV ?? [], originMm, s.widthMm)}
                      extraSnapH={guideLocalTargets(project.guidesH ?? [], 0, s.heightMm)}
                      onSelect={(id) => { setPageIdx(pi); setSel(id ? { page: pi, id } : null) }}
                      onBeginChange={snapshot}
                      onUpdate={(id, patch) => updateEl(pi, id, patch)}
                      onEditText={setEditingText}
                      onPaletteDrop={onPaletteDrop}
                      onDropFiles={onDropFiles}
                      onMaskEdit={setMaskEditId}
                      onAltDrag={(el) => altDuplicatePage(pi, el)}
                      onPagePress={(x, y) => onPagePress(pi, x, y)}
                    />
                  )
                })
              )}
              {!editingMaster && spread && visible.length === 2 && showGutter && <div className="gutter-line" />}
            </div>
          </div>
        </div>

        <aside className="dock">
          <DockSection
            title="プロパティ"
            collapsed={!!collapsedPanels.props}
            onToggle={() => togglePanel('props')}
          >
            {panelEl ? (
              <ElPanel
                el={panelEl}
                onChange={panelChange}
                onLive={panelLive}
                onLayer={(dir) => {
                  if (editingMaster && msel) moveMasterLayerFor(msel, dir)
                  else moveLayer(dir)
                }}
                onDuplicate={duplicateSelected}
                onDelete={deleteSelected}
                onAlign={align}
                maskEditing={!!panelEl && maskEditId === panelEl.id}
                onToggleMaskEdit={() => setMaskEditId((cur) => (panelEl && cur === panelEl.id ? null : panelEl?.id ?? null))}
              />
            ) : editingMaster ? (
              <div className="proj-panel">
                <label className="field"><span>名前</span>
                  <input value={editingMaster.name} onChange={(e) => renameMaster(editingMaster.id, e.target.value)} />
                </label>
                <dl>
                  <div><dt>適用ページ</dt><dd>{project.pages.filter((pg) => pg.masterId === editingMaster.id).length}ページ</dd></div>
                  <div><dt>要素</dt><dd>{editingMaster.elements.length}</dd></div>
                </dl>
                <p className="muted">親ページの要素は、適用した全ページに表示されます（適用先では編集できません）。</p>
                <button className="primary" onClick={exitMaster}>編集を完了</button>
              </div>
            ) : (
              <div className="proj-panel">
                <dl>
                  <div><dt>サイズ</dt><dd>{s.widthMm}×{s.heightMm}mm</dd></div>
                  <div><dt>製本</dt><dd>{s.binding === 'saddle' ? '中綴じ' : '無線綴じ'} / {s.bindingSide === 'left' ? '左綴じ' : '右綴じ'}</dd></div>
                  <div><dt>ページ数</dt><dd>{project.pages.length}</dd></div>
                  {s.binding === 'perfect' && <div><dt>背幅</dt><dd>{spine}mm（{paperById(s.paperId).label}）</dd></div>}
                </dl>
                {s.binding === 'perfect' && (
                  <label className="field"><span>紙厚</span>
                    <select value={s.paperId} onChange={(e) => { snapshot(); setProject({ ...project, settings: { ...s, paperId: e.target.value } }) }}>
                      {PAPER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </label>
                )}
                <label className="field"><span>安全マージン mm</span>
                  <input type="number" min={0} max={50} value={s.marginMm} onChange={(e) => setProject({ ...project, settings: { ...s, marginMm: Math.max(0, Number(e.target.value) || 0) } })} />
                </label>
              </div>
            )}
          </DockSection>

          {!editingMaster && (
            <DockSection
              title="親ページ"
              collapsed={!!collapsedPanels.masters}
              onToggle={() => togglePanel('masters')}
            >
              <div className="master-panel">
                {masters.length === 0 && <p className="muted">まだありません</p>}
                {masters.map((m) => (
                  <div key={m.id} className="layer-row">
                    <span className="layer-name">{m.name}</span>
                    <span className="layer-btns wide">
                      <button title="編集" onClick={() => enterMaster(m.id)}>編集</button>
                      <button title="複製" onClick={() => duplicateMaster(m.id)}>複製</button>
                      <button title="削除" onClick={() => deleteMaster(m.id)}>削除</button>
                    </span>
                  </div>
                ))}
                <button className="add-master" onClick={addMaster}>＋ 親ページを追加</button>
                <label className="field"><span>{pageName(pageIdx)}に適用する親ページ</span>
                  <select
                    value={project.pages[pageIdx].masterId ?? ''}
                    onChange={(e) => applyMasterToPage(pageIdx, e.target.value || null)}
                  >
                    <option value="">なし</option>
                    {masters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </label>
              </div>
            </DockSection>
          )}

          <DockSection
            title={editingMaster ? `レイヤー（親ページ：${editingMaster.name}）` : `レイヤー（${pageName(layerPage)}）`}
            collapsed={!!collapsedPanels.layers}
            onToggle={() => togglePanel('layers')}
          >
            <div className="layer-panel">
              {editingMaster ? (
                <>
                  {editingMaster.elements.length === 0 && <p className="muted">要素なし</p>}
                  {[...editingMaster.elements].reverse().map((el) => {
                    const active = msel === el.id
                    return (
                      <div key={el.id} className={active ? 'layer-row active' : 'layer-row'} onClick={() => setMsel(el.id)}>
                        <span className="layer-name">{layerName(el)}</span>
                        <span className="layer-btns">
                          <button title="前面へ" onClick={(e) => { e.stopPropagation(); moveMasterLayerFor(el.id, 1) }}>↑</button>
                          <button title="背面へ" onClick={(e) => { e.stopPropagation(); moveMasterLayerFor(el.id, -1) }}>↓</button>
                        </span>
                      </div>
                    )
                  })}
                </>
              ) : (
                <>
                  {project.pages[layerPage].elements.length === 0 && <p className="muted">要素なし</p>}
                  {[...project.pages[layerPage].elements].reverse().map((el) => {
                    const active = sel?.page === layerPage && sel?.id === el.id
                    return (
                      <div key={el.id} className={active ? 'layer-row active' : 'layer-row'} onClick={() => { setPageIdx(layerPage); setSel({ page: layerPage, id: el.id }) }}>
                        <span className="layer-name">{layerName(el)}</span>
                        <span className="layer-btns">
                          <button title="前面へ" onClick={(e) => { e.stopPropagation(); moveLayerFor(layerPage, el.id, 1) }}>↑</button>
                          <button title="背面へ" onClick={(e) => { e.stopPropagation(); moveLayerFor(layerPage, el.id, -1) }}>↓</button>
                        </span>
                      </div>
                    )
                  })}
                </>
              )}
            </div>
          </DockSection>
        </aside>
      </div>

      {!editingMaster && (
      <footer className="page-strip">
        {warnings.length > 0 && <div className="warnings">{warnings.map((w) => <span key={w}>{w}</span>)}</div>}
        <div className="thumbs">
          {project.pages.map((pg, i) => (
            <div key={pg.id} className={i === pageIdx ? 'thumb active' : 'thumb'} onClick={() => { setPageIdx(i); setSel(null); setMaskEditId(null) }}>
              <Thumb elements={resolvePageElements(pg, masters, i, project.pages.length)} settings={s} />
              <span className="thumb-num">{pageLabel(i, project.pages.length)}</span>
              {i === pageIdx && (
                <span className="thumb-actions">
                  <button title="複製" onClick={(e) => { e.stopPropagation(); duplicatePage(i) }}><Icon d={I.copy} size={13} /></button>
                  <button title="左へ" onClick={(e) => { e.stopPropagation(); movePage(i, -1) }}>←</button>
                  <button title="右へ" onClick={(e) => { e.stopPropagation(); movePage(i, 1) }}>→</button>
                  <button title="削除" onClick={(e) => { e.stopPropagation(); deletePage(i) }}><Icon d={I.trash} size={13} /></button>
                </span>
              )}
            </div>
          ))}
          <button className="add-page" onClick={addPages} title="ページを追加"><Icon d={I.plus} /></button>
        </div>
      </footer>
      )}

      {showCover && <CoverPreview project={project} spine={spine} onClose={() => setShowCover(false)} />}
    </div>
  )
}

/** Shared text style (font / tracking / line height) for editor rendering. */
const textStyle = (el: El, pxPerMm: number): React.CSSProperties => ({
  fontSize: mmToPx(ptToMm(el.fontSizePt ?? 14), pxPerMm),
  fontWeight: el.bold ? 700 : 400,
  color: el.color,
  fontFamily: fontCss(el.fontFamily),
  letterSpacing: `${trackingEm(el.tracking)}em`,
  lineHeight: el.lineHeight ?? DEFAULT_LINE_HEIGHT,
})

// ================= Shared element visuals =================
/** Image with optional mask clip and inner offset/scale. Same math as the web viewer. */
function ImgVisual({ el, pxPerMm }: { el: El; pxPerMm: number }) {
  if (!el.src) return null
  const clip = el.mask ? maskClipPath(el.mask, el.w, el.h) : undefined
  return (
    <div style={{ width: '100%', height: '100%', overflow: 'hidden', clipPath: clip }}>
      <img
        src={el.src}
        alt=""
        draggable={false}
        style={{
          // Size the image to its frame explicitly: MiniEl contexts (thumbnails,
          // cover preview) are not wrapped in .el, so the .el img stylesheet
          // cannot be relied on — without this the img renders at natural size.
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          display: 'block',
          transform: `translate(${mmToPx(el.imgX ?? 0, pxPerMm)}px, ${mmToPx(el.imgY ?? 0, pxPerMm)}px) scale(${el.imgScale ?? 1})`,
        }}
      />
    </div>
  )
}

/** Warped text rendered as SVG textPath — identical path math in the editor and the web viewer. */
function WarpTextSvg({ el }: { el: El }) {
  if (!el.warp) return null
  const d = warpPath(el.warp.kind, el.warp.strength, el.w, el.h)
  const pid = `wp-${el.id}`
  return (
    <svg viewBox={`0 0 ${el.w} ${el.h}`} width="100%" height="100%" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <path id={pid} d={d} fill="none" />
      </defs>
      <text
        fontSize={ptToMm(el.fontSizePt ?? 14)}
        fontWeight={el.bold ? 700 : 400}
        fill={el.color ?? '#222222'}
        style={{ fontFamily: fontCss(el.fontFamily), letterSpacing: `${trackingEm(el.tracking)}em` }}
      >
        <textPath href={`#${pid}`} startOffset="50%" textAnchor="middle">
          {el.text ?? ''}
        </textPath>
      </text>
    </svg>
  )
}

/** Static mini rendering of one element, used by thumbnails and the cover preview. */
function MiniEl({ el, scale, pagenumText }: { el: El; scale: number; pagenumText?: string }) {
  const style: React.CSSProperties = {
    position: 'absolute',
    left: el.x * scale,
    top: el.y * scale,
    width: Math.max(2, el.w * scale),
    height: el.type === 'line' ? 1 : Math.max(2, el.h * scale),
    transform: `rotate(${el.rotation}deg)`,
    overflow: 'hidden',
  }
  return (
    <div style={style}>
      {el.type === 'image' && <ImgVisual el={el} pxPerMm={scale} />}
      {el.type === 'rect' && <div style={{ width: '100%', height: '100%', background: el.fill ?? '#ccc' }} />}
      {el.type === 'ellipse' && <div style={{ width: '100%', height: '100%', background: el.fill ?? '#ccc', borderRadius: '50%' }} />}
      {el.type === 'line' && <div style={{ width: '100%', height: '100%', background: el.stroke ?? '#222' }} />}
      {el.type === 'text' && el.warp
        ? <WarpTextSvg el={el} />
        : (el.type === 'text' || el.type === 'pagenum') && (
          <span style={{ fontSize: Math.max(3, ptToMm(el.fontSizePt ?? 14) * scale), fontWeight: el.bold ? 700 : 400, color: el.color, fontFamily: fontCss(el.fontFamily), letterSpacing: `${trackingEm(el.tracking)}em`, lineHeight: el.lineHeight ?? DEFAULT_LINE_HEIGHT, display: 'block', whiteSpace: 'pre-wrap' }}>
            {el.type === 'pagenum' ? (pagenumText ?? el.text ?? '') : el.text}
          </span>
        )}
    </div>
  )
}

// ================= Page canvas =================
interface DragState {
  id: string
  mode: 'move' | 'resize' | 'rotate'
  startX: number
  startY: number
  orig: El
  centerX: number
  centerY: number
  targets: SnapTargets | null
}

function PageCanvas({ page, pageIdx, settings, pxPerMm, sel, showBleed, showMargin, snapOn, gridOn, gridSnap, editingText, extraElements = [], pagenumText = '', maskEditId = null, extraSnapV, extraSnapH, onSelect, onBeginChange, onUpdate, onEditText, onPaletteDrop, onDropFiles, onMaskEdit, onAltDrag, onPagePress }: {
  page: Page
  pageIdx: number
  settings: Settings
  pxPerMm: number
  sel: Sel | null
  showBleed: boolean
  showMargin: boolean
  snapOn: boolean
  gridOn: boolean
  gridSnap: boolean
  editingText: string | null
  /** Locked elements from the applied master page, rendered under the page's own elements. */
  extraElements?: El[]
  /** Text shown for page-number elements on this canvas (e.g. "3", or "#" on a master). */
  pagenumText?: string
  maskEditId?: string | null
  /** Page-local snap targets (mm) from the user's ruler guides. */
  extraSnapV?: number[]
  extraSnapH?: number[]
  onSelect: (id: string | null) => void
  onBeginChange: () => void
  onUpdate: (id: string, patch: Partial<El>) => void
  onEditText: (id: string | null) => void
  onPaletteDrop: (type: ElType, page: number, xMm: number, yMm: number) => void
  onDropFiles: (page: number, files: File[], xMm: number, yMm: number) => void
  onMaskEdit: (id: string | null) => void
  /** Alt+drag: duplicate the element and return the copy's id so the drag continues on the copy. */
  onAltDrag?: (el: El) => string | null
  onPagePress?: (xMm: number, yMm: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const [dragGuides, setDragGuides] = useState<{ v: number[]; h: number[] } | null>(null)
  const [dropActive, setDropActive] = useState(false)
  const W = mmToPx(settings.widthMm, pxPerMm)
  const H = mmToPx(settings.heightMm, pxPerMm)

  const startDrag = (e: React.PointerEvent, el: El, mode: DragState['mode']) => {
    if (el.locked) return
    e.stopPropagation()
    onBeginChange()
    let dragId = el.id
    if (mode === 'move' && e.altKey && onAltDrag) {
      const nid = onAltDrag(el)
      if (nid) dragId = nid
    }
    if (dragId === el.id) onSelect(el.id)
    const rect = ref.current!.getBoundingClientRect()
    const targets = snapTargets(settings.widthMm, settings.heightMm, settings.marginMm, [...extraElements, ...page.elements].filter((o) => o.id !== el.id))
    if (extraSnapV) targets.v.push(...extraSnapV)
    if (extraSnapH) targets.h.push(...extraSnapH)
    drag.current = {
      id: dragId, mode, startX: e.clientX, startY: e.clientY, orig: clone(el),
      centerX: rect.left + mmToPx(el.x + el.w / 2, pxPerMm),
      centerY: rect.top + mmToPx(el.y + el.h / 2, pxPerMm),
      targets: mode === 'move' ? targets : null,
    }
    const move = (ev: PointerEvent) => {
      const d = drag.current
      if (!d) return
      const dxMm = (ev.clientX - d.startX) / pxPerMm
      const dyMm = (ev.clientY - d.startY) / pxPerMm
      if (d.mode === 'move' && maskEditId === d.id) {
        onUpdate(d.id, { imgX: round2((d.orig.imgX ?? 0) + dxMm), imgY: round2((d.orig.imgY ?? 0) + dyMm) })
        return
      }
      if (d.mode === 'move') {
        let nx = d.orig.x + dxMm
        let ny = d.orig.y + dyMm
        let gv: number[] = []
        let gh: number[] = []
        if (snapOn && d.targets) {
          const r = snapMove({ x: nx, y: ny, w: d.orig.w, h: d.orig.h }, d.targets)
          nx = r.x; ny = r.y; gv = r.vGuides; gh = r.hGuides
          if (gridSnap) {
            if (!r.snappedX) nx = snapGridValue(nx)
            if (!r.snappedY) ny = snapGridValue(ny)
          }
        } else if (gridSnap) {
          nx = snapGridValue(nx)
          ny = snapGridValue(ny)
        }
        setDragGuides(gv.length || gh.length ? { v: gv, h: gh } : null)
        onUpdate(d.id, { x: round2(nx), y: round2(ny) })
      } else if (d.mode === 'resize') {
        const rad = (d.orig.rotation * Math.PI) / 180
        const lx = dxMm * Math.cos(rad) + dyMm * Math.sin(rad)
        const ly = -dxMm * Math.sin(rad) + dyMm * Math.cos(rad)
        const nw = Math.max(1, round2(d.orig.w + lx))
        let nh = d.orig.type === 'line' ? 0 : Math.max(1, round2(d.orig.h + ly))
        if (ev.shiftKey && d.orig.w > 0 && d.orig.h > 0 && d.orig.type !== 'line') {
          nh = Math.max(1, round2(nw * (d.orig.h / d.orig.w))) // Shift: keep aspect ratio
        }
        onUpdate(d.id, { w: nw, h: nh })
      } else {
        const ang = (Math.atan2(ev.clientY - d.centerY, ev.clientX - d.centerX) * 180) / Math.PI + 90
        onUpdate(d.id, { rotation: ev.shiftKey ? snapAngle15(ang) : Math.round(ang) }) // Shift: 15° steps
      }
    }
    const up = () => {
      drag.current = null
      setDragGuides(null)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const bleed = mmToPx(BLEED_MM, pxPerMm)
  const margin = mmToPx(settings.marginMm, pxPerMm)
  const gridPx = mmToPx(GRID_MM, pxPerMm)

  const dropPosMm = (e: React.DragEvent) => {
    const rect = ref.current!.getBoundingClientRect()
    return { x: (e.clientX - rect.left) / pxPerMm, y: (e.clientY - rect.top) / pxPerMm }
  }

  return (
    <div className="page-shell" style={{ width: W + bleed * 2, height: H + bleed * 2 }}>
      {showBleed && <div className="bleed-box" />}
      <div
        ref={ref}
        className={dropActive ? 'page drop-active' : 'page'}
        style={{ width: W, height: H, left: bleed, top: bleed }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            if (onPagePress) {
              const rect = ref.current!.getBoundingClientRect()
              onPagePress((e.clientX - rect.left) / pxPerMm, (e.clientY - rect.top) / pxPerMm)
            } else {
              onSelect(null)
            }
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(PALETTE_DND_TYPE) || e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setDropActive(true)
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDropActive(false)
          const pos = dropPosMm(e)
          const type = e.dataTransfer.getData(PALETTE_DND_TYPE)
          if (type) { onPaletteDrop(type as ElType, pageIdx, pos.x, pos.y); return }
          const files = [...(e.dataTransfer.files ?? [])].filter((f) => f.type.startsWith('image/'))
          if (files.length > 0) onDropFiles(pageIdx, files, pos.x, pos.y)
        }}
      >
        {gridOn && (
          <div className="grid-overlay" style={{
            backgroundImage: 'linear-gradient(to right, rgba(90,110,160,0.13) 1px, transparent 1px), linear-gradient(to bottom, rgba(90,110,160,0.13) 1px, transparent 1px)',
            backgroundSize: `${gridPx}px ${gridPx}px`,
          }} />
        )}
        {showMargin && settings.marginMm > 0 && <div className="margin-box" style={{ inset: margin }} />}
        {extraElements.map((el) => {
          const style: React.CSSProperties = {
            left: mmToPx(el.x, pxPerMm),
            top: mmToPx(el.y, pxPerMm),
            width: mmToPx(el.w, pxPerMm),
            height: el.type === 'line' ? Math.max(2, pxPerMm * 0.6) : mmToPx(el.h, pxPerMm),
            transform: `rotate(${el.rotation}deg)`,
            pointerEvents: 'none',
          }
          return (
            <div key={`m-${el.id}`} className="el locked-el" style={style}>
              {el.type === 'image' && <ImgVisual el={el} pxPerMm={pxPerMm} />}
              {el.type === 'rect' && <div className="shape" style={{ background: el.fill ?? '#ccc' }} />}
              {el.type === 'ellipse' && <div className="shape ellipse" style={{ background: el.fill ?? '#ccc' }} />}
              {el.type === 'line' && <div className="line-body" style={{ background: el.stroke ?? '#222' }} />}
              {el.type === 'text' && el.warp
                ? <WarpTextSvg el={el} />
                : (el.type === 'text' || el.type === 'pagenum') && (
                  <div className="text-body" style={textStyle(el, pxPerMm)}>
                    {el.text}
                  </div>
                )}
            </div>
          )
        })}
        {page.elements.map((el) => {
          const isSel = sel?.page === pageIdx && sel?.id === el.id
          const isMaskEdit = maskEditId === el.id
          const style: React.CSSProperties = {
            left: mmToPx(el.x, pxPerMm),
            top: mmToPx(el.y, pxPerMm),
            width: mmToPx(el.w, pxPerMm),
            height: el.type === 'line' ? Math.max(2, pxPerMm * 0.6) : mmToPx(el.h, pxPerMm),
            transform: `rotate(${el.rotation}deg)`,
          }
          return (
            <div
              key={el.id}
              className={isSel ? (isMaskEdit ? 'el selected mask-editing' : 'el selected') : 'el'}
              style={style}
              onPointerDown={(e) => startDrag(e, el, 'move')}
              onDoubleClick={(e) => {
                e.stopPropagation()
                if (el.type === 'text') onEditText(el.id)
                else if (el.type === 'image' && el.mask) onMaskEdit(isMaskEdit ? null : el.id)
              }}
            >
              {el.type === 'image' && <ImgVisual el={el} pxPerMm={pxPerMm} />}
              {el.type === 'rect' && <div className="shape" style={{ background: el.fill ?? '#ccc' }} />}
              {el.type === 'ellipse' && <div className="shape ellipse" style={{ background: el.fill ?? '#ccc' }} />}
              {el.type === 'line' && <div className="line-body" style={{ background: el.stroke ?? '#222' }} />}
              {el.type === 'text' && el.warp && editingText !== el.id
                ? <WarpTextSvg el={el} />
                : (el.type === 'text' || el.type === 'pagenum') && (
                  editingText === el.id ? (
                    <textarea
                      className="text-edit"
                      autoFocus
                      value={el.text ?? ''}
                      style={textStyle(el, pxPerMm)}
                      onChange={(e) => onUpdate(el.id, { text: e.target.value })}
                      onBlur={() => onEditText(null)}
                      onPointerDown={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <div className="text-body" style={textStyle(el, pxPerMm)}>
                      {el.type === 'pagenum' ? pagenumText : el.text}
                    </div>
                  )
                )}
              {isSel && !isMaskEdit && (
                <>
                  <span className="handle rot" onPointerDown={(e) => startDrag(e, el, 'rotate')} />
                  <span className="handle se" onPointerDown={(e) => startDrag(e, el, 'resize')} />
                </>
              )}
            </div>
          )
        })}
        {dragGuides?.v.map((g) => (
          <div key={`gv${g}`} className="smart-guide v" style={{ left: mmToPx(g, pxPerMm) }} />
        ))}
        {dragGuides?.h.map((g) => (
          <div key={`gh${g}`} className="smart-guide h" style={{ top: mmToPx(g, pxPerMm) }} />
        ))}
      </div>
    </div>
  )
}

// ================= Dock section =================
function DockSection({ title, collapsed, onToggle, children }: {
  title: string
  collapsed: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <section className="dock-section">
      <button type="button" className="dock-head" onClick={onToggle} aria-expanded={!collapsed}>
        <span className="dock-title">{title}</span>
        <span className={collapsed ? 'dock-caret closed' : 'dock-caret'}><Icon d={I.chevD} size={12} /></span>
      </button>
      {!collapsed && <div className="dock-body">{children}</div>}
    </section>
  )
}

// ================= Control bar properties (contextual, Illustrator-style) =================
function ControlProps({ el, onChange, onLive }: {
  el: El
  onChange: (patch: Partial<El>) => void
  onLive: (patch: Partial<El>) => void
}) {
  const num = (label: string, key: 'x' | 'y' | 'w' | 'h' | 'rotation', step = 0.5) => (
    <label className="ctx-field"><span>{label}</span>
      <input type="number" step={step} value={el[key]} onChange={(e) => onLive({ [key]: Number(e.target.value) || 0 })} onBlur={(e) => onChange({ [key]: Number(e.target.value) || 0 })} />
    </label>
  )
  return (
    <div className="ctx-props">
      <span className="ctx-type">{EL_TYPE_LABEL[el.type]}</span>
      <div className="ctx-group">
        {num('X', 'x')}{num('Y', 'y')}{num('W', 'w')}{el.type !== 'line' && num('H', 'h')}{num('回転', 'rotation', 1)}
      </div>
      {(el.type === 'text' || el.type === 'pagenum') && (
        <div className="ctx-group">
          <label className="ctx-field grow"><span>フォント</span>
            <select value={el.fontFamily ?? 'sans'} onChange={(e) => onChange({ fontFamily: e.target.value })}>
              {FONT_OPTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label className="ctx-field"><span>pt</span>
            <input type="number" min={5} max={120} value={el.fontSizePt ?? 14} onChange={(e) => onChange({ fontSizePt: Number(e.target.value) || 14 })} />
          </label>
          <button type="button" title="太字" className={el.bold ? 'ctx-toggle on' : 'ctx-toggle'} onClick={() => onChange({ bold: !el.bold })}>B</button>
          <label className="ctx-field color"><span>色</span>
            <input type="color" value={el.color ?? '#222222'} onChange={(e) => onChange({ color: e.target.value })} />
          </label>
          <label className="ctx-field"><span>文字間</span>
            <input type="number" min={-100} max={1000} step={10} value={el.tracking ?? 0} onChange={(e) => onLive({ tracking: Number(e.target.value) || 0 })} onBlur={(e) => onChange({ tracking: Number(e.target.value) || 0 })} />
          </label>
          <label className="ctx-field"><span>行間</span>
            <input type="number" min={0.8} max={3} step={0.05} value={el.lineHeight ?? DEFAULT_LINE_HEIGHT} onChange={(e) => onLive({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })} onBlur={(e) => onChange({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })} />
          </label>
        </div>
      )}
      {el.type === 'text' && (
        <div className="ctx-group">
          <label className="ctx-field grow"><span>変形</span>
            <select
              value={el.warp?.kind ?? ''}
              onChange={(e) => {
                const kind = e.target.value
                onChange({ warp: kind ? { kind: kind as NonNullable<El['warp']>['kind'], strength: el.warp?.strength ?? 50 } : undefined })
              }}
            >
              <option value="">なし</option>
              <option value="arch-up">アーチ（上）</option>
              <option value="arch-down">アーチ（下）</option>
              <option value="wave">波</option>
              <option value="circle">円周</option>
            </select>
          </label>
          {el.warp && (
            <label className="ctx-field range"><span>強さ</span>
              <input
                type="range" min={0} max={100} step={1} value={el.warp.strength}
                onChange={(e) => onLive({ warp: { ...el.warp!, strength: Number(e.target.value) } })}
                onMouseUp={(e) => onChange({ warp: { ...el.warp!, strength: Number((e.target as HTMLInputElement).value) } })}
              />
            </label>
          )}
        </div>
      )}
      {el.type === 'image' && (
        <div className="ctx-group">
          <label className="ctx-field grow"><span>マスク</span>
            <select
              value={el.mask?.shape ?? ''}
              onChange={(e) => {
                const shape = e.target.value
                onChange({ mask: shape ? { shape: shape as NonNullable<El['mask']>['shape'], radiusMm: el.mask?.radiusMm ?? 5 } : undefined })
              }}
            >
              <option value="">なし</option>
              <option value="circle">円</option>
              <option value="ellipse">楕円</option>
              <option value="rounded">角丸</option>
              <option value="star">星</option>
            </select>
          </label>
        </div>
      )}
      {(el.type === 'rect' || el.type === 'ellipse') && (
        <div className="ctx-group">
          <label className="ctx-field color"><span>塗り</span>
            <input type="color" value={el.fill ?? '#dbe7ff'} onChange={(e) => onChange({ fill: e.target.value })} />
          </label>
        </div>
      )}
      {el.type === 'line' && (
        <div className="ctx-group">
          <label className="ctx-field color"><span>色</span>
            <input type="color" value={el.stroke ?? '#222222'} onChange={(e) => onChange({ stroke: e.target.value })} />
          </label>
        </div>
      )}
    </div>
  )
}

// ================= Element panel =================
function ElPanel({ el, onChange, onLive, onLayer, onDuplicate, onDelete, onAlign, maskEditing = false, onToggleMaskEdit }: {
  el: El
  onChange: (patch: Partial<El>) => void
  onLive: (patch: Partial<El>) => void
  onLayer: (dir: 1 | -1) => void
  onDuplicate: () => void
  onDelete: () => void
  onAlign: (k: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => void
  maskEditing?: boolean
  onToggleMaskEdit?: () => void
}) {
  const num = (label: string, key: 'x' | 'y' | 'w' | 'h' | 'rotation', step = 0.5) => (
    <label className="field small"><span>{label}</span>
      <input type="number" step={step} value={el[key]} onChange={(e) => onLive({ [key]: Number(e.target.value) || 0 })} onBlur={(e) => onChange({ [key]: Number(e.target.value) || 0 })} />
    </label>
  )
  const imgNum = (label: string, key: 'imgX' | 'imgY', step = 1) => (
    <label className="field small"><span>{label}</span>
      <input type="number" step={step} value={el[key] ?? 0} onChange={(e) => onLive({ [key]: Number(e.target.value) || 0 })} onBlur={(e) => onChange({ [key]: Number(e.target.value) || 0 })} />
    </label>
  )
  return (
    <div className="el-panel">
      <h3>{el.type === 'image' ? '画像' : el.type === 'text' ? 'テキスト' : el.type === 'pagenum' ? 'ページ番号' : el.type === 'rect' ? '矩形' : el.type === 'ellipse' ? '円' : '線'}</h3>
      <div className="grid2">
        {num('X mm', 'x')}{num('Y mm', 'y')}
        {num('幅 mm', 'w')}{el.type !== 'line' && num('高さ mm', 'h')}
        {num('回転 °', 'rotation', 1)}
      </div>
      {(el.type === 'text' || el.type === 'pagenum') && (
        <>
          {el.type === 'text' && (
            <label className="field"><span>内容</span>
              <textarea rows={3} value={el.text ?? ''} onChange={(e) => onLive({ text: e.target.value })} onBlur={(e) => onChange({ text: e.target.value })} />
            </label>
          )}
          <div className="grid2">
            <label className="field small"><span>サイズ pt</span>
              <input type="number" min={5} max={120} value={el.fontSizePt ?? 14} onChange={(e) => onChange({ fontSizePt: Number(e.target.value) || 14 })} />
            </label>
            <label className="field small check"><span>太字</span>
              <input type="checkbox" checked={!!el.bold} onChange={(e) => onChange({ bold: e.target.checked })} />
            </label>
          </div>
          <label className="field"><span>文字色</span>
            <input type="color" value={el.color ?? '#222222'} onChange={(e) => onChange({ color: e.target.value })} />
          </label>
          <label className="field"><span>フォント</span>
            <select value={el.fontFamily ?? 'sans'} onChange={(e) => onChange({ fontFamily: e.target.value })}>
              {FONT_OPTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <div className="grid2">
            <label className="field small"><span>文字間隔 (1/1000em)</span>
              <input type="number" min={-100} max={1000} step={10} value={el.tracking ?? 0}
                onChange={(e) => onLive({ tracking: Number(e.target.value) || 0 })}
                onBlur={(e) => onChange({ tracking: Number(e.target.value) || 0 })} />
            </label>
            <label className="field small"><span>行間（倍率）</span>
              <input type="number" min={0.8} max={3} step={0.05} value={el.lineHeight ?? DEFAULT_LINE_HEIGHT}
                onChange={(e) => onLive({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })}
                onBlur={(e) => onChange({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })} />
            </label>
          </div>
        </>
      )}
      {el.type === 'text' && (
        <>
          <label className="field"><span>文字変形</span>
            <select
              value={el.warp?.kind ?? ''}
              onChange={(e) => {
                const kind = e.target.value
                onChange({ warp: kind ? { kind: kind as NonNullable<El['warp']>['kind'], strength: el.warp?.strength ?? 50 } : undefined })
              }}
            >
              <option value="">なし</option>
              <option value="arch-up">アーチ（上）</option>
              <option value="arch-down">アーチ（下）</option>
              <option value="wave">波</option>
              <option value="circle">円周</option>
            </select>
          </label>
          {el.warp && (
            <label className="field"><span>強さ {el.warp.strength}</span>
              <input
                type="range" min={0} max={100} step={1} value={el.warp.strength}
                onChange={(e) => onLive({ warp: { ...el.warp!, strength: Number(e.target.value) } })}
                onMouseUp={(e) => onChange({ warp: { ...el.warp!, strength: Number((e.target as HTMLInputElement).value) } })}
                onBlur={(e) => onChange({ warp: { ...el.warp!, strength: Number(e.target.value) } })}
              />
            </label>
          )}
        </>
      )}
      {el.type === 'image' && (
        <>
          <label className="field"><span>マスク（切り抜き）</span>
            <select
              value={el.mask?.shape ?? ''}
              onChange={(e) => {
                const shape = e.target.value
                onChange({ mask: shape ? { shape: shape as NonNullable<El['mask']>['shape'], radiusMm: el.mask?.radiusMm ?? 5 } : undefined })
              }}
            >
              <option value="">なし</option>
              <option value="circle">円</option>
              <option value="ellipse">楕円</option>
              <option value="rounded">角丸</option>
              <option value="star">星</option>
            </select>
          </label>
          {el.mask?.shape === 'rounded' && (
            <label className="field"><span>角丸の半径 mm</span>
              <input type="number" min={0} max={Math.floor(Math.min(el.w, el.h) / 2)} step={0.5} value={el.mask.radiusMm ?? 5}
                onChange={(e) => onLive({ mask: { ...el.mask!, radiusMm: Number(e.target.value) || 0 } })}
                onBlur={(e) => onChange({ mask: { ...el.mask!, radiusMm: Number(e.target.value) || 0 } })} />
            </label>
          )}
          <div className="grid2">
            {imgNum('写真の位置 X mm', 'imgX')}
            {imgNum('写真の位置 Y mm', 'imgY')}
          </div>
          <label className="field"><span>写真の拡大 {Math.round((el.imgScale ?? 1) * 100)}%</span>
            <input
              type="range" min={1} max={3} step={0.05} value={el.imgScale ?? 1}
              onChange={(e) => onLive({ imgScale: Number(e.target.value) })}
              onMouseUp={(e) => onChange({ imgScale: Number((e.target as HTMLInputElement).value) })}
              onBlur={(e) => onChange({ imgScale: Number(e.target.value) })}
            />
          </label>
          {el.mask && (
            <div className="btn-row">
              <button className={maskEditing ? 'toggle on' : ''} onClick={onToggleMaskEdit}>
                {maskEditing ? 'マスク内調整を終了' : 'マスク内をドラッグ調整'}
              </button>
            </div>
          )}
        </>
      )}
      {(el.type === 'rect' || el.type === 'ellipse') && (
        <label className="field"><span>塗り</span>
          <input type="color" value={el.fill ?? '#dbe7ff'} onChange={(e) => onChange({ fill: e.target.value })} />
        </label>
      )}
      {el.type === 'line' && (
        <label className="field"><span>色</span>
          <input type="color" value={el.stroke ?? '#222222'} onChange={(e) => onChange({ stroke: e.target.value })} />
        </label>
      )}
      <div className="btn-col">
        <div className="btn-row">
          <button onClick={() => onLayer(1)}>前面へ</button>
          <button onClick={() => onLayer(-1)}>背面へ</button>
        </div>
        <div className="btn-row">
          <button onClick={() => onAlign('left')}>左寄せ</button>
          <button onClick={() => onAlign('hcenter')}>中央（横）</button>
          <button onClick={() => onAlign('right')}>右寄せ</button>
        </div>
        <div className="btn-row">
          <button onClick={() => onAlign('top')}>上寄せ</button>
          <button onClick={() => onAlign('vcenter')}>中央（縦）</button>
          <button onClick={() => onAlign('bottom')}>下寄せ</button>
        </div>
        <div className="btn-row">
          <button onClick={onDuplicate}>複製</button>
          <button className="danger" onClick={onDelete}>削除</button>
        </div>
      </div>
    </div>
  )
}

// ================= Thumbnail =================
function Thumb({ elements, settings }: { elements: El[]; settings: Settings }) {
  const scale = 54 / settings.widthMm
  return (
    <div className="thumb-page" style={{ width: 54, height: settings.heightMm * scale }}>
      {elements.map((el) => (
        <MiniEl key={el.id} el={el} scale={scale} />
      ))}
    </div>
  )
}

// ================= Cover preview =================
function CoverPreview({ project, spine, onClose }: { project: Project; spine: number; onClose: () => void }) {
  const s = project.settings
  const masters = project.masters ?? []
  const totalW = s.widthMm * 2 + spine
  const scale = Math.min(640 / totalW, 380 / s.heightMm)
  const labels = { back: '裏表紙', spine: '背表紙', front: '表紙' } as const
  const panels = coverPanels(s.binding, project.pages.length).map((p) => ({
    ...p,
    label: labels[p.face],
    w: p.face === 'spine' ? spine : s.widthMm,
    els: p.pageIndex === null ? null : resolvePageElements(project.pages[p.pageIndex], masters, p.pageIndex, project.pages.length),
  }))
  return (
    <div className="overlay" onClick={onClose}>
      <div className="cover-box" onClick={(e) => e.stopPropagation()}>
        <div className="cover-row">
          {panels.map((p) => (
            <div key={p.face} className="cover-col">
              <div
                className={p.face === 'spine' ? 'cover-block spine' : 'cover-block design'}
                style={{ width: Math.max(p.w * scale, p.face === 'spine' ? 14 : 0), height: s.heightMm * scale }}
              >
                {p.face === 'spine'
                  ? <span className="spine-text">{project.name}</span>
                  : p.els?.map((el) => <MiniEl key={el.id} el={el} scale={scale} />)}
              </div>
              <div className="cover-label">{p.label}</div>
            </div>
          ))}
        </div>
        <p className="muted center">
          {s.widthMm}×{s.heightMm}mm{s.binding === 'perfect' ? ` / 背幅 ${spine}mm` : ' / 中綴じ（背表紙なし）'}
        </p>
        <button className="primary" onClick={onClose}>閉じる</button>
      </div>
    </div>
  )
}
