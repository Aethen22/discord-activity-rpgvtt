import { fitPosition, pieceSize, rotatedSize, TOKEN_SIZES } from '../shared/geometry'
import type { Command, Piece, Point, Scene } from '../shared/types'

export const edges = ['n', 'e', 's', 'w'] as const
export const corners = ['nw', 'ne', 'se', 'sw'] as const
export type Handle = (typeof edges)[number] | (typeof corners)[number] | 'rotate' | 'radius'

export function direction(handle: Handle) {
  return {
    x: Number(handle.includes('e')) - Number(handle.includes('w')),
    y: Number(handle.includes('s')) - Number(handle.includes('n')),
  }
}

const subtract = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const turn = (p: Point, angle: number) => ({
  x: p.x * Math.cos(angle) - p.y * Math.sin(angle),
  y: p.x * Math.sin(angle) + p.y * Math.cos(angle),
})

// Keep the opposite edge or corner stationary. Each bound moves linearly
// along this drag, so a single fraction clips the motion at the first wall.
function resizeArt(scene: Scene, piece: Piece, handle: Handle, delta: Point) {
  const { width, height } = pieceSize(piece, scene.grid)
  const angle = ((piece.rotation ?? 0) * Math.PI) / 180
  const local = turn(delta, -angle)
  const sign = direction(handle)
  const dimension = (n: number) => Math.min(16384, Math.max(1, Math.round(n)))
  const dw = sign.x ? dimension(width + sign.x * local.x) - width : 0
  const dh = sign.y ? dimension(height + sign.y * local.y) - height : 0
  const shift = turn({ x: (sign.x * dw) / 2, y: (sign.y * dh) / 2 }, angle)
  function at(t: number) {
    const size = width + t * dw
    return {
      ...piece,
      size,
      aspect: size / (height + t * dh),
      x: piece.x + shift.x * t,
      y: piece.y + shift.y * t,
    }
  }
  const start = rotatedSize(piece, scene.grid)
  const end = rotatedSize(at(1), scene.grid)
  let t = 1
  function constrain(clearance: number, travel: number) {
    if (travel > 1e-8) t = Math.min(t, Math.max(0, clearance) / travel)
  }
  const halfX = (end.width - start.width) / 2
  const halfY = (end.height - start.height) / 2
  constrain(piece.x - start.width / 2, halfX - shift.x)
  constrain(scene.width - piece.x - start.width / 2, halfX + shift.x)
  constrain(piece.y - start.height / 2, halfY - shift.y)
  constrain(scene.height - piece.y - start.height / 2, halfY + shift.y)
  return at(t)
}

export function editPiece(scene: Scene, piece: Piece, handle: Handle, from: Point, to: Point, snap: boolean) {
  let edited: Piece
  if (handle === 'rotate') {
    const bearing = (p: Point) => (Math.atan2(p.y - piece.y, p.x - piece.x) * 180) / Math.PI
    const angle = (piece.rotation ?? 0) + bearing(to) - bearing(from)
    const step = snap ? 15 : 1
    edited = { ...piece, rotation: (Math.round(angle / step) * step + 360) % 360 }
  } else if (piece.kind === 'token') {
    const radius = (p: Point) => Math.hypot(p.x - piece.x, p.y - piece.y)
    const cells = piece.size + (2 * (radius(to) - radius(from))) / scene.grid.size
    const size = TOKEN_SIZES.reduce(
      (a, b) => (Math.abs(b - cells) < Math.abs(a - cells) ? b : a),
      TOKEN_SIZES[0],
    )
    edited = { ...piece, size }
  } else {
    edited = resizeArt(scene, piece, handle, subtract(to, from))
  }
  const pos = fitPosition(scene, edited, edited)
  return pos && { ...edited, ...pos }
}

export function editCommand(piece: Piece, handle: Handle): Command {
  if (handle === 'rotate') return { type: 'rotate', pieceId: piece.id, rotation: piece.rotation ?? 0 }
  if (piece.kind === 'token') return { type: 'resize', pieceId: piece.id, size: piece.size }
  return {
    type: 'resize',
    pieceId: piece.id,
    size: piece.size,
    height: piece.size / piece.aspect,
    position: { x: piece.x, y: piece.y },
  }
}
