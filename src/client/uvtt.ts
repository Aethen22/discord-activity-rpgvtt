import { inspectImage } from '../shared/image-format'
import { MAX_PROTECTED_PIXELS, MAX_PROTECTED_SIDE } from '../shared/protectedMap'
import type { Barrier, Environment, Grid, Light, Point } from '../shared/types'
import { defaultEnvironment } from '../shared/visibility'

export const MAX_UVTT_BYTES = 32 * 1024 * 1024
export const isUvttFile = (name: string) => /\.(uvtt|dd2vtt|df2vtt)$/i.test(name)
export type UvttOptions = {
  openings: 'window' | 'open'
  objects: 'solid' | 'movement' | 'sight' | 'ignore'
  baked: boolean
}
type Segment = Pick<Barrier, 'a' | 'b'>

function check(valid: unknown, reason: string): asserts valid {
  if (!valid) throw new Error(reason)
}

function record(v: unknown, name: string): Record<string, unknown> {
  check(v && typeof v === 'object' && !Array.isArray(v), 'Invalid ' + name + '.')
  return v as Record<string, unknown>
}

function list(v: unknown, name: string, limit: number): unknown[] {
  if (v === undefined) return []
  check(Array.isArray(v) && v.length <= limit, 'Invalid or oversized ' + name + ' list.')
  return v
}

function number(v: unknown, name: string) {
  check(typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e6, 'Invalid ' + name + '.')
  return v
}

function xy(v: unknown, name: string): Point {
  const p = record(v, name)
  return { x: number(p.x, name), y: number(p.y, name) }
}

function color(value: unknown) {
  check(typeof value === 'string' && /^#?(?:[a-f\d]{6}|[a-f\d]{8})$/i.test(value), 'Invalid light color.')
  const hex = value.replace('#', '')
  return {
    rgb: '#' + hex.slice(-6).toLowerCase(),
    alpha: hex.length === 8 ? Number.parseInt(hex.slice(0, 2), 16) / 255 : 1,
  }
}

function raster(value: unknown) {
  check(typeof value === 'string' && value.length, 'Export a map with an embedded image.')
  let binary: string
  try {
    binary = atob(value)
  } catch {
    throw new Error('The embedded image must be base64 encoded.')
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.codePointAt(i)!
  const shape = inspectImage(bytes)
  return { image: new Blob([bytes], { type: shape.mime }), ...shape }
}

// Cropped exports can contain lines crossing the map edges. Clip along each
// segment instead of clamping its endpoints, which would change its direction.
function clip(a: Point, b: Point, width: number, height: number): Segment | null {
  let start = 0,
    end = 1
  for (const axis of ['x', 'y'] as const) {
    const max = axis === 'x' ? width : height
    const d = b[axis] - a[axis]
    if (!d) {
      if (a[axis] < 0 || a[axis] > max) return null
      continue
    }
    const t0 = -a[axis] / d,
      t1 = (max - a[axis]) / d
    start = Math.max(start, Math.min(t0, t1))
    end = Math.min(end, Math.max(t0, t1))
  }
  if (start >= end) return null
  const at = (t: number) => ({
    x: Math.max(0, Math.min(width, a.x + t * (b.x - a.x))),
    y: Math.max(0, Math.min(height, a.y + t * (b.y - a.y))),
  })
  return { a: at(start), b: at(end) }
}

// Some exporters leave the entire wall behind a door. Subtract the union
// of collinear openings, including a door spanning multiple wall segments.
function cutOpenings({ a, b }: Segment, portals: Segment[]): Segment[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (length < 0.1) return []
  const dx = (b.x - a.x) / length,
    dy = (b.y - a.y) / length
  const along = (p: Point) => (p.x - a.x) * dx + (p.y - a.y) * dy
  const onLine = (p: Point) => Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) < 0.1
  const at = (t: number) => ({ x: a.x + t * dx, y: a.y + t * dy })
  const gaps: [number, number][] = []
  for (const door of portals) {
    if (!onLine(door.a) || !onLine(door.b)) continue
    const t = along(door.a),
      u = along(door.b)
    if (Math.min(t, u) < length && Math.max(t, u) > 0) gaps.push([Math.min(t, u), Math.max(t, u)])
  }
  const walls: Segment[] = []
  let cursor = 0
  for (const [start, end] of gaps.sort((a, b) => a[0] - b[0])) {
    if (start - cursor >= 0.1) walls.push({ a: at(cursor), b: at(start) })
    cursor = Math.max(cursor, end)
  }
  if (length - cursor >= 0.1) walls.push({ a: at(cursor), b })
  return walls
}

function barrier(line: Segment, kind: Barrier['kind'], open = false): Barrier {
  const round = (p: Point) => ({ x: +p.x.toFixed(3), y: +p.y.toFixed(3) })
  return {
    id: crypto.randomUUID(),
    a: round(line.a),
    b: round(line.b),
    kind,
    open,
    sight: true,
    movement: true,
    locked: false,
    secret: false,
  }
}

export function parseUvtt(text: string) {
  check(
    text.length <= MAX_UVTT_BYTES && new Blob([text]).size <= MAX_UVTT_BYTES,
    'Choose a UVTT file up to 32 MiB.',
  )
  let json: unknown
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('Choose a valid Universal VTT export or paste its complete JSON.')
  }
  const file = record(json, 'Universal VTT export')
  const format = file.format
  // Version identifiers must match exactly, with no numerical tolerance.
  check(
    typeof format === 'number' && [0.2, 0.3].includes(format),
    'Waystone reads Universal VTT versions 0.2 and 0.3.',
  )
  const res = record(file.resolution, 'map resolution')
  const size = xy(res.map_size, 'map size')
  const origin = res.map_origin === undefined ? { x: 0, y: 0 } : xy(res.map_origin, 'map origin')
  const pixels = number(res.pixels_per_grid, 'pixels per grid')
  check(size.x > 0 && size.y > 0 && pixels > 0, 'Map size and grid spacing must be positive.')
  const source = raster(file.image)
  const warnings = new Set<string>()
  const scale = Math.min(
    1,
    MAX_PROTECTED_SIDE / Math.max(source.width, source.height),
    Math.sqrt(MAX_PROTECTED_PIXELS / (source.width * source.height)),
  )
  const width = Math.max(1, Math.floor(source.width * scale))
  const height = Math.max(1, Math.floor(source.height * scale))
  if (scale < 1) warnings.add('The image and geometry will be scaled together to fit the map limit.')
  let cell = pixels
  if (Math.abs(size.x * pixels - source.width) > 1 || Math.abs(size.y * pixels - source.height) > 1) {
    cell = size.x >= size.y ? source.width / size.x : source.height / size.y
    check(
      Math.abs(size.x * cell - source.width) <= 1 && Math.abs(size.y * cell - source.height) <= 1,
      'The image proportions do not match the exported grid. Re-export the map with matching dimensions.',
    )
    warnings.add('The image resolution differs from the export settings. Grid spacing follows the image.')
  }
  cell *= scale
  check(cell >= 8 && cell <= 1024, 'The scaled grid must be 8–1024 pixels per cell. Export a smaller area.')
  const grid: Grid = {
    kind: 'square',
    size: cell,
    offsetX: -(origin.x % 1) * cell || 0,
    offsetY: -(origin.y % 1) * cell || 0,
    color: '#475569',
    opacity: 0.35,
  }
  function point(value: unknown) {
    const p = xy(value, 'map coordinates')
    return { x: (p.x - origin.x) * cell, y: (p.y - origin.y) * cell }
  }
  const context = { width, height, point, warnings }
  const portals = readPortals(file.portals, context)
  let vertices = 0
  function readLines(data: unknown, gaps: Segment[]) {
    const result: Barrier[] = []
    for (const path of list(data, 'wall outline', 8000)) {
      const points = list(path, 'wall vertices', 16000)
      vertices += points.length
      check(
        vertices <= 16000,
        'This export exceeds 16,000 wall points. Simplify the map or export a smaller area.',
      )
      let a: Point | undefined
      for (const item of points) {
        const b = point(item)
        const line = a && clip(a, b, width, height)
        if (line && result.length <= 450) {
          for (const segment of cutOpenings(line, gaps)) result.push(barrier(segment, 'wall'))
        }
        a = b
      }
    }
    return result
  }
  const walls = readLines(file.line_of_sight, portals)
  const objects = readLines(file.objects_line_of_sight, [])
  check(
    walls.length + portals.length <= 450,
    'This map exceeds 450 wall and portal segments. Simplify the walls or export a smaller area.',
  )
  const lights = readLights(file.lights, context)
  const environment = record(file.environment ?? {}, 'environment')
  const ambient = color(environment.ambient_light ?? '#ffffff').rgb
  const baked = environment.baked_lighting ?? false
  check(typeof baked === 'boolean', 'Invalid baked lighting flag.')
  return {
    format,
    image: source.image,
    width,
    height,
    grid,
    walls,
    objects,
    portals,
    lights,
    ambient,
    baked,
    warnings: [...warnings],
  }
}

type ImportContext = { width: number; height: number; point: (p: unknown) => Point; warnings: Set<string> }
function readPortals(items: unknown, { width, height, point, warnings }: ImportContext) {
  const portals: Barrier[] = []
  for (const value of list(items, 'portal', 450)) {
    const portal = record(value, 'portal')
    const bounds = list(portal.bounds, 'portal bounds', 2)
    check(
      bounds.length === 2 && typeof portal.closed === 'boolean',
      'A portal requires two endpoints and an open or closed state.',
    )
    // Bounds are authoritative even for freestanding or rotated openings.
    if (portal.position !== undefined) point(portal.position)
    if (portal.rotation !== undefined) number(portal.rotation, 'portal rotation')
    check(
      portal.freestanding === undefined || typeof portal.freestanding === 'boolean',
      'Invalid freestanding flag.',
    )
    const line = clip(point(bounds[0]), point(bounds[1]), width, height)
    if (line && Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) >= 0.1)
      portals.push(barrier(line, 'door', !portal.closed))
    else warnings.add('Openings outside the map or too short to use were skipped.')
  }
  return portals
}

function readLights(items: unknown, { width, height, point, warnings }: ImportContext) {
  const lights: Light[] = []
  for (const value of list(items, 'light', 1024)) {
    const light = record(value, 'light')
    const p = point(light.position)
    const colorValue = color(light.color ?? '#ffffff')
    const range = number(light.range, 'light range')
    const intensity = number(light.intensity ?? 1, 'light intensity') * colorValue.alpha
    const shadows = light.shadows ?? true
    check(range >= 0 && intensity >= 0 && typeof shadows === 'boolean', 'Invalid light settings.')
    if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) {
      warnings.add('Light sources outside the image were skipped.')
      continue
    }
    if (range > 100 || intensity > 3) warnings.add('Light range is limited to 100 cells and intensity to 3.')
    lights.push({
      ...p,
      id: crypto.randomUUID(),
      range: Math.min(100, range),
      intensity: Math.min(3, intensity),
      color: colorValue.rgb,
      shadows,
      enabled: range > 0 && intensity > 0,
    })
  }
  check(lights.length <= 32, 'This map exceeds 32 lights. Remove some lights or export a smaller area.')
  return lights
}

export type UvttMap = ReturnType<typeof parseUvtt>

export function uvttEnvironment(map: UvttMap, options: UvttOptions): Environment {
  const portals = map.portals.map((p) =>
    p.open && options.openings === 'window'
      ? { ...p, kind: 'window' as const, open: false, sight: false }
      : p,
  )
  const objects =
    options.objects === 'ignore'
      ? []
      : map.objects.map((w) => ({
          ...w,
          kind: 'object' as const,
          sight: options.objects !== 'movement',
          movement: options.objects !== 'sight',
        }))
  const barriers = [...map.walls, ...portals, ...objects]
  check(
    barriers.length <= 450,
    'This map exceeds 450 barriers. Ignore object outlines or export a smaller area.',
  )
  const environment = {
    ...defaultEnvironment(true),
    ambient: map.ambient,
    baked: options.baked,
    lights: map.lights,
    barriers,
  }
  check(
    new Blob([JSON.stringify({ environment, grid: map.grid })]).size < 118000,
    'Scene details exceed the save limit. Ignore object outlines or export a smaller area.',
  )
  return environment
}
