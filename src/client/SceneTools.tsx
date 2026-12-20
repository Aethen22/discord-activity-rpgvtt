import { useState, useEffect, type ReactNode } from 'react'
import { t, type Message } from './i18n'
import {
  BrickWall,
  Check,
  CloudFog,
  DoorOpen,
  Eraser,
  Eye,
  EyeOff,
  Lightbulb,
  MousePointer2,
  PanelTop,
  Trash2,
  X,
} from 'lucide-react'
import type { Barrier, Command, Features, Lamp, Light, Piece, Scene, Snapshot } from '../shared/types'
import { defaultEnvironment, defaultSenses, isOpening } from '../shared/visibility'
import { snapExistingWalls } from '../shared/wallSnap'
import { newLamp } from './SceneOverlay'
import './scene-tools.css'

export { SceneOverlay } from './SceneOverlay'

type Mode = 'none' | 'select' | 'wall' | 'door' | 'window' | 'light' | 'reveal' | 'conceal' | 'clear'

export function useSceneTools(scene: Scene, act: (cmd: Command) => void) {
  const [mode, setMode] = useState<Mode>('none')
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState('')
  const [radius, setRadius] = useState(1)
  const maxRadius = Math.min(8, Math.floor(8192 / scene.grid.size) / 2)
  function cancel() {
    setMode('none')
    setPreview('')
    setSelected('')
  }
  useEffect(cancel, [scene.id])
  useEffect(() => {
    if (!scene.environment?.features.fog && (mode === 'reveal' || mode === 'conceal' || mode === 'clear'))
      setMode('none')
  }, [scene.environment?.features.fog, mode])
  return {
    scene,
    act,
    cancel,
    mode,
    setMode,
    selected,
    select: setSelected,
    preview,
    setPreview,
    radius: Math.min(radius, maxRadius),
    maxRadius,
    setRadius,
    environment: scene.environment ?? defaultEnvironment(),
  }
}
export type SceneEditor = ReturnType<typeof useSceneTools>

const switches: [keyof Features, Message][] = [
  ['walls', 'Walls'],
  ['objects', 'Object outlines'],
  ['doors', 'Doors'],
  ['windows', 'Windows'],
  ['lighting', 'Dynamic lighting'],
  ['vision', 'Token vision'],
  ['fog', 'Fog of war'],
  ['collision', 'Movement collision'],
  ['darkvision', 'Darkvision'],
  ['tokenLights', 'Token lights'],
]

function Toggle({
  label,
  checked,
  onChange,
}: Readonly<{
  label: string
  checked: boolean
  onChange(value: boolean): void
}>) {
  return (
    <button
      type="button"
      className="st-toggle"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      {label}
      <span aria-hidden="true" />
    </button>
  )
}

function NumberField({
  label,
  value,
  max = 100,
  name,
}: Readonly<{
  label: string
  value: number
  max?: number
  name: string
}>) {
  return (
    <label>
      {label}
      <input required type="number" name={name} defaultValue={value} min={0} max={max} step="any" />
    </label>
  )
}

function LampFields({ lamp }: Readonly<{ lamp: Lamp }>) {
  const [enabled, setEnabled] = useState(lamp.enabled)
  const [shadows, setShadows] = useState(lamp.shadows)
  return (
    <>
      <div className="row">
        <NumberField name="range" label={t('Light range')} value={lamp.range} />
        <NumberField name="intensity" label={t('Intensity')} max={3} value={lamp.intensity} />
      </div>
      <label className="st-color">
        {t('Light color')}
        <input name="color" type="color" defaultValue={lamp.color} />
      </label>
      <Toggle label={t('Shadows')} checked={shadows} onChange={setShadows} />
      <Toggle label={t('Light on')} checked={enabled} onChange={setEnabled} />
      <input type="hidden" name="shadows" value={Number(shadows)} />
      <input type="hidden" name="enabled" value={Number(enabled)} />
    </>
  )
}

function readLamp(form: FormData): Lamp {
  const color = form.get('color')
  return {
    range: Number(form.get('range')),
    intensity: Number(form.get('intensity')),
    color: typeof color === 'string' ? color : '',
    shadows: form.get('shadows') === '1',
    enabled: form.get('enabled') === '1',
  }
}

function TokenSettings({ token, editor }: Readonly<{ token: Piece; editor: SceneEditor }>) {
  const senses = token.senses ?? defaultSenses()
  const [assign, setAssign] = useState(!!senses.light)
  return (
    <form
      className="st-inspector"
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        editor.act({
          type: 'senses',
          pieceId: token.id,
          senses: {
            vision: Number(form.get('vision')),
            darkvision: Number(form.get('darkvision')),
            light: assign ? readLamp(form) : undefined,
          },
        })
      }}
    >
      <h4>{t('Token senses')}</h4>
      <p>{t('Ranges are measured in grid cells.')}</p>
      <div className="row">
        <NumberField name="vision" label={t('Vision range')} value={senses.vision} />
        <NumberField name="darkvision" label={t('Darkvision range')} value={senses.darkvision} />
      </div>
      <Toggle label={t('Assign light')} checked={assign} onChange={setAssign} />
      {assign && <LampFields lamp={senses.light ?? newLamp()} />}
      <button className="primary full" type="submit">
        <Check />
        {t('Save token settings')}
      </button>
    </form>
  )
}

function DeleteFeature({
  id,
  label,
  editor,
}: Readonly<{
  id: string
  label: Barrier['kind'] | 'light'
  editor: SceneEditor
}>) {
  return (
    <button
      type="button"
      className="icon st-delete"
      aria-label={t('Delete {feature}', { feature: t(label) })}
      title={t('Delete {feature}', { feature: t(label) })}
      onClick={() => editor.act({ type: 'removeFeature', id })}
    >
      <Trash2 />
    </button>
  )
}

function LampSettings({ light, editor }: Readonly<{ light: Light; editor: SceneEditor }>) {
  return (
    <form
      className="st-inspector"
      onSubmit={(e) => {
        e.preventDefault()
        editor.act({ type: 'light', light: { ...light, ...readLamp(new FormData(e.currentTarget)) } })
      }}
    >
      <div className="row">
        <h4>{t('Light source')}</h4>
        <DeleteFeature id={light.id} label="light" editor={editor} />
      </div>
      <p>{t('Range in cells · intensity from 0 to 3')}</p>
      <LampFields lamp={light} />
      <button className="primary full" type="submit">
        <Check />
        {t('Save light')}
      </button>
    </form>
  )
}

function BarrierSettings({ barrier, editor }: Readonly<{ barrier: Barrier; editor: SceneEditor }>) {
  function change(patch: Partial<Barrier>) {
    editor.act({ type: 'barrier', barrier: { ...barrier, ...patch } })
  }
  return (
    <div className="st-inspector">
      <div className="row">
        <h4>{t('Barrier')}</h4>
        <DeleteFeature id={barrier.id} label={barrier.kind} editor={editor} />
      </div>
      <select
        value={barrier.kind}
        aria-label={t('Barrier type')}
        onChange={(e) => {
          const kind = e.currentTarget.value as Barrier['kind']
          change({
            kind,
            open: false,
            locked: false,
            secret: false,
            sight: kind !== 'window',
            movement: true,
          })
        }}
      >
        <option value="wall">{t('Wall')}</option>
        <option value="object">{t('Object outline')}</option>
        <option value="door">{t('Door')}</option>
        <option value="window">{t('Window')}</option>
      </select>
      {isOpening(barrier) && (
        <>
          <Toggle label={t('Open')} checked={barrier.open} onChange={(open) => change({ open })} />
          <Toggle label={t('Locked')} checked={barrier.locked} onChange={(locked) => change({ locked })} />
          <Toggle label={t('Secret')} checked={barrier.secret} onChange={(secret) => change({ secret })} />
          <p>{t('When closed')}</p>
        </>
      )}
      <Toggle label={t('Blocks sight')} checked={barrier.sight} onChange={(sight) => change({ sight })} />
      <Toggle
        label={t('Blocks movement')}
        checked={barrier.movement}
        onChange={(movement) => change({ movement })}
      />
    </div>
  )
}

function WallSnapping({ editor }: Readonly<{ editor: SceneEditor }>) {
  const { scene, environment } = editor
  const [confirm, setConfirm] = useState(false)
  const enabled = !!environment.snapWalls
  const barriers = environment.barriers
  const hasWalls = barriers.some((b) => b.kind === 'wall')
  const hasGrid = scene.grid.kind !== 'off'
  const changed = confirm ? snapExistingWalls(scene, barriers).filter((b, i) => b !== barriers[i]).length : 0
  return (
    <div className="st-snap">
      <Toggle
        label={t('Snap walls to grid')}
        checked={enabled}
        onChange={(on) => {
          setConfirm(false)
          editor.act({ type: 'snapWalls', enabled: on })
        }}
      />
      {enabled && (
        <p>
          {hasGrid
            ? t('Drag walls or their ends to snap to grid corners.')
            : t('Choose a square or hex grid in Board settings to snap walls.')}
        </p>
      )}
      {hasGrid &&
        hasWalls &&
        (confirm ? (
          <div className="st-inspector">
            {changed ? (
              <p>
                {t(
                  'Move {count} {segments} in {name} to grid corners? Attached doors and windows follow. Short segments stay put if snapping would collapse them.',
                  { count: changed, segments: t(changed === 1 ? 'segment' : 'segments'), name: scene.name },
                )}
              </p>
            ) : (
              <p>{t('No walls can move further without collapsing a segment.')}</p>
            )}
            <div className="row">
              <button className="soft" onClick={() => setConfirm(false)}>
                {changed ? t('Cancel') : t('Close')}
              </button>
              {!!changed && (
                <button
                  className="primary"
                  onClick={() => {
                    setConfirm(false)
                    editor.act({ type: 'snapWalls', enabled, applyExisting: true })
                  }}
                >
                  {t('Apply snapping')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <button className="soft full" onClick={() => setConfirm(true)}>
            {t('Snap existing walls')}
          </button>
        ))}
    </div>
  )
}

function FeaturesPanel({ editor }: Readonly<{ editor: SceneEditor }>) {
  const { features, ambient, baked } = editor.environment
  function save(changes: Partial<Features> = {}, color = ambient, painted = baked) {
    editor.act({ type: 'environment', features: { ...features, ...changes }, ambient: color, baked: painted })
  }
  return (
    <section className="group">
      <h3>{t('Scene rules')}</h3>
      {switches.map(([key, label]) => (
        <Toggle key={key} label={t(label)} checked={features[key]} onChange={(on) => save({ [key]: on })} />
      ))}
      {(features.vision || features.fog) && (
        <p>
          {t(
            'Players download the active background, wall geometry and lighting. Fog hides areas on screen, but someone inspecting the app can see the map. Keep surprises in private scenes or separate tokens.',
          )}
        </p>
      )}
      <label className="st-sharing">
        {t('Vision sharing')}
        <select
          aria-label={t('Vision sharing')}
          value={features.shared ? 'shared' : 'individual'}
          onChange={(e) => save({ shared: e.currentTarget.value === 'shared' })}
        >
          <option value="shared">{t('Shared party vision')}</option>
          <option value="individual">{t('Individual vision')}</option>
        </select>
      </label>
      <form
        className="st-ambient"
        onSubmit={(e) => {
          e.preventDefault()
          const color = new FormData(e.currentTarget).get('ambient')
          if (typeof color === 'string' && color !== ambient) save({}, color)
        }}
      >
        <label className="st-color">
          {t('Ambient light')}
          <input key={ambient} type="color" name="ambient" defaultValue={ambient} />
        </label>
        <button
          type="submit"
          className="icon soft"
          title={t('Apply ambient light')}
          aria-label={t('Apply ambient light')}
        >
          <Check />
        </button>
      </form>
      <fieldset className="st-presets" aria-label={t('Ambient presets')}>
        {(
          [
            [t('Daylight'), '#ffffff'],
            [t('Dusk'), '#464465'],
            [t('Night'), '#101623'],
          ] as const
        ).map(([label, color]) => (
          <button
            key={label}
            aria-pressed={ambient === color}
            className={ambient === color ? 'active' : 'soft'}
            onClick={() => save({}, color)}
          >
            {label}
          </button>
        ))}
      </fieldset>
      {features.lighting && !baked && ambient === '#ffffff' && (
        <p>{t('Lights extend sight along clear paths. Use Dusk or Night for stronger contrast.')}</p>
      )}
      <Toggle label={t('Baked lighting')} checked={baked} onChange={(on) => save({}, ambient, on)} />
      {baked && <p>{t('The map already includes lighting. Turn this off to render dynamic lights.')}</p>}
    </section>
  )
}

const modeHelp: Record<Mode, Message> = {
  none: 'Select a token on the map to set its vision or assign a light.',
  select: 'Select a barrier or light to edit. Drag to move it or pull an endpoint to resize.',
  wall: 'Drag to draw a wall. Hold Shift to draw a straight horizontal or vertical line.',
  door: 'Drag along a wall to add a door. The opening replaces the wall beneath it.',
  window: 'Drag along a wall to add a window. By default it lets light through and blocks movement.',
  light: 'Click the map to place a light source.',
  reveal:
    'Drag to reveal map areas for everyone. Reveal an entrance or place player tokens from the Library.',
  conceal: 'Drag to cover areas for everyone. Players may remember what they have already seen.',
  clear: 'Drag to remove manual changes and restore normal visibility.',
}

function FogTools({
  editor,
  button,
}: Readonly<{
  editor: SceneEditor
  button: (mode: Mode, label: string, icon: ReactNode) => ReactNode
}>) {
  const [confirm, setConfirm] = useState(false)
  const brushing = editor.mode === 'reveal' || editor.mode === 'conceal' || editor.mode === 'clear'
  return (
    <section className="group">
      <h3>
        <CloudFog />
        {t('Fog brush')}
      </h3>
      <div className="st-tools">
        {button('reveal', t('Reveal'), <Eye />)}
        {button('conceal', t('Conceal'), <EyeOff />)}
        {button('clear', t('Clear brush'), <Eraser />)}
      </div>
      {brushing && (
        <label className="st-radius">
          {t('Radius · {radius} {cells}', {
            radius: editor.radius,
            cells: t(editor.radius === 1 ? 'cell' : 'cells'),
          })}
          <input
            type="range"
            min={0.5}
            max={editor.maxRadius}
            step={0.5}
            value={editor.radius}
            onChange={(e) => editor.setRadius(+e.currentTarget.value)}
          />
        </label>
      )}
      {brushing && (
        <div className="st-legend">
          <span>{t('Revealed')}</span>
          <span>{t('Concealed')}</span>
        </div>
      )}
      {!brushing && <p>{t('Reveal an entry area or place player tokens from the Library before play.')}</p>}
      {confirm ? (
        <div className="st-inspector">
          <p>
            {t('Clear all exploration and manual fog changes in {name} for everyone?', {
              name: editor.scene.name,
            })}
          </p>
          <div className="row">
            <button className="soft" onClick={() => setConfirm(false)}>
              {t('Cancel')}
            </button>
            <button
              className="danger"
              onClick={() => {
                setConfirm(false)
                editor.act({ type: 'fog', mode: 'reset', points: [], radius: 1 })
              }}
            >
              {t('Reset fog')}
            </button>
          </div>
        </div>
      ) : (
        <button className="line st-reset" onClick={() => setConfirm(true)}>
          {t('Reset exploration')}
        </button>
      )}
    </section>
  )
}

export function SceneTools({
  editor,
  snapshot,
  selectedId,
  selectPiece,
}: Readonly<{
  editor: SceneEditor
  snapshot: Snapshot
  selectedId: string | null
  selectPiece?: (id: string | null) => void
}>) {
  const { scene, environment, mode, preview } = editor
  const { features, lights, barriers } = environment
  const selectedBarrier = barriers.find((b) => b.id === editor.selected)
  const selectedLight = lights.find((l) => l.id === editor.selected)
  const selectedToken = scene.pieces.find((p) => p.id === selectedId && p.kind === 'token')
  const disabledFeature =
    (mode === 'wall' && !features.walls) ||
    (mode === 'door' && !features.doors) ||
    (mode === 'window' && !features.windows) ||
    (mode === 'light' && !features.lighting)
  function choose(mode: Mode) {
    selectPiece?.(null)
    editor.select('')
    editor.setMode(mode)
  }
  function button(action: Mode, label: string, icon: ReactNode) {
    return (
      <button
        className={mode === action ? 'active' : 'soft'}
        aria-pressed={mode === action}
        onClick={() => choose(mode === action ? 'none' : action)}
      >
        {icon}
        {label}
      </button>
    )
  }
  return (
    <div className="st-panel">
      <section className="group">
        <label>
          {t('Preview as')}
          <select
            aria-label={t('Preview as')}
            value={preview}
            onChange={(e) => {
              choose('none')
              editor.setPreview(e.currentTarget.value)
            }}
          >
            <option value="">{t('Gamemaster')}</option>
            <option value="visitor">{t('New player')}</option>
            {snapshot.members
              .filter((m) => !m.gm)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
        {!!preview && (
          <button className="primary full st-return" onClick={editor.cancel}>
            <X />
            {t('Exit preview')}
          </button>
        )}
      </section>
      {!preview && (
        <>
          <section className="group">
            <h3>{t('Edit map')}</h3>
            <div className="st-tools">
              {button('select', t('Select'), <MousePointer2 />)}
              {button('wall', t('Wall'), <BrickWall />)}
              {button('door', t('Door'), <DoorOpen />)}
              {button('window', t('Window'), <PanelTop />)}
              {button('light', t('Light'), <Lightbulb />)}
              <button disabled={mode === 'none'} onClick={editor.cancel}>
                <Check />
                {t('Done')}
              </button>
            </div>
            {(!selectedToken || mode !== 'none') && <p>{t(modeHelp[mode])}</p>}
            {disabledFeature && (
              <p className="st-warning">
                {t('This feature is off. Enable it under Scene rules to use it during play.')}
              </p>
            )}
            {mode === 'none' && selectedToken && (
              <TokenSettings
                key={selectedToken.id + JSON.stringify(selectedToken.senses)}
                token={selectedToken}
                editor={editor}
              />
            )}
            {selectedBarrier && <BarrierSettings barrier={selectedBarrier} editor={editor} />}
            {selectedLight && (
              <LampSettings key={JSON.stringify(selectedLight)} light={selectedLight} editor={editor} />
            )}
            <WallSnapping key={scene.id} editor={editor} />
          </section>
          {features.fog && <FogTools key={scene.id} editor={editor} button={button} />}
          <FeaturesPanel editor={editor} />
        </>
      )}
    </div>
  )
}
