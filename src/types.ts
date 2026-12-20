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

/**
 * Non-destructive crop (v0.7.0): the visible region of the source image as
 * fractions (0..1) of the natural image size. The region is stretched to fill
 * the element frame. The original image data (`src`) is never modified, so
 * the crop can be re-edited at any time. Absent = no crop (cover-fit display
 * driven by imgX/imgY/imgScale). When present, crop takes precedence over
 * imgX/imgY/imgScale in every renderer.
 */
export interface CropSpec {
  x: number
  y: number
  w: number
  h: number
}

/** Drop shadow (v0.5.0). Offsets/blur in mm, opacity in percent. Absent = no shadow. */
export interface ShadowSpec {
  dx: number
  dy: number
  blur: number
  opacity: number
}

/**
 * Per-range tracking override (v0.5.0): characters in [start, end) of the
 * element's text use `tracking` (1/1000 em) instead of the element-wide
 * tracking. Ranges are non-overlapping and sorted.
 */
export interface TrackingSpan {
  start: number
  end: number
  tracking: number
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
  /** Opacity in percent, 0..100 (v0.5.0). Absent = 100. */
  opacity?: number
  /** Hidden from canvas and exports (v0.5.0). Absent = visible. */
  hidden?: boolean
  /** Locked by the user from the layers panel (v0.5.0). Distinct from the render-only `locked`. */
  userLocked?: boolean
  /** Group membership (v0.5.0): elements sharing a groupId move/transform as one unit. */
  groupId?: string
  /** Horizontal / vertical flip (v0.5.0). Absent = not flipped. */
  flipH?: boolean
  flipV?: boolean
  /** Stroke width in pt for rect/ellipse/line (v0.5.0). Absent/0 = no stroke (line defaults to 2pt). */
  strokeWidthPt?: number
  /** Dashed stroke (v0.5.0). Absent = solid. */
  dashed?: boolean
  /** No fill for rect/ellipse (v0.5.0). Absent = filled with `fill`. */
  noFill?: boolean
  /** Drop shadow (v0.5.0). Absent = none. */
  shadow?: ShadowSpec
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
  /** Per-range tracking spans (v0.5.0). Text only; warped text uses element-wide tracking only. */
  spans?: TrackingSpan[]
  /** Font weight, 100..900 (v0.5.0, §3.14). Absent = bold ? 700 : 400. */
  fontWeight?: number
  /** Baseline shift in pt (v0.5.0). Positive raises the text. Absent = 0. */
  baselineShiftPt?: number
  /** Horizontal / vertical character scale in percent (v0.5.0). Absent = 100. */
  hScale?: number
  vScale?: number
  /** Underline / strikethrough (v0.5.0). */
  underline?: boolean
  strikethrough?: boolean
  /** Superscript / subscript (v0.5.0). Absent = normal baseline. */
  baselineMode?: 'super' | 'sub'
  /** Character outline stroke width in pt, and its color (v0.5.0). Absent/0 = no stroke. */
  textStrokePt?: number
  textStrokeColor?: string
  /** Paragraph alignment (v0.5.0). Absent = 'left'. */
  align?: 'left' | 'center' | 'right' | 'justify'
  /** Paragraph indents in mm, and space before/after in pt (v0.5.0). Absent = 0. */
  indentLeftMm?: number
  indentRightMm?: number
  spaceBeforePt?: number
  spaceAfterPt?: number
  /** Non-destructive crop region (v0.7.0). Image only. See CropSpec. */
  crop?: CropSpec
  /** Vertical writing (v0.7.0): 'vertical' = vertical-rl, every character upright (縦中横方式). Text only. Warp takes precedence when both are set. */
  writingMode?: 'vertical'
  /** Column count for body text (v0.7.0): 2 or 3. Absent/1 = single column. Ignored for vertical writing and warped text. */
  columns?: number
  /** Gap between columns in mm (v0.7.0). Absent = 4mm. */
  columnGapMm?: number
  /** Image source file name and natural pixel size (v0.5.0, display-only metadata). */
  fileName?: string
  natW?: number
  natH?: number
  /** Placed size (mm) that counts as 100% scale for an image (v0.5.0). Absent = current size. */
  baseW?: number
  baseH?: number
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
