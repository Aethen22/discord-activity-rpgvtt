import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ClipboardPaste, FileUp, LoaderCircle } from 'lucide-react'
import type { Environment, Grid } from '../shared/types'
import { Modal } from './Dialogs'
import { t, uiMessage } from './i18n'
import { message } from './session'
import {
  isUvttFile,
  MAX_UVTT_BYTES,
  parseUvtt,
  uvttEnvironment,
  type UvttMap,
  type UvttOptions,
} from './uvtt'
import './uvtt.css'

const previewColors = { wall: '#78e1c4', object: '#ffcb9c', window: '#6ac3ff', door: '#ff967f' }

type Props = {
  file?: File
  close: () => void
  apply: (
    map: { name: string; grid: Grid; environment: Environment },
    background: HTMLCanvasElement,
  ) => Promise<void>
}

async function prepare(source: File | string) {
  if (typeof source !== 'string') {
    if (!isUvttFile(source.name)) throw new Error('Choose a .uvtt, .dd2vtt or .df2vtt export.')
    if (source.size > MAX_UVTT_BYTES) throw new Error('Choose a UVTT file up to 32 MiB.')
  }
  const map = parseUvtt(typeof source === 'string' ? source : await source.text())
  const image = await createImageBitmap(map.image)
  // Keep the clean raster separate from the preview overlay sent only to the GM.
  const background = document.createElement('canvas')
  try {
    background.width = map.width
    background.height = map.height
    const ctx = background.getContext('2d')
    if (!ctx) throw new Error('Could not prepare the map in this browser.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, map.width, map.height)
  } finally {
    image.close()
  }
  return { map, background }
}

type Prepared = Awaited<ReturnType<typeof prepare>>

function Preview({ map, background, environment }: Readonly<Prepared & { environment: Environment }>) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current!
    const { width, height, grid } = map
    const scale = Math.min(900 / width, 560 / height)
    target.width = Math.max(1, Math.round(width * scale))
    target.height = Math.max(1, Math.round(height * scale))
    const ctx = target.getContext('2d')!
    ctx.scale(scale, scale)
    ctx.drawImage(background, 0, 0)
    ctx.beginPath()
    for (let x = grid.offsetX; x < width; x += grid.size) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, height)
    }
    for (let y = grid.offsetY; y < height; y += grid.size) {
      ctx.moveTo(0, y)
      ctx.lineTo(width, y)
    }
    ctx.strokeStyle = '#52646e80'
    ctx.lineWidth = 1.5 / scale
    ctx.stroke()
    ctx.lineCap = 'round'
    for (const { a, b, kind, open } of environment.barriers) {
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      const opening = kind === 'door' || kind === 'window'
      ctx.lineWidth = (opening ? 10 : 5) / scale
      ctx.strokeStyle = '#142429'
      ctx.stroke()
      ctx.lineWidth = (opening ? 6 : 2.5) / scale
      ctx.strokeStyle = previewColors[kind]
      if (open) ctx.setLineDash([6 / scale, 6 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
    for (const lamp of environment.lights) {
      ctx.fillStyle = lamp.color
      ctx.beginPath()
      ctx.arc(lamp.x, lamp.y, 8 / scale, 0, 2 * Math.PI)
      ctx.fill()
      ctx.strokeStyle = '#142429'
      ctx.lineWidth = 4 / scale
      ctx.stroke()
      ctx.strokeStyle = '#ffd064'
      ctx.lineWidth = 2 / scale
      ctx.stroke()
    }
  }, [map, background, environment])
  const count = (kind: string) => environment.barriers.filter((b) => b.kind === kind).length
  return (
    <>
      <div className="preview uvttPreview">
        <canvas ref={canvas} aria-label={t('Map alignment preview')} />
      </div>
      <div className="uvttLegend">
        <span>
          {t('Walls')} {count('wall')}
        </span>
        <span>
          {t('Objects')} {count('object')}
        </span>
        <span>
          {t('Doors')} {count('door')}
        </span>
        <span>
          {t('Windows')} {count('window')}
        </span>
        <span>
          {t('Lights')} {environment.lights.length}
        </span>
      </div>
      <p>
        {map.width} × {map.height} px · {+map.grid.size.toFixed(2)} {t('px per cell · UVTT')} {map.format}
      </p>
    </>
  )
}

function optionsFor(map: UvttMap): UvttOptions {
  return { baked: map.baked, objects: 'solid', openings: 'window' }
}

export function UvttImport({ file, close, apply }: Readonly<Props>) {
  const [prepared, setPrepared] = useState<Prepared>()
  const [name, setName] = useState('')
  const [options, setOptions] = useState<UvttOptions>()
  const [error, setError] = useState('')
  const [paste, setPaste] = useState(false)
  const [busy, setBusy] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const json = useRef<HTMLTextAreaElement>(null)
  const map = prepared?.map
  const preview = useMemo(() => {
    if (!map || !options) return
    try {
      return { environment: uvttEnvironment(map, options) }
    } catch (e) {
      return { error: message(e) }
    }
  }, [map, options])

  async function load(source: File | string) {
    setError('')
    setBusy(t('Reading map…'))
    try {
      const result = await prepare(source)
      const title = typeof source === 'string' ? t('Imported map') : source.name.replace(/\.[^.]+$/, '')
      setName(title.slice(0, 64))
      setOptions(optionsFor(result.map))
      setPrepared(result)
      setPaste(false)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy('')
    }
  }

  useEffect(() => {
    if (file) void load(file)
  }, [file])

  useEffect(() => {
    if (paste) json.current?.focus()
  }, [paste])

  async function save() {
    if (!prepared || !preview?.environment || !name.trim() || busy) return
    setBusy(t('Preparing map…'))
    setError('')
    try {
      await apply(
        { name: name.trim(), grid: prepared.map.grid, environment: preview.environment },
        prepared.background,
      )
      close()
    } catch (e) {
      setError(message(e))
      setBusy('')
    }
  }
  function dismiss() {
    if (!busy) close()
  }

  return (
    <Modal title={t('Import Universal VTT')} wide={!!map} close={dismiss}>
      <form
        className="uvttForm"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const next = e.dataTransfer.files[0]
          if (next && !busy) void load(next)
        }}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input
          ref={picker}
          type="file"
          hidden
          aria-label={t('Universal VTT file')}
          accept=".uvtt,.dd2vtt,.df2vtt"
          onChange={(e) => {
            const next = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (next && !busy) void load(next)
          }}
        />
        {prepared && map && options ? (
          <div className="split">
            <div>
              {preview?.environment && <Preview {...prepared} environment={preview.environment} />}
              {preview?.error && <p role="alert">{uiMessage(preview.error)}</p>}
              {map.warnings.map((warning) => (
                <p className="uvttWarning" key={warning}>
                  {uiMessage(warning)}
                </p>
              ))}
              <button
                type="button"
                className="soft"
                disabled={!!busy}
                onClick={() => {
                  setPrepared(undefined)
                  setError('')
                }}
              >
                {t('Choose another map')}
              </button>
            </div>
            <div className="stack">
              <label>
                {t('Scene name')}
                <input
                  maxLength={64}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={!!busy}
                />
              </label>
              {map.portals.some((p) => p.open) && (
                <label>
                  {t('Openings marked ‘not closed’')}
                  <select
                    value={options.openings}
                    disabled={!!busy}
                    onChange={(e) =>
                      setOptions({ ...options, openings: e.target.value as UvttOptions['openings'] })
                    }
                  >
                    <option value="window">{t('Windows')}</option>
                    <option value="open">{t('Open doors')}</option>
                  </select>
                </label>
              )}
              {!!map.objects.length && (
                <label>
                  {t('Object outlines')}
                  <select
                    value={options.objects}
                    disabled={!!busy}
                    onChange={(e) =>
                      setOptions({ ...options, objects: e.target.value as UvttOptions['objects'] })
                    }
                  >
                    <option value="solid">{t('Block sight and movement')}</option>
                    <option value="movement">{t('Block movement only')}</option>
                    <option value="sight">{t('Block sight only')}</option>
                    <option value="ignore">{t('Ignore outlines')}</option>
                  </select>
                </label>
              )}
              <label className="uvttBaked">
                <input
                  type="checkbox"
                  checked={options.baked}
                  disabled={!!busy}
                  onChange={(e) => setOptions({ ...options, baked: e.target.checked })}
                />
                {t('Lighting is baked into the image')}
              </label>
              {options.baked && (
                <p>
                  {t(
                    'Light sources stay editable. Dynamic lighting stays off to avoid lighting the image twice.',
                  )}
                </p>
              )}
              <p>
                {t(
                  'Creates a private scene with shared vision, fog and collision enabled. Review the map before showing it to players.',
                )}
              </p>
            </div>
          </div>
        ) : (
          <>
            <p>
              {t(
                'Drop a .uvtt, .dd2vtt or .df2vtt file here. Review the map and its lighting before importing a private scene.',
              )}
            </p>
            <div className="row">
              <button
                className="primary"
                type="button"
                disabled={!!busy}
                onClick={() => picker.current?.click()}
              >
                <FileUp />
                {t('Choose file')}
              </button>
              <button
                className="soft"
                type="button"
                disabled={!!busy}
                aria-expanded={paste}
                onClick={() => setPaste(!paste)}
              >
                <ClipboardPaste />
                {t('Paste JSON')}
              </button>
            </div>
            {paste && (
              <label className="uvttPaste">
                {t('Complete UVTT file contents')}
                <textarea
                  ref={json}
                  spellCheck={false}
                  disabled={!!busy}
                  rows={4}
                  placeholder={t('Paste the JSON from your map export')}
                />
              </label>
            )}
            <p>{t('Up to 32 MiB · 450 barriers · 32 lights')}</p>
          </>
        )}
        {error && <p role="alert">{uiMessage(error)}</p>}
        {busy && (
          <output>
            <LoaderCircle />
            {busy}
          </output>
        )}
        <footer>
          <button className="soft" type="button" disabled={!!busy} onClick={dismiss}>
            {t('Cancel')}
          </button>
          {paste && !map && (
            <button
              className="primary"
              type="button"
              disabled={!!busy}
              onClick={() => void load(json.current?.value ?? '')}
            >
              {t('Read JSON')}
            </button>
          )}
          {map && (
            <button
              type="submit"
              className="primary"
              disabled={!!busy || !name.trim() || !preview?.environment}
            >
              <Check />
              {t('Import scene')}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  )
}
