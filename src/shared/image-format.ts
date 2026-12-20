import type { Asset } from './types'

type Shape = Pick<Asset, 'width' | 'height' | 'mime'>

export class InputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new InputError('Choose a valid, static PNG, JPEG or WebP image.')
}

// Inspect the file's actual container, not the name or browser-provided media type.
// Run before browser decoding and again on the processed bytes before storage.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let k = 0; k < 8; k++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0)
  return i
})

function verifyChunk(bytes: Uint8Array, start: number, end: number, expected: number) {
  let crc = -1
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  check(~crc >>> 0 === expected)
}

function png(bytes: Uint8Array, view: DataView): Shape {
  check(bytes.length >= 45 && view.getUint32(4) === 0x0d0a1a0a)
  check(view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) // IHDR
  verifyChunk(bytes, 12, 29, view.getUint32(29))
  check(bytes[26] === 0 && bytes[27] === 0 && bytes[28] <= 1)
  check([1, 2, 4, 8, 16].includes(bytes[24]) && [0, 2, 3, 4, 6].includes(bytes[25]))
  let data = false
  for (let p = 33; p + 12 <= bytes.length;) {
    const length = view.getUint32(p),
      type = view.getUint32(p + 4)
    const end = p + length + 8
    check(end + 4 <= bytes.length && type !== 0x6163544c) // acTL marks animated PNG
    verifyChunk(bytes, p + 4, end, view.getUint32(end))
    check(type !== 0x49484452)
    if (type === 0x49444154 && length) data = true // IDAT
    if (type === 0x49454e44) {
      // IEND
      check(data && !length && end + 4 === bytes.length)
      return { width: view.getUint32(16), height: view.getUint32(20), mime: 'image/png' }
    }
    p = end + 4
  }
  throw new InputError('Truncated PNG file.')
}

// A stuffed byte (FF 00) and restart markers belong to the scan. Stop
// immediately before the next segment so the outer parser reads its marker.
function jpegScanEnd(bytes: Uint8Array, start: number) {
  let p = start
  while (p < bytes.length) {
    if (bytes[p] !== 255) {
      p++
      continue
    }
    const marker = bytes[p + 1]
    if (marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) break
    p += 2
  }
  check(p > start)
  return p
}

function jpeg(bytes: Uint8Array, view: DataView): Shape {
  let p = 2,
    width = 0,
    height = 0,
    scan = false
  while (p + 1 < bytes.length) {
    check(bytes[p++] === 255)
    while (bytes[p] === 255) p++
    const marker = bytes[p++]
    if (marker === 0xd9) {
      check(scan && p === bytes.length)
      return { width, height, mime: 'image/jpeg' }
    }
    check(marker !== 0xd8 && p + 2 <= bytes.length)
    const len = view.getUint16(p)
    check(len >= 2 && p + len <= bytes.length)
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      check(!width && len >= 11)
      width = view.getUint16(p + 5)
      height = view.getUint16(p + 3)
    }
    p += len
    if (marker === 0xda) {
      check(width && len >= 8)
      scan = true
      p = jpegScanEnd(bytes, p)
    }
  }
  throw new InputError('Truncated JPEG file.')
}

function webp(bytes: Uint8Array, view: DataView): Shape {
  check(
    bytes.length >= 26 && view.getUint32(4, true) + 8 === bytes.length && view.getUint32(8) === 0x57454250,
  )
  let p = 12,
    width = 0,
    height = 0
  while (p + 8 <= bytes.length) {
    const type = view.getUint32(p),
      length = view.getUint32(p + 4, true)
    p += 8
    check(p + length <= bytes.length && type !== 0x414e494d && type !== 0x414e4d46)
    if (type === 0x56503858) {
      // VP8X
      check(p === 20 && length === 10 && !(bytes[p] & 2))
    } else if (type === 0x5650384c) {
      // VP8L
      check(!width && length > 5 && bytes[p] === 0x2f)
      const packed = view.getUint32(p + 1, true)
      width = 1 + (packed & 0x3fff)
      height = 1 + ((packed >>> 14) & 0x3fff)
    } else if (type === 0x56503820) {
      // VP8
      check(!width && length > 10 && (view.getUint32(p + 2) & 0xffffff) === 0x9d012a)
      width = view.getUint16(p + 6, true) & 0x3fff
      height = view.getUint16(p + 8, true) & 0x3fff
    }
    p += length + (length & 1)
  }
  check(p === bytes.length && width)
  if (view.getUint32(12) === 0x56503858) {
    check((view.getUint32(24, true) & 0xffffff) + 1 === width)
    check((view.getUint32(27, true) & 0xffffff) + 1 === height)
  }
  return { width, height, mime: 'image/webp' }
}

export function inspectImage(bytes: Uint8Array): Shape {
  check(bytes.length >= 12)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let shape
  if (view.getUint32(0) === 0x89504e47) shape = png(bytes, view)
  else if (view.getUint16(0) === 0xffd8) shape = jpeg(bytes, view)
  else if (view.getUint32(0) === 0x52494646) shape = webp(bytes, view)
  check(shape?.width && shape.height)
  if (shape.width > 8192 || shape.height > 8192 || shape.width * shape.height > 32_000_000) {
    throw new InputError('Reduce the image to 8192 pixels per side and 32 megapixels or fewer.', 413)
  }
  return shape
}
