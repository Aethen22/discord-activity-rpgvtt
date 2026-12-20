import { InputError } from './image-format'

// Legacy WSM1 backgrounds use independently encoded tiles. Load the whole
// active package once. New imports store one raster in the same asset store.
export const TILE_SIZE = 48
export const MAX_PROTECTED_SIDE = 4096
export const MAX_PROTECTED_PIXELS = 12_000_000
export const MAX_PROTECTED_BYTES = 20 * 1024 * 1024
export const PROTECTED_MIME = 'application/x-waystone-map'
const MAGIC = 0x57534d31 // WSM1

// Big-endian magic, width and height followed by one uint16 per tile in
// row-major order. Payloads follow the directory in the same order. Only
// responses can use the special lengths 0 (erase) and 1 (already present).
export const HIDDEN = 0
export const RETAIN = 1
const HEADER_BYTES = 8
const MAX_TILE_BYTES = 24 * 1024

export function isProtectedMap(bytes: Uint8Array) {
  return bytes.length >= 4 && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) === MAGIC
}

export function mapLayout(width: number, height: number) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_PROTECTED_SIDE ||
    height > MAX_PROTECTED_SIDE ||
    width * height > MAX_PROTECTED_PIXELS
  )
    throw new InputError(
      'Maps with lighting, vision or fog must fit within 4096 pixels per side and 12 megapixels.',
      413,
    )
  const columns = Math.ceil(width / TILE_SIZE)
  const rows = Math.ceil(height / TILE_SIZE)
  const count = columns * rows
  return { width, height, columns, rows, count, headerBytes: HEADER_BYTES + count * 2 }
}

export function makeDirectory(width: number, height: number) {
  const directory = new DataView(new ArrayBuffer(mapLayout(width, height).headerBytes))
  directory.setUint32(0, MAGIC)
  directory.setUint16(4, width)
  directory.setUint16(6, height)
  return directory
}

export function setTileLength(directory: DataView, index: number, length: number) {
  if (!Number.isInteger(length) || length < 0 || length > MAX_TILE_BYTES)
    throw new InputError('Invalid tile size.')
  directory.setUint16(HEADER_BYTES + index * 2, length)
}

export function tileLength(directory: DataView, index: number) {
  return directory.getUint16(HEADER_BYTES + index * 2)
}

// Stored maps only need their first chunk here. Uploads and downloads always
// supply the entire packet and are checked against its actual byte count.
export function readDirectory(bytes: Uint8Array, totalBytes = bytes.length) {
  if (totalBytes > MAX_PROTECTED_BYTES) throw new InputError('Protected maps are limited to 20 MiB.', 413)
  if (bytes.length < HEADER_BYTES || !isProtectedMap(bytes)) throw new InputError('Invalid protected map.')
  const directory = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const layout = mapLayout(directory.getUint16(4), directory.getUint16(6))
  if (layout.headerBytes > bytes.length) throw new InputError('Incomplete map directory.')
  let end = layout.headerBytes
  for (let i = 0; i < layout.count; i++) {
    const length = tileLength(directory, i)
    if (length > MAX_TILE_BYTES) throw new InputError('Invalid tile size.')
    if (length > RETAIN) end += length
  }
  if (end !== totalBytes) throw new InputError('Invalid map payload length.')
  return { ...layout, directory }
}
