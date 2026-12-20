import { useState, useRef, useEffect, type ReactNode, type RefObject } from 'react'
import { X, Check, ImagePlus, ArrowLeftRight, ChevronDown } from 'lucide-react'
import type { Asset, Grid, Scene, Snapshot } from '../shared/types'
import { fitPieces } from '../shared/geometry'
import { GM_COLORS } from '../shared/engine'
import { inspectImage } from '../shared/image-format'
import { SceneGraphic } from './Board'
import { t, uiMessage, type Message } from './i18n'
import { assetUrl, message, upload } from './session'

export function Modal({
  title,
  children,
  close,
  initialFocus,
  wide = false,
}: Readonly<{
  title: string
  children: ReactNode
  close: () => void
  initialFocus?: RefObject<HTMLElement | null>
  wide?: boolean
}>) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    // Older embedded browsers need a fallback for native backdrop dismissal.
    if ('closedBy' in dialog) {
      dialog.setAttribute('closedby', 'any')
      return
    }
    const dismissBackdrop = (event: MouseEvent) => {
      if (event.target === dialog) close()
    }
    dialog.addEventListener('click', dismissBackdrop)
    return () => dialog.removeEventListener('click', dismissBackdrop)
  }, [close])
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    initialFocus?.current?.focus()
    return () => dialog.close()
  }, [initialFocus])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="dialogBody">
        <header>
          <h2>{title}</h2>
          <button aria-label={t('Close dialog')} className="icon" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export type Prompt = {
  title: string
  body?: ReactNode
  action: string
  initial?: string
  danger?: boolean
  run: (value: string) => Promise<void>
}
export function PromptDialog({ prompt, close }: Readonly<{ prompt: Prompt; close: () => void }>) {
  const sceneName = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(prompt.initial || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Modal
      title={prompt.title}
      initialFocus={sceneName}
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            await prompt.run(name.trim())
            close()
          } catch (e) {
            setError(message(e))
            setBusy(false)
          }
        }}
      >
        {prompt.body && <div className="copy">{prompt.body}</div>}
        {prompt.initial !== undefined && (
          <label>
            {t('Scene name')}
            <input
              required
              ref={sceneName}
              value={name}
              onFocus={(e) => e.target.select()}
              maxLength={64}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        {error && <p role="alert">{uiMessage(error)}</p>}
        <footer>
          <button type="button" className="soft" onClick={close} disabled={busy}>
            {t('Cancel')}
          </button>
          <button
            type="submit"
            className={prompt.danger ? 'danger' : 'primary'}
            disabled={busy || (prompt.initial !== undefined && !name.trim())}
          >
            {busy ? t('Saving…') : prompt.action}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

type Crop = { x: number; y: number; z: number }
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
function cropFor(image: ImageBitmap, crop: Crop) {
  const side = Math.min(image.width, image.height) / crop.z
  return {
    side,
    x: clamp((image.width - side) / 2 - crop.x * side, 0, image.width - side),
    y: clamp((image.height - side) / 2 - crop.y * side, 0, image.height - side),
  }
}
function drawImage(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop, token: boolean) {
  const { side, x, y } = cropFor(image, crop)
  canvas.width = token ? Math.min(768, Math.ceil(side)) : image.width
  canvas.height = token ? canvas.width : image.height
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  if (token) {
    ctx.beginPath()
    ctx.arc(canvas.width / 2, canvas.width / 2, canvas.width / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(image, x, y, side, side, 0, 0, canvas.width, canvas.height)
  } else ctx.drawImage(image, 0, 0)
}

export function ImportDialog({
  file,
  background,
  snapshot,
  close,
  done,
}: Readonly<{
  file: File
  background: boolean
  snapshot: Snapshot
  close: () => void
  done: (asset: Asset) => void
}>) {
  const gm = snapshot.me.gm
  const [kind, setKind] = useState<Asset['kind']>(background ? 'background' : 'token')
  const [color, setColor] = useState<string>(gm ? GM_COLORS.red : snapshot.me.color)
  const [name, setName] = useState(file.name.replace(/\.[^.]*$/, '').slice(0, 60))
  const [image, setImage] = useState<ImageBitmap>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, z: 1 })
  const canvas = useRef<HTMLCanvasElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const token = kind === 'token'
  useEffect(() => {
    let cancelled = false,
      bitmap: ImageBitmap | undefined
    async function read() {
      if (file.size > (background ? 20 : 5) * 1048576)
        throw new Error(t('The maximum file size is {size} MiB.', { size: background ? 20 : 5 }))
      inspectImage(new Uint8Array(await file.arrayBuffer()))
      if (cancelled) return
      const b = await createImageBitmap(file)
      if (cancelled) {
        b.close()
        return
      }
      bitmap = b
      if (b.width > 8192 || b.height > 8192 || b.width * b.height > 32e6)
        throw new Error('Choose an image up to 8192 pixels per side and 32 megapixels.')
      setImage(b)
    }
    read().catch((e) => {
      if (!cancelled) setError(message(e))
    })
    return () => {
      cancelled = true
      bitmap?.close()
    }
  }, [file, background])
  useEffect(() => {
    if (image && canvas.current) drawImage(canvas.current, image, crop, token)
  }, [image, crop, token])
  function adjust(x: number, y: number, z: number) {
    if (!image) return
    const limit = (v: number) => ((v * z) / Math.min(image.width, image.height) - 1) / 2
    setCrop({
      x: clamp(x, -limit(image.width), limit(image.width)),
      y: clamp(y, -limit(image.height), limit(image.height)),
      z,
    })
  }
  async function save() {
    if (!image || !canvas.current) return
    setBusy(true)
    try {
      const data = await new Promise<Blob>((resolve, reject) =>
        canvas.current!.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image.'))),
          'image/webp',
          0.92,
        ),
      )
      done(await upload(snapshot.scene.id, kind, color, name.trim() || t('Image'), data))
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  const pieceTitle = gm ? t('Add image') : t('Create a token')
  const accept = background ? t('Preview board') : t('Save & place')
  return (
    <Modal
      title={background ? t('Import background') : pieceTitle}
      close={() => {
        if (!busy) close()
      }}
    >
      {gm && !background && (
        <div className="segmented">
          <button className={token ? 'active' : ''} onClick={() => setKind('token')}>
            {t('Make a token')}
          </button>
          <button className={!token ? 'active' : ''} onClick={() => setKind('art')}>
            {t('Place as artwork')}
          </button>
        </div>
      )}
      {image && (
        <>
          <div className="crop">
            <canvas
              aria-label={t('Image preview')}
              ref={canvas}
              className={token ? 'portrait' : ''}
              style={{ borderColor: color }}
              onPointerDown={(e) => {
                if (token) {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
                }
              }}
              onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
              onPointerMove={(e) => {
                const prev = pointers.current.get(e.pointerId)
                if (!prev || !token) return
                const other = [...pointers.current.values()].find((p) => p !== prev)
                const d = e.currentTarget.clientWidth
                if (other) {
                  const ratio =
                    Math.hypot(e.clientX - other.x, e.clientY - other.y) /
                    Math.max(1, Math.hypot(prev.x - other.x, prev.y - other.y))
                  adjust(crop.x, crop.y, clamp(crop.z * ratio, 1, 6))
                } else adjust(crop.x + (e.clientX - prev.x) / d, crop.y + (e.clientY - prev.y) / d, crop.z)
                pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
              }}
            />
          </div>
          {token ? (
            <label>
              {t('Drag to frame · Zoom')} {crop.z.toFixed(1)}×
              <input
                aria-label={t('Portrait zoom')}
                type="range"
                min="1"
                max="6"
                step=".01"
                value={crop.z}
                onChange={(e) => adjust(crop.x, crop.y, +e.target.value)}
              />
            </label>
          ) : (
            <p>
              {image.width} × {image.height} {t('px · Original proportions')}
            </p>
          )}
          {gm && token && (
            <div className="row colors">
              {Object.entries(GM_COLORS).map(([key, c], i) => (
                <button key={key} className={color === c ? 'active' : ''} onClick={() => setColor(c)}>
                  <i style={{ background: c }} />
                  {[t('Red'), t('Ally'), t('Neutral')][i]}
                </button>
              ))}
            </div>
          )}
          <label>
            {t('Image name')}
            <input maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </>
      )}
      {error && <p role="alert">{uiMessage(error)}</p>}
      <footer>
        <button className="soft" disabled={busy} onClick={close}>
          {t('Cancel')}
        </button>
        <button className="primary" onClick={save} disabled={!image || busy}>
          <Check />
          {busy ? t('Uploading…') : accept}
        </button>
      </footer>
    </Modal>
  )
}

export type BoardSettings = Pick<Scene, 'width' | 'height' | 'grid' | 'backgroundId'>
export function SettingsDialog({
  snapshot,
  background,
  close,
  apply,
  choose,
}: Readonly<{
  snapshot: Snapshot
  background?: Asset
  close: () => void
  apply: (v: BoardSettings) => Promise<void>
  choose: () => void
}>) {
  const scene = snapshot.scene
  const [width, setWidth] = useState(background?.width ?? scene.width),
    [height, setHeight] = useState(background?.height ?? scene.height)
  const [grid, setGrid] = useState(scene.grid)
  const [bg, setBg] = useState(background?.id ?? scene.backgroundId)
  const assets =
    background && !snapshot.assets.some((a) => a.id === background.id)
      ? [...snapshot.assets, background]
      : snapshot.assets
  const image = assets.find((a) => a.id === bg)
  const newImage = image && scene.backgroundId !== bg
  const next = { ...scene, width, height, grid, backgroundId: bg }
  const valid =
    width >= 1 && height >= 1 && width <= 16384 && height <= 16384 && grid.size >= 8 && grid.size <= 1024
  const pieces = valid ? fitPieces(next) : null
  const changed = pieces?.filter((p, i) => p.x !== scene.pieces[i].x || p.y !== scene.pieces[i].y).length || 0
  const clipped = scene.strokes.filter((s) => s.points.some((p) => p.x > width || p.y > height)).length
  const pieceCount = t(changed === 1 ? '{count} piece repositioned' : '{count} pieces repositioned', {
    count: changed,
  })
  const drawingCount = t(clipped === 1 ? '{count} drawing clipped' : '{count} drawings clipped', {
    count: clipped,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function number(
    title: Message,
    v: number,
    set: (n: number) => void,
    min = 1,
    max = 16384,
    disabled = false,
  ) {
    return (
      <label>
        {t(title)}
        <input
          type="number"
          disabled={disabled}
          step={title.includes('Width') || title.includes('Height') ? 1 : 'any'}
          min={min}
          max={max}
          value={v || (min <= 0 ? 0 : '')}
          onChange={(e) => set(+e.target.value)}
          required
        />
      </label>
    )
  }
  return (
    <Modal wide title={t('Board settings')} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!pieces) return
          setBusy(true)
          try {
            await apply({ width, height, grid, backgroundId: bg })
            close()
          } catch (e) {
            setError(message(e))
            setBusy(false)
          }
        }}
      >
        <div className="split">
          <div>
            <div className="preview">
              {pieces && <SceneGraphic scene={{ ...next, pieces }} assets={assets} assetUrl={assetUrl} />}
            </div>
            <p>
              {pieces
                ? pieceCount + ' · ' + drawingCount
                : t('A piece cannot fit. Increase the board size or reduce the grid size.')}
            </p>
            <button className="soft full" type="button" onClick={choose}>
              <ImagePlus />
              {image ? t('Replace background') : t('Set background')}
            </button>
            {image && (
              <div className="row">
                <button
                  type="button"
                  className="soft"
                  onClick={() => {
                    setWidth(image.width)
                    setHeight(image.height)
                  }}
                >
                  <ArrowLeftRight />
                  {t('Fit to image')}
                </button>
                <button type="button" className="soft" onClick={() => setBg(null)}>
                  {t('Remove')}
                </button>
              </div>
            )}
          </div>
          <div className="stack">
            <div className="row">
              {number('Width · px', width, setWidth, 1, 16384, !!newImage)}
              {number('Height · px', height, setHeight, 1, 16384, !!newImage)}
            </div>
            <label>
              {t('Grid style')}
              <div className="selectBox">
                <select
                  value={grid.kind}
                  onChange={(e) => setGrid({ ...grid, kind: e.target.value as Grid['kind'] })}
                >
                  <option value="off">{t('Off · free movement')}</option>
                  <option value="square">{t('Square')}</option>
                  <option value="hex-flat">{t('Hex · flat top')}</option>
                  <option value="hex-pointy">{t('Hex · pointy top')}</option>
                </select>
                <ChevronDown />
              </div>
            </label>
            {number('Cell size · px', grid.size, (size) => setGrid({ ...grid, size }), 8, 1024)}
            {grid.kind !== 'off' && (
              <>
                <div className="row">
                  {number('X offset', grid.offsetX, (offsetX) => setGrid({ ...grid, offsetX }), -16384)}
                  {number('Y offset', grid.offsetY, (offsetY) => setGrid({ ...grid, offsetY }), -16384)}
                </div>
                <div className="row">
                  <label>
                    {t('Line color')}
                    <input
                      type="color"
                      value={grid.color}
                      onChange={(e) => setGrid({ ...grid, color: e.target.value })}
                    />
                  </label>
                  <label>
                    {t('Opacity ·')} {Math.round(grid.opacity * 100)}%
                    <input
                      type="range"
                      min=".05"
                      max="1"
                      step=".05"
                      value={grid.opacity}
                      onChange={(e) => setGrid({ ...grid, opacity: +e.target.value })}
                    />
                  </label>
                </div>
                <p>{t('Tokens snap to the nearest cell center.')}</p>
              </>
            )}
          </div>
        </div>
        {error && <p role="alert">{uiMessage(error)}</p>}
        <footer>
          <button type="button" className="soft" onClick={close}>
            {t('Cancel')}
          </button>
          <button type="submit" className="primary" disabled={!pieces || busy}>
            {t('Apply changes')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
