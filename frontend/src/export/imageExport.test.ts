import { describe, expect, it } from 'vitest'
import { crc32, encodeTiff, rasterSize, setJpegDpi, setPngDpi } from './imageExport'

/** A minimal PNG: signature + IHDR + IEND (enough to test chunk handling). */
function tinyPng(): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdrData = [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]
  const chunk = (type: string, data: number[]) => {
    const t = [...type].map((c) => c.charCodeAt(0))
    const body = new Uint8Array([...t, ...data])
    const crc = crc32(body)
    return [0, 0, 0, data.length, ...t, ...data, crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]
  }
  return new Uint8Array([...sig, ...chunk('IHDR', ihdrData), ...chunk('IEND', [])])
}

describe('publication-quality image export', () => {
  it('computes CRC-32 like zlib', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('writes the resolution into PNG (pHYs after IHDR, valid CRC, replacing an old one)', () => {
    const out = setPngDpi(setPngDpi(tinyPng(), 150), 300)
    const v = new DataView(out.buffer)
    expect(String.fromCharCode(...out.subarray(37, 41))).toBe('pHYs')
    expect(v.getUint32(41)).toBe(11811) // 300 dpi in pixels per metre
    expect(out[49]).toBe(1)
    expect(v.getUint32(50)).toBe(crc32(out.subarray(37, 50)))
    expect(out.length).toBe(tinyPng().length + 21) // exactly one pHYs
  })

  it('writes the resolution into JPEG (JFIF density in dpi)', () => {
    const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])
    const out = setJpegDpi(jfif, 600)
    expect(out[13]).toBe(1)
    expect((out[14] << 8) | out[15]).toBe(600)
    expect((out[16] << 8) | out[17]).toBe(600)
    const bare = setJpegDpi(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 300)
    expect(String.fromCharCode(...bare.subarray(6, 10))).toBe('JFIF')
  })

  it('encodes a baseline TIFF with size, RGB samples and resolution', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255])
    const tif = encodeTiff(rgba, 2, 1, 300, false)
    const v = new DataView(tif.buffer)
    expect(String.fromCharCode(tif[0], tif[1])).toBe('II')
    expect(v.getUint16(2, true)).toBe(42)
    const ifd = v.getUint32(4, true)
    const tags = new Map<number, number>()
    for (let i = 0; i < v.getUint16(ifd, true); i++) {
      const at = ifd + 2 + i * 12
      tags.set(v.getUint16(at, true), v.getUint16(at + 2, true) === 3 ? v.getUint16(at + 8, true) : v.getUint32(at + 8, true))
    }
    expect(tags.get(256)).toBe(2)
    expect(tags.get(257)).toBe(1)
    expect(tags.get(277)).toBe(3)
    expect(v.getUint32(tags.get(282)!, true)).toBe(300)
    const data = tags.get(273)!
    expect([...tif.subarray(data, data + 6)]).toEqual([255, 0, 0, 0, 255, 0])
  })

  it('scales the screen size (96 dpi) to the chosen resolution', () => {
    expect(rasterSize(800, 600, 300)).toEqual({ width: 2500, height: 1875, scale: 300 / 96 })
  })
})
