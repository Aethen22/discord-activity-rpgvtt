import type { Fog, Point, Scene } from './types'
import { TILE_SIZE } from './protectedMap'

// This compact bitmap is only a save format for remembered terrain and manual
// brushes. Live vision, lights and piece permissions use continuous geometry.
export function layout(s: Scene) {
  const step = Math.max(2, Math.ceil(Math.max(s.width, s.height) / 640))
  const width = Math.ceil(s.width / step),
    height = Math.ceil(s.height / step)
  return { step, width, height, size: width * height }
}
export const blankFog = (): Fog => ({ explored: {}, revealed: '', concealed: '' })
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
export function pack(mask: Uint8Array) {
  // Alternating off/on runs, with 5 bits of payload per character.
  let text = '~',
    bit = 0,
    from = 0
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === bit) continue
    let length = i - from
    while (length >= 32) {
      text += alphabet[32 + (length & 31)]
      length >>= 5
    }
    text += alphabet[length]
    bit ^= 1
    from = i
  }
  return text === '~' ? '' : text
}
const decoded = new WeakMap<Scene, Map<string, Uint8Array>>()
export function readMask(s: Scene, text: string) {
  let bucket = decoded.get(s)
  if (!bucket) {
    bucket = new Map()
    decoded.set(s, bucket)
  }
  const existing = bucket.get(text)
  if (existing) return existing
  const { width, step, size } = layout(s)
  const values = new Uint8Array(size)
  if (text.startsWith('~')) {
    decodeRuns(text, values)
  } else if (text) {
    // Older scenes stored one bit per 48-pixel background tile.
    const columns = Math.ceil(s.width / TILE_SIZE),
      rows = Math.ceil(s.height / TILE_SIZE)
    for (let i = 0; i < size; i++) {
      const x = Math.min(columns - 1, Math.floor((((i % width) + 0.5) * step) / TILE_SIZE))
      const y = Math.min(rows - 1, Math.floor(((Math.floor(i / width) + 0.5) * step) / TILE_SIZE))
      const index = y * columns + x
      if (Number.parseInt(text[index >> 2], 16) & (1 << (index & 3))) values[i] = 1
    }
  }
  bucket.set(text, values)
  return values
}

function decodeRuns(text: string, values: Uint8Array) {
  let start = 0,
    bit = 0,
    length = 0,
    shift = 0
  for (let i = 1; i < text.length; i++) {
    const code = alphabet.indexOf(text[i])
    length |= (code & 31) << shift
    if (code >= 32) {
      shift += 5
      continue
    }
    if (bit) values.fill(1, start, start + length)
    bit ^= 1
    start += length
    length = 0
    shift = 0
  }
  if (bit) values.fill(1, start)
}
export function inMask(s: Scene, mask: string, p: Point) {
  if (!mask || p.x < 0 || p.y < 0 || p.x > s.width || p.y > s.height) return false
  const { width, height, step } = layout(s)
  return !!readMask(s, mask)[
    Math.min(height - 1, Math.floor(p.y / step)) * width + Math.min(width - 1, Math.floor(p.x / step))
  ]
}

export function maskPath(s: Scene, text: string) {
  if (!text) return ''
  const { step, width, height } = layout(s)
  const data = readMask(s, text)
  let path = ''
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!data[y * width + x]) continue
      const start = x
      while (x + 1 < width && data[y * width + x + 1]) x++
      path +=
        'M' +
        start * step +
        ' ' +
        y * step +
        'h' +
        (x - start + 1) * step +
        'v' +
        step +
        'H' +
        start * step +
        'Z'
    }
  return path
}

function concealMemories(s: Scene, explored: Fog['explored'], concealed: Uint8Array) {
  for (const [key, text] of Object.entries(explored)) {
    const memory = readMask(s, text).slice()
    for (let i = 0; i < memory.length; i++) if (concealed[i]) memory[i] = 0
    explored[key] = pack(memory)
  }
}

export function paintFog(
  s: Scene,
  mode: 'reveal' | 'conceal' | 'reset' | 'clear',
  points: Point[],
  radius: number,
): Fog {
  if (mode === 'reset') return blankFog()
  const old = s.fog ?? blankFog()
  const { width, height, step } = layout(s)
  const revealed = readMask(s, old.revealed).slice(),
    concealed = readMask(s, old.concealed).slice()
  for (const p of points) {
    const start = Math.max(0, Math.floor((p.y - radius) / step)),
      end = Math.min(height, Math.ceil((p.y + radius) / step))
    for (let y = start; y < end; y++) {
      const h = radius ** 2 - ((y + 0.5) * step - p.y) ** 2
      if (h < 0) continue
      const w = Math.sqrt(h)
      const left = y * width + Math.max(0, Math.ceil((p.x - w) / step - 0.5))
      const right = y * width + Math.min(width, Math.floor((p.x + w) / step + 0.5))
      revealed.fill(Number(mode === 'reveal'), left, right)
      concealed.fill(Number(mode === 'conceal'), left, right)
    }
  }
  const explored = { ...old.explored }
  if (mode === 'conceal') concealMemories(s, explored, concealed)
  return { explored, revealed: pack(revealed), concealed: pack(concealed) }
}

// Checkpoint a committed view with scanlines. Pointer samples and local
// previews never save exploration or send a bitmap to the server.
export function rasterize(s: Scene, polygons: Point[][]) {
  const { step, width, height, size } = layout(s)
  const output = new Uint8Array(size)
  for (const polygon of polygons) {
    const rows: number[][] = []
    for (let i = 0; i < polygon.length; i++) {
      let a = polygon[i],
        b = polygon[(i + 1) % polygon.length]
      if (a.y > b.y) [a, b] = [b, a]
      const end = Math.min(height, Math.ceil(b.y / step - 0.5))
      for (let y = Math.max(0, Math.ceil(a.y / step - 0.5)); y < end; y++) {
        const x = a.x + ((b.x - a.x) * ((y + 0.5) * step - a.y)) / (b.y - a.y)
        rows[y] ??= []
        rows[y].push(Math.min(width, Math.max(0, Math.ceil(x / step - 0.5))))
      }
    }
    rows.forEach((xs, y) => {
      xs.sort((a, b) => a - b)
      for (let i = 1; i < xs.length; i += 2) output.fill(1, y * width + xs[i - 1], y * width + xs[i])
    })
  }
  return output
}

export function checkpoint(
  s: Scene,
  previous: string,
  normal: Uint8Array,
  lamps?: Uint8Array,
  los?: Uint8Array,
) {
  const memory = readMask(s, previous).slice()
  const reveal = readMask(s, s.fog?.revealed ?? ''),
    conceal = readMask(s, s.fog?.concealed ?? '')
  for (let i = 0; i < memory.length; i++) {
    if (conceal[i]) memory[i] = 0
    else if (normal[i] || reveal[i] || (lamps?.[i] && los?.[i])) memory[i] = 1
  }
  return pack(memory)
}
