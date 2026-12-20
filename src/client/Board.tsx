import {
  forwardRef,
  memo,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as BoardPointer,
} from 'react'
import { fitPosition, gridLayout, pieceSize, placementPiece, rotatedSize } from '../shared/geometry'
import { groupDestinations } from '../shared/engine'
import { PieceHandles } from './PieceHandles'
import { t } from './i18n'
import { ProtectedMap } from './protectedMap'
import { PROTECTED_MIME } from '../shared/protectedMap'
import { SceneOverlay, type SceneEditor } from './SceneTools'
import { GMWalls } from './SceneOverlay'
import { Illumination, Doors } from './Illumination'
import { blocked, overlapsBarrier } from '../shared/visibility'
import { editCommand, editPiece, type Handle } from './pieceEdit'
import type {
  Asset,
  Command,
  Grid,
  Member,
  Piece,
  Point,
  Preview,
  Scene,
  ServerMessage,
  Snapshot,
  Stroke,
} from '../shared/types'
import './board.css'

type Message = Extract<ServerMessage, { type: 'preview' }>
type AssetUrl = (assetId: string) => string

export interface BoardHandle {
  fit(): void
  zoomIn(): void
  zoomOut(): void
  cancel(): void
  receive(message: Message): void
}

export interface BoardProps {
  snapshot: Snapshot
  editor?: SceneEditor
  previewAs?: string
  fullscreen: boolean
  tool: 'select' | 'pan' | 'ping' | 'draw' | 'erase' | 'place'
  assetId: string | null
  selectedId: string | null
  selectedIds?: Set<string>
  multiple: boolean
  penColor: string
  penWidth: number
  onSelect(id: string | null, additive?: boolean): void
  onCommand(command: Command, onSettled?: () => void): void
  onPreview(event: Preview): void
  onCancel(): void
  onZoom(zoom: number): void
  assetUrl: AssetUrl
  disabled: boolean
}

type Camera = Point & { scale: number }
type Size = { width: number; height: number }
type Ink = Pick<Stroke, 'points' | 'color' | 'width'>
type Cue = { userId: string; event: Preview; expires: number }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
const project = (p: Point, c: Camera) => ({ x: c.x + p.x * c.scale, y: c.y + p.y * c.scale })
const unproject = (p: Point, c: Camera) => ({ x: (p.x - c.x) / c.scale, y: (p.y - c.y) / c.scale })
const inside = (p: Point, s: Size) => p.x >= 0 && p.y >= 0 && p.x <= s.width && p.y <= s.height

function fitted(scene: Size, area: Size, fullscreen = false): Camera {
  const padding = fullscreen ? 0 : 50
  const scale = Math.min(
    Math.max(1, area.width - padding) / scene.width,
    Math.max(1, area.height - padding) / scene.height,
  )
  return { scale, x: (area.width - scene.width * scale) / 2, y: (area.height - scene.height * scale) / 2 }
}

function pathOf(points: Point[]) {
  if (!points.length) return ''
  return 'M' + points.map((p) => p.x + ',' + p.y).join('L') + (points.length === 1 ? 'h0' : '')
}

// Draw a fixed-size tile from the exact lattice used by server-side snapping.
// Include neighboring cells whose lines cross the tile boundary. A fractional
// tile offset keeps shared edges out of the texture seam.
const GridLayer = memo(function GridLayer({ grid, scale }: { grid: Grid; scale: number }) {
  const id = 'grid' + useId()
  const { width, height, centers, vertices } = gridLayout(grid)
  const dx = width * 0.23
  const dy = height * 0.23
  const lines: string[] = []
  for (const center of centers) {
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++) {
        lines.push(
          pathOf(
            vertices.slice(0, vertices.length / 2 + 1).map((v) => ({
              x: v.x + center.x + x * width + dx,
              y: v.y + center.y + y * height + dy,
            })),
          ),
        )
      }
  }
  return (
    <>
      <defs>
        <pattern
          id={id}
          patternUnits="userSpaceOnUse"
          x={grid.offsetX - dx}
          y={grid.offsetY - dy}
          width={width}
          height={height}
        >
          <path
            d={lines.join('')}
            fill="none"
            stroke={grid.color}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeWidth={clamp(1 / scale, 0.5, grid.size / 12)}
          />
        </pattern>
      </defs>
      <rect
        width="100%"
        height="100%"
        opacity={grid.opacity}
        fill={'url(#' + id + ')'}
        pointerEvents="none"
      />
    </>
  )
})

const Sprite = memo(function Sprite({
  piece,
  grid,
  url,
  scale,
  at,
  selected,
  ghost,
}: {
  piece: Piece
  grid: Grid
  url: string
  scale: number
  at?: Point
  selected?: boolean
  ghost?: boolean
}) {
  const clip = 'portrait' + useId()
  const { width, height } = pieceSize(piece, grid)
  const r = width / 2
  const x = -r
  const y = -height / 2
  const token = piece.kind === 'token'
  const rim = width * 0.075
  const location = at ?? piece
  return (
    <g
      transform={`translate(${location.x},${location.y}) rotate(${piece.rotation ?? 0})`}
      data-piece={piece.id}
      data-selected={selected || undefined}
      opacity={ghost ? 0.72 : 1}
      pointerEvents={ghost ? 'none' : undefined}
    >
      {token && (
        <>
          <clipPath id={clip}>
            <circle r={r - rim / 2} />
          </clipPath>
          <circle r={r} fill="#16292c" />
        </>
      )}
      <image
        href={url}
        x={x}
        y={y}
        width={width}
        height={height}
        clipPath={token ? 'url(#' + clip + ')' : undefined}
        preserveAspectRatio={token ? 'xMidYMid slice' : 'none'}
      />
      {token && (
        <>
          <circle r={r - rim / 2} stroke={piece.color} fill="none" strokeWidth={rim} />
          <circle r={r - rim} stroke="white" strokeOpacity=".8" fill="none" strokeWidth={rim / 5} />
          <circle r={r} stroke="#122327" strokeOpacity=".85" fill="none" strokeWidth={rim / 5} />
        </>
      )}
      {(selected || at || ghost) && (
        <g fill="none" pointerEvents="none">
          {[false, true].map((front) => {
            const pad = 3 / scale
            return (
              <rect
                key={String(front)}
                x={x - pad}
                y={y - pad}
                width={width + 2 * pad}
                height={height + 2 * pad}
                rx={token ? r + pad : pad}
                stroke={front ? '#60ebd2' : '#102d31'}
                strokeWidth={(front ? 2 : 4) / scale}
                strokeDasharray={ghost ? `${5 / scale} ${3 / scale}` : undefined}
              />
            )
          })}
        </g>
      )}
    </g>
  )
})

const PenLine = memo(function PenLine({
  stroke,
  id,
  scale,
  selected,
  editable,
}: {
  stroke: Ink
  id?: string
  scale: number
  selected?: boolean
  editable?: boolean
}) {
  const d = pathOf(stroke.points)
  return (
    <g strokeLinecap="round" strokeLinejoin="round" fill="none" data-stroke={id}>
      {selected && <path d={d} stroke="#14b89e" strokeWidth={stroke.width + 5 / scale} opacity=".7" />}
      <path d={d} stroke={stroke.color} strokeWidth={stroke.width} />
      {editable && <path d={d} stroke="transparent" strokeWidth={Math.max(stroke.width, 12 / scale)} />}
    </g>
  )
})

type GraphicProps = { scene: Scene; assets: Asset[]; assetUrl: AssetUrl }
type MapProps = Size & { url: string; onLoadError?: (error: boolean) => void }

function BackgroundImage({ width, height, url, onLoadError }: Readonly<MapProps>) {
  const image = useRef<SVGImageElement>(null)
  useLayoutEffect(() => {
    const element = image.current
    if (!element || !onLoadError) return
    const loaded = () => onLoadError(false)
    const failed = () => onLoadError(true)
    element.addEventListener('load', loaded)
    element.addEventListener('error', failed)
    return () => {
      element.removeEventListener('load', loaded)
      element.removeEventListener('error', failed)
    }
  }, [onLoadError])
  return (
    <image data-background="" ref={image} href={url} width={width} height={height} pointerEvents="none" />
  )
}

type LayerProps = GraphicProps & {
  scale: number
  viewer?: string
  onMapError?: (error: boolean) => void
  gmView?: boolean
  draft?: Piece | null
  selectedId?: string | null
  selectedIds?: Set<string>
  groupPreview?: Map<string, Point>
  ghost?: Piece | null
  editable?: boolean
  erasing?: boolean
  previews?: Cue[]
}

const Layers = memo(function Layers({
  scene,
  viewer,
  onMapError,
  gmView,
  draft,
  assets,
  assetUrl,
  scale,
  selectedId,
  selectedIds,
  groupPreview,
  ghost,
  editable,
  erasing,
  previews = [],
}: LayerProps) {
  const map = assets.find((a) => a.id === scene.backgroundId)
  const Background = map?.mime === PROTECTED_MIME ? ProtectedMap : BackgroundImage
  const moves = new Map<string, Point>()
  for (const { event } of previews) if (event.type === 'drag') moves.set(event.pieceId, event.position)
  groupPreview?.forEach((position, id) => moves.set(id, position))
  function layer(kind: Piece['kind']) {
    return (
      <g pointerEvents={erasing ? 'none' : undefined}>
        {scene.pieces
          .filter((p) => p.kind === kind)
          .map((p) => (
            <Sprite
              key={p.id}
              piece={draft?.id === p.id ? draft : p}
              grid={scene.grid}
              url={assetUrl(p.assetId)}
              scale={scale}
              selected={p.id === selectedId || selectedIds?.has(p.id)}
              at={moves.get(p.id)}
            />
          ))}
        {ghost?.kind === kind && (
          <Sprite piece={ghost} grid={scene.grid} url={assetUrl(ghost.assetId)} scale={scale} ghost />
        )}
      </g>
    )
  }
  return (
    <>
      <rect width={scene.width} height={scene.height} fill="white" />
      {map && (
        <Background
          key={scene.id + ':' + viewer + ':' + map.id}
          url={assetUrl(map.id)}
          width={map.width}
          height={map.height}
          onLoadError={onMapError}
        />
      )}
      {layer('art')}
      {scene.grid.kind !== 'off' && <GridLayer grid={scene.grid} scale={scale} />}
      <g pointerEvents={editable ? 'stroke' : 'none'}>
        {scene.strokes.map((stroke) => (
          <PenLine
            key={stroke.id}
            id={stroke.id}
            stroke={stroke}
            selected={stroke.id === selectedId}
            scale={scale}
            editable={editable}
          />
        ))}
      </g>
      <g pointerEvents="none">
        {previews.map(({ event, userId }) =>
          event.type === 'drawing' ? <PenLine key={userId} stroke={event} scale={scale} /> : null,
        )}
      </g>
      {viewer && scene.environment && (
        <Illumination scene={scene} moves={moves} gm={!!gmView && !scene.optics} />
      )}
      {layer('token')}
    </>
  )
})

const viewBox = (s: Size) => '0 0 ' + s.width + ' ' + s.height

function sizeLabel(piece: Piece) {
  if (piece.kind === 'token') return piece.size + '×'
  return Math.round(piece.size) + ' × ' + Math.round(piece.size / piece.aspect) + ' px'
}

export function SceneGraphic(props: Readonly<GraphicProps>) {
  const { scene } = props
  return (
    <svg viewBox={viewBox(scene)} width="100%" height="100%" role="img" aria-label={scene.name}>
      <svg width={scene.width} height={scene.height} overflow="hidden" aria-label={scene.name}>
        <Layers {...props} scale={Math.min(1, 500 / scene.width)} />
      </svg>
    </svg>
  )
}

function Badge({
  point,
  area,
  text,
  color,
}: Readonly<{ point: Point; area: Size; text: string; color: string }>) {
  const label = Array.from(text).slice(0, 24).join('')
  const width = Math.min(
    area.width - 6,
    21 + Array.from(label).reduce((w, ch) => w + (ch.codePointAt(0)! > 255 ? 12 : 7), 0),
  )
  const x = clamp(point.x - width / 2, 3, area.width - width - 3)
  const y = clamp(point.y, 3, area.height - 26)
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={width} height="23" rx="6" fill="#102126" stroke={color} strokeWidth="1.5" />
      <text x={width / 2} y="15.5" fill="#fff" textAnchor="middle" className="tt-badge">
        {label}
      </text>
    </g>
  )
}

function CueMarkers({
  cues,
  members,
  camera,
  area,
  self,
}: Readonly<{
  cues: Cue[]
  members: Member[]
  camera: Camera
  area: Size
  self: string
}>) {
  // Live drag/pen updates double as pointer samples, saving a second stream.
  const cursors = new Map<string, Point>()
  const pings: Cue[] = []
  for (const cue of cues) {
    const { userId, event } = cue
    if (event.type === 'ping') pings.push(cue)
    if (userId === self) continue
    if (event.type === 'pointer' && event.position) cursors.set(userId, event.position)
    if (event.type === 'drawing' && event.points.length) cursors.set(userId, event.points.at(-1)!)
    if (event.type === 'drag') cursors.set(userId, event.position)
  }
  return (
    <g pointerEvents="none">
      {Array.from(cursors, ([userId, position]) => {
        const m = members.find((member) => member.id === userId)
        const at = project(position, camera)
        if (!m || !inside(at, area)) return null
        return (
          <g key={userId}>
            <path
              transform={`translate(${at.x} ${at.y})`}
              d="M0 0 L6 19 L9 10 L18 9 Z"
              fill={m.color}
              stroke="white"
              strokeWidth="1.6"
              strokeLinejoin="round"
              className="tt-arrow"
            />
            <Badge text={m.name} color={m.color} area={area} point={{ x: at.x + 23, y: at.y + 21 }} />
          </g>
        )
      })}
      {pings.map(({ userId, event, expires }) => {
        const m = members.find((member) => member.id === userId)
        if (!m || event.type !== 'ping') return null
        const { x, y } = project(event.position, camera)
        const cx = area.width / 2,
          cy = area.height / 2
        const dx = x - cx,
          dy = y - cy
        const t = Math.min(1, (cx - 18) / (Math.abs(dx) || 0.01), (cy - 18) / (Math.abs(dy) || 0.01))
        const px = cx + dx * t,
          py = cy + dy * t
        return (
          <g key={userId + ':' + expires} className="tt-ping">
            <g transform={`translate(${px} ${py})`} className="tt-arrow">
              <circle r="19" className="tt-wave" fill="none" stroke={m.color} strokeWidth="3" />
              {t < 1 ? (
                <path
                  d="M11 0L-8 -9L-4 0L-8 9Z"
                  transform={`rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`}
                  fill={m.color}
                  stroke="white"
                  strokeWidth="2"
                />
              ) : (
                <circle r="7" stroke="white" strokeWidth="2" fill={m.color} />
              )}
            </g>
            <Badge
              text={m.name}
              color={m.color}
              area={area}
              point={{ x: px, y: py > 45 ? py - 40 : py + 18 }}
            />
          </g>
        )
      })}
    </g>
  )
}

type GroupGesture = {
  kind: 'group'
  start: Point
  origin: Point
  pieces: Piece[]
  picked: string
  revision: number
  additive: boolean
  moved?: boolean
}
type Gesture =
  | GroupGesture
  | { kind: 'pan'; start: Point; camera: Camera; select?: string | null; additive?: boolean }
  | { kind: 'pinch'; center: Point; span: number; camera: Camera }
  | { kind: 'piece'; piece: Piece; start: Point; offset: Point; lastSent?: Point }
  | { kind: 'edit'; piece: Piece; start: Point; handle: Handle; preview?: Piece }
  | { kind: 'tap'; start: Point; stroke?: string }
  | { kind: 'pen'; points: Point[] }
type GestureOf<K extends Gesture['kind']> = Extract<Gesture, { kind: K }>

function localPoint(e: { clientX: number; clientY: number }, el: SVGSVGElement) {
  const bounds = el.getBoundingClientRect()
  return { x: e.clientX - bounds.left, y: e.clientY - bounds.top }
}

function pieceLabel(piece: Piece, members: Member[]) {
  if (piece.ownerId !== null) return members.find((m) => m.id === piece.ownerId)?.name ?? t('Player')
  if (piece.kind === 'art') return t('GM · Artwork')
  if (piece.color === '#16a34a') return t('GM · Ally')
  if (piece.color === '#f58221') return t('GM · Neutral')
  return t('GM · Red')
}

function addPoint(points: Point[], point: Point, scene: Scene, scale: number) {
  const next = { x: clamp(point.x, 0, scene.width), y: clamp(point.y, 0, scene.height) }
  if (points.length && distance(points.at(-1)!, next) * scale < 1.5) return
  // Keep a continuous stroke within the protocol's 2048-point budget.
  if (points.length === 2048) {
    for (let i = 1; i < 1024; i++) points[i] = points[2 * i]
    points.length = 1024
  }
  points.push(next)
}

export const Board = forwardRef<BoardHandle, BoardProps>(function Board(
  {
    snapshot,
    editor,
    previewAs,
    fullscreen,
    assetUrl,
    assetId,
    selectedId,
    selectedIds,
    multiple,
    tool,
    penColor,
    penWidth,
    onCommand,
    onPreview,
    onSelect,
    onZoom,
    onCancel,
    disabled,
  },
  ref,
) {
  const { scene, assets, me, mobile, online, members } = snapshot
  const gm = me.gm && !mobile && !previewAs
  const [mapError, setMapError] = useState(false)
  const [mapRetry, setMapRetry] = useState(0)
  const element = useRef<SVGSVGElement>(null)
  const [area, setArea] = useState<Size>({ width: 1, height: 1 })
  const [camera, setCamera] = useState<Camera>({ scale: 1, x: 0, y: 0 })
  const current = useRef(camera)
  const contacts = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [cues, setCues] = useState<Cue[]>([])
  const [dragging, setDragging] = useState(false)
  const [draft, setDraft] = useState<Piece | null>(null)
  const [groupPreview, setGroupPreview] = useState<Map<string, Point>>()
  const selected = scene.pieces.find((piece) => piece.id === selectedId)
  const savedCamera = useRef<{ key: string; camera: Camera; area: Size } | null>(null)
  const pointerVisible = useRef(false)
  const lastPreview = useRef(-Infinity)
  const lastPing = useRef(-Infinity)
  const asset = assets.find((a) => a.id === assetId)
  const cameraWidth = scene.width * camera.scale
  const cameraHeight = scene.height * camera.scale

  function changeCamera(next: Camera) {
    const padX = Math.min(50, (scene.width * next.scale) / 2, area.width / 2)
    const padY = Math.min(50, (scene.height * next.scale) / 2, area.height / 2)
    current.current = {
      scale: next.scale,
      x: clamp(next.x, padX - scene.width * next.scale, area.width - padX),
      y: clamp(next.y, padY - scene.height * next.scale, area.height - padY),
    }
    setCamera(current.current)
    setHover(null)
  }

  function zoom(factor: number, anchor?: Point, from = current.current, to?: Point) {
    const origin = anchor ?? { x: area.width / 2, y: area.height / 2 }
    const target = to ?? origin
    const fitScale = fitted(scene, area, fullscreen).scale
    const scale = clamp(from.scale * factor, Math.min(0.25, fitScale / 2), Math.max(6, fitScale * 2))
    const focus = unproject(origin, from)
    changeCamera({ scale, x: target.x - focus.x * scale, y: target.y - focus.y * scale })
  }

  useLayoutEffect(() => {
    const el = element.current!
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) setArea({ width: el.clientWidth, height: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const key = [scene.id, scene.width, scene.height].join(':')
    if (fullscreen && !savedCamera.current) savedCamera.current = { key, camera: current.current, area }
    // The toolbar and sidebar disappear synchronously. Measure the new viewport
    // before painting instead of fitting to the previous frame's dimensions.
    const { clientWidth: width, clientHeight: height } = element.current!
    if (width && height && (width !== area.width || height !== area.height)) {
      setArea({ width, height })
      return
    }
    const saved = savedCamera.current
    if (!fullscreen) savedCamera.current = null
    if (
      !fullscreen &&
      saved?.key === key &&
      saved.area.width === area.width &&
      saved.area.height === area.height
    ) {
      changeCamera(saved.camera)
    } else {
      changeCamera(fitted(scene, area, fullscreen))
    }
  }, [scene.id, scene.width, scene.height, area.width, area.height, fullscreen])

  useEffect(() => {
    if (area.width > 1) onZoom(camera.scale)
  }, [camera.scale, area.width])

  useEffect(() => {
    const el = element.current!
    function wheel(event: WheelEvent) {
      event.preventDefault()
      if (gesture.current) return
      const units = [1, 16, area.height][event.deltaMode] ?? 1
      const point = localPoint(event, el)
      zoom(Math.exp(-clamp(event.deltaY * units, -250, 250) * 0.0018), point)
      if (tool === 'place') setCursor(unproject(point, current.current))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [scene.width, scene.height, area, tool, fullscreen])

  function cue(userId: string, event: Preview) {
    const expires = performance.now() + (event.type === 'ping' ? 2000 : 5000)
    setCues((prev) => {
      if (event.type === 'cancelDrag') {
        return prev.filter(
          (c) => c.userId !== userId || c.event.type !== 'drag' || c.event.pieceId !== event.pieceId,
        )
      }
      const next = prev.filter(
        (c) => c.userId !== userId || c.event.type !== event.type || event.type === 'ping',
      )
      if ((event.type === 'pointer' && !event.position) || (event.type === 'drawing' && !event.points.length))
        return next
      next.push({ userId, event, expires })
      return next
    })
  }

  useEffect(() => {
    const tick = window.setInterval(() => {
      const now = performance.now()
      setCues((prev) => (prev.some((c) => c.expires <= now) ? prev.filter((c) => c.expires > now) : prev))
    }, 200)
    return () => window.clearInterval(tick)
  }, [])

  useEffect(() => {
    setCues((prev) => prev.filter((c) => c.userId === me.id || online.includes(c.userId)))
  }, [online, me.id])

  function publish(event: Preview, immediate = false) {
    const time = performance.now()
    if (disabled || (!immediate && time - lastPreview.current < 80)) return false
    lastPreview.current = time
    if (event.type === 'pointer') pointerVisible.current = !!event.position
    onPreview(event)
    return true
  }

  function hidePointer() {
    if (pointerVisible.current) publish({ type: 'pointer', position: null }, true)
    setHover(null)
    setCursor(null)
  }

  function cancel(notify = true) {
    const action = gesture.current
    setGroupPreview(undefined)
    if (action?.kind === 'edit') setDraft(null)
    if (action?.kind === 'piece' && action.lastSent) {
      const end: Preview = { type: 'cancelDrag', pieceId: action.piece.id }
      if (notify) publish(end, true)
      cue(me.id, end)
    } else if (action?.kind === 'pen') {
      const end: Preview = { type: 'drawing', points: [], color: penColor, width: penWidth }
      if (notify) publish(end, true)
      cue(me.id, end)
    }
    gesture.current = null
    setDragging(false)
  }

  useLayoutEffect(() => {
    cancel(false)
    contacts.current.clear()
    setCues([])
    hidePointer()
  }, [
    scene.id,
    scene.backgroundId,
    scene.width,
    scene.height,
    JSON.stringify(scene.grid),
    me.gm,
    disabled,
    fullscreen,
  ])

  useLayoutEffect(() => {
    const active = gesture.current
    if (active?.kind === 'group' && active.revision !== snapshot.revision) cancel(false)
    setGroupPreview(undefined)
  }, [snapshot.revision])

  useLayoutEffect(() => {
    const active = gesture.current
    if (active?.kind !== 'edit') return
    const before = active.piece
    if (
      selected?.id !== before.id ||
      selected.x !== before.x ||
      selected.y !== before.y ||
      selected.size !== before.size ||
      selected.aspect !== before.aspect ||
      selected.rotation !== before.rotation ||
      !canMove(selected)
    )
      cancel(false)
  }, [selected])

  useEffect(() => {
    cancel()
    const lostFocus = () => {
      contacts.current.clear()
      cancel()
      hidePointer()
    }
    window.addEventListener('blur', lostFocus)
    return () => window.removeEventListener('blur', lostFocus)
  }, [tool, assetId, scene.id])

  useImperativeHandle(ref, () => ({
    fit: () => changeCamera(fitted(scene, area, fullscreen)),
    zoomIn: () => zoom(1.25),
    zoomOut: () => zoom(0.8),
    cancel: () => cancel(),
    receive({ userId, sceneId, event }) {
      if (sceneId !== scene.id || disabled) return
      if (userId === me.id) {
        const action = gesture.current
        if (event.type === 'cancelDrag' && action?.kind === 'piece' && action.piece.id === event.pieceId)
          cancel(false)
      } else {
        cue(userId, event)
      }
    },
  }))

  function placement(at: Point | null): Piece | null {
    if (!at || !asset || asset.kind === 'background' || disabled || tool !== 'place' || !inside(at, scene))
      return null
    const piece = placementPiece(asset, scene)
    const position = fitPosition(scene, piece, at)
    return position && { ...piece, ...position }
  }

  function pointAt(at: Point) {
    if (!inside(at, scene)) return hidePointer()
    if (tool === 'place') setCursor(at)
    publish({ type: 'pointer', position: at })
  }

  function canMove(piece: Piece) {
    return gm || piece.ownerId === me.id
  }

  function target(e: BoardPointer<SVGSVGElement>, kind: 'piece' | 'stroke') {
    return (e.target as Element).closest<SVGElement>('[data-' + kind + ']')?.dataset[kind]
  }

  function updatePinch() {
    const [a, b] = Array.from(contacts.current.values())
    if (b) {
      gesture.current = {
        kind: 'pinch',
        camera: current.current,
        center: midpoint(a, b),
        span: Math.max(distance(a, b), 1),
      }
    } else if (a) {
      gesture.current = { kind: 'pan', camera: current.current, start: a }
    }
  }

  function beginEdit(e: BoardPointer<SVGSVGElement>, screen: Point) {
    if (!selected || disabled || fullscreen || tool !== 'select' || e.button !== 0) return false
    const handle = (e.target as Element).closest<SVGElement>('[data-handle]')?.dataset.handle as
      Handle | undefined
    if (!handle || !(handle === 'rotate' ? canMove(selected) : gm)) return false
    gesture.current = { kind: 'edit', piece: selected, handle, start: screen }
    hidePointer()
    return true
  }

  function beginSelection(e: BoardPointer<SVGSVGElement>, start: Point, p: Point, stroke?: string) {
    const additive = multiple || e.shiftKey || e.ctrlKey || e.metaKey
    const id = target(e, 'piece')
    const piece = scene.pieces.find((item) => item.id === id)
    if (piece && selectedIds?.has(piece.id) && selectedIds.size > 1) {
      const pieces = scene.pieces.filter((item) => selectedIds.has(item.id) && canMove(item))
      if (pieces.length !== selectedIds.size) return
      gesture.current = {
        kind: 'group',
        start,
        origin: p,
        pieces,
        picked: piece.id,
        revision: snapshot.revision,
        additive,
      }
      hidePointer()
      return
    }

    const cam = current.current
    if (piece && additive && !selectedIds?.has(piece.id)) {
      gesture.current = { kind: 'pan', start, camera: cam, select: piece.id, additive: true }
    } else if (piece && canMove(piece)) {
      gesture.current = {
        kind: 'piece',
        start,
        piece,
        offset: { x: piece.x - p.x, y: piece.y - p.y },
      }
    } else {
      gesture.current = {
        kind: 'pan',
        start,
        camera: cam,
        select: piece?.id ?? (multiple ? null : stroke) ?? null,
      }
    }
    pointAt(p)
  }

  function pointerDown(e: BoardPointer<SVGSVGElement>) {
    if (e.button !== 0 && e.button !== 1) return
    e.currentTarget.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)
    const screen = localPoint(e, e.currentTarget)
    const pointers = contacts.current
    pointers.set(e.pointerId, screen)
    setHover(null)
    if (pointers.size >= 2) {
      cancel()
      hidePointer()
      updatePinch()
      return
    }
    if (beginEdit(e, screen)) return
    const cam = current.current
    const p = unproject(screen, cam)
    const stroke = gm ? target(e, 'stroke') : undefined
    if (disabled || e.button === 1 || tool === 'pan' || !inside(p, scene)) {
      gesture.current = { kind: 'pan', start: screen, camera: cam }
    } else if (tool === 'select') {
      return beginSelection(e, screen, p, stroke)
    } else if (gm && tool === 'draw') {
      const points = [p]
      const event: Preview = { type: 'drawing', points, width: penWidth, color: penColor }
      gesture.current = { kind: 'pen', points }
      publish(event, true)
      cue(me.id, event)
      return
    } else {
      gesture.current = { kind: 'tap', start: screen, stroke }
    }
    pointAt(p)
  }

  function groupMove(action: GroupGesture, p: Point) {
    if (action.revision !== snapshot.revision) return null
    const delta = { x: p.x - action.origin.x, y: p.y - action.origin.y }
    const positions = groupDestinations(scene, action.pieces, delta, gm)
    return positions && { delta, positions }
  }

  function dragPosition({ piece, offset }: GestureOf<'piece'>, p: Point) {
    const position = fitPosition(scene, piece, { x: p.x + offset.x, y: p.y + offset.y })
    if (!position || (!gm && blocked(scene, piece, position)) || overlapsBarrier(scene, piece, position))
      return null
    return position
  }

  function previewDrag(action: GestureOf<'piece'>, p: Point) {
    // Keep the last valid sight and carried lights while the pointer is
    // beyond a wall. The server independently checks the final drop.
    const position = dragPosition(action, p)
    if (!position) return
    const last = action.lastSent
    const start = !last
    const event: Preview = { type: 'drag', pieceId: action.piece.id, position, start }
    cue(me.id, event)
    // On snapped boards many input samples resolve to the same point.
    // Renew an active drag lease well inside its five-second lifetime.
    if (last?.x === position.x && last.y === position.y && performance.now() - lastPreview.current < 2000)
      return
    if (publish(event, start)) action.lastSent = position
  }

  function editedPiece(action: GestureOf<'edit'>, p: Point, shift: boolean) {
    return editPiece(scene, action.piece, action.handle, unproject(action.start, current.current), p, shift)
  }

  function drag(
    action: GestureOf<'group' | 'piece' | 'edit' | 'pan'>,
    p: Point,
    screen: Point,
    shift: boolean,
  ) {
    setDragging(true)
    switch (action.kind) {
      case 'group': {
        action.moved = true
        const move = groupMove(action, p)
        if (move) setGroupPreview(move.positions)
        break
      }
      case 'edit': {
        const next = editedPiece(action, p, shift)
        if (next) {
          action.preview = next
          setDraft(next)
        }
        break
      }
      case 'pan':
        changeCamera({
          x: action.camera.x + screen.x - action.start.x,
          y: action.camera.y + screen.y - action.start.y,
          scale: action.camera.scale,
        })
        break
      case 'piece':
        previewDrag(action, p)
        break
    }
  }

  function pointerMove(e: BoardPointer<SVGSVGElement>) {
    const screen = localPoint(e, e.currentTarget)
    const p = unproject(screen, current.current)
    const pointers = contacts.current
    const action = gesture.current
    const held = pointers.has(e.pointerId)
    if (held) pointers.set(e.pointerId, screen)
    if (!action) {
      if (e.pointerType === 'touch' && !held) return
      setHover(tool === 'select' ? (target(e, 'piece') ?? null) : null)
      pointAt(p)
      return
    }
    if (held) updateGesture(action, e, p, screen)
  }

  function updateGesture(action: Gesture, e: BoardPointer<SVGSVGElement>, p: Point, screen: Point) {
    if (action.kind === 'pinch') {
      const [a, b] = Array.from(contacts.current.values())
      if (b) zoom(distance(a, b) / action.span, action.center, action.camera, midpoint(a, b))
      return
    }
    if (action.kind === 'pen') {
      addPoint(action.points, p, scene, camera.scale)
      const event: Preview = { type: 'drawing', points: action.points, width: penWidth, color: penColor }
      cue(me.id, event)
      publish(event)
      return
    }
    if (distance(screen, action.start) < 3 && !dragging) return
    if (action.kind === 'tap') {
      // Starting a pan instead of a tap should never ping or place a token.
      if (e.pointerType === 'touch' && distance(screen, action.start) < 8) return
      gesture.current = { kind: 'pan', camera: current.current, start: action.start }
      setCursor(null)
      return
    }
    drag(action, p, screen, e.shiftKey)
  }

  function finishGroup(action: GroupGesture, p: Point) {
    if (!action.moved) {
      onSelect(action.picked, action.additive)
      return
    }
    const move = groupMove(action, p)
    if (!move || action.pieces.every((piece) => distance(piece, move.positions.get(piece.id)!) < 1e-7)) {
      setGroupPreview(undefined)
      return
    }
    setGroupPreview(move.positions)
    onCommand(
      { type: 'moveGroup', pieceIds: action.pieces.map((piece) => piece.id), delta: move.delta },
      () => setGroupPreview((current) => (current === move.positions ? undefined : current)),
    )
  }

  function finishEdit(action: GestureOf<'edit'>, p: Point, shift: boolean) {
    setDraft(null)
    if (!action.preview || selected?.id !== action.piece.id || !canMove(selected)) return
    const next = editedPiece(action, p, shift) ?? action.preview
    if (
      next.size !== selected.size ||
      next.aspect !== selected.aspect ||
      (next.rotation ?? 0) !== (selected.rotation ?? 0)
    )
      onCommand(editCommand(next, action.handle))
  }

  function finishPiece(action: GestureOf<'piece'>, p: Point) {
    const { piece, lastSent } = action
    if (lastSent) {
      const position = dragPosition(action, p)
      if (position) {
        // Keep the accepted local view until the snapshot arrives. Clear
        // only this drop, since a new drag may already be in progress.
        const drop: Preview = { type: 'drag', pieceId: piece.id, position }
        cue(me.id, drop)
        onCommand({ type: 'move', pieceId: piece.id, position }, () => {
          setCues((prev) => prev.filter((c) => c.event !== drop))
        })
      } else {
        const end: Preview = { type: 'cancelDrag', pieceId: piece.id }
        cue(me.id, end)
        publish(end, true)
      }
    }
    if (!lastSent || !multiple) onSelect(piece.id, multiple)
  }

  function finishTap(action: GestureOf<'tap'>, p: Point) {
    if (!inside(p, scene)) return
    if (tool === 'erase' && action.stroke && gm) {
      onCommand({ type: 'erase', strokeId: action.stroke })
    } else if (tool === 'ping') {
      const now = performance.now()
      if (now - lastPing.current >= 1000) {
        lastPing.current = now
        const event: Preview = { type: 'ping', position: p }
        cue(me.id, event)
        publish(event, true)
      }
      onCancel()
    } else if (tool === 'place' && assetId) {
      const drop = placement(p)
      if (drop) {
        onCommand({ type: 'place', assetId, position: { x: drop.x, y: drop.y } })
        onCancel()
      } else if (asset) {
        // Ask the server for the same actionable fit error used by a move.
        onCommand({ type: 'place', assetId, position: p })
      }
    }
  }

  function pointerUp(e: BoardPointer<SVGSVGElement>) {
    if (!contacts.current.delete(e.pointerId)) return
    const screen = localPoint(e, e.currentTarget)
    const p = unproject(screen, current.current)
    const action = gesture.current
    gesture.current = null
    setDragging(false)
    if (e.pointerType === 'touch' || !inside(screen, area)) hidePointer()
    if (!action || disabled) return
    switch (action.kind) {
      case 'pinch':
        updatePinch()
        break
      case 'pan':
        if (action.select !== undefined && !dragging) onSelect(action.select, action.additive)
        break
      case 'group':
        finishGroup(action, p)
        break
      case 'edit':
        finishEdit(action, p, e.shiftKey)
        break
      case 'piece':
        finishPiece(action, p)
        break
      case 'pen':
        addPoint(action.points, p, scene, camera.scale)
        cue(me.id, { type: 'drawing', points: [], width: penWidth, color: penColor })
        onCommand({ type: 'draw', points: action.points, width: penWidth, color: penColor })
        break
      case 'tap':
        finishTap(action, p)
        break
    }
  }

  function selectionDisplay() {
    const handles =
      selected &&
      canMove(selected) &&
      tool === 'select' &&
      !disabled &&
      !fullscreen &&
      (!dragging || draft) &&
      !cues.some(({ event }) => event.type === 'drag' && event.pieceId === selected.id)
        ? (draft ?? selected)
        : null
    const inspect =
      tool === 'select' && !dragging && !disabled
        ? scene.pieces.find((p) => p.id === (hover ?? selectedId))
        : undefined
    const labelPoint = inspect && project(inspect, camera)
    const canGrab = inspect && canMove(inspect)
    const idleMode = tool === 'select' && canGrab && hover ? 'grab' : tool
    const mode = dragging ? 'drag' : idleMode
    return { handles, inspect, labelPoint, mode }
  }

  const { handles, inspect, labelPoint, mode } = selectionDisplay()
  const preview = placement(cursor)
  // Pointer-only packets should not reconcile the scene's layer tree.
  const previews = useMemo(
    () => cues.filter((c) => c.event.type === 'drag' || c.event.type === 'drawing'),
    [cues],
  )

  function sceneOverlays() {
    const editingGeometry = editor && editor.mode !== 'none'
    return (
      <>
        {gm && (!editingGeometry || fullscreen || disabled) && <GMWalls scene={scene} scale={camera.scale} />}
        {!fullscreen && (previewAs || (!disabled && tool === 'select' && !editingGeometry)) && (
          <Doors
            scene={scene}
            user={previewAs || me.id}
            gm={gm}
            act={onCommand}
            scale={camera.scale}
            readOnly={!!previewAs}
          />
        )}
        {editor && gm && !fullscreen && !disabled && (
          <SceneOverlay key={scene.id + editor.mode} editor={editor} scale={camera.scale} />
        )}
      </>
    )
  }

  return (
    <div className="tt-viewport">
      <div
        className="tt-paper"
        style={{ left: camera.x, top: camera.y, width: cameraWidth, height: cameraHeight }}
      />
      <svg
        ref={element}
        width="100%"
        height="100%"
        className="tt-board"
        data-tool={mode}
        role="application"
        aria-label={t('{name} tabletop', { name: scene.name })}
        tabIndex={0}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerLeave={hidePointer}
        onLostPointerCapture={(e) => {
          if (contacts.current.has(e.pointerId)) {
            contacts.current.clear()
            cancel()
            hidePointer()
          }
        }}
        onKeyDown={(e) => {
          if (gesture.current || e.metaKey || e.ctrlKey || e.altKey) return
          const cam = current.current
          switch (e.key) {
            case '+':
            case '=':
              zoom(1.25)
              break
            case '-':
              zoom(0.8)
              break
            case '0':
              changeCamera(fitted(scene, area, fullscreen))
              break
            case 'ArrowLeft':
              changeCamera({ ...cam, x: cam.x + 45 })
              break
            case 'ArrowRight':
              changeCamera({ ...cam, x: cam.x - 45 })
              break
            case 'ArrowUp':
              changeCamera({ ...cam, y: cam.y + 45 })
              break
            case 'ArrowDown':
              changeCamera({ ...cam, y: cam.y - 45 })
              break
            default:
              return
          }
          e.preventDefault()
        }}
      >
        <svg
          aria-label={scene.name}
          x={camera.x}
          y={camera.y}
          width={cameraWidth}
          height={cameraHeight}
          viewBox={viewBox(scene)}
          overflow="hidden"
        >
          <Layers
            scene={scene}
            viewer={me.id + ':' + mapRetry}
            gmView={me.gm && !mobile}
            onMapError={setMapError}
            draft={draft}
            assets={assets}
            assetUrl={assetUrl}
            scale={camera.scale}
            selectedId={selectedId}
            selectedIds={selectedIds}
            groupPreview={groupPreview}
            editable={gm}
            erasing={tool === 'erase'}
            ghost={preview}
            previews={previews.length ? previews : undefined}
          />
          {sceneOverlays()}
        </svg>
        {handles && (
          <PieceHandles
            piece={handles}
            grid={scene.grid}
            center={project(handles, camera)}
            scale={camera.scale}
            gm={gm}
          />
        )}
        {draft && (
          <g pointerEvents="none">
            <Badge
              text={
                gesture.current?.kind === 'edit' && gesture.current.handle === 'rotate'
                  ? (draft.rotation ?? 0) + '°'
                  : sizeLabel(draft)
              }
              area={area}
              color="#60ebd2"
              point={{ x: project(draft, camera).x, y: project(draft, camera).y - 12 }}
            />
          </g>
        )}
        {!fullscreen && inspect && labelPoint && inside(labelPoint, area) && (
          <g pointerEvents="none">
            <Badge
              text={pieceLabel(inspect, members)}
              color={inspect.color || '#60ebd2'}
              area={area}
              point={{
                x: labelPoint.x,
                y:
                  labelPoint.y -
                  (rotatedSize(inspect, scene.grid).height * camera.scale) / 2 -
                  (handles ? 76 : 34),
              }}
            />
          </g>
        )}
        {!fullscreen && <CueMarkers cues={cues} members={members} camera={camera} area={area} self={me.id} />}
      </svg>
      {mapError && scene.backgroundId && (
        <div className="toast" role="alert">
          {t('Couldn’t load the map.')}
          <button onClick={() => setMapRetry((n) => n + 1)}>{t('Retry map')}</button>
        </div>
      )}
    </div>
  )
})
