import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { isUvttFile, parseUvtt, uvttEnvironment, type UvttOptions } from '../src/client/uvtt'
import { importedEnvironment } from '../src/shared/mapRules'
import { newTable } from '../src/shared/engine'

// Generate a one-bit static PNG with real dimensions and CRCs.
function raster(width: number, height: number) {
  function chunk(name: string, data = Buffer.alloc(0)) {
    const bytes = Buffer.alloc(data.length + 12)
    bytes.writeUInt32BE(data.length)
    bytes.write(name, 4)
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 1
  const pixels = Buffer.alloc((1 + Math.ceil(width / 8)) * height)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND'),
  ]).toString('base64')
}

const p = (x: number, y: number) => ({ x, y })
const source = {
  format: 0.3,
  resolution: { map_size: p(8, 6), pixels_per_grid: 80 },
  image: raster(640, 480),
}
const parse = (data: Record<string, unknown>) => parseUvtt(JSON.stringify({ ...source, ...data }))
const defaults: UvttOptions = { baked: false, objects: 'solid', openings: 'window' }

test('all UVTT extensions support a 0.2 map without optional layers and default to enabled features', () => {
  for (const ext of ['uvtt', 'dd2vtt', 'DF2VTT']) assert.equal(isUvttFile('page.' + ext), true)
  assert.equal(isUvttFile('page.uvtt.exe'), false)
  const map = parseUvtt('\uFEFF' + JSON.stringify({ ...source, format: 0.2 }))
  assert.equal(map.image.type, 'image/png')
  assert.equal(map.grid.size, 80)
  assert.equal(map.grid.offsetX, 0)
  const environment = uvttEnvironment(map, defaults)
  assert.ok(Object.values(environment.features).every(Boolean))
  assert.deepEqual(environment.barriers, [])
  assert.deepEqual(environment.lights, [])
})

test('fractional crop origin offsets the grid, clips wall lines and aligns a shadowless ARGB light', () => {
  const map = parse({
    resolution: { ...source.resolution, map_origin: p(1.25, 2.5) },
    line_of_sight: [
      [p(0.25, 1.5), p(4.25, 5.5)],
      [p(10, 12), p(12, 13)],
    ],
    lights: [{ position: p(2, 3), color: '80FFAB23', range: 5, intensity: 2, shadows: false }],
    environment: { baked_lighting: true, ambient_light: 'ff334455' },
  })
  assert.deepEqual([map.grid.offsetX, map.grid.offsetY], [-20, -40])
  assert.equal(map.walls.length, 1)
  assert.deepEqual(map.walls[0].a, p(0, 0))
  assert.deepEqual(map.walls[0].b, p(240, 240))
  const lamp = map.lights[0]
  assert.deepEqual(lamp, {
    ...p(60, 40),
    id: lamp.id,
    color: '#ffab23',
    intensity: 256 / 255,
    shadows: false,
    range: 5,
    enabled: true,
  })
  assert.equal(map.ambient, '#334455')
  assert.equal(map.baked, true)
  assert.equal(uvttEnvironment(map, defaults).baked, false)
  assert.equal(uvttEnvironment(map, { ...defaults, baked: true }).lights.length, 1)
})

test('openings split collinear walls including reversed bounds and crossings over adjacent segments', () => {
  const map = parse({
    line_of_sight: [
      [p(-2, 1), p(3, 1), p(9, 1)],
      [p(3, 0), p(3, 5)],
    ],
    portals: [
      { bounds: [p(4, 1), p(2, 1)], closed: true },
      { bounds: [p(6, 1), p(7, 1)], closed: false, freestanding: true, rotation: 0 },
    ],
    objects_line_of_sight: [[p(2, 4), p(4, 5)]],
  })
  assert.deepEqual(
    map.walls.map((w) => [w.a.x, w.b.x]),
    [
      [0, 160],
      [320, 480],
      [560, 640],
      [240, 240],
    ],
  )
  const env = uvttEnvironment(map, { ...defaults, objects: 'movement' })
  assert.deepEqual(
    env.barriers.slice(4).map((w) => [w.kind, w.sight, w.movement, w.open]),
    [
      ['door', true, true, false],
      ['window', false, true, false],
      ['object', false, true, false],
    ],
  )
  const alternate = uvttEnvironment(map, { ...defaults, objects: 'ignore', openings: 'open' })
  assert.equal(alternate.barriers.length, 6)
  assert.equal(alternate.barriers[5].kind, 'door')
  assert.equal(alternate.barriers[5].open, true)
  const scene = { ...newTable().scenes[0], grid: map.grid, width: map.width, height: map.height }
  assert.deepEqual(importedEnvironment(scene, env), env)
})

test('larger UVTT exports scale the background and every layer together', () => {
  const map = parse({
    image: raster(6400, 3200),
    resolution: { map_size: p(64, 32), pixels_per_grid: 100 },
    line_of_sight: [[p(0, 0), p(64, 32)]],
    lights: [{ position: p(20, 15), range: 10 }],
  })
  assert.deepEqual([map.width, map.height, map.grid.size], [4096, 2048, 64])
  assert.deepEqual(map.walls[0].b, p(4096, 2048))
  assert.equal(map.lights[0].y, 960)
  assert.match(map.warnings[0], /scaled/)
  const square = parse({
    image: raster(4000, 4000),
    resolution: { map_size: p(40, 40), pixels_per_grid: 100 },
  })
  assert.ok(square.width * square.height <= 12e6)
  assert.equal(square.width, square.height)
})

test('UVTT rejects invalid data, remote images, nonfinite coordinates and excessive geometry', () => {
  for (const data of [
    { format: 0.4 },
    { format: 0.30000000000000004 },
    { format: '0.3' },
    { image: 'https://example.com/image.png' },
    { image: 'data:image/png;base64,' + source.image },
    { image: btoa('<svg/>') },
    { resolution: { ...source.resolution, map_size: p(9, 1) } },
    { resolution: { ...source.resolution, pixels_per_grid: 0 } },
    { portals: [{ bounds: [p(1, 1)], closed: true }] },
    { lights: [{ position: p(2, 2), range: -1 }] },
    { lights: Array(33).fill({ position: p(2, 2), range: 2 }) },
    { lights: [{ position: p(2, 2), range: 1, color: 'red' }] },
    { line_of_sight: Array(451).fill([p(0, 0), p(1, 1)]) },
  ])
    assert.throws(() => parse(data))
  assert.throws(
    () => parseUvtt(JSON.stringify(source).replace('"pixels_per_grid":80', '"pixels_per_grid":1e999')),
    /pixels per grid/,
  )
  const large = parse({ objects_line_of_sight: Array(451).fill([p(0, 0), p(1, 1)]) })
  assert.throws(() => uvttEnvironment(large, defaults), /450 barriers/)
  assert.deepEqual(uvttEnvironment(large, { ...defaults, objects: 'ignore' }).barriers, [])
})
