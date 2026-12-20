import { InputError, inspectImage } from '../shared/image-format'
import {
  makeDirectory,
  PROTECTED_MIME,
  readDirectory,
  RETAIN,
  setTileLength,
  tileLength,
  TILE_SIZE,
} from '../shared/protectedMap'

/** Validate every image once on upload, before persisting the immutable package. */
export function inspectProtectedMap(bytes: Uint8Array) {
  const { directory, width, height, columns, count, headerBytes } = readDirectory(bytes)
  let start = headerBytes
  for (let i = 0; i < count; i++) {
    const length = tileLength(directory, i)
    if (length <= RETAIN) throw new InputError('Missing map tile.')
    const tile = inspectImage(bytes.subarray(start, start + length))
    const x = (i % columns) * TILE_SIZE
    const y = Math.floor(i / columns) * TILE_SIZE
    if (
      (tile.mime !== 'image/webp' && tile.mime !== 'image/png') ||
      tile.width !== Math.min(TILE_SIZE, width - x) ||
      tile.height !== Math.min(TILE_SIZE, height - y)
    )
      throw new InputError('Invalid map tile format or dimensions.')
    start += length
  }
  return { width, height, mime: PROTECTED_MIME }
}

type StoredMap = { size: number; chunkSize: number; read: (part: number) => Uint8Array }

/** Read selected tiles of a legacy package, such as a GM library thumbnail.
 * The optional hexadecimal bitmap can only suppress authorized payloads. */
export function protectedMapResponse(
  source: Uint8Array | StoredMap,
  allowed: (column: number, row: number) => boolean,
  known?: string | null,
) {
  const store: StoredMap =
    source instanceof Uint8Array
      ? { size: source.length, chunkSize: source.length, read: () => source }
      : source
  function load(part: number) {
    const bytes = store.read(part)
    if (bytes.length !== Math.min(store.chunkSize, store.size - part * store.chunkSize))
      throw new InputError('Image incomplete.', 503)
    return bytes
  }
  // The directory always fits in the first 1 MiB SQLite row. Read later rows
  // on demand and in order, even when a tile straddles a row boundary.
  let part = 0,
    chunk = load(0)
  const packet = readDirectory(chunk, store.size)
  const { directory, count, headerBytes } = packet
  const { output, total } = selectTiles(packet, allowed, known)

  // Rebuild offsets and allocate an exact-size buffer. Even the compressed
  // lengths of unseen tiles are private and must not reach the player.
  const body = new Uint8Array(total)
  body.set(new Uint8Array(output.buffer))
  let start = headerBytes,
    offset = headerBytes
  for (let i = 0; i < count; i++) {
    const length = tileLength(directory, i)
    if (tileLength(output, i) > RETAIN) {
      for (let pos = start; pos < start + length;) {
        const index = Math.floor(pos / store.chunkSize)
        if (index !== part) {
          part = index
          chunk = load(part)
        }
        const within = pos % store.chunkSize
        const span = Math.min(chunk.length - within, start + length - pos)
        body.set(chunk.subarray(within, within + span), offset)
        offset += span
        pos += span
      }
    }
    start += length
  }
  return new Response(body, {
    headers: {
      'Content-Type': PROTECTED_MIME,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function selectTiles(
  packet: ReturnType<typeof readDirectory>,
  allowed: (column: number, row: number) => boolean,
  known?: string | null,
) {
  const { directory, width, height, columns, count, headerBytes } = packet
  const cache = known?.length === Math.ceil(count / 4) && /^[a-f0-9]+$/.test(known) ? known : ''
  const output = makeDirectory(width, height)
  let total = headerBytes
  for (let i = 0; i < count; i++) {
    const size = tileLength(directory, i)
    if (size <= RETAIN) throw new InputError('Incomplete stored map.', 503)
    if (!allowed(i % columns, Math.floor(i / columns))) continue
    if (cache && Number.parseInt(cache[i >> 2], 16) & (1 << (i % 4))) {
      setTileLength(output, i, RETAIN)
    } else {
      setTileLength(output, i, size)
      total += size
    }
  }

  return { output, total }
}
