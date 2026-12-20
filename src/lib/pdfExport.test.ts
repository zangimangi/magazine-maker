import { describe, expect, it } from 'vitest'
import { isSfntBytes } from './pdfExport'

const buf = (...bytes: number[]) => new Uint8Array(bytes).buffer

describe('isSfntBytes', () => {
  it('accepts TrueType / CFF / collection sfnt magic', () => {
    expect(isSfntBytes(buf(0x00, 0x01, 0x00, 0x00, 0x00))).toBe(true)
    expect(isSfntBytes(buf(0x4f, 0x54, 0x54, 0x4f, 0x00))).toBe(true) // OTTO
    expect(isSfntBytes(buf(0x74, 0x74, 0x63, 0x66, 0x00))).toBe(true) // ttcf
    expect(isSfntBytes(buf(0x74, 0x72, 0x75, 0x65, 0x00))).toBe(true) // true
  })
  it('rejects HTML error pages and short payloads', () => {
    const html = new TextEncoder().encode('<!DOCTYPE html><html>404</html>')
    expect(isSfntBytes(html.buffer as ArrayBuffer)).toBe(false)
    expect(isSfntBytes(buf(0x00, 0x01))).toBe(false)
    expect(isSfntBytes(new ArrayBuffer(0))).toBe(false)
  })
})
