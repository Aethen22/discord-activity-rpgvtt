import { PROTECTED_MIME, mapLayout } from './protectedMap'
import { snapExistingWalls } from './wallSnap'
import type { Asset, Barrier, Environment, Features, Lamp, MapCommand, Point, Scene } from './types'
import {
  barrierEnabled,
  defaultEnvironment,
  doorReachable,
  isOpening,
  paintFog,
  visibleDoor,
} from './visibility'

function valid(value: unknown, reason = 'Invalid map feature.'): asserts value {
  if (!value) throw new Error(reason)
}
function flag(v: boolean) {
  valid(typeof v === 'boolean')
  return v
}
function number(v: number, min: number, max: number) {
  valid(Number.isFinite(v) && v >= min && v <= max)
  return v
}
function color(c: string) {
  valid(typeof c === 'string' && /^#[a-f0-9]{6}$/i.test(c))
  return c
}
function id(v: string) {
  valid(typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v))
  return v
}
function point(p: Point, s: Scene) {
  return { x: number(p.x, 0, s.width), y: number(p.y, 0, s.height) }
}
function lamp(l: Lamp): Lamp {
  return {
    range: number(l.range, 0, 100),
    intensity: number(l.intensity, 0, 3),
    color: color(l.color),
    shadows: flag(l.shadows),
    enabled: flag(l.enabled),
  }
}
function barrier(b: Barrier, s: Scene): Barrier {
  const { kind } = b,
    a = point(b.a, s),
    end = point(b.b, s)
  valid(
    ['wall', 'object', 'door', 'window'].includes(kind) && Math.hypot(a.x - end.x, a.y - end.y) > 0.001,
    'A barrier needs two different endpoints.',
  )
  return {
    id: id(b.id),
    a,
    b: end,
    kind,
    sight: flag(b.sight),
    movement: flag(b.movement),
    open: flag(b.open),
    secret: flag(b.secret),
    locked: flag(b.locked),
  }
}
function settings(input: Pick<Environment, 'features' | 'ambient' | 'baked'>) {
  const features = defaultEnvironment().features
  for (const name of Object.keys(features) as (keyof Features)[]) features[name] = flag(input.features[name])
  return { features, ambient: color(input.ambient), baked: flag(input.baked) }
}
function capacity(e: Environment) {
  valid(
    e.barriers.length <= 450 && e.lights.length <= 32,
    'Each scene supports up to 450 barrier segments and 32 map lights.',
  )
  const ids = [...e.barriers, ...e.lights].map((it) => it.id)
  valid(new Set(ids).size === ids.length, 'Duplicate map feature.')
}
export function importedEnvironment(s: Scene, e: Environment): Environment {
  valid(Array.isArray(e.barriers) && Array.isArray(e.lights))
  capacity(e)
  return {
    ...settings(e),
    barriers: e.barriers.map((b) => barrier(b, s)),
    lights: e.lights.map((l) => ({ ...lamp(l), id: id(l.id), ...point(l, s) })),
  }
}
export function validateMap(s: Scene) {
  if (!s.environment) return
  const f = s.environment.features
  if (f.fog || f.vision || f.lighting) mapLayout(s.width, s.height)
  if (f.vision || f.lighting) {
    valid(
      s.pieces.filter((p) => p.ownerId !== null).length <= 64,
      'A lit or vision-enabled scene supports 64 player tokens.',
    )
    valid(s.pieces.filter((p) => p.senses?.light).length <= 32, 'A scene supports 32 carried lights.')
  }
}

// Subtract the opening from matching wall segments, irrespective of draw direction.
function cut(w: Barrier, opening: Barrier): Barrier[] {
  if (w.kind !== 'wall' || !isOpening(opening)) return [w]
  const x = w.b.x - w.a.x,
    y = w.b.y - w.a.y,
    length = Math.hypot(x, y)
  function along(p: Point) {
    return ((p.x - w.a.x) * x + (p.y - w.a.y) * y) / length
  }
  if ([opening.a, opening.b].some((p) => Math.abs((p.x - w.a.x) * y - (p.y - w.a.y) * x) > length * 1.5))
    return [w]
  const start = Math.min(along(opening.a), along(opening.b)),
    end = Math.max(along(opening.a), along(opening.b))
  if (end <= 0 || start >= length) return [w]
  const at = (d: number) => ({ x: w.a.x + (x * d) / length, y: w.a.y + (y * d) / length })
  const result: Barrier[] = []
  if (start > 0.01) result.push({ ...w, b: at(start) })
  if (end < length - 0.01) result.push({ ...w, id: result.length ? crypto.randomUUID() : w.id, a: at(end) })
  return result
}

function editSenses(
  s: Scene,
  c: Extract<MapCommand, { type: 'senses' | 'tokenLight' }>,
  user: string,
  gm: boolean,
  tokenLights: boolean,
) {
  const piece = s.pieces.find((p) => p.id === c.pieceId)
  valid(piece?.kind === 'token' && (gm || piece.ownerId === user), 'Choose an owned token.')
  let senses = piece.senses
  if (c.type === 'senses') {
    const v = c.senses
    senses = {
      vision: number(v.vision, 0, 100),
      darkvision: number(v.darkvision, 0, 100),
      light: v.light ? lamp(v.light) : undefined,
    }
  } else {
    valid(tokenLights && senses?.light, 'No active light is assigned.')
    senses = { ...senses, light: { ...senses.light, enabled: !senses.light.enabled } }
  }
  s.pieces = s.pieces.map((p) => (p === piece ? { ...p, senses } : p))
}

export function editMap(
  s: Scene,
  c: Exclude<MapCommand, { type: 'importMap' }>,
  user: string,
  gm: boolean,
  assets: Asset[],
) {
  const e = { ...(s.environment ?? defaultEnvironment()) }
  valid(gm || c.type === 'door' || c.type === 'tokenLight', 'Only a GM can edit the scene.')
  switch (c.type) {
    case 'snapWalls': {
      e.snapWalls = flag(c.enabled)
      if (c.applyExisting !== undefined && flag(c.applyExisting)) {
        valid(s.grid.kind !== 'off', 'Choose a square or hex grid before aligning existing walls.')
        e.barriers = snapExistingWalls(s, e.barriers)
      }
      break
    }
    case 'environment': {
      Object.assign(e, settings(c))
      if (c.backgroundId !== undefined) {
        const src = assets.find((a) => a.id === s.backgroundId)
        const replacement = assets.find((a) => a.id === c.backgroundId)
        valid(
          src &&
            src.mime !== PROTECTED_MIME &&
            replacement?.kind === 'background' &&
            replacement.mime === PROTECTED_MIME &&
            replacement.width === src.width &&
            replacement.height === src.height,
          'The map changed. Prepare it again.',
        )
        s.backgroundId = replacement.id
        delete s.fog
      }
      break
    }
    case 'barrier': {
      const b = barrier(c.barrier, s)
      e.barriers = [...e.barriers.filter((w) => w.id !== b.id).flatMap((w) => cut(w, b)), b]
      break
    }
    case 'light': {
      const l = c.light
      e.lights = [...e.lights.filter((v) => v.id !== l.id), { ...lamp(l), id: id(l.id), ...point(l, s) }]
      break
    }
    case 'removeFeature':
      e.lights = e.lights.filter((v) => v.id !== c.id)
      e.barriers = e.barriers.filter((v) => v.id !== c.id)
      break
    case 'door': {
      const d = e.barriers.find((v) => v.id === c.id)
      valid(
        d &&
          isOpening(d) &&
          barrierEnabled(e, d) &&
          (gm || (!d.locked && d.kind === 'door' && visibleDoor(s, user, d) && doorReachable(s, user, d))),
        'Move next to a visible, unlocked door.',
      )
      e.barriers = e.barriers.map((v) => (v === d ? { ...d, open: !d.open } : v))
      break
    }
    case 'senses':
    case 'tokenLight':
      editSenses(s, c, user, gm, e.features.tokenLights)
      break
    case 'fog':
      valid(
        e.features.fog &&
          ['reveal', 'conceal', 'reset', 'clear'].includes(c.mode) &&
          Array.isArray(c.points) &&
          c.points.length <= 512,
      )
      s.fog = paintFog(
        s,
        c.mode,
        c.points.map((p) => point(p, s)),
        number(c.radius, 1, 4096),
      )
      break
  }
  capacity(e)
  s.environment = e
}
