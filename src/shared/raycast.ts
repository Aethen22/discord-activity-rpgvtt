import type { Point } from './types'

export type Segment = { a: Point; b: Point }
type Node = {
  left: number
  right: number
  top: number
  bottom: number
  children?: [Node, Node]
  walls?: Segment[]
}

function tree(walls: Segment[]): Node {
  const node: Node = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
  for (const { a, b } of walls) {
    node.left = Math.min(node.left, a.x, b.x)
    node.right = Math.max(node.right, a.x, b.x)
    node.top = Math.min(node.top, a.y, b.y)
    node.bottom = Math.max(node.bottom, a.y, b.y)
  }
  if (walls.length <= 6) node.walls = walls
  else {
    const axis = node.right - node.left > node.bottom - node.top ? 'x' : 'y'
    walls.sort((u, v) => u.a[axis] + u.b[axis] - v.a[axis] - v.b[axis])
    const mid = walls.length >> 1
    node.children = [tree(walls.slice(0, mid)), tree(walls.slice(mid))]
  }
  return node
}

// Reject whole branches of the spatial index with a ray/box slab test.
function intersectsBox(node: Node, p: Point, dx: number, dy: number, limit: number) {
  let lo = 0,
    hi = limit
  if (dx === 0) {
    if (p.x < node.left || p.x > node.right) return false
  } else {
    const a = (node.left - p.x) / dx,
      b = (node.right - p.x) / dx
    lo = Math.max(lo, Math.min(a, b))
    hi = Math.min(hi, Math.max(a, b))
  }
  if (dy === 0) {
    if (p.y < node.top || p.y > node.bottom) return false
  } else {
    const a = (node.top - p.y) / dy,
      b = (node.bottom - p.y) / dy
    lo = Math.max(lo, Math.min(a, b))
    hi = Math.min(hi, Math.max(a, b))
  }
  return hi >= lo - 1e-8
}

// Return the distance to the nearest opaque segment on a normalized ray.
function trace(node: Node, p: Point, dx: number, dy: number, limit: number, ignore?: Segment): number {
  if (!intersectsBox(node, p, dx, dy, limit)) return limit
  if (node.children) {
    const [first, second] = node.children
    return trace(second, p, dx, dy, trace(first, p, dx, dy, limit, ignore), ignore)
  }
  for (const wall of node.walls!) {
    if (wall === ignore) continue
    const x = wall.a.x - p.x,
      y = wall.a.y - p.y
    const wx = wall.b.x - wall.a.x,
      wy = wall.b.y - wall.a.y
    const det = dx * wy - dy * wx
    if (Math.abs(det) < 1e-10) continue
    const t = (x * wy - y * wx) / det
    if (t <= 1e-7 || t >= limit) continue
    const u = (x * dy - y * dx) / det
    if (u >= -1e-10 && u <= 1 + 1e-10) limit = t
  }
  return limit
}

// Extra rays graze both sides of corners and the intersections of the
// sight circle with long walls whose ends are outside the visible area.
function wallAngles(walls: readonly Segment[], p: Point, radius: number) {
  const angles: number[] = []
  function edge(x: number, y: number) {
    const theta = Math.atan2(y, x)
    angles.push(theta - 1e-6, theta, theta + 1e-6)
  }
  for (const { a, b } of walls) {
    const x = a.x - p.x,
      y = a.y - p.y,
      dx = b.x - a.x,
      dy = b.y - a.y
    const length2 = dx * dx + dy * dy
    if (!length2) continue
    const center = -(x * dx + y * dy) / length2
    const delta = radius * radius - (x + dx * center) ** 2 - (y + dy * center) ** 2
    if (delta < 0) continue
    const half = Math.sqrt(delta / length2)
    const first = Math.max(0, center - half),
      last = Math.min(1, center + half)
    if (first > last) continue
    edge(x + first * dx, y + first * dy)
    edge(x + last * dx, y + last * dy)
  }
  return angles
}

export function createRaycaster(walls: readonly Segment[]) {
  const root = walls.length ? tree([...walls]) : undefined
  function blocked(a: Point, b: Point, ignore?: Segment) {
    if (!root) return false
    const x = b.x - a.x,
      y = b.y - a.y,
      d = Math.hypot(x, y)
    return d > 1e-7 && trace(root, a, x / d, y / d, d + 1e-7, ignore) <= d + 1e-8
  }
  function polygon(p: Point, radius: number, shadows = true): Point[] {
    if (!Number.isFinite(radius) || radius <= 0) return []
    const angles = shadows ? wallAngles(walls, p, radius) : []
    const clipped = angles.length > 0
    const steps = Math.max(96, Math.min(720, Math.ceil(Math.PI * Math.sqrt(radius / 0.15))))
    for (let i = 0; i < steps; i++) angles.push((i * Math.PI * 2) / steps - Math.PI)
    if (clipped) angles.sort((a, b) => a - b)
    const points: Point[] = []
    for (const a of angles) {
      const dx = Math.cos(a),
        dy = Math.sin(a)
      const d = clipped ? trace(root!, p, dx, dy, radius) : radius
      points.push({ x: p.x + d * dx, y: p.y + d * dy })
    }
    return points
  }
  return { polygon, blocked }
}
export type Rays = ReturnType<typeof createRaycaster>
