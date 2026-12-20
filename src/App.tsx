import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Binding, BindingSide, El, Orientation, Page, Project, Settings } from './types'
import {
  BLEED_MM,
  PAPER_PRESETS,
  SIZE_PRESETS,
  addUnit,
  applyOrientation,
  clampCustomSize,
  mmToPx,
  pageRule,
  paperById,
  ptToMm,
  roundToValid,
  spineWidthMm,
  spreadIndices,
  validatePageCount,
} from './lib/logic'
import { deleteProject, listProjects, saveProject } from './lib/db'

const VERSION = 'v0.1.0'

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
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    await saveProject(project)
    await onChanged()
    onOpen(project.id)
  }

  const duplicate = async (p: Project) => {
    const copy = clone(p)
    copy.id = uid()
    copy.name = p.name + ' のコピー'
    copy.createdAt = Date.now()
    copy.updatedAt = Date.now()
    copy.pages.forEach((pg) => { pg.id = uid(); pg.elements.forEach((e) => (e.id = uid())) })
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

// ================= Editor =================
interface Sel { page: number; id: string }

function Editor({ initial, onClose }: { initial: Project; onClose: () => void }) {
  const [project, setProject] = useState<Project>(() => clone(initial))
  const [pageIdx, setPageIdx] = useState(0)
  const [spread, setSpread] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [sel, setSel] = useState<Sel | null>(null)
  const [showBleed, setShowBleed] = useState(true)
  const [showMargin, setShowMargin] = useState(true)
  const [showGutter, setShowGutter] = useState(true)
  const [showCover, setShowCover] = useState(false)
  const [editingText, setEditingText] = useState<string | null>(null)
  const undoRef = useRef<string[]>([])
  const redoRef = useRef<string[]>([])
  const [, force] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const s = project.settings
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
    setProject(JSON.parse(prev) as Project)
    setSel(null)
    force((n) => n + 1)
  }, [project])

  const redo = useCallback(() => {
    const next = redoRef.current.pop()
    if (!next) return
    undoRef.current.push(JSON.stringify(project))
    setProject(JSON.parse(next) as Project)
    setSel(null)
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

  const selectedEl = sel ? project.pages[sel.page]?.elements.find((e) => e.id === sel.id) ?? null : null

  const deleteSelected = useCallback(() => {
    if (!sel) return
    snapshot()
    const next = clone(project)
    next.pages[sel.page].elements = next.pages[sel.page].elements.filter((e) => e.id !== sel.id)
    setProject(next)
    setSel(null)
  }, [sel, project, snapshot])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel && editingText === null) {
        const tag = (e.target as HTMLElement).tagName
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); deleteSelected() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sel, editingText, undo, redo, deleteSelected])

  const addEl = (el: El, page = pageIdx) => {
    snapshot()
    const next = clone(project)
    next.pages[page].elements.push(el)
    setProject(next)
    setSel({ page, id: el.id })
  }

  const addText = () => addEl({ id: uid(), type: 'text', x: 20, y: 20, w: 80, h: 15, rotation: 0, text: 'テキスト', fontSizePt: 14, bold: false, color: '#222222' })
  const addRect = () => addEl({ id: uid(), type: 'rect', x: 20, y: 20, w: 60, h: 40, rotation: 0, fill: '#dbe7ff' })
  const addEllipse = () => addEl({ id: uid(), type: 'ellipse', x: 20, y: 20, w: 50, h: 50, rotation: 0, fill: '#dbe7ff' })
  const addLine = () => addEl({ id: uid(), type: 'line', x: 20, y: 30, w: 70, h: 0, rotation: 0, stroke: '#222222' })

  const onImageFile = (f: File) => {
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
        addEl({ id: uid(), type: 'image', x: (s.widthMm - w) / 2, y: (s.heightMm - h) / 2, w: round2(w), h: round2(h), rotation: 0, src })
      }
      img.src = src
    }
    reader.readAsDataURL(f)
  }

  const moveLayer = (dir: 1 | -1) => {
    if (!sel) return
    const next = clone(project)
    const arr = next.pages[sel.page].elements
    const i = arr.findIndex((e) => e.id === sel.id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= arr.length) return
    snapshot()
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    setProject(next)
  }

  const duplicateSelected = () => {
    if (!sel || !selectedEl) return
    const copy = clone(selectedEl)
    copy.id = uid()
    copy.x += 5; copy.y += 5
    addEl(copy, sel.page)
  }

  const align = (kind: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => {
    if (!sel || !selectedEl) return
    const el = selectedEl
    const patch: Partial<El> = {}
    if (kind === 'left') patch.x = 0
    if (kind === 'hcenter') patch.x = round2((s.widthMm - el.w) / 2)
    if (kind === 'right') patch.x = round2(s.widthMm - el.w)
    if (kind === 'top') patch.y = 0
    if (kind === 'vcenter') patch.y = round2((s.heightMm - el.h) / 2)
    if (kind === 'bottom') patch.y = round2(s.heightMm - el.h)
    snapshot()
    updateEl(sel.page, sel.id, patch)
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

  const visible = spread ? spreadIndices(pageIdx, project.pages.length) : [pageIdx]
  const displayPages = s.bindingSide === 'right' && visible.length === 2 ? [...visible].reverse() : visible

  return (
    <div className="editor">
      <header className="ed-head">
        <button className="icon-btn" title="戻る" onClick={onClose}><Icon d={I.back} /></button>
        <input className="title-input" value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} />
        <div className="head-group">
          <button className={spread ? 'toggle on' : 'toggle'} onClick={() => setSpread(true)}>見開き</button>
          <button className={!spread ? 'toggle on' : 'toggle'} onClick={() => setSpread(false)}>単ページ</button>
        </div>
        <div className="head-group">
          <button className="icon-btn" onClick={() => setZoom((z) => Math.max(0.3, +(z - 0.1).toFixed(2)))}>−</button>
          <button className="icon-btn" onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))}>＋</button>
        </div>
        <div className="head-group guides">
          <label><input type="checkbox" checked={showBleed} onChange={(e) => setShowBleed(e.target.checked)} />塗り足し</label>
          <label><input type="checkbox" checked={showMargin} onChange={(e) => setShowMargin(e.target.checked)} />マージン</label>
          <label><input type="checkbox" checked={showGutter} onChange={(e) => setShowGutter(e.target.checked)} />ノド</label>
        </div>
        <button className="toggle" onClick={() => setShowCover(true)}>表紙プレビュー</button>
        <span className="version">{VERSION}</span>
      </header>

      <div className="ed-body">
        <nav className="tools">
          <button title="画像を追加" onClick={() => fileRef.current?.click()}><Icon d={I.image} /></button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImageFile(f); e.target.value = '' }} />
          <button title="テキストを追加" onClick={addText}><Icon d={I.text} /></button>
          <button title="矩形を追加" onClick={addRect}><Icon d={I.rect} /></button>
          <button title="円を追加" onClick={addEllipse}><Icon d={I.ellipse} /></button>
          <button title="線を追加" onClick={addLine}><Icon d={I.line} /></button>
          <div className="tools-sep" />
          <button title="元に戻す" onClick={undo} disabled={undoRef.current.length === 0}><Icon d={I.undo} /></button>
          <button title="やり直し" onClick={redo} disabled={redoRef.current.length === 0}><Icon d={I.redo} /></button>
        </nav>

        <div className="canvas-wrap" onPointerDown={(e) => { if (e.target === e.currentTarget) setSel(null) }}>
          <div className="spread-row">
            {displayPages.map((pi) => (
              <PageCanvas
                key={project.pages[pi].id}
                page={project.pages[pi]}
                pageIdx={pi}
                settings={s}
                pxPerMm={pxPerMm}
                sel={sel}
                showBleed={showBleed}
                showMargin={showMargin}
                editingText={editingText}
                onSelect={(id) => { setPageIdx(pi); setSel(id ? { page: pi, id } : null) }}
                onBeginChange={snapshot}
                onUpdate={(id, patch) => updateEl(pi, id, patch)}
                onEditText={setEditingText}
              />
            ))}
            {spread && visible.length === 2 && showGutter && <div className="gutter-line" />}
          </div>
        </div>

        <aside className="panel">
          {selectedEl && sel ? (
            <ElPanel
              el={selectedEl}
              onChange={(patch) => { snapshot(); updateEl(sel.page, sel.id, patch) }}
              onLive={(patch) => updateEl(sel.page, sel.id, patch)}
              onLayer={moveLayer}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
              onAlign={align}
            />
          ) : (
            <div className="proj-panel">
              <h3>プロジェクト</h3>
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
        </aside>
      </div>

      <footer className="page-strip">
        {warnings.length > 0 && <div className="warnings">{warnings.map((w) => <span key={w}>{w}</span>)}</div>}
        <div className="thumbs">
          {project.pages.map((pg, i) => (
            <div key={pg.id} className={i === pageIdx ? 'thumb active' : 'thumb'} onClick={() => { setPageIdx(i); setSel(null) }}>
              <Thumb page={pg} settings={s} />
              <span className="thumb-num">{i + 1}</span>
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

      {showCover && <CoverPreview project={project} spine={spine} onClose={() => setShowCover(false)} />}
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
}

function PageCanvas({ page, pageIdx, settings, pxPerMm, sel, showBleed, showMargin, editingText, onSelect, onBeginChange, onUpdate, onEditText }: {
  page: Page
  pageIdx: number
  settings: Settings
  pxPerMm: number
  sel: Sel | null
  showBleed: boolean
  showMargin: boolean
  editingText: string | null
  onSelect: (id: string | null) => void
  onBeginChange: () => void
  onUpdate: (id: string, patch: Partial<El>) => void
  onEditText: (id: string | null) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const W = mmToPx(settings.widthMm, pxPerMm)
  const H = mmToPx(settings.heightMm, pxPerMm)

  const startDrag = (e: React.PointerEvent, el: El, mode: DragState['mode']) => {
    e.stopPropagation()
    onSelect(el.id)
    onBeginChange()
    const rect = ref.current!.getBoundingClientRect()
    drag.current = {
      id: el.id, mode, startX: e.clientX, startY: e.clientY, orig: clone(el),
      centerX: rect.left + mmToPx(el.x + el.w / 2, pxPerMm),
      centerY: rect.top + mmToPx(el.y + el.h / 2, pxPerMm),
    }
    const move = (ev: PointerEvent) => {
      const d = drag.current
      if (!d) return
      const dxMm = (ev.clientX - d.startX) / pxPerMm
      const dyMm = (ev.clientY - d.startY) / pxPerMm
      if (d.mode === 'move') {
        onUpdate(d.id, { x: round2(d.orig.x + dxMm), y: round2(d.orig.y + dyMm) })
      } else if (d.mode === 'resize') {
        const rad = (d.orig.rotation * Math.PI) / 180
        const lx = dxMm * Math.cos(rad) + dyMm * Math.sin(rad)
        const ly = -dxMm * Math.sin(rad) + dyMm * Math.cos(rad)
        onUpdate(d.id, {
          w: Math.max(1, round2(d.orig.w + lx)),
          h: d.orig.type === 'line' ? 0 : Math.max(1, round2(d.orig.h + ly)),
        })
      } else {
        const ang = (Math.atan2(ev.clientY - d.centerY, ev.clientX - d.centerX) * 180) / Math.PI + 90
        onUpdate(d.id, { rotation: Math.round(ang) })
      }
    }
    const up = () => {
      drag.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const bleed = mmToPx(BLEED_MM, pxPerMm)
  const margin = mmToPx(settings.marginMm, pxPerMm)

  return (
    <div className="page-shell" style={{ width: W + bleed * 2, height: H + bleed * 2 }}>
      {showBleed && <div className="bleed-box" />}
      <div
        ref={ref}
        className="page"
        style={{ width: W, height: H, left: bleed, top: bleed }}
        onPointerDown={(e) => { if (e.target === e.currentTarget) onSelect(null) }}
      >
        {showMargin && settings.marginMm > 0 && <div className="margin-box" style={{ inset: margin }} />}
        {page.elements.map((el) => {
          const isSel = sel?.page === pageIdx && sel?.id === el.id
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
              className={isSel ? 'el selected' : 'el'}
              style={style}
              onPointerDown={(e) => startDrag(e, el, 'move')}
              onDoubleClick={(e) => { e.stopPropagation(); if (el.type === 'text') onEditText(el.id) }}
            >
              {el.type === 'image' && el.src && <img src={el.src} alt="" draggable={false} />}
              {el.type === 'rect' && <div className="shape" style={{ background: el.fill ?? '#ccc' }} />}
              {el.type === 'ellipse' && <div className="shape ellipse" style={{ background: el.fill ?? '#ccc' }} />}
              {el.type === 'line' && <div className="line-body" style={{ background: el.stroke ?? '#222' }} />}
              {el.type === 'text' && (
                editingText === el.id ? (
                  <textarea
                    className="text-edit"
                    autoFocus
                    value={el.text ?? ''}
                    style={{ fontSize: mmToPx(ptToMm(el.fontSizePt ?? 14), pxPerMm), fontWeight: el.bold ? 700 : 400, color: el.color }}
                    onChange={(e) => onUpdate(el.id, { text: e.target.value })}
                    onBlur={() => onEditText(null)}
                    onPointerDown={(e) => e.stopPropagation()}
                  />
                ) : (
                  <div className="text-body" style={{ fontSize: mmToPx(ptToMm(el.fontSizePt ?? 14), pxPerMm), fontWeight: el.bold ? 700 : 400, color: el.color }}>
                    {el.text}
                  </div>
                )
              )}
              {isSel && (
                <>
                  <span className="handle rot" onPointerDown={(e) => startDrag(e, el, 'rotate')} />
                  <span className="handle se" onPointerDown={(e) => startDrag(e, el, 'resize')} />
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ================= Element panel =================
function ElPanel({ el, onChange, onLive, onLayer, onDuplicate, onDelete, onAlign }: {
  el: El
  onChange: (patch: Partial<El>) => void
  onLive: (patch: Partial<El>) => void
  onLayer: (dir: 1 | -1) => void
  onDuplicate: () => void
  onDelete: () => void
  onAlign: (k: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => void
}) {
  const num = (label: string, key: 'x' | 'y' | 'w' | 'h' | 'rotation', step = 0.5) => (
    <label className="field small"><span>{label}</span>
      <input type="number" step={step} value={el[key]} onChange={(e) => onLive({ [key]: Number(e.target.value) || 0 })} onBlur={(e) => onChange({ [key]: Number(e.target.value) || 0 })} />
    </label>
  )
  return (
    <div className="el-panel">
      <h3>{el.type === 'image' ? '画像' : el.type === 'text' ? 'テキスト' : el.type === 'rect' ? '矩形' : el.type === 'ellipse' ? '円' : '線'}</h3>
      <div className="grid2">
        {num('X mm', 'x')}{num('Y mm', 'y')}
        {num('幅 mm', 'w')}{el.type !== 'line' && num('高さ mm', 'h')}
        {num('回転 °', 'rotation', 1)}
      </div>
      {el.type === 'text' && (
        <>
          <label className="field"><span>内容</span>
            <textarea rows={3} value={el.text ?? ''} onChange={(e) => onLive({ text: e.target.value })} onBlur={(e) => onChange({ text: e.target.value })} />
          </label>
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
function Thumb({ page, settings }: { page: Page; settings: Settings }) {
  const scale = 54 / settings.widthMm
  return (
    <div className="thumb-page" style={{ width: 54, height: settings.heightMm * scale }}>
      {page.elements.map((el) => (
        <div key={el.id} style={{
          position: 'absolute',
          left: el.x * scale, top: el.y * scale,
          width: Math.max(2, el.w * scale), height: el.type === 'line' ? 1 : Math.max(2, el.h * scale),
          transform: `rotate(${el.rotation}deg)`,
          background: el.type === 'image' ? '#bbb' : el.type === 'text' ? 'transparent' : el.type === 'line' ? (el.stroke ?? '#222') : (el.fill ?? '#ccc'),
          borderRadius: el.type === 'ellipse' ? '50%' : 0,
          overflow: 'hidden',
        }}>
          {el.type === 'image' && el.src && <img src={el.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
          {el.type === 'text' && <span style={{ fontSize: 3, color: el.color, lineHeight: 1.2, display: 'block' }}>{el.text}</span>}
        </div>
      ))}
    </div>
  )
}

// ================= Cover preview =================
function CoverPreview({ project, spine, onClose }: { project: Project; spine: number; onClose: () => void }) {
  const s = project.settings
  const totalW = s.widthMm * 2 + spine
  const scale = Math.min(640 / totalW, 380 / s.heightMm)
  const blocks = s.bindingSide === 'left'
    ? [{ label: '裏表紙', w: s.widthMm }, { label: '背表紙', w: spine }, { label: '表紙', w: s.widthMm }]
    : [{ label: '表紙', w: s.widthMm }, { label: '背表紙', w: spine }, { label: '裏表紙', w: s.widthMm }]
  const shown = s.binding === 'perfect' ? blocks : blocks.filter((b) => b.label !== '背表紙')
  return (
    <div className="overlay" onClick={onClose}>
      <div className="cover-box" onClick={(e) => e.stopPropagation()}>
        <div className="cover-row" style={{ height: s.heightMm * scale }}>
          {shown.map((b) => (
            <div key={b.label} className={b.label === '背表紙' ? 'cover-block spine' : 'cover-block'} style={{ width: Math.max(b.w * scale, b.label === '背表紙' ? 14 : 0) }}>
              {b.label === '背表紙'
                ? <span className="spine-text">{project.name}</span>
                : <span className="cover-label">{b.label === '表紙' ? `${project.name}` : b.label}</span>}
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
