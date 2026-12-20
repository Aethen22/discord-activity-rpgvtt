import { memo, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { maskPath } from '../shared/exploration'
import { currentLanguage, t } from './i18n'
import type { Barrier, Lamp, Light, Point, Scene } from '../shared/types'
import { midpoint } from '../shared/visibility'
import { moveWall, snapVertex } from '../shared/wallSnap'
import type { SceneEditor } from './SceneTools'

type Mode = SceneEditor['mode']
type Brush = 'reveal' | 'conceal' | 'clear'
type Change =
  | { type: 'light'; light: Light }
  | { type: 'barrier'; barrier: Barrier }
  | { type: 'fog'; mode: Brush; points: Point[]; radius: number }
type Drag = {
  pointer: number
  start: Point
  original: Change
  handle: 'a' | 'b' | 'move'
  creating: boolean
  parent?: Barrier
}

export function newLamp(): Lamp {
  return { color: '#ffc67e', range: 5, intensity: 1, shadows: true, enabled: true }
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const isBrush = (mode: Mode): mode is Brush => mode === 'reveal' || mode === 'conceal' || mode === 'clear'
const brushColor = { reveal: '#19c999', conceal: '#dd5e63', clear: '#68bafc' }

function point(e: PointerEvent<SVGGElement>, scene: Scene) {
  const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse())
  return { x: clamp(local.x, 0, scene.width), y: clamp(local.y, 0, scene.height) }
}

function nearest(b: Barrier, p: Point) {
  const dx = b.b.x - b.a.x,
    dy = b.b.y - b.a.y
  const t = clamp(((p.x - b.a.x) * dx + (p.y - b.a.y) * dy) / (dx * dx + dy * dy), 0, 1)
  return { x: b.a.x + t * dx, y: b.a.y + t * dy }
}

// A portal drawn over a wall must lie on its exact line so the opening
// actually interrupts the underlying wall. Other edges join nearby endpoints.
function snap(scene: Scene, p: Point, scale: number, portal: boolean, ignore = '') {
  let best = 8 / scale
  let target = p
  let parent: Barrier | undefined
  for (const barrier of scene.environment?.barriers ?? []) {
    if (barrier.id === ignore) continue
    const cut = portal && barrier.kind === 'wall'
    for (const point of cut ? [nearest(barrier, p)] : [barrier.a, barrier.b]) {
      const d = dist(point, p)
      if (d < best) {
        best = d
        target = point
        parent = cut ? barrier : undefined
      }
    }
  }
  return { target, parent }
}

function selectGeometry(e: PointerEvent<SVGGElement>, editor: SceneEditor, start: Point): Drag | null {
  const el = e.target as SVGElement
  const id = el.closest<SVGElement>('[data-geometry]')?.dataset.geometry
  const part = el.closest<SVGElement>('[data-endpoint]')?.dataset.endpoint
  const barrier = editor.environment.barriers.find((b) => b.id === id)
  const light = editor.environment.lights.find((l) => l.id === id)
  editor.select(id ?? '')
  const base = { pointer: e.pointerId, start, creating: false }
  if (barrier)
    return {
      ...base,
      original: { type: 'barrier', barrier },
      handle: part === 'a' || part === 'b' ? part : 'move',
    }
  if (light) return { ...base, handle: 'move', original: { type: 'light', light } }
  return null
}

function startDrag(e: PointerEvent<SVGGElement>, editor: SceneEditor, p: Point, scale: number): Drag | null {
  const { scene, mode, environment } = editor
  if (mode === 'select') return selectGeometry(e, editor, p)
  const base = { pointer: e.pointerId, start: p, creating: true, handle: 'move' as const }
  if (isBrush(mode)) {
    if (!environment.features.fog) return null
    return {
      ...base,
      original: { type: 'fog', mode, points: [p], radius: Math.min(4096, editor.radius * scene.grid.size) },
    }
  }
  if (mode === 'none') return null
  const id = crypto.randomUUID()
  if (mode === 'light') return { ...base, original: { type: 'light', light: { ...newLamp(), id, ...p } } }
  const { target: a, parent } =
    mode === 'wall' && environment.snapWalls && scene.grid.kind !== 'off'
      ? { target: snapVertex(scene, p), parent: undefined }
      : snap(scene, p, scale, mode !== 'wall')
  if (!a) return null
  const barrier: Barrier = {
    id,
    a,
    b: a,
    kind: mode,
    open: false,
    locked: false,
    secret: false,
    sight: mode !== 'window',
    movement: true,
  }
  return { ...base, parent, handle: 'b', original: { type: 'barrier', barrier } }
}

// Interpolate coalesced input, send one bounded command on release.
function extendBrush(change: Extract<Change, { type: 'fog' }>, p: Point, scale: number): Change {
  const { points, radius } = change
  const a = points.at(-1)!
  const distance = dist(a, p)
  const count = Math.ceil(distance / Math.max(radius * 0.5, 2))
  if (distance * scale > 1) {
    for (let i = 1; i <= count && points.length < 512; i++) {
      points.push({ x: a.x + ((p.x - a.x) * i) / count, y: a.y + ((p.y - a.y) * i) / count })
    }
  }
  return { ...change }
}

function gridEndpoint(scene: Scene, p: Point, anchor: Point, shift: boolean) {
  const axis = Math.abs(p.x - anchor.x) > Math.abs(p.y - anchor.y) ? 'y' : 'x'
  const locked = shift ? snapVertex(scene, { ...p, [axis]: anchor[axis] }, axis) : null
  return locked ?? snapVertex(scene, p)
}

function translateBarrier(scene: Scene, barrier: Barrier, dx: number, dy: number, useGrid: boolean) {
  const { a, b } = barrier
  const x = clamp(dx, -Math.min(a.x, b.x), scene.width - Math.max(a.x, b.x))
  const y = clamp(dy, -Math.min(a.y, b.y), scene.height - Math.max(a.y, b.y))
  if (useGrid) return moveWall(scene, barrier, x, y)
  return { ...barrier, a: { x: a.x + x, y: a.y + y }, b: { x: b.x + x, y: b.y + y } }
}

function stretch(drag: Drag, p: Point, scene: Scene, scale: number, shift: boolean): Change {
  const change = drag.original
  if (change.type === 'fog') return extendBrush(change, p, scale)
  const dx = p.x - drag.start.x,
    dy = p.y - drag.start.y
  if (change.type === 'light') {
    const { light } = change
    return {
      type: 'light',
      light: { ...light, x: clamp(light.x + dx, 0, scene.width), y: clamp(light.y + dy, 0, scene.height) },
    }
  }
  const { barrier } = change
  const { a, b } = barrier
  const useGrid = barrier.kind === 'wall' && !!scene.environment?.snapWalls && scene.grid.kind !== 'off'
  if (drag.handle === 'move') {
    return { type: 'barrier', barrier: translateBarrier(scene, barrier, dx, dy, useGrid) }
  }
  const anchor = drag.handle === 'a' ? b : a
  if (useGrid) {
    const end = gridEndpoint(scene, p, anchor, shift)
    if (!end) return change
    return { type: 'barrier', barrier: { ...barrier, [drag.handle]: end } }
  }
  let end = drag.parent
    ? nearest(drag.parent, p)
    : snap(scene, p, scale, barrier.kind === 'door' || barrier.kind === 'window', barrier.id).target
  if (shift && !drag.parent)
    end =
      Math.abs(end.x - anchor.x) > Math.abs(end.y - anchor.y)
        ? { x: end.x, y: anchor.y }
        : { x: anchor.x, y: end.y }
  return { type: 'barrier', barrier: { ...barrier, [drag.handle]: end } }
}

// The passive overlay sits above the board without intercepting token drags.
// Batch by layer so even large imported maps only need a handful of SVG paths.
export const GMWalls = memo(function GMWalls({ scene, scale }: { scene: Scene; scale: number }) {
  const env = scene.environment
  if (!env?.barriers.length) return null
  const strokes = { wall: '', object: '' }
  for (const { a, b, kind } of env.barriers)
    if (kind === 'wall' || kind === 'object') {
      strokes[kind] += 'M' + a.x + ' ' + a.y + 'L' + b.x + ' ' + b.y
    }
  if (!strokes.wall && !strokes.object) return null
  return (
    <g data-gm-walls="" pointerEvents="none" fill="none" strokeLinecap="round" aria-hidden="true">
      {(['wall', 'object'] as const).map((kind) => {
        if (!strokes[kind]) return null
        const active = kind === 'wall' ? env.features.walls : env.features.objects
        return (
          <g
            key={kind}
            opacity={active ? 0.92 : 0.55}
            strokeDasharray={active ? undefined : 4 / scale + ' ' + 5 / scale}
          >
            <path d={strokes[kind]} stroke="#142b30" strokeWidth={4 / scale} />
            <path
              d={strokes[kind]}
              stroke={kind === 'wall' ? '#f3efe3' : '#ffcb9c'}
              strokeWidth={1.8 / scale}
            />
          </g>
        )
      })}
    </g>
  )
})

const edgeColors = { door: '#ffbf68', window: '#8dddfc', object: '#ffcb9c', wall: '#f3efe3' }
function openingSymbol(kind: Barrier['kind'], open?: boolean) {
  if (kind === 'window') return 'M-5 -5H5V5H-5ZM-5 0H5M0 -5V5'
  return open ? 'M-4 5V-5H4V5M-4 -5L1 -3V6L-4 5Z' : 'M-4 5V-5H4V5ZM0 0H2'
}

const Edge = memo(function Edge({
  line,
  unit,
  active,
  grips,
}: {
  line: Barrier
  unit: number
  active: boolean
  grips: boolean
}) {
  const { a, b, kind, open, id } = line
  const m = midpoint(line)
  const baseColor = line.secret ? '#dca2f4' : edgeColors[kind]
  const color = active ? '#98ffcc' : baseColor
  const path = 'M' + a.x + ' ' + a.y + ' L' + b.x + ' ' + b.y
  return (
    <g data-geometry={id}>
      <title>
        {(line.secret ? t('Secret {feature}', { feature: t(kind) }) : t(kind)) +
          (line.locked ? ' · ' + t('locked') : '') +
          (open ? ' · ' + t('open') : '')}
      </title>
      <path d={path} fill="none" stroke="transparent" strokeWidth={unit * 14} strokeLinecap="round" />
      <path
        d={path}
        fill="none"
        stroke="#142b30"
        strokeWidth={unit * (active ? 7 : 5)}
        strokeLinecap="round"
      />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={unit * (active ? 4 : 2.5)}
        strokeDasharray={open ? unit * 6 + ' ' + unit * 4 : undefined}
      />
      {(kind === 'door' || kind === 'window') && (
        <g transform={'translate(' + m.x + ' ' + m.y + ') scale(' + unit + ')'}>
          <rect x={-9} y={-9} height={18} width={18} rx={4} fill="#122629" stroke={color} strokeWidth={1.5} />
          <path d={openingSymbol(kind, open)} fill="none" stroke={color} strokeWidth={1.5} />
        </g>
      )}
      {active &&
        grips &&
        (['a', 'b'] as const).map((key) => (
          <g key={key} data-endpoint={key}>
            <circle cx={line[key].x} cy={line[key].y} r={unit * 10} fill="transparent" />
            <circle
              className="st-grip"
              cx={line[key].x}
              cy={line[key].y}
              r={unit * 4.5}
              strokeWidth={unit * 1.6}
            />
          </g>
        ))}
    </g>
  )
})

const LampPin = memo(function LampPin({
  light,
  active,
  unit,
  grid,
}: {
  light: Light
  active: boolean
  unit: number
  grid: number
}) {
  const { id, x, y, range, enabled, color } = light
  return (
    <g data-geometry={id} transform={'translate(' + x + ' ' + y + ')'}>
      <title>{enabled ? t('Light source') : t('Light off')}</title>
      {active && (
        <circle
          pointerEvents="none"
          r={range * grid}
          stroke={color}
          strokeWidth={unit * 2}
          strokeDasharray={unit * 5 + ' ' + unit * 4}
          fill={color}
          fillOpacity={0.11}
        />
      )}
      <g transform={'scale(' + unit + ')'}>
        <circle r={11} fill="#16292c" stroke={active ? '#a4ffea' : color} strokeWidth={active ? 3 : 1.75} />
        <circle r={4} fill={enabled ? color : 'none'} stroke={color} strokeWidth={1.4} />
        <path
          d={
            enabled
              ? 'M0 -8V-6M6 -6L4.5 -4.5M6 0H8M6 6L4.5 4.5M0 6V8M-4.5 4.5L-6 6M-6 0H-8M-4.5 -4.5L-6 -6'
              : 'M-6 -6L6 6'
          }
          stroke={color}
          strokeWidth={1.6}
        />
      </g>
    </g>
  )
})

const Overrides = memo(function Overrides({ scene }: { scene: Scene }) {
  if (!scene.fog || !scene.environment?.features.fog) return null
  const fog = scene.fog
  return (
    <g pointerEvents="none">
      {(['reveal', 'conceal'] as const).map((mode) => {
        const mask = mode === 'reveal' ? fog.revealed : fog.concealed
        if (!mask) return null
        const path = maskPath(scene, mask)
        return path ? (
          <path key={mode} data-fog-brush={mode} fill={brushColor[mode]} opacity={0.45} d={path} />
        ) : null
      })}
    </g>
  )
})

function geometryUnchanged(prev: Change, environment: SceneEditor['environment']) {
  if (prev.type === 'fog') return false
  const before = prev.type === 'barrier' ? prev.barrier : prev.light
  const list = prev.type === 'barrier' ? environment.barriers : environment.lights
  const current = list.find((item) => item.id === before.id)
  return current && JSON.stringify(current) === JSON.stringify(before)
}

// The inner SVG already tracks board coordinates. Keep editing independent of the
// normal token/drawing gestures and allow middle-button panning through this layer.
export function SceneOverlay({ editor, scale }: Readonly<{ editor: SceneEditor; scale: number }>) {
  const { scene, mode, environment, selected } = editor
  const unit = 1 / scale
  const gesture = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<Change>()
  const [cursor, setCursor] = useState<Point>()
  let active = selected
  if (draft?.type === 'barrier') active = draft.barrier.id
  if (draft?.type === 'light') active = draft.light.id
  const brushes = isBrush(mode)
  const showVertex = mode === 'wall' && environment.snapWalls && scene.grid.kind !== 'off'
  function abort() {
    gesture.current = null
    setDraft(undefined)
    setCursor(undefined)
  }
  useLayoutEffect(abort, [
    scene.id,
    scene.width,
    scene.height,
    mode,
    editor.preview,
    environment.snapWalls,
    scene.grid.kind,
    scene.grid.size,
    scene.grid.offsetX,
    scene.grid.offsetY,
  ])
  if (mode === 'none' || editor.preview) return null
  return (
    <g
      className="st-overlay"
      data-mode={mode}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.stopPropagation()
        if (gesture.current) return
        const drag = startDrag(e, editor, point(e, scene), scale)
        if (!drag) return
        gesture.current = drag
        e.currentTarget.setPointerCapture(e.pointerId)
        setDraft(drag.original)
      }}
      onPointerMove={(e) => {
        if (e.buttons === 4) return
        e.stopPropagation()
        const drag = gesture.current
        if (!drag && !brushes && !showVertex) return
        const p = point(e, scene)
        if (brushes) setCursor(p)
        if (showVertex && !drag) setCursor(snapVertex(scene, p) ?? undefined)
        if (drag?.pointer === e.pointerId) setDraft(stretch(drag, p, scene, scale, e.shiftKey))
      }}
      onPointerUp={(e) => {
        if (e.button !== 0) return
        e.stopPropagation()
        const drag = gesture.current
        if (drag?.pointer !== e.pointerId) return
        const p = point(e, scene)
        abort()
        if (!drag.creating && dist(p, drag.start) * scale < 3) return
        const result = stretch(drag, p, scene, scale, e.shiftKey)
        if (result.type === 'barrier' && dist(result.barrier.a, result.barrier.b) * scale < 2) return
        if (!drag.creating && !geometryUnchanged(drag.original, environment)) return
        editor.act(result)
        if (result.type !== 'fog')
          editor.select(result.type === 'light' ? result.light.id : result.barrier.id)
      }}
      onPointerLeave={() => setCursor(undefined)}
      onPointerCancel={abort}
      onLostPointerCapture={abort}
    >
      <rect width={scene.width} height={scene.height} fill="transparent" />
      <Overrides scene={scene} />
      {/* Refresh memoized SVG titles if Discord replies after the editor opens. */}
      <g key={currentLanguage()} pointerEvents={mode === 'select' ? 'auto' : 'none'}>
        {environment.barriers.map(
          (b) => b.id !== active && <Edge key={b.id} line={b} active={false} grips={false} unit={unit} />,
        )}
        {environment.lights.map(
          (l) =>
            l.id !== active && (
              <LampPin key={l.id} light={l} active={false} unit={unit} grid={scene.grid.size} />
            ),
        )}
        {(draft?.type === 'barrier'
          ? [draft.barrier]
          : environment.barriers.filter((b) => b.id === active)
        ).map((b) => (
          <Edge key={b.id} line={b} unit={unit} active grips={mode === 'select'} />
        ))}
        {(draft?.type === 'light' ? [draft.light] : environment.lights.filter((l) => l.id === active)).map(
          (l) => (
            <LampPin key={l.id} light={l} unit={unit} grid={scene.grid.size} active />
          ),
        )}
      </g>
      {draft?.type === 'fog' && (
        <polyline
          points={draft.points.map((p) => p.x + ',' + p.y).join(' ')}
          stroke={brushColor[draft.mode]}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2 * draft.radius}
          fill="none"
          opacity={0.5}
          pointerEvents="none"
        />
      )}
      {cursor && brushes && (
        <circle
          pointerEvents="none"
          cx={cursor.x}
          cy={cursor.y}
          r={Math.min(4096, editor.radius * scene.grid.size)}
          stroke={brushColor[mode]}
          strokeWidth={2 * unit}
          fill={brushColor[mode]}
          fillOpacity={0.25}
        />
      )}
      {showVertex && (draft?.type === 'barrier' || cursor) && (
        <circle
          data-snap-vertex=""
          className="st-grip"
          pointerEvents="none"
          cx={draft?.type === 'barrier' ? draft.barrier.b.x : cursor?.x}
          cy={draft?.type === 'barrier' ? draft.barrier.b.y : cursor?.y}
          r={unit * 4.5}
          strokeWidth={unit * 1.6}
        />
      )}
    </g>
  )
}
