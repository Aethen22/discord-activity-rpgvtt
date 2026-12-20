import type { Barrier, Fog, Point, Scene } from './types'
import { pack, rasterize, readMask } from './exploration'
import { TILE_SIZE as tile } from './protectedMap'

type Polygon = Point[]

// Legacy saves use one bit per region inside a wall-cut tile. Preserve the
// original split order and eight-region limit when decoding those bits.
function divide(polygon: Polygon, { a, b }: Barrier): Polygon[] {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const side = (p: Point) => (p.x - a.x) * dy - (p.y - a.y) * dx
  const left: Polygon = [],
    right: Polygon = []
  let last = polygon.at(-1)!,
    s = side(last)
  const tolerance = 1e-7 * Math.hypot(dx, dy)
  for (const p of polygon) {
    const t = side(p)
    if ((s > tolerance && t < -tolerance) || (s < -tolerance && t > tolerance)) {
      const ratio = s / (s - t)
      const intersection = { x: last.x + ratio * (p.x - last.x), y: last.y + ratio * (p.y - last.y) }
      left.push(intersection)
      right.push(intersection)
    }
    if (t >= -tolerance) left.push(p)
    if (t <= tolerance) right.push(p)
    last = p
    s = t
  }
  return left.length >= 3 && right.length >= 3 ? [left, right] : [polygon]
}

// Walk only the columns reached by the segment in this horizontal strip.
function splitRow(scene: Scene, shapes: Map<number, Polygon[]>, wall: Barrier, y: number) {
  const { a, b } = wall
  const columns = Math.ceil(scene.width / tile)
  const endY = Math.min(y + tile, scene.height)
  const xAt = (v: number) => a.x + (b.x - a.x) * Math.max(0, Math.min(1, (v - a.y) / (b.y - a.y)))
  const from = a.y === b.y ? a.x : xAt(y),
    to = a.y === b.y ? b.x : xAt(endY)
  const left = Math.max(0, Math.floor(Math.min(from, to) / tile) * tile)
  const right = Math.min(scene.width, Math.max(from, to))
  for (let x = left; x <= right && x < scene.width; x += tile) {
    if (x === right && from !== to) continue
    const endX = Math.min(x + tile, scene.width)
    const i = (y * columns + x) / tile
    const polygons = shapes.get(i) ?? [
      [
        { x, y },
        { x: endX, y },
        { x: endX, y: endY },
        { x, y: endY },
      ],
    ]
    // A single byte of exploration per split tile bounds complex imports.
    if (polygons.length >= 8) continue
    const parts = polygons.flatMap((poly) => divide(poly, wall))
    if (parts.length > polygons.length && parts.length <= 8) shapes.set(i, parts)
  }
}

function sightTiles(scene: Scene, walls: Barrier[]) {
  const shapes = new Map<number, Polygon[]>()
  // Keep the region order stable when a GM edits a door's lock or label.
  for (const wall of [...walls].sort((a, b) => {
    if (a.id === b.id) return 0
    return a.id < b.id ? -1 : 1
  })) {
    const { a, b } = wall
    const top = Math.max(0, Math.floor(Math.min(a.y, b.y) / tile) * tile)
    const bottom = Math.min(scene.height, Math.max(a.y, b.y))
    for (let y = top; y <= bottom && y < scene.height; y += tile) {
      if (y === bottom && a.y !== b.y) continue
      splitRow(scene, shapes, wall, y)
    }
  }
  return shapes
}

function restoreHistory(
  s: Scene,
  text: string,
  partial: Record<number, number>,
  shapes: Map<number, Polygon[]>,
) {
  const full = text.split('')
  const seen: Polygon[] = []
  for (const [index, bits] of Object.entries(partial)) {
    const i = Number(index)
    const nibble = Number.parseInt(full[i >> 2], 16)
    const bit = 1 << (i & 3)
    if (!(nibble & bit)) continue
    // An absent or inconsistent subdivision must never expose the full tile.
    full[i >> 2] = (nibble & ~bit).toString(16)
    const parts = shapes.get(i)
    if (!parts || !Number.isInteger(bits) || bits <= 0 || bits >= (1 << parts.length) - 1) continue
    parts.forEach((polygon, j) => {
      if (bits & (1 << j)) seen.push(polygon)
    })
  }
  const restored = rasterize(s, seen)
  const whole = readMask(s, full.join(''))
  for (let i = 0; i < restored.length; i++) restored[i] |= whole[i]
  return pack(restored)
}

// Migrate all histories before editing walls, including those of absent users.
// One immutable scene snapshot can be served to several viewers before a save.
const migrated = new WeakMap<Scene, Fog>()
export function migrateLegacyFog(s: Scene, walls: Barrier[]): Fog | undefined {
  const fog = s.fog
  if (!fog?.partial) return fog
  const cached = migrated.get(s)
  if (cached) return cached
  const explored = { ...fog.explored }
  let shapes: Map<number, Polygon[]> | undefined
  for (const [key, partial] of Object.entries(fog.partial)) {
    const text = explored[key]
    if (!text || text.startsWith('~')) continue
    shapes ??= sightTiles(s, walls)
    explored[key] = restoreHistory(s, text, partial, shapes)
  }
  const result = { explored, revealed: fog.revealed, concealed: fog.concealed }
  migrated.set(s, result)
  return result
}
