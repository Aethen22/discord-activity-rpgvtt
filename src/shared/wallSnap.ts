import { gridLayout } from './geometry'
import type { Barrier, Point, Scene } from './types'

type Board = Pick<Scene, 'width' | 'height' | 'grid'>
const epsilon = 1e-7

function nearest(value: number, origin: number, step: number, limit: number) {
  const first = Math.ceil((-origin - epsilon) / step)
  const last = Math.floor((limit - origin + epsilon) / step)
  if (first > last) return null
  const index = Math.max(first, Math.min(last, Math.round((value - origin) / step)))
  return Math.max(0, Math.min(limit, origin + index * step))
}

// Each corner of a cell in the repeating SVG tile defines a rectangular
// lattice. Compare its nearest in-bounds point, including partial edge cells.
export function snapVertex(board: Board, p: Point, fixed?: 'x' | 'y'): Point | null {
  const { grid, width, height } = board
  if (grid.kind === 'off') return null
  const tile = gridLayout(grid)
  let best: Point | null = null
  let min = Infinity
  for (const c of tile.centers)
    for (const v of tile.vertices) {
      const x = nearest(p.x, grid.offsetX + c.x + v.x, tile.width, width)
      const y = nearest(p.y, grid.offsetY + c.y + v.y, tile.height, height)
      if (x === null || y === null) continue
      const candidate = { x, y }
      if (fixed && Math.abs(candidate[fixed] - p[fixed]) > epsilon) continue
      const distance = (x - p.x) ** 2 + (y - p.y) ** 2
      if (distance < min - epsilon) {
        min = distance
        best = candidate
      }
    }
  return best
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// Translating a hex edge to two independently chosen corners can rotate it.
// Once aligned, move the entire edge by a whole grid translation instead.
export function moveWall(board: Board, line: Barrier, dx: number, dy: number): Barrier {
  const { a, b } = line
  const start = snapVertex(board, a),
    end = snapVertex(board, b)
  if (!start || !end) return line
  if (distance(start, a) > epsilon || distance(end, b) > epsilon) {
    const first = snapVertex(board, { x: a.x + dx, y: a.y + dy })!
    const last = snapVertex(board, { x: b.x + dx, y: b.y + dy })!
    return distance(first, last) > 0.001 ? { ...line, a: first, b: last } : line
  }
  const tile = gridLayout(board.grid)
  const xMin = Math.min(a.x, b.x),
    yMin = Math.min(a.y, b.y)
  const width = board.width - Math.abs(a.x - b.x),
    height = board.height - Math.abs(a.y - b.y)
  let min = Infinity,
    x = 0,
    y = 0
  for (const c of tile.centers) {
    const left = nearest(xMin + dx, xMin + c.x - tile.centers[0].x, tile.width, width)
    const top = nearest(yMin + dy, yMin + c.y - tile.centers[0].y, tile.height, height)
    if (left === null || top === null) continue
    const d = (left - xMin - dx) ** 2 + (top - yMin - dy) ** 2
    if (d < min) {
      min = d
      x = left - xMin
      y = top - yMin
    }
  }
  const shift = (p: Point) => ({
    x: Math.min(board.width, Math.max(0, p.x + x)),
    y: Math.min(board.height, Math.max(0, p.y + y)),
  })
  return { ...line, a: shift(a), b: shift(b) }
}

type Joint = { from: Point; to: Point }
const resolve = (node: Joint, original: Point) => (node.from === node.to ? original : node.to)

// Two ends can round to the same corner. Preserve that segment and lock
// its joints for neighbors too. Each retry freezes at least one more joint.
function preventCollapse(segments: Map<Barrier, [Joint, Joint]>) {
  let changed: boolean
  do {
    changed = false
    for (const [b, [a, z]] of segments) {
      if (a.from === a.to && z.from === z.to) continue
      if (distance(resolve(a, b.a), resolve(z, b.b)) <= 0.001) {
        a.to = a.from
        z.to = z.from
        changed = true
      }
    }
  } while (changed)
}

/** Snap a whole set in one pass so connected walls and the two sides of an
 * opening stay joined. Furniture outlines and freestanding portals stay put. */
export function snapExistingWalls(board: Board, barriers: Barrier[]): Barrier[] {
  if (board.grid.kind === 'off') return barriers
  const joints = new Map<string, Joint>()
  function wallEnd(p: Point) {
    const key = p.x.toFixed(6) + ',' + p.y.toFixed(6)
    let node = joints.get(key)
    if (!node) {
      // Ignore endpoints cropped by a previous manual board resize.
      const target = p.x <= board.width && p.y <= board.height ? snapVertex(board, p) : null
      node = { from: p, to: target && distance(p, target) > epsilon ? target : p }
      joints.set(key, node)
    }
    return node
  }
  const segments = new Map<Barrier, [Joint, Joint]>()
  for (const b of barriers) if (b.kind === 'wall') segments.set(b, [wallEnd(b.a), wallEnd(b.b)])
  function attachment(p: Point) {
    // Same alignment tolerance as opening cuts. Imported UVTT coordinates
    // may be rounded independently of the endpoints on the surrounding wall.
    let best = 1.5
    let match: Joint | undefined
    for (const node of joints.values()) {
      const d = distance(p, node.from)
      if (d <= best) {
        match = node
        best = d
      }
    }
    return match ?? { from: p, to: p }
  }
  for (const b of barriers)
    if (b.kind === 'door' || b.kind === 'window') segments.set(b, [attachment(b.a), attachment(b.b)])
  preventCollapse(segments)
  return barriers.map((b) => {
    const pair = segments.get(b)
    if (!pair) return b
    const a = resolve(pair[0], b.a),
      end = resolve(pair[1], b.b)
    return a === b.a && end === b.b ? b : { ...b, a, b: end }
  })
}
