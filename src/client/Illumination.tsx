import { memo, useMemo, useId } from 'react'
import { DoorClosed, DoorOpen, LockKeyhole } from 'lucide-react'
import type { Barrier, Command, Scene, Point, Source } from '../shared/types'
import {
  barrierEnabled,
  doorReachable,
  isOpening,
  midpoint,
  localOptics,
  horizon,
  sightRadius,
} from '../shared/visibility'
import { createRaycaster } from '../shared/raycast'
import { maskPath } from '../shared/exploration'
import { t } from './i18n'

const coordinate = (p: Point) => Math.round(p.x * 1000) / 1000 + ',' + Math.round(p.y * 1000) / 1000
function straight(a: Point, b: Point, c: Point) {
  const x = b.x - a.x,
    y = b.y - a.y,
    dx = c.x - b.x,
    dy = c.y - b.y
  return x * dx + y * dy >= 0 && Math.abs(x * dy - y * dx) < 1e-7
}

function segmentEnd(points: Point[], rim: boolean[], center: Point, i: number, curved: boolean) {
  const a = points[i]
  const n = points.length
  let j = i + 1
  if (curved) {
    // Split long arcs before they can exceed a half circle.
    while (
      j < n &&
      rim[(j + 1) % n] &&
      (a.x - center.x) * (points[j].x - center.x) + (a.y - center.y) * (points[j].y - center.y) > 0
    )
      j++
  } else if (!rim[i]) {
    while (j < n && !rim[j] && !rim[(j + 1) % n] && straight(a, points[j], points[(j + 1) % n])) j++
  }
  return j
}

// Keep the shadow corners from the ray cast. Between corners, a single SVG
// line can follow a wall and a circular arc can follow the exact range.
function path(points: Point[], center: Point, r: number) {
  const n = points.length
  if (n < 3) return ''
  const arc = 'A' + r + ' ' + r + ' 0 0 1 '
  const rim = points.map((p) => Math.abs((p.x - center.x) ** 2 + (p.y - center.y) ** 2 - r * r) < 1e-7)
  let d = 'M' + coordinate(points[0])
  for (let i = 0; i < n;) {
    const curved = rim[i] && rim[(i + 1) % n]
    const j = segmentEnd(points, rim, center, i, curved)
    d += (curved ? arc : 'L') + coordinate(points[j % n])
    i = j
  }
  return d + 'Z'
}

// Reuse the static sources across pointer samples and websocket snapshots.
// Only a moved observer or carried light needs a new cast.
function renderer(walls: Parameters<typeof createRaycaster>[0]) {
  const rays = createRaycaster(walls)
  const paths = new Map<string, string>()
  return (p: Point, r: number, shadows = true) => {
    if (!Number.isFinite(r) || r <= 0) return ''
    if (!walls.length || !shadows) {
      const arc = 'a' + r + ' ' + r + ' 0 0 1 '
      return 'M' + (p.x - r) + ' ' + p.y + arc + 2 * r + ' 0' + arc + -2 * r + ' 0Z'
    }
    const key = p.x + ',' + p.y + ',' + r + ',' + shadows
    const cached = paths.get(key)
    if (cached !== undefined) {
      paths.delete(key)
      paths.set(key, cached)
      return cached
    }
    const d = path(rays.polygon(p, r), p, r)
    if (paths.size >= 256) paths.delete(paths.keys().next().value!)
    paths.set(key, d)
    return d
  }
}
type Props = { scene: Scene; gm: boolean; moves: Map<string, Point> }
export const Illumination = memo(
  function Illumination({ scene, gm, moves }: Props) {
    const instance = useId()
    const env = scene.environment!
    const options = env.features
    const optics = useMemo(() => scene.optics ?? localOptics(scene), [scene])
    const geometry = useMemo(() => JSON.stringify(optics.walls), [optics.walls])
    const cast = useMemo(() => renderer(optics.walls.filter((w) => w.sight)), [geometry])
    const { width, height } = scene
    const memory = useMemo(() => maskPath(scene, optics.explored), [width, height, optics.explored])
    const reveal = useMemo(() => maskPath(scene, optics.revealed), [width, height, optics.revealed])
    const conceal = useMemo(() => maskPath(scene, optics.concealed), [width, height, optics.concealed])
    const fog = !gm && (options.vision || options.fog)
    const dynamic = options.lighting && !env.baked
    if (!dynamic && !fog) return null
    const far = horizon(scene)
    const eyes = optics.observers.map((eye) => ({ ...eye, ...moves.get(eye.id) }))
    const lamps = optics.lamps.map((lamp, i) => {
      const pos = lamp.pieceId ? moves.get(lamp.pieceId) : undefined
      const { x, y } = pos ?? lamp
      return {
        ...lamp,
        x,
        y,
        id: instance + '-lamp-' + i,
        d: cast({ x, y }, Math.min(far, lamp.range), lamp.shadows),
      }
    })
    const normal = eyes.map((eye) => cast(eye, Math.min(far, sightRadius(eye, optics.daylight)))).join('')
    const lineOfSight = lamps.length
      ? eyes
          .filter((eye) => eye.range > 0)
          .map((eye) => cast(eye, far))
          .join('')
      : ''
    const lightArea = lamps.map((l) => l.d).join('')
    const gradient = (lamp: Source & { id: string }) => (
      <radialGradient
        key={lamp.id}
        id={lamp.id}
        gradientUnits="userSpaceOnUse"
        cx={lamp.x}
        cy={lamp.y}
        r={lamp.range}
      >
        <stop stopColor={lamp.color} stopOpacity={Math.min(1, lamp.intensity)} />
        <stop offset={0.45} stopColor={lamp.color} stopOpacity={Math.min(1, lamp.intensity * 0.55)} />
        <stop offset={1} stopColor={lamp.color} stopOpacity={0} />
      </radialGradient>
    )
    const glows = lamps.map((l) => <path key={l.id} d={l.d} fill={'url(#' + l.id + ')'} />)
    return (
      <g pointerEvents="none">
        <defs>
          {dynamic && lamps.map(gradient)}
          {fog && (
            <>
              <clipPath id={instance + '-los'}>
                <path data-los="" d={lineOfSight} />
              </clipPath>
              <mask
                id={instance + '-fog'}
                maskUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={width}
                height={height}
                style={{ maskType: 'luminance' }}
              >
                <rect width={width} height={height} fill="white" />
                {memory && <path data-explored="" d={memory} fill="#b3b3b3" />}
                {normal && <path data-sight="" d={normal} fill="black" />}
                {lineOfSight && (
                  <path
                    data-lit-sight=""
                    d={lightArea}
                    fill="black"
                    clipPath={'url(#' + instance + '-los)'}
                  />
                )}
                {reveal && <path data-revealed="" d={reveal} fill="black" />}
                {conceal && <path data-concealed="" d={conceal} fill="white" />}
              </mask>
            </>
          )}
        </defs>
        {dynamic && (
          <>
            <g
              data-lighting=""
              style={{ mixBlendMode: 'multiply', isolation: 'isolate' }}
              opacity={gm ? 0.65 : 1}
            >
              <rect width={width} height={height} fill={env.ambient} />
              {!optics.daylight && normal && <path d={normal} fill="#999" />}
              <g opacity={optics.daylight && env.ambient.toLowerCase() === '#ffffff' ? 0.42 : 1}>{glows}</g>
            </g>
            {!!lamps.length && (
              <g data-glow="" style={{ mixBlendMode: 'screen' }} opacity=".35">
                {glows}
              </g>
            )}
          </>
        )}
        {fog && (
          <rect
            data-fog=""
            width={width}
            height={height}
            fill="#0c161b"
            mask={'url(#' + instance + '-fog)'}
          />
        )}
      </g>
    )
  },
  (prev, next) => {
    if (prev.scene !== next.scene || prev.gm !== next.gm || prev.moves.size !== next.moves.size) return false
    for (const [id, p] of next.moves) {
      const old = prev.moves.get(id)
      if (old?.x !== p.x || old.y !== p.y) return false
    }
    return true
  },
)

function openingTitle(b: Barrier, allowed: boolean, readOnly?: boolean) {
  const state = b.locked ? t('Locked {feature}', { feature: t(b.kind) }) : t(b.kind)
  const label = b.secret ? t('Secret {feature}', { feature: state }) : state
  if (allowed) return t(b.open ? 'Close {feature}' : 'Open {feature}', { feature: label })
  return readOnly || b.locked || b.kind === 'window' ? label : label + ' · ' + t('Move closer')
}

export function Doors({
  scene,
  user,
  gm,
  scale,
  act,
  readOnly,
}: Readonly<{
  scene: Scene
  user: string
  gm: boolean
  scale: number
  act: (c: Command) => void
  readOnly?: boolean
}>) {
  const env = scene.environment
  if (!env || !(env.features.doors || env.features.windows)) return null
  return (
    <g>
      {env.barriers.map((b) => {
        if (!isOpening(b) || !barrierEnabled(env, b)) return null
        const center = midpoint(b)
        const allowed = !readOnly && (gm || (b.kind === 'door' && !b.locked && doorReachable(scene, user, b)))
        const doorIcon = b.open ? DoorOpen : DoorClosed
        const Icon = b.locked ? LockKeyhole : doorIcon
        const title = openingTitle(b, allowed, readOnly)
        const closedColor = b.kind === 'window' ? '#9bd8f5' : '#ffd193'
        const color = b.open ? '#85ebbb' : closedColor
        const r = gm ? 11 : 14
        return (
          <g
            key={b.id}
            data-door={b.id}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              if (allowed) act({ type: 'door', id: b.id })
            }}
            style={{ cursor: allowed ? 'pointer' : 'default' }}
          >
            <title>{title}</title>
            <path
              d={'M' + b.a.x + ' ' + b.a.y + 'L' + b.b.x + ' ' + b.b.y}
              stroke={color}
              strokeWidth={3 / scale}
              strokeDasharray={b.open ? 4 / scale : undefined}
            />
            <g transform={'translate(' + center.x + ' ' + center.y + ') scale(' + 1 / scale + ')'}>
              <circle r={r} fill="#122629" stroke={color} strokeWidth="1.5" />
              {b.kind === 'window' ? (
                <path fill="none" stroke={color} d="M-5 -6H5V6H-5ZM0 -6V6M-5 0H5" />
              ) : (
                <Icon x={-7} y={-7} size={14} color={color} />
              )}
              {allowed && (
                <circle
                  r={r + 2}
                  fill="transparent"
                  role="button"
                  aria-label={title}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      act({ type: 'door', id: b.id })
                    }
                  }}
                />
              )}
            </g>
          </g>
        )
      })}
    </g>
  )
}
