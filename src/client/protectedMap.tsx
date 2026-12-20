import { useEffect, useRef } from 'react'
import {
  HIDDEN,
  mapLayout,
  MAX_PROTECTED_BYTES,
  readDirectory,
  RETAIN,
  tileLength,
  TILE_SIZE,
} from '../shared/protectedMap'

// New imports are a single optimized raster. Keep decoding existing map
// packages so saved scenes do not require a second upload or migration.
export function encodeBackground(canvas: HTMLCanvasElement) {
  mapLayout(canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('Could not encode the background.'))
        if (blob.size > MAX_PROTECTED_BYTES)
          return reject(new Error('Reduce the map resolution to fit within 20 MiB.'))
        resolve(blob)
      },
      'image/webp',
      0.92,
    ),
  )
}

type Props = {
  url: string
  width: number
  height: number
  thumbnail?: boolean
  onLoadError?: (error: boolean) => void
}

async function paint(canvas: HTMLCanvasElement, props: Props, known: Uint8Array, signal: AbortSignal) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not open the map.')
  const address = new URL(props.url, location.href)
  if (known.some(Boolean))
    address.searchParams.set('known', Array.from(known, (n) => n.toString(16)).join(''))
  const response = await fetch(address, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Could not load the map.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  await paintTiles(ctx, bytes, props, known, signal)
}

type TileTarget = Pick<CanvasRenderingContext2D, 'drawImage' | 'clearRect'> & {
  canvas: Pick<HTMLCanvasElement, 'width' | 'height'>
}

export async function paintTiles(
  ctx: TileTarget,
  bytes: Uint8Array<ArrayBuffer>,
  { width, height, thumbnail }: Pick<Props, 'width' | 'height' | 'thumbnail'>,
  known: Uint8Array,
  signal: AbortSignal,
  decode: (data: Blob) => Promise<ImageBitmap> = (data) => createImageBitmap(data),
) {
  const packet = readDirectory(bytes)
  if (packet.width !== width || packet.height !== height) throw new Error('The map changed.')

  const drawTile = async (data: Blob, index: number, x: number, y: number) => {
    const tile = await decode(data)
    try {
      if (signal.aborted) return
      if (thumbnail) ctx.drawImage(tile, 0, 0, ctx.canvas.width, ctx.canvas.height)
      else ctx.drawImage(tile, x, y)
      known[index >> 2] |= 1 << (index % 4)
    } finally {
      tile.close()
    }
  }

  // Only allocate the next group once all bitmaps in the prior one are closed.
  const drawBatch = async (index: number, offset: number): Promise<void> => {
    signal.throwIfAborted()
    const batch: Promise<void>[] = []
    let start = offset
    let i = index
    for (; i < packet.count && batch.length < 32; i++) {
      const size = tileLength(packet.directory, i)
      if (size === RETAIN) continue
      const bit = 1 << (i % 4)
      const x = (i % packet.columns) * TILE_SIZE
      const y = Math.floor(i / packet.columns) * TILE_SIZE
      if (size === HIDDEN) {
        if (!thumbnail && known[i >> 2] & bit) ctx.clearRect(x, y, TILE_SIZE, TILE_SIZE)
        known[i >> 2] &= ~bit
        continue
      }
      const data = new Blob([bytes.subarray(start, start + size)])
      start += size
      batch.push(drawTile(data, i, x, y))
    }
    await Promise.all(batch)
    if (i < packet.count) await drawBatch(i, start)
  }
  await drawBatch(0, packet.headerBytes)
}

function MapCanvas(props: Readonly<Props>) {
  const { width, height, url, thumbnail } = props
  const ref = useRef<HTMLCanvasElement>(null)
  const held = useRef<Uint8Array | null>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')
    const controller = new AbortController()
    if (!held.current) {
      const { count, columns, rows } = mapLayout(width, height)
      held.current = new Uint8Array(Math.ceil(count / 4))
      if (thumbnail) {
        // The library only needs a centre crop. Skip every other tile.
        const middle = Math.floor((rows - 1) / 2) * columns + Math.floor((columns - 1) / 2)
        held.current.fill(15)
        held.current[middle >> 2] &= ~(1 << (middle % 4))
      }
    }
    const known = held.current
    delete canvas.dataset.mapError
    props.onLoadError?.(false)
    const load = () =>
      void paint(canvas, props, known, controller.signal).catch(() => {
        if (controller.signal.aborted) return
        controller.abort()
        held.current = null
        ctx?.clearRect(0, 0, canvas.width, canvas.height)
        canvas.dataset.mapError = 'true'
        props.onLoadError?.(true)
      })
    if (thumbnail && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          load()
        }
      })
      observer.observe(canvas)
      return () => {
        observer.disconnect()
        controller.abort()
      }
    }
    load()
    return () => controller.abort()
  }, [url, width, height, thumbnail])
  return thumbnail ? (
    <canvas
      ref={ref}
      inert
      width={TILE_SIZE}
      height={TILE_SIZE}
      style={{ width: 35, height: 35, borderRadius: 5 }}
    />
  ) : (
    <foreignObject width={width} height={height} pointerEvents="none">
      <canvas ref={ref} width={width} height={height} style={{ display: 'block' }} inert />
    </foreignObject>
  )
}

/** Decode the active scene's entire package once, independently of local vision. */
export function ProtectedMap(props: Readonly<Props>) {
  return <MapCanvas key={[props.url, props.width, props.height, props.thumbnail].join(':')} {...props} />
}
