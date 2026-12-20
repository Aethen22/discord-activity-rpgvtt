import { t } from './i18n'
import { RotateCw } from 'lucide-react'
import { pieceSize } from '../shared/geometry'
import type { Grid, Piece, Point } from '../shared/types'
import { corners, direction, edges } from './pieceEdit'

// Draw in viewport pixels so the controls stay usable at any map zoom.
export function PieceHandles({
  piece,
  grid,
  center,
  scale,
  gm,
}: Readonly<{
  piece: Piece
  grid: Grid
  center: Point
  scale: number
  gm: boolean
}>) {
  const { width, height } = pieceSize(piece, grid)
  const w = (width * scale) / 2
  const h = (height * scale) / 2
  const angle = piece.rotation ?? 0
  const stem = Math.max(h + 33, 40)
  const token = piece.kind === 'token'
  return (
    <g className="tt-handles" transform={`translate(${center.x} ${center.y}) rotate(${angle})`}>
      {!token &&
        gm &&
        [...edges, ...corners].map((handle) => {
          const { x, y } = direction(handle)
          const side = !x || !y
          const orientation = Math.round(((Math.atan2(y, x) * 180) / Math.PI + angle) / 45)
          const axis = ['ew', 'nwse', 'ns', 'nesw'][(orientation + 4) % 4]
          const dx = x * Math.max(w, 14)
          const dy = y * Math.max(h, 14)
          return (
            <g
              key={handle}
              data-handle={handle}
              style={{ cursor: axis + '-resize' }}
              transform={`translate(${dx} ${dy})`}
            >
              {side && (
                <path d={x ? `M0 ${-h}V${h}` : `M${-w} 0H${w}`} stroke="transparent" strokeWidth="14" />
              )}
              <rect x="-9" y="-9" width="18" height="18" fill="transparent" />
              <rect className="tt-grip" x="-4.5" y="-4.5" width="9" height="9" rx="2" />
            </g>
          )
        })}
      {token && gm && (
        <g data-handle="radius" style={{ cursor: 'nwse-resize' }} transform={`rotate(${45 - angle})`}>
          <title>{t('Resize token')}</title>
          {w > 15 && <circle r={w} strokeWidth="12" stroke="transparent" fill="none" />}
          <circle cx={Math.max(w, 18)} r="11" fill="transparent" />
          <rect className="tt-grip" x={Math.max(w, 18) - 4.5} y="-4.5" width="9" height="9" rx="2" />
        </g>
      )}
      <path d={`M0 ${-h - 5} V${-stem}`} pointerEvents="none" stroke="#156d60" strokeWidth="2" />
      <g data-handle="rotate" transform={`translate(0 ${-stem}) rotate(${-angle})`}>
        <title>{t('Rotate · Hold Shift for 15° steps')}</title>
        <circle r="16" fill="transparent" />
        <circle className="tt-grip" r="11" />
        <RotateCw x="-7" y="-7" size={14} color="#103934" strokeWidth={2.5} />
      </g>
    </g>
  )
}
