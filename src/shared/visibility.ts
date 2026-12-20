import type { Barrier, Environment, Observer, Optics, Piece, Point, Scene, Senses, Source } from './types'
import { createRaycaster, type Rays, type Segment } from './raycast'
import { migrateLegacyFog } from './sightTiles'
import { blankFog, inMask, rasterize, checkpoint } from './exploration'
export { blankFog, inMask, paintFog } from './exploration'

export function defaultEnvironment(enabled = false): Environment {
  return {
    features: {
      walls: enabled,
      objects: enabled,
      doors: enabled,
      windows: enabled,
      lighting: enabled,
      vision: enabled,
      fog: enabled,
      collision: enabled,
      darkvision: enabled,
      tokenLights: enabled,
      shared: true,
    },
    baked: false,
    ambient: '#ffffff',
    barriers: [],
    lights: [],
  }
}
export const defaultSenses = (): Senses => ({ vision: 8, darkvision: 0 })
export const protectedScene = (scene: Scene) =>
  !!(scene.environment?.features.vision || scene.environment?.features.fog)

const keyFor = (s: Scene, user: string) => (s.environment?.features.shared ? 'party' : 'user-' + user)
export const midpoint = (b: Barrier) => ({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 })
export function distanceTo(p: Point, b: Segment) {
  const dx = b.b.x - b.a.x,
    dy = b.b.y - b.a.y
  const t = Math.max(0, Math.min(1, ((p.x - b.a.x) * dx + (p.y - b.a.y) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(p.x - b.a.x - t * dx, p.y - b.a.y - t * dy)
}
function crosses(p: Point, q: Point, { a, b }: Segment) {
  const dx = q.x - p.x,
    dy = q.y - p.y,
    wx = b.x - a.x,
    wy = b.y - a.y
  const det = dx * wy - dy * wx
  if (Math.abs(det) < 1e-8) return false
  const t = ((a.x - p.x) * wy - (a.y - p.y) * wx) / det
  if (t <= 0 || t > 1) return false
  const u = ((a.x - p.x) * dy - (a.y - p.y) * dx) / det
  return u >= 0 && u <= 1
}
export const isOpening = (b: Barrier) => b.kind === 'door' || b.kind === 'window'
export function barrierEnabled(env: Environment, b: Barrier) {
  const f = env.features
  switch (b.kind) {
    case 'wall':
      return f.walls
    case 'object':
      return f.objects
    case 'door':
      return f.doors
    case 'window':
      return f.windows
  }
}
function activeBarriers(s: Scene) {
  const env = s.environment
  return env?.barriers.filter((b) => barrierEnabled(env, b) && !(isOpening(b) && b.open)) ?? []
}
function movementBarriers(s: Scene) {
  return (s.optics?.walls ?? activeBarriers(s)).filter((b) => b.movement)
}
export function sceneFog(s: Scene) {
  const env = s.environment
  if (!env || !s.fog?.partial) return s.fog
  // The old region order included open doors, even while light passed through them.
  return migrateLegacyFog(
    s,
    env.barriers.filter((b) => b.sight && barrierEnabled(env, b)),
  )
}

export function blocked(s: Scene, from: Point, to: Point) {
  // Old saves may have a center exactly on a wall. Let the token leave that
  // line even if roundoff puts it a fraction of a pixel on the wrong side.
  return (
    s.environment?.features.collision &&
    movementBarriers(s).some((w) => crosses(from, to, w) && distanceTo(from, w) > 1e-6)
  )
}
// A circular rim may just touch a wall along a hex edge. Check the actual
// segment, never the bounding rectangle of the hex.
export function overlapsBarrier(s: Scene, piece: Piece, at: Point = piece) {
  if (piece.kind !== 'token' || !s.environment?.features.collision) return false
  const radius = (piece.size * s.grid.size) / 2
  return movementBarriers(s).some((w) => distanceTo(at, w) < radius - 1e-6)
}

export function doorReachable(s: Scene, user: string, b: Barrier) {
  const center = midpoint(b)
  const walls = activeBarriers(s).filter((b) => b.sight)
  return s.pieces.some(
    (p) =>
      p.ownerId === user &&
      p.kind === 'token' &&
      distanceTo(p, b) <= s.grid.size * 1.5 &&
      !walls.some((w) => w.id !== b.id && crosses(p, center, w)),
  )
}

function lightSources(s: Scene) {
  const env = s.environment!
  const lamps: Source[] = []
  if (!env.features.lighting) return lamps
  function append(p: Point, light: Source | NonNullable<Senses['light']>, pieceId?: string) {
    const { range, intensity, shadows, color, enabled } = light
    if (enabled && intensity > 0 && range > 0 && color.toLowerCase() !== '#000000') {
      lamps.push({ x: p.x, y: p.y, range: range * s.grid.size, intensity, shadows, color, enabled, pieceId })
    }
  }
  for (const lamp of env.lights) append(lamp, lamp)
  if (env.features.tokenLights) for (const p of s.pieces) if (p.senses?.light) append(p, p.senses.light, p.id)
  return lamps
}
function observers(s: Scene, user: string): Observer[] {
  const f = s.environment!.features
  if (!f.vision) return []
  return s.pieces
    .filter((p) => p.kind === 'token' && p.ownerId !== null && (f.shared || p.ownerId === user))
    .map((p) => {
      const senses = p.senses ?? defaultSenses()
      return {
        id: p.id,
        x: p.x,
        y: p.y,
        range: senses.vision * s.grid.size,
        dark: f.darkvision ? senses.darkvision * s.grid.size : 0,
      }
    })
}
type World = {
  rays: Rays
  walls: Barrier[]
  lamps: Source[]
  daylight: boolean
  eyes: Map<string, Observer[]>
  lit?: Uint8Array
}
const cache = new WeakMap<Scene, World>()
function world(s: Scene) {
  const hit = cache.get(s)
  if (hit) return hit
  const env = s.environment!
  const walls = activeBarriers(s)
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(env.ambient.slice(i, i + 2), 16))
  const daylight = !env.features.lighting || env.baked || r * 0.2126 + g * 0.7152 + b * 0.0722 >= 32
  const result: World = {
    walls,
    rays: createRaycaster(walls.filter((w) => w.sight)),
    lamps: lightSources(s),
    daylight,
    eyes: new Map(),
  }
  cache.set(s, result)
  return result
}
function eyesFor(s: Scene, user: string) {
  const key = keyFor(s, user),
    { eyes } = world(s)
  if (!eyes.has(key)) eyes.set(key, observers(s, user))
  return eyes.get(key)!
}
export function localOptics(s: Scene, user?: string): Optics {
  const { walls, lamps, daylight } = world(s)
  const key = user === undefined ? '' : keyFor(s, user)
  const { fog: useFog, collision } = s.environment!.features
  const fog = useFog ? sceneFog(s) : undefined
  return {
    walls: walls
      .filter((w) => w.sight || (collision && w.movement))
      .map(({ a, b, sight, movement }) => ({ a, b, sight, movement: collision && movement })),
    lamps,
    daylight,
    observers: user === undefined ? [] : eyesFor(s, user),
    revealed: fog?.revealed ?? '',
    concealed: fog?.concealed ?? '',
    explored: fog?.explored[key] ?? '',
  }
}

export function sightRadius(eye: Observer, daylight: boolean) {
  return Math.max(daylight ? eye.range : 0, eye.dark)
}
export function horizon(s: Scene) {
  return Math.hypot(s.width, s.height) + 1
}

// Only the exploration checkpoint needs rasterizing. Current lights, shadows
// and player sight are built on the client from geometry and source positions.
export function remember(s: Scene, previous?: Scene) {
  cache.delete(s)
  const f = s.environment?.features
  if (!f?.fog) return
  const fog = sceneFog(s) ?? blankFog()
  const explored = { ...fog.explored }
  const users = f.shared ? [''] : new Set(s.pieces.flatMap((p) => (p.ownerId ? [p.ownerId] : [])))
  const current = world(s)
  const { rays, lamps, daylight } = current,
    far = horizon(s)
  // Piece-only edits preserve the static light footprint. An individual
  // viewer who has not moved needs no new checkpoint in the same lighting.
  const stable =
    previous &&
    previous.environment === s.environment &&
    previous.grid === s.grid &&
    previous.width === s.width &&
    previous.height === s.height &&
    previous.fog === s.fog &&
    JSON.stringify(world(previous).lamps) === JSON.stringify(lamps)
  if (stable) current.lit = world(previous).lit
  for (const user of users) {
    const key = keyFor(s, user)
    const eyes = eyesFor(s, user)
    if (
      stable &&
      explored[key] !== undefined &&
      JSON.stringify(eyesFor(previous, user)) === JSON.stringify(eyes)
    )
      continue
    const normal = rasterize(
      s,
      eyes.map((p) => rays.polygon(p, Math.min(far, sightRadius(p, daylight)))),
    )
    let los: Uint8Array | undefined
    if (lamps.length && eyes.some((p) => p.range > 0)) {
      current.lit ??= rasterize(
        s,
        lamps.map((l) => rays.polygon(l, Math.min(l.range, far), l.shadows)),
      )
      los = rasterize(
        s,
        eyes.filter((p) => p.range > 0).map((p) => rays.polygon(p, far)),
      )
    }
    explored[key] = checkpoint(s, explored[key] ?? '', normal, current.lit, los)
  }
  s.fog = { explored, revealed: fog.revealed, concealed: fog.concealed }
}

// An inspecting player can read the background. The server independently
// evaluates exact point visibility for tokens, portraits and live previews.
export function visibleAt(scene: Scene, user: string, p: Point, ignore?: Barrier) {
  if (!protectedScene(scene)) return true
  const f = scene.environment!.features
  if (f.fog && scene.fog) {
    if (inMask(scene, scene.fog.concealed, p)) return false
    if (inMask(scene, scene.fog.revealed, p)) return true
  }
  if (!f.vision) return false
  return visibleToObservers(world(scene), eyesFor(scene, user), p, ignore)
}

function visibleToObservers({ rays, lamps, daylight }: World, eyes: Observer[], p: Point, ignore?: Barrier) {
  let direct: boolean | undefined
  for (const eye of eyes) {
    const d = (p.x - eye.x) ** 2 + (p.y - eye.y) ** 2
    if (d > sightRadius(eye, daylight) ** 2) {
      if (!eye.range) continue
      direct ??= lamps.some(
        (l) =>
          (l.x - p.x) ** 2 + (l.y - p.y) ** 2 <= l.range ** 2 && (!l.shadows || !rays.blocked(l, p, ignore)),
      )
      if (!direct) continue
    }
    if (!rays.blocked(eye, p, ignore)) return true
  }
  return false
}
export function visibleDoor(s: Scene, user: string, b: Barrier) {
  return (
    !!s.environment &&
    isOpening(b) &&
    barrierEnabled(s.environment, b) &&
    !b.secret &&
    visibleAt(s, user, midpoint(b), b)
  )
}

export function playerScene(s: Scene, user: string): Scene {
  if (!s.environment) return s
  const env = s.environment
  const allowed = (p: Point) => visibleAt(s, user, p)
  const pieces = s.pieces
    .filter((p) => p.ownerId === user || allowed(p))
    .map((p) => (p.ownerId === user ? p : { ...p, senses: undefined }))
  const visibleIds = new Set(pieces.map((p) => p.id))
  const optics = localOptics(s, user)
  optics.lamps = optics.lamps.map((l) =>
    l.pieceId && !visibleIds.has(l.pieceId) ? { ...l, pieceId: undefined } : l,
  )
  return {
    ...s,
    optics,
    fog: undefined,
    pieces,
    strokes: s.strokes.filter((st) => st.points.every(allowed)),
    environment: { ...env, lights: [], barriers: env.barriers.filter((b) => visibleDoor(s, user, b)) },
  }
}
