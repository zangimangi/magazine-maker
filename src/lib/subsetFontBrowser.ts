import wasmUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url'

/**
 * Browser-side font subsetting with the harfbuzz wasm build (the same
 * engine the `subset-font` package wraps, but that package is Node-only:
 * it reads the wasm through fs). This module loads the wasm as a Vite
 * asset and runs the identical hb_subset call sequence subset-font uses
 * with default options (all layout features kept, no extra flags).
 * Input and output are sfnt (TTF); calls are serialized because the wasm
 * instance shares one memory.
 */

interface HbExports {
  memory: WebAssembly.Memory
  malloc: (n: number) => number
  free: (p: number) => void
  _initialize: () => void
  hb_blob_create: (data: number, length: number, mode: number, userData: number, destroy: number) => number
  hb_blob_destroy: (blob: number) => void
  hb_blob_get_data: (blob: number, length: number) => number
  hb_blob_get_length: (blob: number) => number
  hb_face_create: (blob: number, index: number) => number
  hb_face_destroy: (face: number) => void
  hb_face_reference_blob: (face: number) => number
  hb_subset_input_create_or_fail: () => number
  hb_subset_input_destroy: (input: number) => void
  hb_subset_input_set: (input: number, setType: number) => number
  hb_subset_input_unicode_set: (input: number) => number
  hb_subset_or_fail: (face: number, input: number) => number
  hb_set_clear: (set: number) => void
  hb_set_invert: (set: number) => void
  hb_set_add: (set: number, value: number) => void
}

const HB_MEMORY_MODE_WRITABLE = 2
const HB_SUBSET_SETS_LAYOUT_FEATURE_TAG = 6

let hbPromise: Promise<HbExports> | null = null

function loadHb(): Promise<HbExports> {
  if (!hbPromise) {
    hbPromise = (async () => {
      const res = await fetch(wasmUrl)
      if (!res.ok) throw new Error('フォント処理モジュールの読み込みに失敗しました')
      const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {})
      const exports = instance.exports as unknown as HbExports
      exports._initialize()
      return exports
    })()
  }
  return hbPromise
}

async function subsetOnce(fontBytes: Uint8Array, text: string): Promise<Uint8Array> {
  const hb = await loadHb()
  const heap = () => new Uint8Array(hb.memory.buffer)
  const input = hb.hb_subset_input_create_or_fail()
  if (input === 0) throw new Error('フォントのサブセット化に失敗しました')
  const fontBuffer = hb.malloc(fontBytes.byteLength)
  try {
    heap().set(fontBytes, fontBuffer)
    const blob = hb.hb_blob_create(fontBuffer, fontBytes.byteLength, HB_MEMORY_MODE_WRITABLE, 0, 0)
    const face = hb.hb_face_create(blob, 0)
    hb.hb_blob_destroy(blob)
    try {
      // Keep all layout features (equivalent of --layout-features=*).
      const layoutFeatures = hb.hb_subset_input_set(input, HB_SUBSET_SETS_LAYOUT_FEATURE_TAG)
      hb.hb_set_clear(layoutFeatures)
      hb.hb_set_invert(layoutFeatures)
      const unicodes = hb.hb_subset_input_unicode_set(input)
      for (const ch of text) hb.hb_set_add(unicodes, ch.codePointAt(0)!)
      const subset = hb.hb_subset_or_fail(face, input)
      if (subset === 0) throw new Error('フォントのサブセット化に失敗しました')
      try {
        const result = hb.hb_face_reference_blob(subset)
        try {
          const offset = hb.hb_blob_get_data(result, 0)
          const length = hb.hb_blob_get_length(result)
          if (length === 0) throw new Error('フォントのサブセット化に失敗しました')
          return heap().slice(offset, offset + length)
        } finally {
          hb.hb_blob_destroy(result)
        }
      } finally {
        hb.hb_face_destroy(subset)
      }
    } finally {
      hb.hb_face_destroy(face)
    }
  } finally {
    hb.hb_subset_input_destroy(input)
    hb.free(fontBuffer)
  }
}

let queue: Promise<unknown> = Promise.resolve()

export function subsetFontSfnt(fontBytes: Uint8Array, text: string): Promise<Uint8Array> {
  const run = queue.then(() => subsetOnce(fontBytes, text))
  queue = run.catch(() => undefined)
  return run
}
