import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import {
  HIDDEN,
  RETAIN,
  PROTECTED_MIME,
  TILE_SIZE,
  isProtectedMap,
  mapLayout,
  makeDirectory,
  readDirectory,
  setTileLength,
  tileLength,
} from '../src/shared/protectedMap'
import { inspectProtectedMap, protectedMapResponse } from '../src/server/protectedMap'
import { paintTiles } from '../src/client/protectedMap'

// Generate independent 8-bit grayscale PNG tiles with distinguishable bytes.
function png(width: number, height: number, value: number) {
  const chunk = (name: string, data: Buffer) => {
    const bytes = Buffer.alloc(data.length + 12)
    bytes.writeUInt32BE(data.length)
    bytes.write(name, 4)
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const dimensions = Buffer.alloc(13)
  dimensions.writeUInt32BE(width)
  dimensions.writeUInt32BE(height, 4)
  dimensions[8] = 8
  const pixels = Buffer.alloc((width + 1) * height, value)
  for (let i = 0; i < height; i++) pixels[i * (width + 1)] = 0
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', dimensions),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function pack(width: number, height: number, tiles: Buffer[]) {
  const directory = makeDirectory(width, height)
  tiles.forEach((tile, i) => setTileLength(directory, i, tile.length))
  return Buffer.concat([Buffer.from(directory.buffer), ...tiles])
}

const tiles = [png(TILE_SIZE, TILE_SIZE, 0), png(3, TILE_SIZE, 80), png(TILE_SIZE, 1, 160), png(3, 1, 240)]
const map = pack(TILE_SIZE + 3, TILE_SIZE + 1, tiles)

// Model the lifetime of each decoded image independently of the browser's GPU.
function tilePainter() {
  const drawn: number[][] = []
  const erased: number[][] = []
  const decoded: Uint8Array[] = []
  const stats = { active: 0, peak: 0 }
  const ctx = {
    canvas: { width: TILE_SIZE, height: TILE_SIZE },
    drawImage(_image: CanvasImageSource, ...args: number[]) {
      drawn.push(args)
    },
    clearRect(...args: number[]) {
      erased.push(args)
    },
  }
  async function decode(data: Blob): Promise<ImageBitmap> {
    stats.active++
    stats.peak = Math.max(stats.peak, stats.active)
    decoded.push(await data.bytes())
    return {
      width: TILE_SIZE,
      height: TILE_SIZE,
      close() {
        stats.active--
      },
    }
  }
  return { ctx, decode, drawn, erased, decoded, stats }
}

const strip = { width: 65 * TILE_SIZE, height: TILE_SIZE }
const stripBytes = new Uint8Array(
  pack(
    strip.width,
    strip.height,
    Array.from({ length: 65 }, () => tiles[0]),
  ),
)

test('legacy maps release every bitmap before opening the next batch of up to 32', async () => {
  const { ctx, decode, stats, drawn } = tilePainter()
  const known = new Uint8Array(17)
  await paintTiles(ctx, stripBytes, strip, known, new AbortController().signal, decode)
  assert.deepEqual(stats, { active: 0, peak: 32 })
  assert.equal(drawn.length, 65)
  assert.deepEqual(drawn.at(-1), [64 * TILE_SIZE, 0])
  assert.deepEqual([...known], [...Array(16).fill(15), 1])
})

test('aborting a legacy map releases pending bitmaps without painting or starting another batch', async () => {
  const { ctx, decode, stats, drawn, decoded } = tilePainter()
  const controller = new AbortController()
  const known = new Uint8Array(17)
  const pending = paintTiles(ctx, stripBytes, strip, known, controller.signal, decode)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(decoded.length, 32)
  assert.equal(stats.active, 0)
  assert.equal(drawn.length, 0)
  assert.equal(known.some(Boolean), false)
})

test('a legacy delta clears hidden tiles, retains cached tiles and decodes only the new payload', async () => {
  const { ctx, decode, drawn, erased, decoded } = tilePainter()
  const known = new Uint8Array([7])
  const delta = await protectedMapResponse(map, (_column, row) => row === 1, '7').arrayBuffer()
  const dimensions = { width: TILE_SIZE + 3, height: TILE_SIZE + 1 }
  const signal = new AbortController().signal
  await paintTiles(ctx, new Uint8Array(delta), dimensions, known, signal, decode)
  assert.deepEqual(erased, [
    [0, 0, TILE_SIZE, TILE_SIZE],
    [TILE_SIZE, 0, TILE_SIZE, TILE_SIZE],
  ])
  assert.deepEqual(drawn, [[TILE_SIZE, TILE_SIZE]])
  assert.deepEqual(decoded, [new Uint8Array(tiles[3])])
  assert.equal(known[0], 12)
  await assert.rejects(paintTiles(ctx, new Uint8Array(delta), strip, known, signal, decode), /map changed/)
})

test('a legacy library thumbnail scales its requested tile without clearing the canvas for hidden tiles', async () => {
  const { ctx, decode, drawn, erased } = tilePainter()
  const known = new Uint8Array([7])
  const delta = await protectedMapResponse(map, (_column, row) => row === 1, '7').arrayBuffer()
  const dimensions = { width: TILE_SIZE + 3, height: TILE_SIZE + 1, thumbnail: true }
  await paintTiles(ctx, new Uint8Array(delta), dimensions, known, new AbortController().signal, decode)
  assert.deepEqual(erased, [])
  assert.deepEqual(drawn, [[0, 0, TILE_SIZE, TILE_SIZE]])
  assert.equal(known[0], 12)
})

test('protected background validates rows and partial right and bottom tiles', () => {
  assert.equal(isProtectedMap(map), true)
  assert.equal(isProtectedMap(tiles[0]), false)
  assert.equal(isProtectedMap(new Uint8Array(0)), false)
  assert.deepEqual(inspectProtectedMap(map), {
    width: TILE_SIZE + 3,
    height: TILE_SIZE + 1,
    mime: PROTECTED_MIME,
  })
  assert.throws(
    () => inspectProtectedMap(pack(TILE_SIZE + 3, TILE_SIZE + 1, tiles.toReversed())),
    /dimensions/,
  )
  assert.throws(() => inspectProtectedMap(map.subarray(0, -1)), /payload/)
  assert.throws(() => inspectProtectedMap(map.subarray(0, 8)), /directory/)
  assert.throws(() => inspectProtectedMap(Buffer.concat([map, tiles[0]])), /payload/)
  const cached = makeDirectory(1, 1)
  setTileLength(cached, 0, RETAIN)
  assert.throws(() => inspectProtectedMap(new Uint8Array(cached.buffer)), /Missing/)
  assert.throws(() => inspectProtectedMap(pack(1, 1, [Buffer.alloc(0)])), /Missing/)
  assert.throws(() => inspectProtectedMap(pack(1, 1, [Buffer.from('pretending to be a tile')])))
  assert.throws(() => mapLayout(0, 1))
  assert.throws(() => mapLayout(4097, 1))
  assert.throws(() => mapLayout(4096, 4096))
  assert.throws(() => setTileLength(makeDirectory(1, 1), 0, 65536))
})

test('only authorized payloads reach a player and no tile lengths leak through the directory', async () => {
  const response = protectedMapResponse(map, (column, row) => column !== row)
  assert.equal(response.headers.get('Content-Type'), PROTECTED_MIME)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  const bytes = Buffer.from(await response.arrayBuffer())
  const { directory, headerBytes } = readDirectory(bytes)
  const lengths = tiles.map((_, i) => tileLength(directory, i))
  assert.deepEqual(lengths, [HIDDEN, tiles[1].length, tiles[2].length, HIDDEN])
  assert.deepEqual(bytes.subarray(headerBytes), Buffer.concat([tiles[1], tiles[2]]))
  const all = await protectedMapResponse(map, () => true).arrayBuffer()
  assert.deepEqual(Buffer.from(all), map)
})

test('known tiles save bandwidth but never override a revocation or reveal unauthorized pixels', async () => {
  const delta = Buffer.from(await protectedMapResponse(map, (_column, row) => row === 1, '7').arrayBuffer())
  const { directory, headerBytes } = readDirectory(delta)
  assert.deepEqual(
    tiles.map((_, i) => tileLength(directory, i)),
    [HIDDEN, HIDDEN, RETAIN, tiles[3].length],
  )
  assert.deepEqual(delta.subarray(headerBytes), tiles[3])
  for (const known of [undefined, null, '0', 'f', 'ff', 'malformed']) {
    const blank = Buffer.from(await protectedMapResponse(map, () => false, known).arrayBuffer())
    assert.deepEqual(blank, Buffer.from(makeDirectory(TILE_SIZE + 3, TILE_SIZE + 1).buffer))
  }
})

test('incremental packets read only the directory and rows containing missing tiles', async () => {
  const reads: number[] = []
  const chunkSize = 32
  const store = {
    size: map.length,
    chunkSize,
    read(part: number) {
      reads.push(part)
      return map.subarray(part * chunkSize, (part + 1) * chunkSize)
    },
  }
  const result = protectedMapResponse(store, () => true, '7')
  const output = Buffer.from(await result.arrayBuffer())
  assert.deepEqual(output.subarray(readDirectory(output).headerBytes), tiles[3])
  const expected = [0]
  for (let i = Math.floor((map.length - tiles[3].length) / chunkSize); i * chunkSize < map.length; i++)
    expected.push(i)
  assert.deepEqual(reads, expected)
  reads.length = 0
  protectedMapResponse(store, () => false)
  assert.deepEqual(reads, [0])
  assert.throws(
    () => protectedMapResponse({ ...store, read: () => map.subarray(0, 16) }, () => true),
    /incomplete/,
  )
})
