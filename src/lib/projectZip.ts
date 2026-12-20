import JSZip from 'jszip'
import type { Project } from '../types'
import { extractProjectImages, imageMimeForPath, restoreProjectImages } from './logic'

/**
 * Project file sharing (v0.7.0, §3.1/§6): one project as a ZIP containing
 * project.json (image sources replaced by relative paths) plus the image
 * files under images/. Lighter to handle than the internal format, where
 * every image is a base64 data URL inside the JSON.
 */

function dataUrlToBase64(src: string): string {
  const comma = src.indexOf(',')
  return comma >= 0 ? src.slice(comma + 1) : src
}

function base64ToDataUrl(base64: string, path: string): string {
  return `data:${imageMimeForPath(path)};base64,${base64}`
}

/** Download file name for a project ZIP, derived from the project name. */
export function projectZipFileName(projectName: string): string {
  const base = projectName.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_') || 'magazine'
  return `${base}.zip`
}

/** Serialize a project to a ZIP blob (project.json + images/*). */
export async function buildProjectZip(project: Project): Promise<Blob> {
  const { project: extracted, images } = extractProjectImages(project)
  const zip = new JSZip()
  zip.file('project.json', JSON.stringify(extracted, null, 2))
  for (const img of images) {
    zip.file(img.path, dataUrlToBase64(img.dataUrl), { base64: true })
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
}

/**
 * Parse a project ZIP back into a project (image paths restored to data
 * URLs). Ids are NOT reassigned here — the caller does that before saving,
 * so the import can never overwrite an existing project.
 */
export async function parseProjectZip(data: Blob | ArrayBuffer): Promise<Project> {
  const zip = await JSZip.loadAsync(data)
  const jsonFile = zip.file('project.json')
  if (!jsonFile) throw new Error('project.json が見つかりません')
  const parsed = JSON.parse(await jsonFile.async('string')) as Project
  if (!parsed || typeof parsed !== 'object' || !parsed.settings || !Array.isArray(parsed.pages)) {
    throw new Error('プロジェクトファイルの形式が正しくありません')
  }
  const dataUrlByPath = new Map<string, string>()
  const paths: string[] = []
  zip.forEach((path) => { if (path.startsWith('images/')) paths.push(path) })
  for (const path of paths) {
    const f = zip.file(path)
    if (f) dataUrlByPath.set(path, base64ToDataUrl(await f.async('base64'), path))
  }
  return restoreProjectImages(parsed, dataUrlByPath)
}
