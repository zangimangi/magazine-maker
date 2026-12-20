import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Binding, BindingSide, El, ElType, MasterPage, Orientation, Page, Project, Settings } from './types'
import type { CropDragMode } from './lib/logic'
import {
  BLEED_MM,
  CSS_PX_PER_MM,
  DEFAULT_LINE_HEIGHT,
  FONT_OPTIONS,
  GRID_MM,
  PAGE_TEMPLATES,
  PAPER_PRESETS,
  SIZE_PRESETS,
  addUnit,
  adjustCrop,
  adjustSpansForTextChange,
  clampCrop,
  applyOrientation,
  applyTrackingSpan,
  buildViewerHtml,
  clampCustomSize,
  distributePatches,
  effFontWeight,
  effectiveDpi,
  exportFileName,
  flipTransform,
  fontCss,
  guideLocalTargets,
  imageScalePct,
  lineWidthPt,
  maskClipPath,
  masterById,
  mmToPx,
  normalizeProject,
  nudgeStep,
  pageLabel,
  pageNumText,
  pageRule,
  paperById,
  parseUnitValue,
  ptToMm,
  coverPanels,
  reassignProjectIds,
  resolvePageElements,
  roundToValid,
  rulerTicks,
  selectionBox,
  shadowFilter,
  snapAngle15,
  snapGridValue,
  snapMove,
  snapTargets,
  spineWarnings,
  spineWidthMm,
  spreadIndices,
  trackingEm,
  trackingSegments,
  validatePageCount,
  viewerSpreads,
  warpPath,
  webImageSize,
  type SnapTargets,
  type UnitKind,
} from './lib/logic'
import { deleteProject, listProjects, saveProject } from './lib/db'
import { buildProjectZip, parseProjectZip, projectZipFileName } from './lib/projectZip'
import { initialCropFromCover, pressSheets, printChecks, trimMarks } from './lib/pdf'
import type { PdfKind } from './lib/pdfExport'

const VERSION = 'v0.7.0'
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
  dropper: 'M14 4l6 6 M12 6l6 6-7.5 7.5a2.1 2.1 0 0 1-3 0L3 15l4.5-4.5z M13 3l8 8',
  zoom: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M15.5 15.5L21 21 M8 11h6 M11 8v6',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  eyeOff: 'M4 4l16 16 M9.9 5.9A10.8 10.8 0 0 1 12 5.5c6.5 0 10 6.5 10 6.5a17 17 0 0 1-3.3 3.5 M6 8A16.4 16.4 0 0 0 2 12s3.5 6.5 10 6.5c1.2 0 2.3-.2 3.3-.6 M9.9 9.9a2.5 2.5 0 0 0 4.2 4.2',
  lock: 'M6 11h12v9H6z M9 11V8a3 3 0 0 1 6 0v3',
  unlock: 'M6 11h12v9H6z M9 11V8a3 3 0 0 1 5.9-.8',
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
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null)
  const [zipMsg, setZipMsg] = useState('')
  const zipFileRef = useRef<HTMLInputElement>(null)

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
    await deleteProject(p.id)
    setConfirmDelete(null)
    await onChanged()
  }

  /** Write one project out as a ZIP file (project.json + image files). */
  const exportZip = async (p: Project) => {
    setZipMsg('')
    try {
      const blob = await buildProjectZip(normalizeProject(clone(p)))
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = projectZipFileName(p.name)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch {
      setZipMsg('ZIPの書き出しに失敗しました')
    }
  }

  /** Import a project ZIP as a NEW project (fresh ids; never overwrites). */
  const importZip = async (f: File) => {
    setZipMsg('')
    try {
      const parsed = await parseProjectZip(f)
      const project = reassignProjectIds(normalizeProject(parsed), uid)
      project.createdAt = Date.now()
      project.updatedAt = Date.now()
      await saveProject(project)
      await onChanged()
      setZipMsg(`「${project.name}」を読み込みました`)
    } catch (e) {
      setZipMsg(e instanceof Error ? `読み込みに失敗しました：${e.message}` : '読み込みに失敗しました')
    }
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
          <div className="list-head">
            <h2>プロジェクト</h2>
            <button className="toggle" onClick={() => zipFileRef.current?.click()}>ZIPから読み込む</button>
            <input
              ref={zipFileRef}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importZip(f); e.target.value = '' }}
            />
          </div>
          {zipMsg && <p className="zip-msg">{zipMsg}</p>}
          {projects === null && <p className="muted">読み込み中…</p>}
          {projects?.length === 0 && <p className="muted">まだありません</p>}
          {projects?.map((p) => (
            <div className="proj-row" key={p.id}>
              <button className="proj-main" onClick={() => onOpen(p.id)}>
                <span className="proj-name">{p.name}</span>
                <span className="proj-meta">{p.settings.widthMm}×{p.settings.heightMm}mm / {p.pages.length}ページ / {p.settings.binding === 'saddle' ? '中綴じ' : '無線綴じ'}</span>
              </button>
              <button className="icon-btn zip-btn" title="ZIPで書き出す" onClick={() => { void exportZip(p) }}>ZIP</button>
              <button className="icon-btn" title="複製" onClick={() => duplicate(p)}><Icon d={I.copy} size={16} /></button>
              <button className="icon-btn" title="削除" onClick={() => setConfirmDelete(p)}><Icon d={I.trash} size={16} /></button>
            </div>
          ))}
        </section>
        {confirmDelete && (
          <div className="overlay" onClick={() => setConfirmDelete(null)}>
            <div className="confirm-box" role="alertdialog" aria-label="プロジェクト削除の確認" onClick={(e) => e.stopPropagation()}>
              <h3>プロジェクトを削除しますか？</h3>
              <p>「{confirmDelete.name}」（{confirmDelete.pages.length}ページ）を削除します。</p>
              <p className="danger-text">削除すると元に戻せません。</p>
              <div className="confirm-btns">
                <button className="toggle" onClick={() => setConfirmDelete(null)}>キャンセル</button>
                <button className="danger-btn" onClick={() => { void remove(confirmDelete) }}>削除する</button>
              </div>
            </div>
          </div>
        )}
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
/** Page selection: a set of element ids on one page (Illustrator-style multi-selection). */
interface Sel { page: number; ids: string[] }
type ToolKind = 'select' | 'hand' | 'eyedropper' | 'zoom' | ElType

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
  const [showPdf, setShowPdf] = useState(false)
  const [showPrintPreview, setShowPrintPreview] = useState(false)
  const [showOverview, setShowOverview] = useState(false)
  const [overviewMode, setOverviewMode] = useState<'single' | 'spread'>('spread')
  const [snapOn, setSnapOn] = useState(true)
  const [gridOn, setGridOn] = useState(false)
  const [gridSnap, setGridSnap] = useState(false)
  const [editingText, setEditingText] = useState<string | null>(null)
  const [maskEditId, setMaskEditId] = useState<string | null>(null)
  const [cropEditId, setCropEditId] = useState<string | null>(null)
  const [confirmTemplate, setConfirmTemplate] = useState<string | null>(null)
  const replaceFileRef = useRef<HTMLInputElement>(null)
  const [tool, setTool] = useState<ToolKind>('select')
  /** Group isolation mode: editing inside one group on one page. */
  const [isoGroup, setIsoGroup] = useState<{ page: number; groupId: string } | null>(null)
  /** Character range currently selected inside the text editor (for per-range tracking). */
  const [textRange, setTextRange] = useState<{ id: string; start: number; end: number } | null>(null)
  const clipboardRef = useRef<El[]>([])
  const pasteCountRef = useRef(0)
  const [zoomRect, setZoomRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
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
  const warnings = useMemo(() => {
    const w = validatePageCount(s.binding, project.pages.length)
    if (s.binding === 'perfect') w.push(...spineWarnings(project.pages.length, s.paperId))
    return w
  }, [s.binding, s.paperId, project.pages.length])
  const spine = s.binding === 'perfect' ? spineWidthMm(project.pages.length, s.paperId) : 0

  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { void saveProject({ ...project, updatedAt: Date.now() }) }, 500)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [project])

  // A stored character range is only meaningful while its element is being edited.
  useEffect(() => {
    if (textRange && textRange.id !== editingText) setTextRange(null)
  }, [editingText, textRange])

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

  /** Apply per-element patches on one page (multi-selection / group operations). */
  const patchPageEls = useCallback((page: number, patches: Map<string, Partial<El>>, record = false) => {
    setProject((cur) => {
      if (record) {
        undoRef.current.push(JSON.stringify(cur))
        if (undoRef.current.length > 60) undoRef.current.shift()
        redoRef.current = []
      }
      const next = clone(cur)
      const pg = next.pages[page]
      if (!pg) return cur
      for (const e of pg.elements) {
        const p = patches.get(e.id)
        if (p) Object.assign(e, p)
      }
      return next
    })
  }, [])

  const selEls = useCallback((): El[] => {
    if (!sel) return []
    return (project.pages[sel.page]?.elements ?? []).filter((e) => sel.ids.includes(e.id))
  }, [sel, project])

  const selectedEl = sel && sel.ids.length === 1 ? project.pages[sel.page]?.elements.find((e) => e.id === sel.ids[0]) ?? null : null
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
    next.pages[sel.page].elements = next.pages[sel.page].elements.filter((e) => !sel.ids.includes(e.id))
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

  // ---- v0.5.0 Illustrator-style operations ----
  const reorderEls = useCallback((page: number, ids: string[], mode: 'front' | 'back' | 'frontmost' | 'backmost') => {
    if (ids.length === 0) return
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      const pg = next.pages[page]
      if (!pg) return cur
      const arr = pg.elements
      const idxs = ids.map((id) => arr.findIndex((e) => e.id === id)).filter((i) => i >= 0).sort((a, b) => a - b)
      if (idxs.length === 0) return cur
      if (mode === 'front' || mode === 'back') {
        // swap the extreme selected element with its neighbour outside the selection
        const i = mode === 'front' ? idxs[idxs.length - 1] : idxs[0]
        const j = mode === 'front' ? i + 1 : i - 1
        if (j < 0 || j >= arr.length || ids.includes(arr[j].id)) return cur
        ;[arr[i], arr[j]] = [arr[j], arr[i]]
      } else {
        const picked = arr.filter((e) => ids.includes(e.id))
        const rest = arr.filter((e) => !ids.includes(e.id))
        pg.elements = mode === 'frontmost' ? [...rest, ...picked] : [...picked, ...rest]
      }
      return next
    })
  }, [snapshot])

  const groupSelection = useCallback(() => {
    if (!sel || sel.ids.length < 2 || editingMaster) return
    const gid = uid()
    snapshot()
    const patches = new Map<string, Partial<El>>(sel.ids.map((id) => [id, { groupId: gid }]))
    patchPageEls(sel.page, patches)
  }, [sel, editingMaster, snapshot, patchPageEls])

  const ungroupSelection = useCallback(() => {
    if (!sel || editingMaster) return
    const gids = new Set(selEls().map((e) => e.groupId).filter(Boolean) as string[])
    if (gids.size === 0) return
    snapshot()
    const all = project.pages[sel.page]?.elements ?? []
    const patches = new Map<string, Partial<El>>(
      all.filter((e) => e.groupId && gids.has(e.groupId)).map((e) => [e.id, { groupId: undefined }]),
    )
    patchPageEls(sel.page, patches)
    setIsoGroup(null)
  }, [sel, editingMaster, selEls, snapshot, patchPageEls, project])

  const flipSelection = useCallback((axis: 'h' | 'v') => {
    if (editingMaster) {
      if (!selectedMasterEl || !msel) return
      snapshot()
      updateMasterEl(editingMaster!.id, msel, axis === 'h' ? { flipH: !selectedMasterEl.flipH } : { flipV: !selectedMasterEl.flipV })
      return
    }
    const els = selEls()
    if (!sel || els.length === 0) return
    snapshot()
    const patches = new Map<string, Partial<El>>(els.map((e) => [e.id, axis === 'h' ? { flipH: !e.flipH } : { flipV: !e.flipV }]))
    patchPageEls(sel.page, patches)
  }, [editingMaster, selectedMasterEl, msel, selEls, sel, snapshot, patchPageEls, updateMasterEl])

  const distributeSelection = useCallback((axis: 'h' | 'v') => {
    if (!sel || editingMaster) return
    const els = selEls()
    if (els.length < 3) return
    snapshot()
    patchPageEls(sel.page, distributePatches(els, axis))
  }, [sel, editingMaster, selEls, snapshot, patchPageEls])

  const copySelection = useCallback((cut: boolean) => {
    if (editingMaster) {
      if (!selectedMasterEl) return
      const c = clone(selectedMasterEl)
      delete c.locked
      clipboardRef.current = [c]
      pasteCountRef.current = 0
      if (cut) deleteSelected()
      return
    }
    const els = selEls()
    if (!sel || els.length === 0) return
    clipboardRef.current = els.map((e) => { const c = clone(e); delete c.locked; return c })
    pasteCountRef.current = 0
    if (cut) deleteSelected()
  }, [editingMaster, selectedMasterEl, selEls, sel, deleteSelected])

  const pasteClipboard = useCallback((mode: 'offset' | 'front' | 'back') => {
    const clip = clipboardRef.current
    if (clip.length === 0) return
    snapshot()
    const groupMap = new Map<string, string>()
    const copies = clip.map((e) => {
      const c = clone(e)
      c.id = uid()
      if (c.groupId) {
        if (!groupMap.has(c.groupId)) groupMap.set(c.groupId, uid())
        c.groupId = groupMap.get(c.groupId)
      }
      return c
    })
    if (mode === 'offset') {
      const box = selectionBox(clip)
      if (box) {
        let dx = s.widthMm / 2 - (box.x + box.w / 2)
        let dy = s.heightMm / 2 - (box.y + box.h / 2)
        pasteCountRef.current += 1
        dx += (pasteCountRef.current - 1) * 8
        dy += (pasteCountRef.current - 1) * 8
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) { dx = 8; dy = 8 }
        copies.forEach((c) => { c.x = round2(c.x + dx); c.y = round2(c.y + dy) })
      }
    }
    if (editingMaster) {
      const mid = editingMaster.id
      setProject((cur) => {
        const next = clone(cur)
        const m = next.masters?.find((mm) => mm.id === mid)
        if (!m) return cur
        m.elements = mode === 'back' ? [...copies, ...m.elements] : [...m.elements, ...copies]
        return next
      })
      if (copies.length === 1) setMsel(copies[0].id)
      return
    }
    const page = sel?.page ?? pageIdx
    setProject((cur) => {
      const next = clone(cur)
      const pg = next.pages[page]
      if (!pg) return cur
      pg.elements = mode === 'back' ? [...copies, ...pg.elements] : [...pg.elements, ...copies]
      return next
    })
    setPageIdx(page)
    setSel({ page, ids: copies.map((c) => c.id) })
  }, [snapshot, editingMaster, sel, pageIdx, s.widthMm, s.heightMm])

  const lockSelection = useCallback(() => {
    if (editingMaster) return
    const els = selEls()
    if (!sel || els.length === 0) return
    snapshot()
    const patches = new Map<string, Partial<El>>(els.map((e) => [e.id, { userLocked: true }]))
    patchPageEls(sel.page, patches)
    setSel(null)
  }, [editingMaster, selEls, sel, snapshot, patchPageEls])

  const unlockAll = useCallback(() => {
    if (editingMaster) return
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      next.pages.forEach((pg) => pg.elements.forEach((e) => { if (e.userLocked) e.userLocked = false }))
      return next
    })
  }, [editingMaster, snapshot])

  /** Tracking input routing: applies to the selected character range while text editing, else to the whole element. */
  const applyTracking = useCallback((value: number, record: boolean) => {
    const target = editingMaster ? selectedMasterEl : selectedEl
    if (!target) return
    if (!editingMaster && sel && target.type === 'text' && editingText === target.id && textRange && textRange.id === target.id && textRange.end > textRange.start) {
      const patch = { spans: applyTrackingSpan(target.spans, textRange.start, textRange.end, value) }
      if (record) snapshot()
      updateEl(sel.page, target.id, patch)
      return
    }
    if (editingMaster && msel) {
      if (record) snapshot()
      updateMasterEl(editingMaster.id, msel, { tracking: value })
    } else if (sel) {
      if (record) snapshot()
      updateEl(sel.page, target.id, { tracking: value })
    }
  }, [editingMaster, selectedMasterEl, selectedEl, sel, editingText, textRange, snapshot, updateEl, updateMasterEl, msel])

  const zoom100 = useCallback(() => {
    setZoom(Math.round((CSS_PX_PER_MM / 2.2) * 100) / 100)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const tag = target.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
      if (e.key === 'Escape') {
        if (editingText !== null) { setEditingText(null); target.blur?.(); return }
        if (typing) return
        if (isoGroup) { setIsoGroup(null); return }
        if (cropEditId) { setCropEditId(null); return }
        if (maskEditId) { setMaskEditId(null); return }
        setSel(null); setMsel(null); setSelectedGuide(null); setTool('select')
        return
      }
      if (e.key === ' ' && !typing) { e.preventDefault(); setSpaceDown(true); return }
      if (typing) return
      // ---- zoom (Illustrator-style) ----
      if (mod && (e.key === '+' || e.key === '=')) { e.preventDefault(); setZoom((z) => Math.min(5, +(z + 0.25).toFixed(2))); return }
      if (mod && e.key === '-') { e.preventDefault(); setZoom((z) => Math.max(0.3, +(z - 0.25).toFixed(2))); return }
      if (mod && e.key === '0') { e.preventDefault(); fitZoom(); return }
      if (mod && e.key === '1') { e.preventDefault(); zoom100(); return }
      // ---- clipboard (Illustrator paste variants) ----
      if (mod && !e.altKey && e.key.toLowerCase() === 'c') { e.preventDefault(); copySelection(false); return }
      if (mod && !e.altKey && e.key.toLowerCase() === 'x') { e.preventDefault(); copySelection(true); return }
      if (mod && !e.altKey && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteClipboard('offset'); return }
      if (mod && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); pasteClipboard('front'); return }
      if (mod && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); pasteClipboard('back'); return }
      // ---- group / ungroup ----
      if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); if (e.shiftKey) ungroupSelection(); else groupSelection(); return }
      // ---- lock / unlock all (Ctrl+2 conflicts with browser tab switching, so Ctrl/Cmd+L is used; unlock all also accepts Ctrl/Cmd+Alt+2) ----
      if (mod && e.key.toLowerCase() === 'l' && !e.altKey) { e.preventDefault(); lockSelection(); return }
      if (mod && e.altKey && (e.key.toLowerCase() === 'l' || e.code === 'Digit2')) { e.preventDefault(); unlockAll(); return }
      // ---- stacking order ----
      if (mod && (e.key === ']' || e.key === '[')) {
        e.preventDefault()
        if (!editingMaster && sel) {
          reorderEls(sel.page, sel.ids, e.key === ']' ? (e.shiftKey ? 'frontmost' : 'front') : (e.shiftKey ? 'backmost' : 'back'))
        }
        return
      }
      if (e.key.startsWith('Arrow')) {
        const els = editingMaster ? (selectedMasterEl ? [selectedMasterEl] : []) : selEls()
        if (els.length === 0) return
        e.preventDefault()
        const step = nudgeStep(e.shiftKey)
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        snapshot()
        if (editingMaster && msel) updateMasterEl(editingMaster.id, msel, { x: round2(els[0].x + dx), y: round2(els[0].y + dy) })
        else if (sel) patchPageEls(sel.page, new Map(els.map((el) => [el.id, { x: round2(el.x + dx), y: round2(el.y + dy) }])))
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedGuide) { e.preventDefault(); deleteGuide(selectedGuide); return }
        if (sel || msel) { e.preventDefault(); deleteSelected() }
        return
      }
      if (!mod && !e.altKey) {
        const k = e.key.toLowerCase()
        if (k === 'v') setTool('select')
        else if (k === 'h') setTool('hand')
        else if (k === 'i') setTool('eyedropper')
        else if (k === 'z') setTool('zoom')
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
  }, [sel, msel, editingText, maskEditId, cropEditId, selectedGuide, undo, redo, deleteSelected, deleteGuide, editingMaster, selectedEl, selectedMasterEl, snapshot, updateEl, updateMasterEl, fitZoom, isoGroup, selEls, patchPageEls, reorderEls, groupSelection, ungroupSelection, copySelection, pasteClipboard, lockSelection, unlockAll, zoom100])

  const addEl = (el: El, page = pageIdx) => {
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      next.pages[page]?.elements.push(el)
      return next
    })
    setSel({ page, ids: [el.id] })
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
          resolve({
            id: uid(), type: 'image', x: round2(x), y: round2(y), w: round2(w), h: round2(h), rotation: 0, src,
            fileName: f.name, natW: img.naturalWidth, natH: img.naturalHeight, baseW: round2(w), baseH: round2(h),
          })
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
    if (sel.ids.length === 1) moveLayerFor(sel.page, sel.ids[0], dir)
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
    const els = selEls()
    if (!sel || els.length === 0) return
    snapshot()
    const groupMap = new Map<string, string>()
    const copies = els.map((e) => {
      const c = clone(e)
      delete c.locked
      c.id = uid()
      c.x += 5; c.y += 5
      if (c.groupId) {
        if (!groupMap.has(c.groupId)) groupMap.set(c.groupId, uid())
        c.groupId = groupMap.get(c.groupId)
      }
      return c
    })
    const page = sel.page
    setProject((cur) => {
      const next = clone(cur)
      next.pages[page]?.elements.push(...copies)
      return next
    })
    setSel({ page, ids: copies.map((c) => c.id) })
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
    const els = selEls()
    if (!sel || els.length === 0) return
    snapshot()
    if (els.length === 1) {
      updateEl(sel.page, els[0].id, alignPatch(els[0], kind))
      return
    }
    // Multiple selection: align relative to the selection bounding box (Illustrator behaviour).
    const box = selectionBox(els)
    if (!box) return
    const patches = new Map<string, Partial<El>>()
    for (const el of els) {
      const p: Partial<El> = {}
      if (kind === 'left') p.x = round2(box.x)
      if (kind === 'hcenter') p.x = round2(box.x + (box.w - el.w) / 2)
      if (kind === 'right') p.x = round2(box.x + box.w - el.w)
      if (kind === 'top') p.y = round2(box.y)
      if (kind === 'vcenter') p.y = round2(box.y + (box.h - el.h) / 2)
      if (kind === 'bottom') p.y = round2(box.y + box.h - el.h)
      patches.set(el.id, p)
    }
    patchPageEls(sel.page, patches)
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
    setCropEditId(null)
  }
  const exitMaster = () => {
    setEditingMasterId(null)
    setMsel(null)
    setMaskEditId(null)
    setCropEditId(null)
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

  // ---- Alt+drag duplicate (whole moving set; groups stay grouped) ----
  const altDuplicateSet = (page: number, els: El[]): Map<string, string> | null => {
    if (els.length === 0) return null
    const groupMap = new Map<string, string>()
    const map = new Map<string, string>()
    const copies = els.map((e) => {
      const c = clone(e)
      delete c.locked
      c.id = uid()
      map.set(e.id, c.id)
      if (c.groupId) {
        if (!groupMap.has(c.groupId)) groupMap.set(c.groupId, uid())
        c.groupId = groupMap.get(c.groupId)
      }
      return c
    })
    setProject((cur) => {
      const next = clone(cur)
      next.pages[page]?.elements.push(...copies)
      return next
    })
    setSel({ page, ids: copies.map((c) => c.id) })
    return map
  }
  const altDuplicateMasterSet = (els: El[]): Map<string, string> | null => {
    if (!editingMaster || els.length === 0) return null
    const mid = editingMaster.id
    const map = new Map<string, string>()
    const copies = els.map((e) => {
      const c = clone(e)
      delete c.locked
      c.id = uid()
      map.set(e.id, c.id)
      return c
    })
    setProject((cur) => {
      const next = clone(cur)
      next.masters?.find((m) => m.id === mid)?.elements.push(...copies)
      return next
    })
    setMsel(copies[0].id)
    return map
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
    if (tool === 'hand' || tool === 'eyedropper' || tool === 'zoom') return
    if (tool === 'select') {
      setSel(null)
      setMsel(null)
      setMaskEditId(null)
      setCropEditId(null)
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

  // ---- zoom tool (Z): click zooms around the point, drag fits the rectangle ----
  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const zoomAtPoint = (clientX: number, clientY: number, factor: number) => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const cx = wrap.scrollLeft + (clientX - rect.left)
    const cy = wrap.scrollTop + (clientY - rect.top)
    const nz = Math.min(5, Math.max(0.3, Math.round(zoomRef.current * factor * 100) / 100))
    const ratio = nz / zoomRef.current
    setZoom(nz)
    requestAnimationFrame(() => {
      wrap.scrollLeft = cx * ratio - (clientX - rect.left)
      wrap.scrollTop = cy * ratio - (clientY - rect.top)
    })
  }
  const onZoomOverlayDown = (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.altKey) { zoomAtPoint(e.clientX, e.clientY, 0.8); return }
    const orect = (e.currentTarget as HTMLDivElement).getBoundingClientRect()
    const sx = e.clientX - orect.left
    const sy = e.clientY - orect.top
    let cur = { x: sx, y: sy, w: 0, h: 0 }
    setZoomRect(cur)
    const move = (ev: PointerEvent) => {
      const mx = ev.clientX - orect.left
      const my = ev.clientY - orect.top
      cur = { x: Math.min(sx, mx), y: Math.min(sy, my), w: Math.abs(mx - sx), h: Math.abs(my - sy) }
      setZoomRect(cur)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setZoomRect(null)
      const wrap = canvasWrapRef.current
      if (!wrap) return
      if (cur.w < 6 && cur.h < 6) { zoomAtPoint(e.clientX, e.clientY, 1.25); return }
      const wrect = wrap.getBoundingClientRect()
      const scale = Math.min(wrap.clientWidth / Math.max(cur.w, 1), wrap.clientHeight / Math.max(cur.h, 1))
      const nz = Math.min(5, Math.max(0.3, Math.round(zoomRef.current * scale * 100) / 100))
      const ratio = nz / zoomRef.current
      const ccx = wrap.scrollLeft + (orect.left + cur.x + cur.w / 2 - wrect.left)
      const ccy = wrap.scrollTop + (orect.top + cur.y + cur.h / 2 - wrect.top)
      setZoom(nz)
      requestAnimationFrame(() => {
        wrap.scrollLeft = ccx * ratio - wrap.clientWidth / 2
        wrap.scrollTop = ccy * ratio - wrap.clientHeight / 2
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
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
    else if (sel) {
      if (sel.ids.length === 1) updateEl(sel.page, sel.ids[0], patch)
      else patchPageEls(sel.page, new Map(sel.ids.map((id) => [id, patch])))
    }
  }
  const panelLive = (patch: Partial<El>) => {
    if (editingMaster && msel) updateMasterEl(editingMaster.id, msel, patch)
    else if (sel) {
      if (sel.ids.length === 1) updateEl(sel.page, sel.ids[0], patch)
      else patchPageEls(sel.page, new Map(sel.ids.map((id) => [id, patch])))
    }
  }

  // ---- image crop (v0.7.0): enter/exit the non-destructive crop mode ----
  const toggleCropEdit = (el: El | null) => {
    if (!el || el.type !== 'image' || !el.src) { setCropEditId(null); return }
    if (cropEditId === el.id) { setCropEditId(null); return }
    if (!el.crop) {
      // First entry: seed the crop with the region the cover-fit view is
      // showing now, so the picture does not jump; the cover pan/zoom
      // (imgX/imgY/imgScale) is folded into the crop and reset.
      const natW = el.natW ?? 0
      const natH = el.natH ?? 0
      panelChange({ crop: clampCrop(initialCropFromCover(el, natW, natH)), imgX: 0, imgY: 0, imgScale: 1 })
    }
    setCropEditId(el.id)
  }

  // ---- image replace (v0.7.0): swap the picture, keep the frame ----
  const readImageFile = (f: File): Promise<{ src: string; natW: number; natH: number; fileName: string } | null> =>
    new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => {
        const src = String(reader.result)
        const img = new Image()
        img.onload = () => resolve({ src, natW: img.naturalWidth, natH: img.naturalHeight, fileName: f.name })
        img.onerror = () => resolve(null)
        img.src = src
      }
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(f)
    })

  const requestReplaceImage = () => {
    if (panelEl?.type === 'image') replaceFileRef.current?.click()
  }
  const onReplaceFile = async (f: File) => {
    const el = panelEl
    if (!el || el.type !== 'image') return
    const data = await readImageFile(f)
    if (!data) return
    panelChange({
      src: data.src, fileName: data.fileName, natW: data.natW, natH: data.natH,
      baseW: el.w, baseH: el.h, crop: undefined, imgX: 0, imgY: 0, imgScale: 1,
    })
    setCropEditId(null)
  }

  // ---- page templates (v0.7.0): apply to the current page ----
  const applyTemplate = (templateId: string) => {
    const tpl = PAGE_TEMPLATES.find((t) => t.id === templateId)
    if (!tpl || editingMaster) return
    const els = tpl.build(s.widthMm, s.heightMm, s.marginMm, uid)
    snapshot()
    setProject((cur) => {
      const next = clone(cur)
      const pg = next.pages[pageIdx]
      if (!pg) return cur
      pg.elements = els
      return next
    })
    setSel(null)
    setConfirmTemplate(null)
  }

  // ---- eyedropper (I): pick style / colour from an element and apply to the selection ----
  const averageColor = (src: string): Promise<string | null> =>
    new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = 16; canvas.height = 16
        const ctx = canvas.getContext('2d')
        if (!ctx) { resolve(null); return }
        ctx.drawImage(img, 0, 0, 16, 16)
        try {
          const data = ctx.getImageData(0, 0, 16, 16).data
          let r = 0, g = 0, b = 0, n = 0
          for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++ }
          const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0')
          resolve(`#${hex(r)}${hex(g)}${hex(b)}`)
        } catch { resolve(null) }
      }
      img.onerror = () => resolve(null)
      img.src = src
    })

  const applyEyedropper = async (srcEl: El) => {
    const targets = editingMaster ? (selectedMasterEl ? [selectedMasterEl] : []) : selEls()
    if (targets.length === 0) return
    let picked: string | undefined
    if (srcEl.type === 'image') picked = (await averageColor(srcEl.src ?? '')) ?? undefined
    snapshot()
    const buildPatch = (t: El): Partial<El> => {
      const p: Partial<El> = {}
      if (srcEl.opacity !== undefined) p.opacity = srcEl.opacity
      if (srcEl.type === 'image') {
        if (picked) {
          if (t.type === 'text' || t.type === 'pagenum') p.color = picked
          else if (t.type === 'rect' || t.type === 'ellipse') { p.fill = picked; p.noFill = false }
          else if (t.type === 'line') p.stroke = picked
        }
        return p
      }
      const srcIsText = srcEl.type === 'text' || srcEl.type === 'pagenum'
      const tgtIsText = t.type === 'text' || t.type === 'pagenum'
      const srcIsShape = srcEl.type === 'rect' || srcEl.type === 'ellipse'
      const tgtIsShape = t.type === 'rect' || t.type === 'ellipse'
      if (tgtIsText && srcIsText) {
        p.fontFamily = srcEl.fontFamily; p.fontSizePt = srcEl.fontSizePt; p.bold = srcEl.bold
        p.fontWeight = srcEl.fontWeight; p.color = srcEl.color; p.tracking = srcEl.tracking; p.lineHeight = srcEl.lineHeight
      } else if (tgtIsShape && srcIsShape) {
        p.fill = srcEl.fill; p.noFill = srcEl.noFill; p.stroke = srcEl.stroke; p.strokeWidthPt = srcEl.strokeWidthPt; p.dashed = srcEl.dashed
      } else if (t.type === 'line' && (srcEl.type === 'line' || srcIsShape)) {
        p.stroke = srcEl.stroke ?? srcEl.fill; p.strokeWidthPt = srcEl.strokeWidthPt; p.dashed = srcEl.dashed
      } else if (tgtIsText && srcIsShape) {
        const c = srcEl.fill ?? srcEl.stroke
        if (c) p.color = c
      } else if (tgtIsShape && srcIsText) {
        if (srcEl.color) { p.fill = srcEl.color; p.noFill = false }
      }
      return p
    }
    if (editingMaster && msel) { updateMasterEl(editingMaster.id, msel, buildPatch(targets[0])); return }
    if (sel) patchPageEls(sel.page, new Map(targets.map((t) => [t.id, buildPatch(t)])))
  }

  /** Selection coming from a canvas: ids are already group-expanded by the canvas. */
  const onCanvasSelect = (page: number, ids: string[] | null, additive = false) => {
    setPageIdx(page)
    if (!ids || ids.length === 0) { if (!additive) setSel(null); return }
    if (additive && sel && sel.page === page) {
      const merged = [...sel.ids]
      for (const id of ids) {
        const i = merged.indexOf(id)
        if (i >= 0) merged.splice(i, 1)
        else merged.push(id)
      }
      setSel(merged.length ? { page, ids: merged } : null)
    } else {
      setSel({ page, ids })
    }
  }

  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>({})
  const togglePanel = (id: string) => setCollapsedPanels((c) => ({ ...c, [id]: !c[id] }))

  return (
    <div className="editor">
      <header className="control-bar">
        <button className="icon-btn" title="戻る" onClick={onClose}><Icon d={I.back} /></button>
        <input className="title-input" value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} />
        <div className="control-context">
          {!editingMaster && sel && sel.ids.length > 1 ? (
            <MultiProps
              count={sel.ids.length}
              els={selEls()}
              onChange={panelChange}
              onLive={panelLive}
              onAlign={align}
              onDistribute={distributeSelection}
              onFlip={flipSelection}
              onGroup={groupSelection}
              onUngroup={ungroupSelection}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
              grouped={selEls().some((e) => e.groupId)}
            />
          ) : panelEl ? (
            <ControlProps
              el={panelEl}
              onChange={panelChange}
              onLive={panelLive}
              onTracking={(v) => applyTracking(v, true)}
              onTrackingLive={(v) => applyTracking(v, false)}
              rangeActive={!!(panelEl.type === 'text' && editingText === panelEl.id && textRange && textRange.id === panelEl.id && textRange.end > textRange.start)}
            />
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
            <button className="icon-btn" title="拡大" onClick={() => setZoom((z) => Math.min(5, +(z + 0.1).toFixed(2)))}>＋</button>
          </div>
          <button className="toggle" onClick={() => setShowOverview(true)}>全体プレビュー</button>
          <button className="toggle" onClick={() => setShowCover(true)}>表紙プレビュー</button>
          <button className="toggle" onClick={() => { void exportWeb() }} disabled={exporting}>{exporting ? '書き出し中…' : 'Web書き出し'}</button>
          <button className="toggle" onClick={() => setShowPdf(true)}>PDF書き出し</button>
          <span className="version">{VERSION}</span>
        </div>
      </header>
      {editingMaster && (
        <div className="master-strip">
          <span>親ページ編集中：{editingMaster.name}</span>
          <button className="toggle on" onClick={exitMaster}>完了</button>
        </div>
      )}
      {isoGroup && !editingMaster && (
        <div className="master-strip iso">
          <span>グループ分離モード（グループ内を編集中）</span>
          <button className="toggle on" onClick={() => setIsoGroup(null)}>完了</button>
        </div>
      )}

      <div className="ed-body">
        <nav className="tool-bar">
          <button title="選択 (V)" className={tool === 'select' ? 'tool-on' : ''} onClick={() => setTool('select')}><Icon d={I.select} /></button>
          <button title="手のひら (H)" className={tool === 'hand' ? 'tool-on' : ''} onClick={() => setTool('hand')}><Icon d={I.hand} /></button>
          <button title="スポイト (I) — クリックした要素の色・書式を選択中に適用" className={tool === 'eyedropper' ? 'tool-on' : ''} onClick={() => setTool('eyedropper')}><Icon d={I.dropper} /></button>
          <button title="ズーム (Z) — クリックで拡大、Alt+クリックで縮小、ドラッグで範囲ズーム" className={tool === 'zoom' ? 'tool-on' : ''} onClick={() => setTool('zoom')}><Icon d={I.zoom} /></button>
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
          <input ref={replaceFileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void onReplaceFile(f); e.target.value = '' }} />
          <button title="テキストを追加 (T)" className={tool === 'text' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'text'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { addText(); setTool('select') }}><Icon d={I.text} /></button>
          <button title="矩形を追加 (M)" className={tool === 'rect' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'rect'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { addRect(); setTool('select') }}><Icon d={I.rect} /></button>
          <button title="円を追加 (L)" className={tool === 'ellipse' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'ellipse'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { addEllipse(); setTool('select') }}><Icon d={I.ellipse} /></button>
          <button title="線を追加 (\)" className={tool === 'line' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'line'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { addLine(); setTool('select') }}><Icon d={I.line} /></button>
          <button title="ページ番号を追加 (P)" className={tool === 'pagenum' ? 'tool-on' : ''} draggable onDragStart={(e) => { e.dataTransfer.setData(PALETTE_DND_TYPE, 'pagenum'); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { addPageNum(); setTool('select') }}><Icon d={I.pagenum} /></button>
          <div className="tools-sep" />
          <button title="元に戻す" onClick={undo} disabled={undoRef.current.length === 0}><Icon d={I.undo} /></button>
          <button title="やり直し" onClick={redo} disabled={redoRef.current.length === 0}><Icon d={I.redo} /></button>
        </nav>

        <div
          ref={canvasWrapRef}
          className={spaceDown ? 'canvas-wrap panning' : tool === 'hand' ? 'canvas-wrap hand' : 'canvas-wrap'}
          onPointerDownCapture={onWrapPointerDownCapture}
          onPointerDown={(e) => { if (e.target === e.currentTarget) { setSel(null); setMsel(null); setMaskEditId(null); setCropEditId(null); setSelectedGuide(null) } }}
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
                  selIds={msel ? [msel] : []}
                  showBleed={showBleed}
                  showMargin={showMargin}
                  snapOn={snapOn}
                  gridOn={gridOn}
                  gridSnap={gridSnap}
                  editingText={editingText}
                  pagenumText="#"
                  maskEditId={maskEditId}
                  cropEditId={cropEditId}
                  onCropEdit={setCropEditId}
                  extraSnapV={guideLocalTargets(project.guidesV ?? [], 0, s.widthMm)}
                  extraSnapH={guideLocalTargets(project.guidesH ?? [], 0, s.heightMm)}
                  marqueeEnabled={false}
                  eyedropperActive={tool === 'eyedropper'}
                  onSelectIds={(ids) => setMsel(ids && ids.length ? ids[0] : null)}
                  onBeginChange={snapshot}
                  onUpdate={(id, patch) => updateMasterEl(editingMaster.id, id, patch)}
                  onUpdateMany={(patches) => patches.forEach((p, id) => updateMasterEl(editingMaster.id, id, p))}
                  onEditText={setEditingText}
                  onTextRange={(id, start, end) => setTextRange({ id, start, end })}
                  onEyedropper={(el) => { void applyEyedropper(el) }}
                  onAltDragSet={altDuplicateMasterSet}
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
                  const extra = resolved.filter((e) => e.locked)
                  const originMm = k * (s.widthMm + gapMm)
                  return (
                    <PageCanvas
                      key={project.pages[pi].id}
                      page={project.pages[pi]}
                      pageIdx={pi}
                      settings={s}
                      pxPerMm={pxPerMm}
                      selIds={sel && sel.page === pi ? sel.ids : []}
                      showBleed={showBleed}
                      showMargin={showMargin}
                      snapOn={snapOn}
                      gridOn={gridOn}
                      gridSnap={gridSnap}
                      editingText={editingText}
                      extraElements={extra}
                      pagenumText={pageNumText(pi, project.pages.length) ?? ''}
                      maskEditId={maskEditId}
                      cropEditId={cropEditId}
                      onCropEdit={setCropEditId}
                      extraSnapV={guideLocalTargets(project.guidesV ?? [], originMm, s.widthMm)}
                      extraSnapH={guideLocalTargets(project.guidesH ?? [], 0, s.heightMm)}
                      marqueeEnabled={tool === 'select'}
                      eyedropperActive={tool === 'eyedropper'}
                      isoGroupId={isoGroup && isoGroup.page === pi ? isoGroup.groupId : null}
                      onSelectIds={(ids, additive) => onCanvasSelect(pi, ids, additive)}
                      onBeginChange={snapshot}
                      onUpdate={(id, patch) => {
                        if (patch.text !== undefined) {
                          const el = project.pages[pi].elements.find((e) => e.id === id)
                          if (el?.spans?.length) patch = { ...patch, spans: adjustSpansForTextChange(el.spans, el.text ?? '', patch.text) }
                        }
                        updateEl(pi, id, patch)
                      }}
                      onUpdateMany={(patches) => patchPageEls(pi, patches)}
                      onEditText={setEditingText}
                      onTextRange={(id, start, end) => setTextRange({ id, start, end })}
                      onEyedropper={(el) => { void applyEyedropper(el) }}
                      onIsolate={(gid) => setIsoGroup({ page: pi, groupId: gid })}
                      onPaletteDrop={onPaletteDrop}
                      onDropFiles={onDropFiles}
                      onMaskEdit={setMaskEditId}
                      onAltDragSet={(els) => altDuplicateSet(pi, els)}
                      onPagePress={(x, y) => onPagePress(pi, x, y)}
                    />
                  )
                })
              )}
              {!editingMaster && spread && visible.length === 2 && showGutter && <div className="gutter-line" />}
            </div>
            {tool === 'zoom' && (
              <div className="zoom-overlay" onPointerDown={onZoomOverlayDown}>
                {zoomRect && <div className="zoom-rect" style={{ left: zoomRect.x, top: zoomRect.y, width: zoomRect.w, height: zoomRect.h }} />}
              </div>
            )}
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
                onDistribute={distributeSelection}
                onFlip={flipSelection}
                onGroup={groupSelection}
                onUngroup={ungroupSelection}
                grouped={!!panelEl.groupId}
                onTracking={(v) => applyTracking(v, true)}
                onTrackingLive={(v) => applyTracking(v, false)}
                rangeActive={!!(panelEl.type === 'text' && editingText === panelEl.id && textRange && textRange.id === panelEl.id && textRange.end > textRange.start)}
                maskEditing={!!panelEl && maskEditId === panelEl.id}
                onToggleMaskEdit={() => setMaskEditId((cur) => (panelEl && cur === panelEl.id ? null : panelEl?.id ?? null))}
                cropEditing={!!panelEl && cropEditId === panelEl.id}
                onToggleCropEdit={() => toggleCropEdit(panelEl)}
                onReplaceImage={requestReplaceImage}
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

          {!editingMaster && (
            <DockSection
              title="テンプレート"
              collapsed={!!collapsedPanels.templates}
              onToggle={() => togglePanel('templates')}
            >
              <div className="template-panel">
                <p className="muted">{pageName(pageIdx)}に適用します（写真枠には画像をドロップ、または選択して「画像を差し替え」）</p>
                <div className="template-list">
                  {PAGE_TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      className="template-btn"
                      onClick={() => {
                        if (project.pages[pageIdx].elements.length > 0) setConfirmTemplate(t.id)
                        else applyTemplate(t.id)
                      }}
                    >{t.label}</button>
                  ))}
                </div>
                {confirmTemplate && (
                  <div className="template-confirm">
                    <p>このページには要素があります。テンプレートで置き換えますか？</p>
                    <div className="btn-row">
                      <button className="danger" onClick={() => applyTemplate(confirmTemplate)}>置き換える</button>
                      <button onClick={() => setConfirmTemplate(null)}>キャンセル</button>
                    </div>
                  </div>
                )}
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
                    const active = sel?.page === layerPage && sel.ids.includes(el.id)
                    return (
                      <div key={el.id} className={[active ? 'layer-row active' : 'layer-row', el.hidden ? 'is-hidden' : ''].filter(Boolean).join(' ')} onClick={() => {
                        setPageIdx(layerPage)
                        const ids = el.groupId && !(isoGroup && isoGroup.page === layerPage && isoGroup.groupId === el.groupId)
                          ? project.pages[layerPage].elements.filter((o) => o.groupId === el.groupId && !o.hidden).map((o) => o.id)
                          : [el.id]
                        setSel({ page: layerPage, ids })
                      }}>
                        <span className="layer-name">{layerName(el)}{el.groupId ? ' ◧' : ''}</span>
                        <span className="layer-btns">
                          <button title={el.hidden ? '表示する' : '非表示にする'} onClick={(e) => { e.stopPropagation(); snapshot(); updateEl(layerPage, el.id, { hidden: !el.hidden }) }}><Icon d={el.hidden ? I.eyeOff : I.eye} size={14} /></button>
                          <button className={el.userLocked ? 'lock-on' : ''} title={el.userLocked ? 'ロック解除' : 'ロックする'} onClick={(e) => { e.stopPropagation(); snapshot(); updateEl(layerPage, el.id, { userLocked: !el.userLocked }); if (!el.userLocked && sel?.page === layerPage && sel.ids.includes(el.id)) setSel(null) }}><Icon d={I.lock} size={14} /></button>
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
            <div key={pg.id} className={i === pageIdx ? 'thumb active' : 'thumb'} onClick={() => { setPageIdx(i); setSel(null); setMaskEditId(null); setCropEditId(null) }}>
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
      {showPdf && (
        <PdfDialog
          project={project}
          onClose={() => setShowPdf(false)}
          onPrintPreview={() => { setShowPdf(false); setShowPrintPreview(true) }}
        />
      )}
      {showPrintPreview && <PrintPreview project={project} onClose={() => setShowPrintPreview(false)} />}
      {showOverview && (
        <OverviewPreview
          project={project}
          mode={overviewMode}
          onModeChange={setOverviewMode}
          current={pageIdx}
          onJump={(i) => { setPageIdx(i); setSel(null); setMaskEditId(null); setCropEditId(null); setShowOverview(false) }}
          onClose={() => setShowOverview(false)}
        />
      )}
    </div>
  )
}

/** Shared text style (font / tracking / line height / paragraph) for editor rendering. */
const textStyle = (el: El, pxPerMm: number): React.CSSProperties => ({
  fontSize: mmToPx(ptToMm(el.fontSizePt ?? 14), pxPerMm),
  fontWeight: effFontWeight(el),
  color: el.color,
  fontFamily: fontCss(el.fontFamily),
  letterSpacing: `${trackingEm(el.tracking)}em`,
  lineHeight: el.lineHeight ?? DEFAULT_LINE_HEIGHT,
  textAlign: el.align ?? 'left',
  textDecoration: [el.underline ? 'underline' : '', el.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
  WebkitTextStroke: (el.textStrokePt ?? 0) > 0 ? `${mmToPx(ptToMm(el.textStrokePt!), pxPerMm)}px ${el.textStrokeColor ?? el.color ?? '#222222'}` : undefined,
  paddingLeft: el.indentLeftMm ? mmToPx(el.indentLeftMm, pxPerMm) : undefined,
  paddingRight: el.indentRightMm ? mmToPx(el.indentRightMm, pxPerMm) : undefined,
  boxSizing: 'border-box',
  // Vertical writing (v0.7.0): vertical-rl with every character upright
  // (縦中横方式 — Latin letters and digits are also stacked upright).
  writingMode: el.writingMode === 'vertical' ? 'vertical-rl' : undefined,
  textOrientation: el.writingMode === 'vertical' ? 'upright' : undefined,
})

/**
 * Rich text body: tracking segments split into lines (paragraphs), with
 * paragraph spacing, character scale, baseline shift and super/sub applied.
 * Used by the editor canvas and the mini renderers; the web viewer mirrors it.
 */
function RichText({ el, pxPerMm, pagenumText }: { el: El; pxPerMm: number; pagenumText?: string }) {
  const rawText = el.type === 'pagenum' ? (pagenumText ?? el.text ?? '') : (el.text ?? '')
  const segs = trackingSegments(rawText, el.tracking ?? 0, el.type === 'text' ? el.spans : undefined)
  const lines: { text: string; tracking: number }[][] = [[]]
  for (const seg of segs) {
    seg.text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines[lines.length - 1].push({ text: part, tracking: seg.tracking })
    })
  }
  const gapPx = mmToPx(ptToMm((el.spaceBeforePt ?? 0) + (el.spaceAfterPt ?? 0)), pxPerMm)
  const shiftPx = mmToPx(ptToMm(el.baselineShiftPt ?? 0), pxPerMm)
  const modePx = el.baselineMode === 'super' ? -mmToPx(ptToMm(el.fontSizePt ?? 14) * 0.35, pxPerMm) : el.baselineMode === 'sub' ? mmToPx(ptToMm(el.fontSizePt ?? 14) * 0.2, pxPerMm) : 0
  // Multi-column body text (v0.7.0): the paragraph divs flow through CSS
  // columns on this root. Disabled for vertical writing (columns there are
  // the writing direction itself) and combined with the scale transform.
  const colCount = el.writingMode === 'vertical' ? 1 : Math.min(3, Math.max(1, Math.floor(el.columns ?? 1)))
  const inner: React.CSSProperties = {
    transform: (el.hScale ?? 100) !== 100 || (el.vScale ?? 100) !== 100 ? `scale(${(el.hScale ?? 100) / 100}, ${(el.vScale ?? 100) / 100})` : undefined,
    transformOrigin: 'left top',
    position: 'relative',
    top: modePx - shiftPx || undefined,
    fontSize: el.baselineMode ? '65%' : undefined,
    columnCount: colCount > 1 ? colCount : undefined,
    columnGap: colCount > 1 ? mmToPx(el.columnGapMm ?? 4, pxPerMm) : undefined,
    columnFill: colCount > 1 ? 'balance' : undefined,
    height: colCount > 1 ? '100%' : undefined,
  }
  return (
    <div style={inner}>
      {lines.map((line, i) => (
        <div key={i} style={i > 0 && gapPx > 0 ? { marginTop: gapPx } : undefined}>
          {line.length === 0 ? <br /> : line.map((seg, j) => (
            <span key={j} style={{ letterSpacing: `${trackingEm(seg.tracking)}em` }}>{seg.text}</span>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Unit-aware numeric field (Illustrator-style): accepts mm/pt/cm/deg/% suffixes, Enter commits, Esc reverts, arrows step. */
function UnitInput({ value, kind, unit, step = 1, min, max, onCommit, onLive, title }: {
  value: number
  kind: UnitKind
  unit: string
  step?: number
  min?: number
  max?: number
  onCommit: (v: number) => void
  onLive?: (v: number) => void
  title?: string
}) {
  const [text, setText] = useState<string | null>(null)
  const clampV = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, Math.round(v * 100) / 100))
  const commit = (raw: string) => {
    const v = parseUnitValue(raw, kind)
    if (v !== null) onCommit(clampV(v))
    setText(null)
  }
  return (
    <input
      type="text"
      title={title}
      value={text ?? `${Math.round(value * 100) / 100}${unit}`}
      onFocus={(e) => { setText(String(Math.round(value * 100) / 100)); requestAnimationFrame(() => e.target.select()) }}
      onChange={(e) => {
        setText(e.target.value)
        if (onLive) {
          const v = parseUnitValue(e.target.value, kind)
          if (v !== null) onLive(clampV(v))
        }
      }}
      onBlur={(e) => { if (text !== null) commit(e.target.value) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        else if (e.key === 'Escape') { setText(null); (e.target as HTMLInputElement).blur() }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const d = (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1)
          const v = clampV(value + d)
          onCommit(v)
          setText(String(v))
        }
        e.stopPropagation()
      }}
    />
  )
}

/** Illustrator-style overlapping fill/stroke swatches for shapes and lines. */
function FillStroke({ el, onChange, compact = false }: {
  el: El
  onChange: (patch: Partial<El>) => void
  compact?: boolean
}) {
  const isLine = el.type === 'line'
  return (
    <span className={compact ? 'fs-wrap compact' : 'fs-wrap'}>
      {!isLine && (
        <span className="fs-swatch fill" title={el.noFill ? '塗りなし（クリックで色を設定）' : '塗り'}>
          <input
            type="color"
            value={el.fill ?? '#dbe7ff'}
            onChange={(e) => onChange({ fill: e.target.value, noFill: false })}
          />
          {el.noFill && <span className="fs-none">/</span>}
        </span>
      )}
      <span className={isLine ? 'fs-swatch stroke line' : 'fs-swatch stroke'} title="線">
        <input
          type="color"
          value={el.stroke ?? '#222222'}
          onChange={(e) => onChange(isLine ? { stroke: e.target.value } : { stroke: e.target.value, strokeWidthPt: el.strokeWidthPt && el.strokeWidthPt > 0 ? el.strokeWidthPt : 1 })}
        />
        {!isLine && !(el.strokeWidthPt && el.strokeWidthPt > 0) && <span className="fs-none">/</span>}
      </span>
      {!isLine && (
        <button
          type="button"
          className="fs-clear"
          title={el.noFill ? '塗りを有効にする' : '塗りなしにする'}
          onClick={() => onChange({ noFill: !el.noFill })}
        >{el.noFill ? '塗' : '×'}</button>
      )}
    </span>
  )
}

// ================= Shared element visuals =================
/** Image with optional mask clip and inner offset/scale. Same math as the web viewer.
 *  With `editable` (editor canvas only), a source-less image renders as a
 *  placeholder frame (template photo slots). */
function ImgVisual({ el, pxPerMm, editable = false }: { el: El; pxPerMm: number; editable?: boolean }) {
  if (!el.src) {
    if (!editable) return null
    return (
      <div className="img-placeholder">
        <Icon d={I.image} size={22} />
        <span>画像</span>
      </div>
    )
  }
  const clip = el.mask ? maskClipPath(el.mask, el.w, el.h) : undefined
  if (el.crop) {
    // Crop (v0.7.0): the full image is sized so the crop region maps exactly
    // onto the frame, then shifted so the region's top-left is at the origin.
    const fullWPx = mmToPx(el.w / el.crop.w, pxPerMm)
    const fullHPx = mmToPx(el.h / el.crop.h, pxPerMm)
    return (
      <div style={{ width: '100%', height: '100%', overflow: 'hidden', clipPath: clip }}>
        <img
          src={el.src}
          alt=""
          draggable={false}
          style={{
            width: fullWPx,
            height: fullHPx,
            maxWidth: 'none',
            objectFit: 'fill',
            display: 'block',
            transform: `translate(${-el.crop.x * fullWPx}px, ${-el.crop.y * fullHPx}px)`,
          }}
        />
      </div>
    )
  }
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

/** Warped text rendered as SVG textPath — identical path math in the editor and the web viewer.
 *  Per-range tracking spans are not applied to warped text (element-wide tracking only). */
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
        fontWeight={effFontWeight(el)}
        fill={el.color ?? '#222222'}
        stroke={(el.textStrokePt ?? 0) > 0 ? (el.textStrokeColor ?? el.color ?? '#222222') : undefined}
        strokeWidth={(el.textStrokePt ?? 0) > 0 ? ptToMm(el.textStrokePt!) : undefined}
        style={{ fontFamily: fontCss(el.fontFamily), letterSpacing: `${trackingEm(el.tracking)}em`, paintOrder: 'stroke' }}
        transform={el.baselineShiftPt ? `translate(0 ${-ptToMm(el.baselineShiftPt)})` : undefined}
      >
        <textPath href={`#${pid}`} startOffset="50%" textAnchor="middle">
          {el.text ?? ''}
        </textPath>
      </text>
    </svg>
  )
}

/** Shape (rect/ellipse) visual with fill / stroke / dash, shared by canvas and mini renderers. */
function ShapeVisual({ el, pxPerMm }: { el: El; pxPerMm: number }) {
  const sw = (el.strokeWidthPt ?? 0) > 0 ? mmToPx(ptToMm(el.strokeWidthPt!), pxPerMm) : 0
  return (
    <div
      className={el.type === 'ellipse' ? 'shape ellipse' : 'shape'}
      style={{
        background: el.noFill ? 'transparent' : el.fill ?? '#ccc',
        border: sw > 0 ? `${sw}px ${el.dashed ? 'dashed' : 'solid'} ${el.stroke ?? '#222222'}` : undefined,
        boxSizing: 'border-box',
        width: '100%',
        height: '100%',
      }}
    />
  )
}

/** Line visual: thickness from strokeWidthPt (default 2pt), dashed via repeating gradient. */
function LineVisual({ el, pxPerMm }: { el: El; pxPerMm: number }) {
  const color = el.stroke ?? '#222'
  const hPx = Math.max(1, mmToPx(ptToMm(lineWidthPt(el)), pxPerMm))
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center' }}>
      <div
        className="line-body"
        style={{
          width: '100%',
          height: hPx,
          background: el.dashed
            ? `repeating-linear-gradient(90deg, ${color} 0 6px, transparent 6px 11px)`
            : color,
        }}
      />
    </div>
  )
}

/** Static mini rendering of one element, used by thumbnails and the cover preview. */
function MiniEl({ el, scale, pagenumText }: { el: El; scale: number; pagenumText?: string }) {
  const style: React.CSSProperties = {
    position: 'absolute',
    left: el.x * scale,
    top: el.y * scale,
    width: Math.max(2, el.w * scale),
    height: el.type === 'line' ? Math.max(1, ptToMm(lineWidthPt(el)) * scale) : Math.max(2, el.h * scale),
    transform: `rotate(${el.rotation}deg)`,
    overflow: 'hidden',
    opacity: el.opacity !== undefined ? el.opacity / 100 : undefined,
    filter: shadowFilter(el.shadow, scale),
  }
  const flip = flipTransform(el)
  return (
    <div style={style}>
      <div style={{ width: '100%', height: '100%', transform: flip }}>
        {el.type === 'image' && <ImgVisual el={el} pxPerMm={scale} />}
        {(el.type === 'rect' || el.type === 'ellipse') && <ShapeVisual el={el} pxPerMm={scale} />}
        {el.type === 'line' && <LineVisual el={el} pxPerMm={scale} />}
        {el.type === 'text' && el.warp
          ? <WarpTextSvg el={el} />
          : (el.type === 'text' || el.type === 'pagenum') && (
            <div style={{ ...textStyle(el, scale), fontSize: Math.max(3, ptToMm(el.fontSizePt ?? 14) * scale), width: '100%', height: '100%', whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflow: 'hidden' }}>
              <RichText el={el} pxPerMm={scale} pagenumText={pagenumText} />
            </div>
          )}
      </div>
    </div>
  )
}

// ================= Page canvas =================
interface DragState {
  mode: 'move' | 'resize' | 'rotate'
  startX: number
  startY: number
  items: El[] // originals of every element being transformed together
  box: { x: number; y: number; w: number; h: number }
  centerClientX: number
  centerClientY: number
  startAngle: number
  targets: SnapTargets | null
}

function PageCanvas({ page, pageIdx, settings, pxPerMm, selIds, showBleed, showMargin, snapOn, gridOn, gridSnap, editingText, extraElements = [], pagenumText = '', maskEditId = null, cropEditId = null, onCropEdit, extraSnapV, extraSnapH, marqueeEnabled, eyedropperActive, isoGroupId = null, onSelectIds, onBeginChange, onUpdate, onUpdateMany, onEditText, onPaletteDrop, onDropFiles, onMaskEdit, onAltDragSet, onPagePress, onTextRange, onEyedropper, onIsolate }: {
  page: Page
  pageIdx: number
  settings: Settings
  pxPerMm: number
  /** Ids selected on this page (empty when the selection is elsewhere). */
  selIds: string[]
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
  /** Element currently in crop mode (v0.7.0), or null. */
  cropEditId?: string | null
  onCropEdit?: (id: string | null) => void
  /** Page-local snap targets (mm) from the user's ruler guides. */
  extraSnapV?: number[]
  extraSnapH?: number[]
  /** Marquee (rubber-band) selection is available (select tool active). */
  marqueeEnabled: boolean
  eyedropperActive: boolean
  /** Group id currently isolated on this page, or null. */
  isoGroupId?: string | null
  onSelectIds: (ids: string[] | null, additive?: boolean) => void
  onBeginChange: () => void
  onUpdate: (id: string, patch: Partial<El>) => void
  onUpdateMany: (patches: Map<string, Partial<El>>) => void
  onEditText: (id: string | null) => void
  onPaletteDrop: (type: ElType, page: number, xMm: number, yMm: number) => void
  onDropFiles: (page: number, files: File[], xMm: number, yMm: number) => void
  onMaskEdit: (id: string | null) => void
  /** Alt+drag: duplicate the given elements and return an old-id -> new-id map so the drag continues on the copies. */
  onAltDragSet?: (els: El[]) => Map<string, string> | null
  onPagePress?: (xMm: number, yMm: number) => void
  onTextRange?: (id: string, start: number, end: number) => void
  onEyedropper?: (el: El) => void
  onIsolate?: (groupId: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const [dragGuides, setDragGuides] = useState<{ v: number[]; h: number[] } | null>(null)
  const [dropActive, setDropActive] = useState(false)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const W = mmToPx(settings.widthMm, pxPerMm)
  const H = mmToPx(settings.heightMm, pxPerMm)

  const selectable = (el: El) => !el.hidden && !el.userLocked
  /** Expand ids to full groups (unless isolating): selecting one member selects the group. */
  const expandGroups = (ids: string[]): string[] => {
    if (isoGroupId) return ids
    const out = new Set(ids)
    for (const e of page.elements) {
      if (e.groupId && ids.includes(e.id)) page.elements.filter((o) => o.groupId === e.groupId && selectable(o)).forEach((o) => out.add(o.id))
    }
    return [...out]
  }
  /** Elements that transform together when `el` is dragged. */
  const unitFor = (el: El): El[] => {
    const els = page.elements.filter(selectable)
    if (isoGroupId) {
      if (selIds.includes(el.id) && selIds.length > 1) return els.filter((e) => selIds.includes(e.id))
      return [el]
    }
    if (selIds.includes(el.id) && selIds.length > 1) {
      const ids = expandGroups(selIds)
      return els.filter((e) => ids.includes(e.id))
    }
    if (el.groupId) return els.filter((e) => e.groupId === el.groupId)
    return [el]
  }
  const unitIds = (() => {
    if (selIds.length === 0) return [] as string[]
    return isoGroupId ? selIds : expandGroups(selIds)
  })()
  const unitEls = page.elements.filter((e) => unitIds.includes(e.id) && selectable(e))
  const unitBox = unitEls.length > 1 ? selectionBox(unitEls) : null

  /** Crop-mode drag (v0.7.0): pan moves the crop region over the source
   *  image; edge/corner handles resize it. Movement is converted to image
   *  fractions using the full-image size displayed at drag start. */
  const startCropDrag = (e: React.PointerEvent, el: El, mode: CropDragMode) => {
    if (!el.crop) return
    e.stopPropagation()
    onBeginChange()
    const crop0 = el.crop
    const fullW = el.w / crop0.w
    const fullH = el.h / crop0.h
    const sx = e.clientX
    const sy = e.clientY
    const move = (ev: PointerEvent) => {
      const dxF = (ev.clientX - sx) / pxPerMm / fullW
      const dyF = (ev.clientY - sy) / pxPerMm / fullH
      onUpdate(el.id, { crop: adjustCrop(crop0, mode, dxF, dyF) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const startDrag = (e: React.PointerEvent, rawEl: El, mode: DragState['mode'], itemsOverride?: El[]) => {
    const el = page.elements.find((o) => o.id === rawEl.id) ?? rawEl
    if (el.locked || el.userLocked || el.hidden) return
    e.stopPropagation()
    if (cropEditId && cropEditId !== el.id) onCropEdit?.(null)
    if (eyedropperActive && mode === 'move') { onEyedropper?.(el); return }
    if (mode === 'move' && e.shiftKey) {
      onSelectIds(expandGroups([el.id]), true)
      return
    }
    onBeginChange()
    let items = itemsOverride ?? unitFor(el)
    if (mode === 'move' && maskEditId === el.id) items = [el]
    if (mode === 'move' && e.altKey && onAltDragSet && maskEditId !== el.id) {
      const map = onAltDragSet(items)
      if (map) {
        items = items.map((o) => {
          const nid = map.get(o.id)
          const copy = page.elements.find((p) => p.id === nid)
          return copy ?? { ...o, id: nid ?? o.id }
        })
      }
    }
    if (mode === 'move' && maskEditId !== el.id) {
      const ids = items.map((o) => o.id)
      if (!ids.every((id) => selIds.includes(id)) || selIds.length !== ids.length) onSelectIds(ids)
    }
    const rect = ref.current!.getBoundingClientRect()
    const box = selectionBox(items) ?? { x: el.x, y: el.y, w: el.w, h: el.h }
    const itemIds = new Set(items.map((o) => o.id))
    const targets = snapTargets(settings.widthMm, settings.heightMm, settings.marginMm, [...extraElements, ...page.elements].filter((o) => !itemIds.has(o.id)))
    if (extraSnapV) targets.v.push(...extraSnapV)
    if (extraSnapH) targets.h.push(...extraSnapH)
    drag.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      items: items.map((o) => clone(o)),
      box,
      centerClientX: rect.left + mmToPx(box.x + box.w / 2, pxPerMm),
      centerClientY: rect.top + mmToPx(box.y + box.h / 2, pxPerMm),
      startAngle: 0,
      targets: mode === 'move' ? targets : null,
    }
    if (mode === 'rotate') {
      drag.current.startAngle = (Math.atan2(e.clientY - drag.current.centerClientY, e.clientX - drag.current.centerClientX) * 180) / Math.PI
    }
    const move = (ev: PointerEvent) => {
      const d = drag.current
      if (!d) return
      const dxMm = (ev.clientX - d.startX) / pxPerMm
      const dyMm = (ev.clientY - d.startY) / pxPerMm
      if (d.mode === 'move') {
        const only = d.items.length === 1 ? d.items[0] : null
        if (only && maskEditId === only.id) {
          onUpdate(only.id, { imgX: round2((only.imgX ?? 0) + dxMm), imgY: round2((only.imgY ?? 0) + dyMm) })
          return
        }
        let nx = d.box.x + dxMm
        let ny = d.box.y + dyMm
        let gv: number[] = []
        let gh: number[] = []
        if (snapOn && d.targets) {
          const r = snapMove({ x: nx, y: ny, w: d.box.w, h: d.box.h }, d.targets)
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
        const adx = nx - d.box.x
        const ady = ny - d.box.y
        const patches = new Map<string, Partial<El>>()
        for (const o of d.items) patches.set(o.id, { x: round2(o.x + adx), y: round2(o.y + ady) })
        onUpdateMany(patches)
      } else if (d.mode === 'resize') {
        let sx = d.box.w > 0 ? (d.box.w + dxMm) / d.box.w : 1
        let sy = d.box.h > 0 ? (d.box.h + dyMm) / d.box.h : 1
        if (ev.shiftKey) { const u = Math.max(sx, sy); sx = u; sy = u }
        sx = Math.max(0.02, sx); sy = Math.max(0.02, sy)
        const patches = new Map<string, Partial<El>>()
        for (const o of d.items) {
          const p: Partial<El> = {
            x: round2(d.box.x + (o.x - d.box.x) * sx),
            y: round2(d.box.y + (o.y - d.box.y) * sy),
            w: Math.max(1, round2(o.w * sx)),
          }
          if (o.type !== 'line') p.h = Math.max(1, round2(o.h * sy))
          patches.set(o.id, p)
        }
        onUpdateMany(patches)
      } else {
        const ang = (Math.atan2(ev.clientY - d.centerClientY, ev.clientX - d.centerClientX) * 180) / Math.PI
        let delta = ang - d.startAngle
        if (ev.shiftKey) delta = snapAngle15(delta)
        const rad = (delta * Math.PI) / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)
        const cx = d.box.x + d.box.w / 2
        const cy = d.box.y + d.box.h / 2
        const patches = new Map<string, Partial<El>>()
        for (const o of d.items) {
          const ocx = o.x + o.w / 2
          const ocy = o.y + o.h / 2
          const rx = cx + (ocx - cx) * cos - (ocy - cy) * sin
          const ry = cy + (ocx - cx) * sin + (ocy - cy) * cos
          patches.set(o.id, {
            x: round2(rx - o.w / 2),
            y: round2(ry - o.h / 2),
            rotation: Math.round(o.rotation + delta),
          })
        }
        onUpdateMany(patches)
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

  /** Marquee (rubber-band) selection on empty page area; a plain click keeps the old behaviour. */
  const onPagePointerDown = (e: React.PointerEvent) => {
    if (e.target !== e.currentTarget) return
    const rect = ref.current!.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    if (!marqueeEnabled) {
      if (onPagePress) onPagePress(px / pxPerMm, py / pxPerMm)
      else onSelectIds(null)
      return
    }
    const additive = e.shiftKey
    let cur = { x: px, y: py, w: 0, h: 0 }
    setMarquee(cur)
    const move = (ev: PointerEvent) => {
      const mx = ev.clientX - rect.left
      const my = ev.clientY - rect.top
      cur = { x: Math.min(px, mx), y: Math.min(py, my), w: Math.abs(mx - px), h: Math.abs(my - py) }
      setMarquee(cur)
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setMarquee(null)
      if (cur.w < 3 && cur.h < 3) {
        if (onPagePress) onPagePress(px / pxPerMm, py / pxPerMm)
        else onSelectIds(null)
        return
      }
      const x1 = cur.x / pxPerMm, y1 = cur.y / pxPerMm, x2 = (cur.x + cur.w) / pxPerMm, y2 = (cur.y + cur.h) / pxPerMm
      const hits = page.elements.filter((el) => selectable(el) && el.x < x2 && el.x + el.w > x1 && el.y < y2 && el.y + Math.max(el.h, 0.5) > y1).map((el) => el.id)
      onSelectIds(hits.length ? expandGroups(hits) : null, additive || ev.shiftKey)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const guideLabel = (pos: number, size: number): string | null => {
    if (Math.abs(pos - size / 2) < 0.01) return '中心'
    if (Math.abs(pos) < 0.01 || Math.abs(pos - size) < 0.01) return '端'
    return null
  }

  return (
    <div className="page-shell" style={{ width: W + bleed * 2, height: H + bleed * 2 }}>
      {showBleed && <div className="bleed-box" />}
      <div
        ref={ref}
        className={dropActive ? 'page drop-active' : 'page'}
        style={{ width: W, height: H, left: bleed, top: bleed }}
        onPointerDown={onPagePointerDown}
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
          if (el.hidden) return null
          const style: React.CSSProperties = {
            left: mmToPx(el.x, pxPerMm),
            top: mmToPx(el.y, pxPerMm),
            width: mmToPx(el.w, pxPerMm),
            height: el.type === 'line' ? Math.max(1, mmToPx(ptToMm(lineWidthPt(el)), pxPerMm)) : mmToPx(el.h, pxPerMm),
            transform: `rotate(${el.rotation}deg)`,
            pointerEvents: 'none',
            opacity: el.opacity !== undefined ? el.opacity / 100 : undefined,
            filter: shadowFilter(el.shadow, pxPerMm),
          }
          return (
            <div key={`m-${el.id}`} className="el locked-el" style={style}>
              <div style={{ width: '100%', height: '100%', transform: flipTransform(el) }}>
                {el.type === 'image' && <ImgVisual el={el} pxPerMm={pxPerMm} />}
                {(el.type === 'rect' || el.type === 'ellipse') && <ShapeVisual el={el} pxPerMm={pxPerMm} />}
                {el.type === 'line' && <LineVisual el={el} pxPerMm={pxPerMm} />}
                {el.type === 'text' && el.warp
                  ? <WarpTextSvg el={el} />
                  : (el.type === 'text' || el.type === 'pagenum') && (
                    <div className="text-body" style={textStyle(el, pxPerMm)}>
                      <RichText el={el} pxPerMm={pxPerMm} pagenumText={pagenumText} />
                    </div>
                  )}
              </div>
            </div>
          )
        })}
        {page.elements.map((el) => {
          if (el.hidden) return null
          const isSel = selIds.includes(el.id)
          const isMaskEdit = maskEditId === el.id
          const isCropEdit = cropEditId === el.id && el.type === 'image' && !!el.src && !!el.crop
          const inIsoDim = isoGroupId && el.groupId !== isoGroupId
          const style: React.CSSProperties = {
            left: mmToPx(el.x, pxPerMm),
            top: mmToPx(el.y, pxPerMm),
            width: mmToPx(el.w, pxPerMm),
            height: el.type === 'line' ? Math.max(1, mmToPx(ptToMm(lineWidthPt(el)), pxPerMm)) : mmToPx(el.h, pxPerMm),
            transform: `rotate(${el.rotation}deg)`,
            opacity: el.opacity !== undefined ? el.opacity / 100 : undefined,
            filter: shadowFilter(el.shadow, pxPerMm),
            pointerEvents: el.userLocked ? 'none' : undefined,
          }
          return (
            <div
              key={el.id}
              className={[isSel ? 'el selected' : 'el', isMaskEdit ? 'mask-editing' : '', isCropEdit ? 'crop-editing' : '', el.userLocked ? 'user-locked' : '', inIsoDim ? 'iso-dim' : ''].filter(Boolean).join(' ')}
              style={style}
              onPointerDown={(e) => { if (isCropEdit) startCropDrag(e, el, 'pan'); else startDrag(e, el, 'move') }}
              onDoubleClick={(e) => {
                e.stopPropagation()
                if (isCropEdit) { onCropEdit?.(null); return }
                if (el.groupId && isoGroupId !== el.groupId && onIsolate) {
                  onIsolate(el.groupId)
                  onSelectIds([el.id])
                  return
                }
                if (el.type === 'text') onEditText(el.id)
                else if (el.type === 'image' && el.mask) onMaskEdit(isMaskEdit ? null : el.id)
              }}
            >
              <div style={{ width: '100%', height: '100%', transform: flipTransform(el) }}>
                {el.type === 'image' && <ImgVisual el={el} pxPerMm={pxPerMm} editable />}
                {(el.type === 'rect' || el.type === 'ellipse') && <ShapeVisual el={el} pxPerMm={pxPerMm} />}
                {el.type === 'line' && <LineVisual el={el} pxPerMm={pxPerMm} />}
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
                        onSelect={(e) => onTextRange?.(el.id, e.currentTarget.selectionStart ?? 0, e.currentTarget.selectionEnd ?? 0)}
                        onBlur={(e) => {
                          // Moving focus into the editor chrome (control bar / dock /
                          // tool bar) must not end text editing: per-range tracking
                          // and other panel inputs are operated while editing, and
                          // ending the session here made range input fall back to
                          // whole-element application (v0.5.1 fix).
                          const rt = e.relatedTarget as HTMLElement | null
                          if (rt && rt.closest('.control-bar, .dock, .tool-bar, .master-strip')) return
                          onEditText(null)
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                      />
                    ) : (
                      <div className="text-body" style={textStyle(el, pxPerMm)}>
                        <RichText el={el} pxPerMm={pxPerMm} pagenumText={pagenumText} />
                      </div>
                    )
                  )}
              </div>
              {isSel && selIds.length === 1 && !isMaskEdit && !isCropEdit && (
                <>
                  <span className="handle rot" onPointerDown={(e) => startDrag(e, el, 'rotate')} />
                  <span className="handle se" onPointerDown={(e) => startDrag(e, el, 'resize')} />
                </>
              )}
              {isCropEdit && el.crop && (
                <>
                  <img
                    className="crop-ghost"
                    src={el.src}
                    alt=""
                    draggable={false}
                    style={{
                      width: mmToPx(el.w / el.crop.w, pxPerMm),
                      height: mmToPx(el.h / el.crop.h, pxPerMm),
                      left: -mmToPx((el.crop.x / el.crop.w) * el.w, pxPerMm),
                      top: -mmToPx((el.crop.y / el.crop.h) * el.h, pxPerMm),
                    }}
                  />
                  {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as CropDragMode[]).map((pos) => (
                    <span key={pos} className={`crop-handle ${pos}`} onPointerDown={(e) => startCropDrag(e, el, pos)} />
                  ))}
                </>
              )}
            </div>
          )
        })}
        {unitBox && (
          <div
            className="sel-box"
            style={{ left: mmToPx(unitBox.x, pxPerMm), top: mmToPx(unitBox.y, pxPerMm), width: mmToPx(unitBox.w, pxPerMm), height: mmToPx(unitBox.h, pxPerMm) }}
            onPointerDown={(e) => { if (unitEls.length) startDrag(e, unitEls[0], 'move', unitEls) }}
          >
            <span className="handle rot" onPointerDown={(e) => startDrag(e, unitEls[0], 'rotate', unitEls)} />
            <span className="handle se" onPointerDown={(e) => startDrag(e, unitEls[0], 'resize', unitEls)} />
          </div>
        )}
        {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        {dragGuides?.v.map((g) => (
          <div key={`gv${g}`} className="smart-guide v" style={{ left: mmToPx(g, pxPerMm) }}>
            {guideLabel(g, settings.widthMm) && <span className="guide-label v">{guideLabel(g, settings.widthMm)}</span>}
          </div>
        ))}
        {dragGuides?.h.map((g) => (
          <div key={`gh${g}`} className="smart-guide h" style={{ top: mmToPx(g, pxPerMm) }}>
            {guideLabel(g, settings.heightMm) && <span className="guide-label h">{guideLabel(g, settings.heightMm)}</span>}
          </div>
        ))}
        {dragGuides && dragGuides.v.length > 0 && dragGuides.h.length > 0 && (
          <span className="guide-label cross" style={{ left: mmToPx(dragGuides.v[0], pxPerMm), top: mmToPx(dragGuides.h[0], pxPerMm) }}>交差</span>
        )}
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

// ================= Multi-selection properties (control bar) =================
function MultiProps({ count, els, onChange, onLive, onAlign, onDistribute, onFlip, onGroup, onUngroup, onDuplicate, onDelete, grouped }: {
  count: number
  els: El[]
  onChange: (patch: Partial<El>) => void
  onLive: (patch: Partial<El>) => void
  onAlign: (k: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => void
  onDistribute: (axis: 'h' | 'v') => void
  onFlip: (axis: 'h' | 'v') => void
  onGroup: () => void
  onUngroup: () => void
  onDuplicate: () => void
  onDelete: () => void
  grouped: boolean
}) {
  return (
    <div className="ctx-props">
      <span className="ctx-type">{count}個のオブジェクト</span>
      <div className="ctx-group">
        <label className="ctx-field"><span>不透明度</span>
          <UnitInput kind="percent" unit="%" value={els[0]?.opacity ?? 100} min={0} max={100} step={5}
            onCommit={(v) => onChange({ opacity: v })} onLive={(v) => onLive({ opacity: v })} />
        </label>
        <button type="button" className="ctx-toggle wide" title="水平反転" onClick={() => onFlip('h')}>⇋</button>
        <button type="button" className="ctx-toggle wide" title="垂直反転" onClick={() => onFlip('v')}>⇵</button>
      </div>
      <div className="ctx-group">
        <button type="button" className="ctx-toggle wide" title="左揃え" onClick={() => onAlign('left')}>左</button>
        <button type="button" className="ctx-toggle wide" title="水平中央揃え" onClick={() => onAlign('hcenter')}>中</button>
        <button type="button" className="ctx-toggle wide" title="右揃え" onClick={() => onAlign('right')}>右</button>
        <button type="button" className="ctx-toggle wide" title="上揃え" onClick={() => onAlign('top')}>上</button>
        <button type="button" className="ctx-toggle wide" title="垂直中央揃え" onClick={() => onAlign('vcenter')}>央</button>
        <button type="button" className="ctx-toggle wide" title="下揃え" onClick={() => onAlign('bottom')}>下</button>
        <button type="button" className="ctx-toggle wide" title="水平方向に等間隔で分布" disabled={count < 3} onClick={() => onDistribute('h')}>分布↔</button>
        <button type="button" className="ctx-toggle wide" title="垂直方向に等間隔で分布" disabled={count < 3} onClick={() => onDistribute('v')}>分布↕</button>
      </div>
      <div className="ctx-group">
        {grouped
          ? <button type="button" className="ctx-toggle wide" onClick={onUngroup}>グループ解除</button>
          : <button type="button" className="ctx-toggle wide" onClick={onGroup}>グループ化</button>}
        <button type="button" className="ctx-toggle wide" onClick={onDuplicate}>複製</button>
        <button type="button" className="ctx-toggle wide danger" onClick={onDelete}>削除</button>
      </div>
    </div>
  )
}

// ================= Control bar properties (contextual, Illustrator-style) =================
function ControlProps({ el, onChange, onLive, onTracking, onTrackingLive, rangeActive }: {
  el: El
  onChange: (patch: Partial<El>) => void
  onLive: (patch: Partial<El>) => void
  onTracking: (v: number) => void
  onTrackingLive: (v: number) => void
  rangeActive: boolean
}) {
  const geo = (label: string, key: 'x' | 'y' | 'w' | 'h') => (
    <label className="ctx-field"><span>{label}</span>
      <UnitInput kind="mm" unit="mm" step={0.5} value={el[key]} onCommit={(v) => onChange({ [key]: v })} onLive={(v) => onLive({ [key]: v })} />
    </label>
  )
  const isText = el.type === 'text' || el.type === 'pagenum'
  const imgScale = el.type === 'image' ? imageScalePct(el) : 100
  return (
    <div className="ctx-props">
      <span className="ctx-type">{EL_TYPE_LABEL[el.type]}</span>
      <div className="ctx-group">
        {geo('X', 'x')}{geo('Y', 'y')}{geo('W', 'w')}{el.type !== 'line' && geo('H', 'h')}
        <label className="ctx-field"><span>回転</span>
          <UnitInput kind="deg" unit="°" step={1} value={el.rotation} onCommit={(v) => onChange({ rotation: v })} onLive={(v) => onLive({ rotation: v })} />
        </label>
        <label className="ctx-field"><span>不透明度</span>
          <UnitInput kind="percent" unit="%" step={5} min={0} max={100} value={el.opacity ?? 100} onCommit={(v) => onChange({ opacity: v })} onLive={(v) => onLive({ opacity: v })} />
        </label>
        <button type="button" className="ctx-toggle wide" title="水平反転" onClick={() => onChange({ flipH: !el.flipH })}>⇋</button>
        <button type="button" className="ctx-toggle wide" title="垂直反転" onClick={() => onChange({ flipV: !el.flipV })}>⇵</button>
      </div>
      {isText && (
        <div className="ctx-group">
          <label className="ctx-field grow"><span>フォント</span>
            <select value={el.fontFamily ?? 'sans'} onChange={(e) => onChange({ fontFamily: e.target.value })}>
              {FONT_OPTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label className="ctx-field"><span>サイズ</span>
            <UnitInput kind="pt" unit="pt" step={1} min={5} max={120} value={el.fontSizePt ?? 14} onCommit={(v) => onChange({ fontSizePt: v })} />
          </label>
          <label className="ctx-field"><span>ウェイト</span>
            <select value={effFontWeight(el)} onChange={(e) => { const w = Number(e.target.value); onChange({ fontWeight: w, bold: w >= 700 }) }}>
              {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
          </label>
          <button type="button" title="太字" className={effFontWeight(el) >= 700 ? 'ctx-toggle on' : 'ctx-toggle'} onClick={() => { const w = effFontWeight(el) >= 700 ? 400 : 700; onChange({ fontWeight: w, bold: w >= 700 }) }}>B</button>
          <button type="button" title="下線" className={el.underline ? 'ctx-toggle on' : 'ctx-toggle'} onClick={() => onChange({ underline: !el.underline })}><span style={{ textDecoration: 'underline' }}>U</span></button>
          <button type="button" title="打ち消し線" className={el.strikethrough ? 'ctx-toggle on' : 'ctx-toggle'} onClick={() => onChange({ strikethrough: !el.strikethrough })}><span style={{ textDecoration: 'line-through' }}>S</span></button>
          <label className="ctx-field color"><span>色</span>
            <input type="color" value={el.color ?? '#222222'} onChange={(e) => onChange({ color: e.target.value })} />
          </label>
          <label className="ctx-field"><span>{rangeActive ? '文字間（選択範囲）' : '文字間'}</span>
            <UnitInput kind="mm" unit="" step={10} min={-100} max={1000} value={el.tracking ?? 0} title="1/1000 em単位" onCommit={onTracking} onLive={onTrackingLive} />
          </label>
          <label className="ctx-field"><span>行間</span>
            <input type="number" min={0.8} max={3} step={0.05} value={el.lineHeight ?? DEFAULT_LINE_HEIGHT} onChange={(e) => onLive({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })} onBlur={(e) => onChange({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })} />
          </label>
          <span className="ctx-field">
            <button type="button" className={el.align === undefined || el.align === 'left' ? 'ctx-toggle on' : 'ctx-toggle'} title="左揃え" onClick={() => onChange({ align: 'left' })}>左</button>
            <button type="button" className={el.align === 'center' ? 'ctx-toggle on' : 'ctx-toggle'} title="中央揃え" onClick={() => onChange({ align: 'center' })}>中</button>
            <button type="button" className={el.align === 'right' ? 'ctx-toggle on' : 'ctx-toggle'} title="右揃え" onClick={() => onChange({ align: 'right' })}>右</button>
            <button type="button" className={el.align === 'justify' ? 'ctx-toggle on' : 'ctx-toggle'} title="均等配置" onClick={() => onChange({ align: 'justify' })}>均</button>
          </span>
          {el.type === 'text' && (
            <button type="button" className={el.writingMode === 'vertical' ? 'ctx-toggle on' : 'ctx-toggle'} title="縦書き（英数字も1文字ずつ縦配置）" onClick={() => onChange({ writingMode: el.writingMode === 'vertical' ? undefined : 'vertical' })}>縦</button>
          )}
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
          <label className="ctx-field"><span>拡大率</span>
            <UnitInput kind="percent" unit="%" step={5} min={5} max={800} value={imgScale} title="配置サイズに対する拡大縮小率（W/H連動）"
              onCommit={(v) => {
                const bw = el.baseW && el.baseW > 0 ? el.baseW : el.w
                const bh = el.baseH && el.baseH > 0 ? el.baseH : el.h
                onChange({ baseW: bw, baseH: bh, w: Math.max(1, Math.round(bw * v) / 100 * 100) / 100, h: Math.max(1, Math.round(bh * v) / 100 * 100) / 100 })
              }} />
          </label>
        </div>
      )}
      {(el.type === 'rect' || el.type === 'ellipse' || el.type === 'line') && (
        <div className="ctx-group">
          <FillStroke el={el} onChange={onChange} compact />
          <label className="ctx-field"><span>線幅</span>
            <UnitInput kind="pt" unit="pt" step={0.5} min={0} max={72} value={el.type === 'line' ? lineWidthPt(el) : el.strokeWidthPt ?? 0} onCommit={(v) => onChange({ strokeWidthPt: v })} />
          </label>
          <label className="ctx-field check-inline"><input type="checkbox" checked={!!el.dashed} onChange={(e) => onChange({ dashed: e.target.checked })} />破線</label>
        </div>
      )}
    </div>
  )
}

// ================= Element panel =================
function ElPanel({ el, onChange, onLive, onLayer, onDuplicate, onDelete, onAlign, onDistribute, onFlip, onGroup, onUngroup, grouped, onTracking, onTrackingLive, rangeActive, maskEditing = false, onToggleMaskEdit, cropEditing = false, onToggleCropEdit, onReplaceImage }: {
  el: El
  onChange: (patch: Partial<El>) => void
  onLive: (patch: Partial<El>) => void
  onLayer: (dir: 1 | -1) => void
  onDuplicate: () => void
  onDelete: () => void
  onAlign: (k: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => void
  onDistribute: (axis: 'h' | 'v') => void
  onFlip: (axis: 'h' | 'v') => void
  onGroup: () => void
  onUngroup: () => void
  grouped: boolean
  onTracking: (v: number) => void
  onTrackingLive: (v: number) => void
  rangeActive: boolean
  maskEditing?: boolean
  onToggleMaskEdit?: () => void
  cropEditing?: boolean
  onToggleCropEdit?: () => void
  onReplaceImage?: () => void
}) {
  const geo = (label: string, key: 'x' | 'y' | 'w' | 'h') => (
    <label className="field small"><span>{label}</span>
      <UnitInput kind="mm" unit="mm" step={0.5} value={el[key]} onCommit={(v) => onChange({ [key]: v })} onLive={(v) => onLive({ [key]: v })} />
    </label>
  )
  const imgNum = (label: string, key: 'imgX' | 'imgY', step = 1) => (
    <label className="field small"><span>{label}</span>
      <input type="number" step={step} value={el[key] ?? 0} onChange={(e) => onLive({ [key]: Number(e.target.value) || 0 })} onBlur={(e) => onChange({ [key]: Number(e.target.value) || 0 })} />
    </label>
  )
  const shadow = el.shadow
  const dpiW = el.type === 'image' ? effectiveDpi(el.natW, el.w) : null
  const dpiH = el.type === 'image' ? effectiveDpi(el.natH, el.h) : null
  const imgScale = el.type === 'image' ? imageScalePct(el) : 100
  const setShadow = (patch: Partial<NonNullable<El['shadow']>>) => {
    onChange({ shadow: { dx: 1, dy: 1, blur: 1.5, opacity: 35, ...(shadow ?? {}), ...patch } })
  }
  return (
    <div className="el-panel">
      <h3>{el.type === 'image' ? '画像' : el.type === 'text' ? 'テキスト' : el.type === 'pagenum' ? 'ページ番号' : el.type === 'rect' ? '矩形' : el.type === 'ellipse' ? '円' : '線'}{grouped ? '（グループ）' : ''}</h3>
      <div className="grid2">
        {geo('X mm', 'x')}{geo('Y mm', 'y')}
        {geo('幅 mm', 'w')}{el.type !== 'line' && geo('高さ mm', 'h')}
      </div>
      <div className="grid2">
        <label className="field small"><span>回転 °</span>
          <UnitInput kind="deg" unit="°" step={1} value={el.rotation} onCommit={(v) => onChange({ rotation: v })} onLive={(v) => onLive({ rotation: v })} />
        </label>
        <label className="field small"><span>不透明度 %</span>
          <UnitInput kind="percent" unit="%" step={5} min={0} max={100} value={el.opacity ?? 100} onCommit={(v) => onChange({ opacity: v })} onLive={(v) => onLive({ opacity: v })} />
        </label>
      </div>
      <div className="btn-row">
        <button onClick={() => onFlip('h')}>水平反転</button>
        <button onClick={() => onFlip('v')}>垂直反転</button>
        {grouped
          ? <button onClick={onUngroup}>グループ解除</button>
          : <button onClick={onGroup} title="複数選択時に有効">グループ化</button>}
      </div>
      <label className="field small check"><span>ドロップシャドウ</span>
        <input type="checkbox" checked={!!shadow} onChange={(e) => onChange({ shadow: e.target.checked ? { dx: 1, dy: 1, blur: 1.5, opacity: 35 } : undefined })} />
      </label>
      {shadow && (
        <div className="grid2">
          <label className="field small"><span>影 X mm</span>
            <UnitInput kind="mm" unit="mm" step={0.5} value={shadow.dx} onCommit={(v) => setShadow({ dx: v })} />
          </label>
          <label className="field small"><span>影 Y mm</span>
            <UnitInput kind="mm" unit="mm" step={0.5} value={shadow.dy} onCommit={(v) => setShadow({ dy: v })} />
          </label>
          <label className="field small"><span>ぼかし mm</span>
            <UnitInput kind="mm" unit="mm" step={0.5} min={0} value={shadow.blur} onCommit={(v) => setShadow({ blur: v })} />
          </label>
          <label className="field small"><span>影の濃さ %</span>
            <UnitInput kind="percent" unit="%" step={5} min={0} max={100} value={shadow.opacity} onCommit={(v) => setShadow({ opacity: v })} />
          </label>
        </div>
      )}
      {(el.type === 'text' || el.type === 'pagenum') && (
        <>
          {el.type === 'text' && (
            <label className="field"><span>内容</span>
              <textarea rows={3} value={el.text ?? ''} onChange={(e) => onLive({ text: e.target.value })} onBlur={(e) => onChange({ text: e.target.value })} />
            </label>
          )}
          <div className="grid2">
            <label className="field small"><span>サイズ pt</span>
              <UnitInput kind="pt" unit="pt" step={1} min={5} max={120} value={el.fontSizePt ?? 14} onCommit={(v) => onChange({ fontSizePt: v })} />
            </label>
            <label className="field small"><span>ウェイト</span>
              <select value={effFontWeight(el)} onChange={(e) => { const w = Number(e.target.value); onChange({ fontWeight: w, bold: w >= 700 }) }}>
                {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </label>
          </div>
          <div className="grid2">
            <label className="field small"><span>フォント</span>
              <select value={el.fontFamily ?? 'sans'} onChange={(e) => onChange({ fontFamily: e.target.value })}>
                {FONT_OPTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </label>
            <label className="field small"><span>文字色（塗り）</span>
              <input type="color" value={el.color ?? '#222222'} onChange={(e) => onChange({ color: e.target.value })} />
            </label>
          </div>
          <div className="grid2">
            <label className="field small"><span>{rangeActive ? '文字間隔（選択範囲）' : '文字間隔 (1/1000em)'}</span>
              <UnitInput kind="mm" unit="" step={10} min={-100} max={1000} value={el.tracking ?? 0} onCommit={onTracking} onLive={onTrackingLive} />
            </label>
            <label className="field small"><span>行間（倍率）</span>
              <input type="number" min={0.8} max={3} step={0.05} value={el.lineHeight ?? DEFAULT_LINE_HEIGHT}
                onChange={(e) => onLive({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })}
                onBlur={(e) => onChange({ lineHeight: Number(e.target.value) || DEFAULT_LINE_HEIGHT })} />
            </label>
          </div>
          <div className="grid2">
            <label className="field small"><span>ベースラインシフト pt</span>
              <UnitInput kind="pt" unit="pt" step={1} value={el.baselineShiftPt ?? 0} onCommit={(v) => onChange({ baselineShiftPt: v })} onLive={(v) => onLive({ baselineShiftPt: v })} />
            </label>
            <label className="field small"><span>文字のアウトライン pt</span>
              <UnitInput kind="pt" unit="pt" step={0.25} min={0} max={10} value={el.textStrokePt ?? 0} onCommit={(v) => onChange({ textStrokePt: v })} />
            </label>
          </div>
          <div className="grid2">
            <label className="field small"><span>水平比率 %</span>
              <UnitInput kind="percent" unit="%" step={5} min={10} max={400} value={el.hScale ?? 100} onCommit={(v) => onChange({ hScale: v })} onLive={(v) => onLive({ hScale: v })} />
            </label>
            <label className="field small"><span>垂直比率 %</span>
              <UnitInput kind="percent" unit="%" step={5} min={10} max={400} value={el.vScale ?? 100} onCommit={(v) => onChange({ vScale: v })} onLive={(v) => onLive({ vScale: v })} />
            </label>
          </div>
          <label className="field small"><span>アウトライン色</span>
            <input type="color" value={el.textStrokeColor ?? el.color ?? '#222222'} onChange={(e) => onChange({ textStrokeColor: e.target.value })} />
          </label>
          <div className="btn-row">
            <button className={el.underline ? 'toggle on' : ''} onClick={() => onChange({ underline: !el.underline })}>下線</button>
            <button className={el.strikethrough ? 'toggle on' : ''} onClick={() => onChange({ strikethrough: !el.strikethrough })}>打ち消し線</button>
            <button className={el.baselineMode === 'super' ? 'toggle on' : ''} onClick={() => onChange({ baselineMode: el.baselineMode === 'super' ? undefined : 'super' })}>上付き</button>
            <button className={el.baselineMode === 'sub' ? 'toggle on' : ''} onClick={() => onChange({ baselineMode: el.baselineMode === 'sub' ? undefined : 'sub' })}>下付き</button>
          </div>
          <div className="btn-row">
            <button className={(el.align ?? 'left') === 'left' ? 'toggle on' : ''} onClick={() => onChange({ align: 'left' })}>左揃え</button>
            <button className={el.align === 'center' ? 'toggle on' : ''} onClick={() => onChange({ align: 'center' })}>中央揃え</button>
            <button className={el.align === 'right' ? 'toggle on' : ''} onClick={() => onChange({ align: 'right' })}>右揃え</button>
            <button className={el.align === 'justify' ? 'toggle on' : ''} onClick={() => onChange({ align: 'justify' })}>均等配置</button>
          </div>
          <div className="grid2">
            <label className="field small"><span>左インデント mm</span>
              <UnitInput kind="mm" unit="mm" step={1} min={0} value={el.indentLeftMm ?? 0} onCommit={(v) => onChange({ indentLeftMm: v })} onLive={(v) => onLive({ indentLeftMm: v })} />
            </label>
            <label className="field small"><span>右インデント mm</span>
              <UnitInput kind="mm" unit="mm" step={1} min={0} value={el.indentRightMm ?? 0} onCommit={(v) => onChange({ indentRightMm: v })} onLive={(v) => onLive({ indentRightMm: v })} />
            </label>
            <label className="field small"><span>段落前のアキ pt</span>
              <UnitInput kind="pt" unit="pt" step={1} min={0} value={el.spaceBeforePt ?? 0} onCommit={(v) => onChange({ spaceBeforePt: v })} onLive={(v) => onLive({ spaceBeforePt: v })} />
            </label>
            <label className="field small"><span>段落後のアキ pt</span>
              <UnitInput kind="pt" unit="pt" step={1} min={0} value={el.spaceAfterPt ?? 0} onCommit={(v) => onChange({ spaceAfterPt: v })} onLive={(v) => onLive({ spaceAfterPt: v })} />
            </label>
          </div>
          <div className="btn-row">
            <button className={el.writingMode === 'vertical' ? 'toggle on' : ''} onClick={() => onChange({ writingMode: el.writingMode === 'vertical' ? undefined : 'vertical' })}>縦書き</button>
          </div>
          {el.writingMode === 'vertical'
            ? <p className="muted">縦書きでは英数字も1文字ずつ縦に配置します（縦中横方式）。段組は横書きでのみ有効です。</p>
            : (
              <div className="grid2">
                <label className="field small"><span>段組</span>
                  <select value={el.columns ?? 1} onChange={(e) => onChange({ columns: Number(e.target.value) })}>
                    <option value={1}>なし（1段）</option>
                    <option value={2}>2段</option>
                    <option value={3}>3段</option>
                  </select>
                </label>
                {(el.columns ?? 1) > 1 && (
                  <label className="field small"><span>段間隔 mm</span>
                    <UnitInput kind="mm" unit="mm" step={1} min={0} max={30} value={el.columnGapMm ?? 4} onCommit={(v) => onChange({ columnGapMm: v })} onLive={(v) => onLive({ columnGapMm: v })} />
                  </label>
                )}
              </div>
            )}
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
          {el.warp && <p className="muted">変形テキストでは、範囲ごとの文字間は使えず全体の文字間のみ有効です。</p>}
        </>
      )}
      {el.type === 'image' && (
        <>
          <div className="btn-row">
            <button onClick={onReplaceImage}>{el.src ? '画像を差し替え' : '画像を設定'}</button>
            {el.src && (
              <button className={cropEditing ? 'toggle on' : ''} onClick={onToggleCropEdit}>
                {cropEditing ? 'トリミングを終了' : 'トリミング'}
              </button>
            )}
            {el.crop && <button onClick={() => onChange({ crop: undefined })}>トリミング解除</button>}
          </div>
          {el.crop && <p className="muted">トリミング中は「写真の位置・拡大」は無効です（切り抜き範囲が優先されます）。元の画像はそのまま保持され、いつでも再調整できます。</p>}
          {!el.src && <p className="muted">画像が未設定です。「画像を設定」から写真を選ぶか、このページへ画像ファイルをドロップしてください。</p>}
          <dl className="img-meta">
            <div><dt>ファイル名</dt><dd>{el.fileName ?? '（不明）'}</dd></div>
            <div><dt>元のサイズ</dt><dd>{el.natW && el.natH ? `${el.natW}×${el.natH}px` : '（不明）'}</dd></div>
            <div><dt>実効解像度</dt><dd>{dpiW !== null && dpiH !== null ? `約 ${dpiW}×${dpiH} dpi` : '（不明）'}</dd></div>
          </dl>
          <label className="field small"><span>拡大縮小率 %（W/H連動）</span>
            <UnitInput kind="percent" unit="%" step={5} min={5} max={800} value={imgScale}
              onCommit={(v) => {
                const bw = el.baseW && el.baseW > 0 ? el.baseW : el.w
                const bh = el.baseH && el.baseH > 0 ? el.baseH : el.h
                onChange({ baseW: bw, baseH: bh, w: Math.max(1, Math.round(bw * v) / 100), h: Math.max(1, Math.round(bh * v) / 100) })
              }} />
          </label>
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
          {!el.crop && (
            <>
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
            </>
          )}
          {el.mask && (
            <div className="btn-row">
              <button className={maskEditing ? 'toggle on' : ''} onClick={onToggleMaskEdit}>
                {maskEditing ? 'マスク内調整を終了' : 'マスク内をドラッグ調整'}
              </button>
            </div>
          )}
        </>
      )}
      {(el.type === 'rect' || el.type === 'ellipse' || el.type === 'line') && (
        <>
          <label className="field"><span>塗り／線</span>
            <FillStroke el={el} onChange={onChange} />
          </label>
          <div className="grid2">
            <label className="field small"><span>線幅 pt</span>
              <UnitInput kind="pt" unit="pt" step={0.5} min={0} max={72} value={el.type === 'line' ? lineWidthPt(el) : el.strokeWidthPt ?? 0} onCommit={(v) => onChange({ strokeWidthPt: v })} />
            </label>
            <label className="field small check"><span>破線</span>
              <input type="checkbox" checked={!!el.dashed} onChange={(e) => onChange({ dashed: e.target.checked })} />
            </label>
          </div>
          {el.type !== 'line' && (
            <label className="field"><span>線の色</span>
              <input type="color" value={el.stroke ?? '#222222'} onChange={(e) => onChange({ stroke: e.target.value, strokeWidthPt: el.strokeWidthPt && el.strokeWidthPt > 0 ? el.strokeWidthPt : 1 })} />
            </label>
          )}
          {el.type === 'line' && (
            <label className="field"><span>色</span>
              <input type="color" value={el.stroke ?? '#222222'} onChange={(e) => onChange({ stroke: e.target.value })} />
            </label>
          )}
        </>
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
          <button onClick={() => onDistribute('h')}>等間隔に分布（横）</button>
          <button onClick={() => onDistribute('v')}>等間隔に分布（縦）</button>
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
function Thumb({ elements, settings, width = 54, pagenumText }: { elements: El[]; settings: Settings; width?: number; pagenumText?: string }) {
  const scale = width / settings.widthMm
  return (
    <div className="thumb-page" style={{ width, height: settings.heightMm * scale }}>
      {elements.map((el) => (
        <MiniEl key={el.id} el={el} scale={scale} pagenumText={pagenumText} />
      ))}
    </div>
  )
}

// ================= All-pages overview =================
function OverviewPreview({ project, mode, onModeChange, current, onJump, onClose }: {
  project: Project
  mode: 'single' | 'spread'
  onModeChange: (m: 'single' | 'spread') => void
  current: number
  onJump: (page: number) => void
  onClose: () => void
}) {
  const s = project.settings
  const masters = project.masters ?? []
  const n = project.pages.length
  const groups: number[][] = mode === 'single' ? project.pages.map((_, i) => [i]) : viewerSpreads(n)
  const pageWidth = mode === 'single' ? 150 : 138
  return (
    <div className="overlay" onClick={onClose}>
      <div className="overview-box" onClick={(e) => e.stopPropagation()}>
        <div className="overview-head">
          <h3>全体プレビュー（{n}ページ）</h3>
          <div className="head-group">
            <button className={mode === 'single' ? 'toggle on' : 'toggle'} onClick={() => onModeChange('single')}>単ページ</button>
            <button className={mode === 'spread' ? 'toggle on' : 'toggle'} onClick={() => onModeChange('spread')}>見開き</button>
          </div>
          <button className="toggle" onClick={onClose}>閉じる</button>
        </div>
        <div className={mode === 'single' ? 'overview-grid single' : 'overview-grid spread'}>
          {groups.map((g) => (
            <div key={g.join('-')} className="overview-item">
              <div className="overview-pages">
                {g.map((pi) => (
                  <div
                    key={pi}
                    className={pi === current ? 'overview-page current' : 'overview-page'}
                    title={`${pageLabel(pi, n)}へ移動`}
                    onClick={() => onJump(pi)}
                  >
                    <Thumb elements={resolvePageElements(project.pages[pi], masters, pi, n)} settings={s} width={pageWidth} pagenumText={pageNumText(pi, n) ?? ''} />
                    <span className="overview-label">{pageLabel(pi, n)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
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

// ================= PDF export (Phase 4) =================
const PDF_KINDS: { id: PdfKind; label: string; desc: string }[] = [
  { id: 'view', label: '閲覧用PDF', desc: '仕上がりサイズで全ページ（表紙〜裏表紙）を1つのPDFにします' },
  { id: 'press', label: '入稿用PDF', desc: '塗り足し3mm＋日本式トンボ付き。無線綴じは表紙が一体シートになります' },
  { id: 'home', label: '自宅用PDF', desc: '中綴じは面付け、無線綴じは単ページ順。印刷方法の注意書きページ付き' },
]

function PdfDialog({ project, onClose, onPrintPreview }: { project: Project; onClose: () => void; onPrintPreview: () => void }) {
  const s = project.settings
  const [kind, setKind] = useState<PdfKind>('view')
  const [cmyk, setCmyk] = useState(false)
  const [paperPref, setPaperPref] = useState('')
  const [busy, setBusy] = useState(false)
  const [doneName, setDoneName] = useState('')
  const [notes, setNotes] = useState<string[]>([])
  const [error, setError] = useState('')
  const checks = useMemo(() => {
    const masters = project.masters ?? []
    const resolved = project.pages.map((pg, i) => resolvePageElements(pg, masters, i, project.pages.length))
    return printChecks(project, resolved)
  }, [project])
  const n = project.pages.length
  const run = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    setDoneName('')
    setNotes([])
    try {
      const { exportPdf } = await import('./lib/pdfExport')
      const res = await exportPdf(project, kind, { cmyk: kind === 'press' && cmyk, paperPref: paperPref || undefined })
      setDoneName(res.fileName)
      setNotes(res.notes)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDFの書き出しに失敗しました')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="pdf-box" onClick={(e) => e.stopPropagation()}>
        <div className="overview-head">
          <h3>PDF書き出し</h3>
          <button className="toggle" onClick={onClose}>閉じる</button>
        </div>
        <div className="pdf-kinds">
          {PDF_KINDS.map((k) => (
            <button key={k.id} className={kind === k.id ? 'pdf-kind on' : 'pdf-kind'} onClick={() => setKind(k.id)}>
              <span className="pdf-kind-label">{k.label}</span>
              <span className="pdf-kind-desc">{k.desc}</span>
            </button>
          ))}
        </div>
        {kind === 'press' && (
          <label className="pdf-check">
            <input type="checkbox" checked={cmyk} onChange={(e) => setCmyk(e.target.checked)} />
            簡易CMYK変換で出力する
            <span className="pdf-note">写真は近似変換のため色再現は保証されません。文字・図形はCMYK値で出力します（標準はRGB）</span>
          </label>
        )}
        {kind === 'home' && s.binding === 'saddle' && (
          <label className="pdf-paper">
            用紙
            <select value={paperPref} onChange={(e) => setPaperPref(e.target.value)}>
              <option value="">自動（収まる最小の用紙）</option>
              <option value="A4">A4 横</option>
              <option value="A3">A3 横</option>
            </select>
          </label>
        )}
        <div className="pdf-checks">
          <h4>印刷チェック</h4>
          {checks.length === 0
            ? <p className="muted">問題は見つかりませんでした</p>
            : (
              <ul className="check-list">
                {checks.map((c, i) => (
                  <li key={i} className={`check-item ${c.kind}`}>
                    {c.pageIndex !== null ? `${pageLabel(c.pageIndex, n)}：` : ''}{c.message}
                  </li>
                ))}
              </ul>
            )}
          <p className="muted">警告があっても書き出しはできます</p>
        </div>
        {error && <p className="pdf-error">{error}</p>}
        {doneName && (
          <div className="pdf-done">
            <p>ダウンロードしました：{doneName}</p>
            {notes.map((t, i) => <p key={i} className="muted">※ {t}</p>)}
          </div>
        )}
        <div className="pdf-actions">
          <button className="toggle" onClick={onPrintPreview}>印刷プレビュー</button>
          <button className="primary" onClick={() => { void run() }} disabled={busy}>{busy ? '書き出し中…' : '書き出す'}</button>
        </div>
      </div>
    </div>
  )
}

// ================= Print preview (press sheets with trim marks) =================
function PrintPreview({ project, onClose }: { project: Project; onClose: () => void }) {
  const s = project.settings
  const masters = project.masters ?? []
  const n = project.pages.length
  const sheets = pressSheets(project)
  const resolved = project.pages.map((pg, i) => resolvePageElements(pg, masters, i, n))
  return (
    <div className="overlay" onClick={onClose}>
      <div className="overview-box" onClick={(e) => e.stopPropagation()}>
        <div className="overview-head">
          <h3>印刷プレビュー（入稿用・トンボ付き）</h3>
          <button className="toggle" onClick={onClose}>閉じる</button>
        </div>
        <p className="muted">赤枠＝塗り足し範囲（仕上がり＋3mm）、青破線＝仕上がり位置。トンボは日本式（二重線・センタートンボ・色玉）です</p>
        {sheets.map((sheet, si) => {
          const marks = trimMarks(sheet.wMm, sheet.hMm)
          const m = marks.marginMm
          const scale = Math.min(880 / (sheet.wMm + m * 2), 620 / (sheet.hMm + m * 2))
          return (
            <div key={si} className="print-sheet-wrap">
              <div className="print-sheet-label">{sheet.label}（{(sheet.wMm + m * 2).toFixed(1)}×{(sheet.hMm + m * 2).toFixed(1)}mm）</div>
              <div className="print-sheet" style={{ width: (sheet.wMm + m * 2) * scale, height: (sheet.hMm + m * 2) * scale }}>
                <div className="print-bleed" style={{ left: (m - BLEED_MM) * scale, top: (m - BLEED_MM) * scale, width: (sheet.wMm + BLEED_MM * 2) * scale, height: (sheet.hMm + BLEED_MM * 2) * scale }} />
                <div className="print-trim" style={{ left: m * scale, top: m * scale, width: sheet.wMm * scale, height: sheet.hMm * scale }} />
                {sheet.placements.map((seg, gi) => (
                  <div
                    key={gi}
                    className={seg.pageIndex === null ? 'print-seg spine' : 'print-seg'}
                    style={{ left: (m + seg.xMm) * scale, top: m * scale, width: seg.wMm * scale, height: sheet.hMm * scale }}
                  >
                    {seg.pageIndex === null
                      ? <span className="print-spine-label">背表紙</span>
                      : <Thumb elements={resolved[seg.pageIndex]} settings={s} width={seg.wMm * scale} pagenumText={pageNumText(seg.pageIndex, n) ?? ''} />}
                  </div>
                ))}
                <svg className="print-marks" viewBox={`0 0 ${sheet.wMm + m * 2} ${sheet.hMm + m * 2}`} width={(sheet.wMm + m * 2) * scale} height={(sheet.hMm + m * 2) * scale}>
                  {marks.patches.map((p, i) => (
                    <rect key={i} x={m + p.x} y={m + p.y} width={p.w} height={p.h} fill={p.color} />
                  ))}
                  {marks.segments.map((ln, i) => (
                    <line key={i} x1={m + ln.x1} y1={m + ln.y1} x2={m + ln.x2} y2={m + ln.y2} stroke="#333" strokeWidth={0.25} />
                  ))}
                  {marks.circles.map((c, i) => (
                    <circle key={i} cx={m + c.x} cy={m + c.y} r={c.r} fill="none" stroke="#333" strokeWidth={0.25} />
                  ))}
                </svg>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
