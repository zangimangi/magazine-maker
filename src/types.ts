export type Binding = 'saddle' | 'perfect'
export type BindingSide = 'left' | 'right'
export type Orientation = 'portrait' | 'landscape'
export type ElType = 'image' | 'text' | 'rect' | 'ellipse' | 'line' | 'pagenum'

export type WarpKind = 'arch-up' | 'arch-down' | 'wave' | 'circle'
export type MaskShape = 'circle' | 'ellipse' | 'rounded' | 'star'

/** Illustrator-style text warp. strength is 0..100. Absent = no warp (pre-v0.3 rendering). */
export interface WarpSpec {
  kind: WarpKind
  strength: number
}

/** Photo mask (clip shape). radiusMm applies to 'rounded'. Absent = no mask. */
export interface MaskSpec {
  shape: MaskShape
  radiusMm?: number
}

export interface El {
  id: string
  type: ElType
  x: number // mm, page top-left origin
  y: number // mm
  w: number // mm
  h: number // mm
  rotation: number // deg
  src?: string // image data URL
  text?: string
  fontSizePt?: number
  bold?: boolean
  color?: string
  fill?: string
  stroke?: string
  /** Text warp (v0.3.0). Only used by text elements. */
  warp?: WarpSpec
  /** Font id from FONT_OPTIONS (v0.3.0). Absent = default sans. Text/pagenum only. */
  fontFamily?: string
  /** Letter tracking in 1/1000 em (Adobe-style, v0.3.0). Absent = 0. */
  tracking?: number
  /** Line height multiplier (v0.3.0). Absent = 1.4. */
  lineHeight?: number
  /** Photo mask (v0.3.0). Only used by image elements. */
  mask?: MaskSpec
  /** Image offset/scale inside its frame or mask, in mm / ratio (v0.3.0). Defaults 0 / 0 / 1. */
  imgX?: number
  imgY?: number
  imgScale?: number
  /** Render-time only: element comes from an applied master page and is locked. Never persisted. */
  locked?: boolean
}

export interface Page {
  id: string
  elements: El[]
  /** Applied master (parent) page id, or null/undefined for none. */
  masterId?: string | null
}

/** Master (parent) page: its elements are shown, locked, on every page that applies it. */
export interface MasterPage {
  id: string
  name: string
  elements: El[]
}

export interface Settings {
  widthMm: number
  heightMm: number
  orientation: Orientation
  bindingSide: BindingSide
  binding: Binding
  paperId: string // paper thickness preset id
  marginMm: number
}

export interface Project {
  id: string
  name: string
  settings: Settings
  pages: Page[]
  /** Master pages. Optional so projects saved by v0.1.0/v0.2.0 (without this field) still load. */
  masters?: MasterPage[]
  /** User guide lines pulled from the rulers, in mm from the page origin (v0.3.0). Optional for older saves. */
  guidesV?: number[]
  guidesH?: number[]
  createdAt: number
  updatedAt: number
}
