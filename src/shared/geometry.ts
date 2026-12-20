import type { Asset, Grid, Piece, Point, Scene } from './types'

type Board = Pick<Scene, 'width' | 'height' | 'grid'>
type PieceSize = Pick<Piece, 'kind' | 'size' | 'aspect' | 'rotation'>

export const TOKEN_SIZES = [0.5, 1, 2, 3, 4]

/** Unpositioned preview. Only the server assigns the final ID. */
export function placementPiece(asset: Asset, scene: Board): Piece {
  if (asset.kind === 'background') throw new Error('Use Set background for this image.')
  const aspect = asset.kind === 'token' ? 1 : asset.width / asset.height
  const size =
    asset.kind === 'token'
      ? 1
      : Math.min(asset.width, 3 * scene.grid.size, scene.width, scene.height * aspect)
  return {
    id: '',
    assetId: asset.id,
    ownerId: asset.ownerId,
    kind: asset.kind,
    aspect,
    color: asset.color,
    x: 0,
    y: 0,
    size,
  }
}

export function pieceSize(piece: PieceSize, grid: Grid): Size {
  if (piece.kind === 'art') return { width: piece.size, height: piece.size / piece.aspect }
  const diameter = grid.size * piece.size
  return { width: diameter, height: diameter }
}

/** Axis-aligned footprint used for bounds checks. Token rims stay circular. */
export function rotatedSize(piece: PieceSize, grid: Grid): Size {
  const { width, height } = pieceSize(piece, grid)
  const angle = Math.abs((piece.rotation ?? 0) % 180)
  if (piece.kind === 'token' || angle === 0) return { width, height }
  if (angle === 90) return { width: height, height: width }
  const radians = (angle * Math.PI) / 180
  const c = Math.abs(Math.cos(radians))
  const s = Math.sin(radians)
  return { width: width * c + height * s, height: width * s + height * c }
}

interface Size {
  width: number
  height: number
}

interface Tile extends Size {
  centers: Point[]
  vertices: Point[]
}

/** One repeating rectangular tile. Centers are relative to the grid offset,
 * vertices to each center. A hex's cell size is its distance across flats. */
export function gridLayout(grid: Grid): Tile {
  const d = grid.size
  const h = d / 2
  if (grid.kind === 'off' || grid.kind === 'square') {
    return {
      width: d,
      height: d,
      centers: [{ x: h, y: h }],
      vertices: [
        { x: -h, y: -h },
        { x: h, y: -h },
        { x: h, y: h },
        { x: -h, y: h },
      ],
    }
  }

  const r = d / Math.sqrt(3)
  const flat = grid.kind === 'hex-flat'
  const point = (x: number, y: number) => (flat ? { x: y, y: x } : { x, y })
  return {
    width: flat ? 3 * r : d,
    height: flat ? d : 3 * r,
    centers: [point(h, r), point(d, 2.5 * r)],
    vertices: [
      point(0, -r),
      point(h, -r / 2),
      point(h, r / 2),
      point(0, r),
      point(-h, r / 2),
      point(-h, -r / 2),
    ],
  }
}

function clamp(x: number, min: number, max: number) {
  return Math.max(min, Math.min(max, x))
}

function nearest(value: number, origin: number, period: number, min: number, max: number) {
  // Avoid losing a cell that just touches the edge due to floating point error.
  const first = Math.ceil((min - origin) / period - 1e-10)
  const last = Math.floor((max - origin) / period + 1e-10)
  if (last < first) return null
  return clamp(origin + period * clamp(Math.round((value - origin) / period), first, last), min, max)
}

/** The two alternating rows of a hex grid are two rectangular lattices.
 * Find the nearest in-bounds point of each and compare, even at board edges.
 * Unlike independently clamping snapped coordinates this always lands on a center. */
export function fitPosition(scene: Board, piece: PieceSize, position: Point): Point | null {
  const { grid, width, height } = scene
  const size = rotatedSize(piece, grid)
  // Reconstructing height from width / aspect may round an exact fit up.
  if (size.width > width + 1e-8 || size.height > height + 1e-8) return null
  const hx = Math.min(size.width, width) / 2
  const hy = Math.min(size.height, height) / 2

  if (grid.kind === 'off' || piece.kind === 'art') {
    return { x: clamp(position.x, hx, width - hx), y: clamp(position.y, hy, height - hy) }
  }
  return nearestCenter(grid, position, { x: hx, y: hy }, { x: width - hx, y: height - hy })
}

function nearestCenter(grid: Grid, position: Point, min: Point, max: Point) {
  const tile = gridLayout(grid)
  let best: Point | null = null
  let distance = Infinity
  for (const center of tile.centers) {
    const x = nearest(position.x, grid.offsetX + center.x, tile.width, min.x, max.x)
    const y = nearest(position.y, grid.offsetY + center.y, tile.height, min.y, max.y)
    if (x === null || y === null) continue
    const d = (position.x - x) ** 2 + (position.y - y) ** 2
    if (d < distance) {
      best = { x, y }
      distance = d
    }
  }
  return best
}

/** Intersect every piece's permitted displacement. Snapping a single token
 * in this interval translates all other token centers by the same lattice
 * vector, including between alternating hex rows. Artwork retains its offset. */
export function fitTranslation(scene: Board, pieces: Piece[], delta: Point): Point | null {
  const { width, height, grid } = scene
  const min = { x: -width, y: -height },
    max = { x: width, y: height }
  for (const piece of pieces) {
    const size = rotatedSize(piece, grid)
    min.x = Math.max(min.x, size.width / 2 - piece.x)
    min.y = Math.max(min.y, size.height / 2 - piece.y)
    max.x = Math.min(max.x, width - size.width / 2 - piece.x)
    max.y = Math.min(max.y, height - size.height / 2 - piece.y)
  }
  if (min.x > max.x + 1e-8 || min.y > max.y + 1e-8) return null
  const token = pieces.find((p) => p.kind === 'token')
  if (!token || grid.kind === 'off')
    return { x: clamp(delta.x, min.x, max.x), y: clamp(delta.y, min.y, max.y) }
  const fromToken = (d: Point) => ({ x: token.x + d.x, y: token.y + d.y })
  const target = nearestCenter(grid, fromToken(delta), fromToken(min), fromToken(max))
  return target && { x: target.x - token.x, y: target.y - token.y }
}

/** Preview and commit use the same all-or-nothing repositioning rule. */
export function fitPieces(scene: Board & Pick<Scene, 'pieces'>): Piece[] | null {
  const result: Piece[] = []
  for (const piece of scene.pieces) {
    const position = fitPosition(scene, piece, piece)
    if (!position) return null
    result.push({ ...piece, ...position })
  }
  return result
}
