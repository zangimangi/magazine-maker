export type Binding = 'saddle' | 'perfect'
export type BindingSide = 'left' | 'right'
export type Orientation = 'portrait' | 'landscape'
export type ElType = 'image' | 'text' | 'rect' | 'ellipse' | 'line'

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
}

export interface Page {
  id: string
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
  createdAt: number
  updatedAt: number
}
