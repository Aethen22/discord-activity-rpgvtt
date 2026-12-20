import { createRoot } from 'react-dom/client'
import { currentLanguage, t, uiMessage, type Message } from './i18n'
import { useState, useRef, useEffect, useMemo, type ReactNode } from 'react'
import {
  CircleHelp,
  UsersRound,
  Layers,
  SunMoon,
  Lightbulb,
  LightbulbOff,
  FileUp,
  ArrowLeft,
  ImagePlus,
  CloudCheck,
  Hand,
  MousePointer2,
  ListChecks,
  Radio,
  Crown,
  Plus,
  Minus,
  Maximize,
  Minimize,
  RotateCw,
  Eraser,
  Pencil,
  Undo2,
  Upload,
  Trash2,
  Copy,
  PanelRight,
  X,
  Eye,
  Library,
  Settings2,
  ChevronDown,
  Image as ImageIcon,
  SquareDashed,
  Circle,
  RefreshCw,
  Shield,
  Check,
  PencilLine,
  Grid3X3,
  LogOut,
  UserRound,
  LockKeyhole,
  LoaderCircle,
  Scan,
  type LucideIcon,
} from 'lucide-react'
import { Board, type BoardHandle, type BoardProps } from './Board'
import { Modal, PromptDialog, SettingsDialog, ImportDialog, type Prompt } from './Dialogs'
import { SceneChoices, SceneMenu } from './SceneMenu'
import {
  useSession,
  discordImage,
  resetRoles,
  assetUrl,
  message,
  seat,
  saveMap,
  type Session,
} from './session'
import { SceneTools, useSceneTools } from './SceneTools'
import { ProtectedMap, encodeBackground } from './protectedMap'
import { PROTECTED_MIME } from '../shared/protectedMap'
import { playerScene, protectedScene } from '../shared/visibility'
import { UvttImport } from './UvttImport'
import { isUvttFile } from './uvtt'
import { afterThreeMonths } from '../shared/engine'
import { TOKEN_SIZES } from '../shared/geometry'
import type { Asset, Command, Member, Piece, Scene } from '../shared/types'
import '@fontsource-variable/dm-sans/index.css'
import '@fontsource-variable/fraunces/index.css'
import './style.css'

type Tool = BoardProps['tool']
type Panel = 'Table' | 'Library' | 'Scenes' | 'Tools'
type Dialog = 'settings' | 'help' | 'account' | 'import' | 'prompt' | 'uvtt' | null
const date = (ms: number) =>
  new Date(afterThreeMonths(ms)).toLocaleDateString(currentLanguage(), { dateStyle: 'medium' })
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join('')
    .toUpperCase()
function Avatar({ user }: Readonly<{ user: Member }>) {
  return (
    <span className="avatar" style={{ background: user.color }}>
      {initials(user.name)}
    </span>
  )
}

function Loading({
  status,
  failed,
  retry,
  canRetry,
}: Readonly<Pick<Session, 'status' | 'failed' | 'retry' | 'canRetry'>>) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (failed) return
    const timer = window.setTimeout(() => setSlow(true), 12_000)
    return () => clearTimeout(timer)
  }, [failed, status])
  return (
    <main className="loading">
      <img src="/mark.svg" alt="" width="58" />
      <h1>Waystone</h1>
      <p role={failed ? 'alert' : 'status'}>
        {!failed && <LoaderCircle aria-hidden="true" />}
        {uiMessage(status)}
      </p>
      {slow && !failed && (
        <p>
          {!canRetry
            ? t(
                'Check for a prompt in Discord. If nothing happens, close Waystone and launch it again from the App Launcher.',
              )
            : t('Still working. You can leave this window open while Waystone connects.')}
        </p>
      )}
      {canRetry && (failed || slow) && (
        <button className="soft" onClick={retry}>
          <RefreshCw />
          {t('Retry')}
        </button>
      )}
    </main>
  )
}

function App() {
  const session = useSession()
  if (!session.data) return <Loading {...session} />
  return <Tabletop session={{ ...session, data: session.data }} />
}

function PieceField({
  label,
  value,
  apply,
}: Readonly<{
  label: 'Artwork width' | 'Artwork height' | 'Rotation'
  value: number
  apply: (value: number) => void
}>) {
  const angle = label === 'Rotation'
  const shown = Number(value.toFixed(2))
  const dimension = label === 'Artwork width' ? t('W') : t('H')
  return (
    <label
      className="pieceField"
      title={angle ? t('Rotation in degrees') : t('{dimension} in pixels', { dimension: t(label) })}
    >
      {angle ? <RotateCw /> : dimension}
      <input
        aria-label={t(label)}
        type="number"
        key={shown}
        defaultValue={shown}
        min={angle ? undefined : 0.5}
        max={angle ? undefined : 16384}
        step="any"
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.currentTarget.value = String(shown)
          if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const field = e.currentTarget
          const n = field.valueAsNumber
          if (Number.isFinite(n) && field.validity.valid && n !== shown) apply(n)
          field.value = String(shown)
        }}
      />
      {angle && '°'}
    </label>
  )
}

const guideSections: ReadonlyArray<readonly [heading: Message | null, body: Message]> = [
  [
    'Explore.',
    'Drag empty space to pan and scroll or pinch to zoom. Click the zoom percentage to fit the board. The expand button shows just the map. Press Escape or use the top-right button to return.',
  ],
  [
    'Play.',
    'Add a portrait, frame it, then choose its position. Select your piece and drag the round arrow to rotate it. Hold Shift for 15° steps. Use V to select, H to pan and P to ping.',
  ],
  [
    null,
    'Hold Shift, Ctrl or Command while clicking pieces, or use Select multiple. Drag any selected piece to move the group.',
  ],
  [
    'Run a game.',
    'Claim GM on desktop or web to configure the board, draw (D), erase (E) and prepare scenes privately. Drag artwork edges or corners to resize it. Drag a token rim to change its size. Use the scene name at the top to switch or rename scenes. Select a crown to appoint someone. Step down from your profile.',
  ],
  [
    'Import a map.',
    'Use Scenes → Import UVTT on desktop or web. Check the preview and choose how to treat openings and obstacles. In Scene tools, reveal an entrance or place player portraits from the Library. Check Preview as before showing the scene.',
  ],
  [
    'Explore a dungeon.',
    'Move next to a visible, unlocked door and select its icon. Select your token to switch a light assigned by the GM. If the board is dark, ask the GM to check your token’s vision range, light or starting position.',
  ],
  [
    'Storage.',
    'Unused uploads expire after three months. Tables and GM appointments expire after three months without play. An edit or ping restarts that timer. Opening the table alone does not.',
  ],
]

function icon(title: string, Icon: LucideIcon, click: () => void, active = false, disabled = false) {
  return (
    <button
      type="button"
      className={'icon' + (active ? ' active' : '')}
      title={title}
      aria-label={title}
      key={title}
      onClick={click}
      disabled={disabled}
    >
      <Icon />
    </button>
  )
}

function TableHeader({
  session: s,
  gm,
  collapsed,
  rename,
  reveal,
  setDialog,
  setCollapsed,
}: Readonly<{
  session: Session
  gm: boolean
  collapsed: boolean
  rename: () => void
  reveal: () => void
  setDialog: (dialog: Dialog) => void
  setCollapsed: (collapsed: boolean) => void
}>) {
  const { scene, scenes, activeId, me } = s.data
  const isLive = scene.id === activeId
  return (
    <header className="top">
      <div className="brand">
        <img src="/mark.svg" alt="" width="31" />
        <h1>Waystone</h1>
      </div>
      <SceneMenu gm={gm} scene={scene} scenes={scenes} activeId={activeId} view={s.view} rename={rename} />
      {isLive ? (
        <span className="live">
          <i />
          {t('Live')}
        </span>
      ) : (
        <button className="reveal" onClick={reveal}>
          <Eye />
          {t('Show to players')}
        </button>
      )}
      <div className="spacer" />
      <output className="save">
        {s.saving ? <LoaderCircle /> : <CloudCheck />}
        {uiMessage(s.status) || (s.saving ? t('Saving…') : t('Saved'))}
      </output>
      {icon(t('Tabletop help'), CircleHelp, () => setDialog('help'))}
      <button
        className="profile"
        aria-label={t('My profile')}
        onClick={() => setDialog('account')}
        title={me.name + ' · ' + (me.gm ? t('Gamemaster') : t('Player'))}
      >
        <Avatar user={me} />
        <ChevronDown />
      </button>
      {icon(
        collapsed ? t('Open sidebar') : t('Hide sidebar'),
        PanelRight,
        () => setCollapsed(!collapsed),
        !collapsed,
      )}
    </header>
  )
}

function PieceControls({
  session: s,
  selected,
  gm,
  mine,
  editSenses,
  deleteSelection,
  cancel,
}: Readonly<{
  session: Session
  selected: Piece
  gm: boolean
  mine: boolean
  editSenses: () => void
  deleteSelection: () => void
  cancel: () => void
}>) {
  const { scene, assets } = s.data
  return (
    <div className="float selected">
      <strong>{assets.find((a) => a.id === selected.assetId)?.name}</strong>
      {gm &&
        (selected.kind === 'token' ? (
          <select
            aria-label={t('Token size')}
            value={selected.size}
            onChange={(e) => s.act({ type: 'resize', pieceId: selected.id, size: +e.target.value })}
          >
            {TOKEN_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        ) : (
          <>
            <PieceField
              label="Artwork width"
              value={selected.size}
              apply={(value) => s.act({ type: 'setDimension', pieceId: selected.id, axis: 'width', value })}
            />
            <PieceField
              label="Artwork height"
              value={selected.size / selected.aspect}
              apply={(value) => s.act({ type: 'setDimension', pieceId: selected.id, axis: 'height', value })}
            />
          </>
        ))}
      {mine && (
        <>
          {selected.senses?.light &&
            scene.environment?.features.tokenLights &&
            icon(
              selected.senses.light.enabled ? t('Turn light off') : t('Turn light on'),
              selected.senses.light.enabled ? Lightbulb : LightbulbOff,
              () => s.act({ type: 'tokenLight', pieceId: selected.id }),
              selected.senses.light.enabled,
            )}
          {gm && selected.kind === 'token' && icon(t('Token senses'), SunMoon, editSenses)}
          <PieceField
            label="Rotation"
            value={selected.rotation ?? 0}
            apply={(rotation) => s.act({ type: 'rotate', pieceId: selected.id, rotation })}
          />
          <span className="divider" />
          {icon(t('Duplicate piece'), Copy, () => s.act({ type: 'duplicate', pieceId: selected.id }))}
          {icon(t('Delete piece'), Trash2, deleteSelection)}
        </>
      )}
      {icon(t('Deselect'), X, cancel)}
    </div>
  )
}

function BoardStatus({ scene, isLive, online }: Readonly<{ scene: Scene; isLive: boolean; online: number }>) {
  const gridLabel = scene.grid.kind === 'square' ? 'Square · {size} px' : 'Hex · {size} px'
  return (
    <div className="foot">
      <span>
        <Scan />
        {scene.width} × {scene.height} px
      </span>
      <span>
        <SquareDashed />
        {scene.grid.kind === 'off' ? t('Free movement') : t(gridLabel, { size: scene.grid.size })}
      </span>
      <div className="spacer" />
      {!isLive ? (
        <span>
          <LockKeyhole />
          {t('Private preview')}
        </span>
      ) : (
        <span>
          <UsersRound />
          {t('{count} online', { count: online })}
        </span>
      )}
    </div>
  )
}

function ImageLibrary({
  session: s,
  gm,
  canUpload,
  pick,
  place,
  removeUpload,
}: Readonly<{
  session: Session
  gm: boolean
  canUpload: boolean
  pick: () => void
  place: (a: Asset) => void
  removeUpload: (a: Asset) => void
}>) {
  const { assets, me } = s.data
  const usable = assets.filter((a) => gm || a.ownerId === me.id)
  return (
    <section className="group">
      <h3>
        {gm ? t('Table images') : t('My portraits')}
        <small>{usable.length}</small>
      </h3>
      {canUpload && (
        <button className="primary full" onClick={pick}>
          <Upload />
          {t('Upload image')}
        </button>
      )}
      <p>
        {usable.length
          ? t('Select an image to use it in this scene.')
          : t('Uploaded images stay here for reuse across scenes.')}
      </p>
      {usable.map((a) => (
        <div key={a.id} className="row">
          <button className="entry" onClick={() => place(a)}>
            {a.mime === PROTECTED_MIME ? (
              <ProtectedMap url={assetUrl(a.id)} width={a.width} height={a.height} thumbnail />
            ) : (
              <img className={a.kind} src={assetUrl(a.id)} alt="" style={{ borderColor: a.color }} />
            )}
            <span>
              <b>{a.name}</b>
              <em>
                {t(a.kind)}
                {a.unusedSince ? ' · ' + t('Expires {date}', { date: date(a.unusedSince) }) : ''}
              </em>
            </span>
          </button>
          {icon(t('Remove {name}', { name: a.name }), Trash2, () => removeUpload(a))}
        </div>
      ))}
      {gm && (
        <p>
          {t('{size} / 250 MiB used', {
            size: (s.data.usedBytes / 1048576).toLocaleString(currentLanguage(), {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            }),
          })}
        </p>
      )}
    </section>
  )
}

function Tabletop({ session: s }: Readonly<{ session: Session }>) {
  const { scene, assets, me, online, members, scenes, lastPlay, mobile, activeId } = s.data
  const gm = me.gm && !mobile
  const gms = members.filter((m) => m.gm)
  const isLive = scene.id === activeId
  const live = scenes.find((item) => item.id === activeId)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [settingsRevision, setSettingsRevision] = useState(0)
  const [prompt, setPrompt] = useState<Prompt>()
  const [panel, setPanel] = useState<Panel>('Table')
  const [collapsed, setCollapsed] = useState(() => matchMedia('(max-width: 860px)').matches)
  const [tool, setTool] = useState<Tool>('select')
  const [penColor, setPenColor] = useState('#156d60')
  const [penWidth, setPenWidth] = useState(7)
  const [selection, setSelection] = useState(() => new Set<string>())
  const [multiple, setMultiple] = useState(false)
  const [asset, setAsset] = useState<Asset>()
  const [file, setFile] = useState<File>()
  const [zoom, setZoom] = useState(1)
  const [emptyHint, setEmptyHint] = useState(true)
  const board = useRef<BoardHandle>(null)
  const app = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const bgUpload = useRef(false)
  const tab = !gm && (panel === 'Scenes' || panel === 'Tools') ? 'Table' : panel
  // Event handlers return immediately. Retire a drag preview on either outcome
  // and route failures to the same localized notice as other table commands.
  function dispatch(command: Command, onSettled?: () => void) {
    s.commit(command)
      .finally(onSettled)
      .catch((error: unknown) => s.setNotice(message(error)))
  }
  const editor = useSceneTools(scene, s.act)
  const editing = gm && tab === 'Tools'
  const previewAs = editing ? editor.preview : ''
  const displayed = useMemo(
    () => (previewAs ? { ...s.data, scene: playerScene(scene, previewAs) } : s.data),
    [s.data, previewAs],
  )
  const grouping = multiple || selection.size > 1
  const selectedId = !grouping && selection.size ? [...selection][0] : null
  const selected = scene.pieces.find((p) => p.id === selectedId)
  const movable = useMemo(
    () => new Set(scene.pieces.filter((p) => gm || p.ownerId === me.id).map((p) => p.id)),
    [scene.pieces, gm, me.id],
  )
  // A deleted or hidden piece must never linger in a later group command.
  useEffect(() => {
    setSelection((previous) => {
      if (!previous.size) return previous
      const keep = new Set(
        [...previous].filter((id) =>
          grouping
            ? movable.has(id)
            : scene.pieces.some((p) => p.id === id) || scene.strokes.some((st) => st.id === id),
        ),
      )
      return keep.size === previous.size ? previous : keep
    })
  }, [scene.pieces, scene.strokes, movable, grouping])
  function select(id: string | null, additive = false) {
    if (!id || !additive) {
      setSelection(new Set(id ? [id] : []))
      setMultiple(false)
      return
    }
    if (!movable.has(id)) {
      s.setNotice(t('Select only pieces you control.'))
      return
    }
    setSelection((previous) => {
      const next = new Set([...previous].filter((item) => movable.has(item)))
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function toggleMultiple() {
    if (multiple) return cancel()
    editor.cancel()
    board.current?.cancel()
    setTool('select')
    setEmptyHint(false)
    if (phone()) setCollapsed(true)
    setSelection(new Set([...selection].filter((id) => movable.has(id))))
    setMultiple(true)
  }
  const mine = selected && (gm || selected.ownerId === me.id)
  function deleteSelection() {
    if (selected && mine) dispatch({ type: 'deletePiece', pieceId: selected.id })
    else if (gm && selectedId && scene.strokes.some((st) => st.id === selectedId))
      dispatch({ type: 'erase', strokeId: selectedId })
    else return
    select(null)
  }
  const canUpload = !mobile || !me.gm
  const newBoard =
    !scene.pieces.length && !scene.backgroundId && !scene.strokes.length && scene.grid.kind === 'off'
  const close = () => setDialog(null)
  const phone = () => matchMedia('(max-width: 860px)').matches
  s.receive.current = (msg) => board.current?.receive(msg)
  function ask(value: Prompt) {
    setPrompt(value)
    setDialog('prompt')
  }
  function confirm(title: string, body: ReactNode, action: string, command: Command, danger = false) {
    ask({ title, body, action, danger, run: () => s.commit(command) })
  }
  function changeTool(t: Tool) {
    editor.cancel()
    board.current?.cancel()
    select(null)
    setTool(t)
    if (t !== 'select') setEmptyHint(false)
    if (phone()) setCollapsed(true)
  }
  function showPanel(t: Panel) {
    editor.cancel()
    if (t === 'Tools') {
      board.current?.cancel()
      if (grouping) select(null)
      setTool('select')
      setEmptyHint(false)
    }
    setPanel(t)
    setCollapsed(false)
  }
  function settings(bg?: Asset) {
    setAsset(bg)
    setSettingsRevision(s.data.revision)
    setDialog('settings')
  }
  function place(a: Asset) {
    if (a.kind === 'background') {
      settings(a)
      return
    }
    setAsset(a)
    changeTool('place')
  }
  function imported(a: Asset) {
    close()
    place(a)
  }
  function importFile(chosen?: File) {
    if (chosen) {
      setFile(chosen)
      setDialog(gm && isUvttFile(chosen.name) ? 'uvtt' : 'import')
    }
  }
  async function pick(background = false) {
    bgUpload.current = background
    if (s.config?.local) picker.current?.click()
    else
      try {
        importFile(await discordImage())
      } catch (e) {
        s.setNotice(message(e))
      }
  }
  function askScene(create: boolean) {
    ask({
      title: create ? t('New private scene') : t('Rename scene'),
      initial: create ? t('Scene {number}', { number: scenes.length + 1 }) : scene.name,
      body: create ? t('Only GMs can see the new scene until you show it to players.') : undefined,
      action: create ? t('Create scene') : t('Rename'),
      run: (name) => s.commit({ type: create ? 'createScene' : 'renameScene', name }),
    })
  }
  function removeScene() {
    confirm(
      t('Delete {name}?', { name: scene.name }),
      scenes.length === 1
        ? t('The last scene will be replaced by a blank board. Its pieces and drawings will be lost.')
        : t('All placements and drawings in this scene will be removed. Other scenes will be untouched.'),
      t('Delete scene'),
      { type: 'deleteScene' },
      true,
    )
  }
  function reveal() {
    confirm(
      t('Show {name}?', { name: scene.name }),
      t('Everyone following {name} will switch to this scene.', { name: live?.name ?? '' }) +
        (protectedScene(scene)
          ? ' ' + t('Players can inspect the full background, walls and light positions even under fog.')
          : '') +
        (protectedScene(scene) && !scene.pieces.some((p) => p.ownerId !== null) && !scene.fog?.revealed
          ? ' ' +
            t(
              'Players may see a blank map. Reveal an entrance with the fog brush or place player tokens from the Library.',
            )
          : ''),
      t('Show to players'),
      { type: 'reveal' },
    )
  }
  function removeUpload(a: Asset) {
    const affected = s.data.usage?.[a.id]
    confirm(
      t('Remove {name}?', { name: a.name }),
      <>
        {t(
          'This deletes the upload and all its placements in every scene. To remove just one piece, select it on the board.',
        )}
        {gm && a.unusedSince && (
          <p>
            {t('Unused since {date}.', {
              date: new Date(a.unusedSince).toLocaleDateString(currentLanguage()),
            })}
          </p>
        )}
        {affected && <p>{t('Affected scenes include {names}.', { names: affected.join(', ') })}</p>}
      </>,
      t('Remove everywhere'),
      { type: 'deleteAsset', assetId: a.id },
      true,
    )
  }
  function cancel() {
    editor.cancel()
    board.current?.cancel()
    select(null)
    setTool('select')
  }
  function showMap() {
    cancel()
    setFullscreen(true)
    // Discord can restrict the browser Fullscreen API inside its iframe.
    // The map still fills the entire Activity in that case.
    if (document.fullscreenEnabled && app.current?.requestFullscreen)
      void app.current.requestFullscreen().catch(() => {})
  }
  function exitMap() {
    if (document.fullscreenElement === app.current && document.exitFullscreen) {
      // Restore the camera on fullscreenchange, after the window regains its size.
      void document.exitFullscreen().catch(() => setFullscreen(false))
    } else setFullscreen(false)
  }
  useEffect(() => {
    const changed = () => {
      if (!document.fullscreenElement) setFullscreen(false)
    }
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  useEffect(() => {
    cancel()
    close()
    setEmptyHint(true)
  }, [scene.id, me.gm])
  useEffect(() => {
    if (tool === 'place' && asset && !assets.some((a) => a.id === asset.id)) cancel()
  }, [assets])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (fullscreen) {
        if (e.key === 'Escape') exitMap()
        return
      }
      if (
        dialog ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return
      if (e.key === 'Escape') {
        cancel()
        setEmptyHint(false)
        return
      }
      if (e.key === 'Delete') return deleteSelection()
      const tools: Record<string, Tool> = {
        v: 'select',
        h: 'pan',
        p: 'ping',
        ...(gm ? { d: 'draw', e: 'erase' } : {}),
      }
      const next = tools[e.key.toLowerCase()]
      if (next) changeTool(next)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const tabs: [Panel, LucideIcon][] = [
    ['Table', UsersRound],
    ['Library', Library],
  ]
  if (gm) tabs.push(['Scenes', Layers])
  const toolButton = (t: Tool, label: string, I: LucideIcon) =>
    icon(label, I, () => changeTool(tool === t ? 'select' : t), tool === t && !multiple)
  const showEmpty =
    emptyHint && newBoard && tool === 'select' && !selected && canUpload && !editing && !scene.environment

  function renderToolbar() {
    return (
      <div className="strip">
        <div className="tools">
          {toolButton('select', t('Select (V)'), MousePointer2)}
          <button
            type="button"
            aria-pressed={multiple}
            aria-label={t('Select multiple')}
            title={t('Select multiple')}
            className={'icon' + (multiple ? ' active' : '')}
            onClick={toggleMultiple}
          >
            <ListChecks />
          </button>
          {toolButton('pan', t('Pan (H)'), Hand)}
          {toolButton('ping', t('Ping (P)'), Radio)}
          {gm && (
            <>
              <span className="divider" />
              {toolButton('draw', t('Draw (D)'), Pencil)}
              {toolButton('erase', t('Erase stroke (E)'), Eraser)}
              {icon(
                t('Undo last stroke'),
                Undo2,
                () => s.act({ type: 'undo' }),
                false,
                !scene.strokes.some((st) => st.authorId === me.id),
              )}
              <span className="divider" />
              {icon(t('Board settings'), Grid3X3, () => settings())}
              {icon(
                t('Scene tools'),
                SunMoon,
                () => (editing && !collapsed ? showPanel('Table') : showPanel('Tools')),
                editing && !collapsed,
              )}
            </>
          )}
          <span className="divider" />
          {canUpload && (
            <button className="add" aria-label={gm ? t('Add image') : t('Add token')} onClick={() => pick()}>
              <ImagePlus />
              <span>{gm ? t('Add image') : t('Add token')}</span>
            </button>
          )}
        </div>
        <div className="spacer" />
        <div className="tools zoom">
          {icon(t('Zoom out'), Minus, () => board.current?.zoomOut())}
          <button className="fitBoard" title={t('Fit board')} onClick={() => board.current?.fit()}>
            {Math.round(zoom * 100)}%
          </button>
          {icon(t('Zoom in'), Plus, () => board.current?.zoomIn())}
          <span className="divider" />
          {icon(t('Full screen'), Maximize, showMap)}
        </div>
      </div>
    )
  }

  function renderBoard() {
    return (
      <div
        className="canvas"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('.tt-board')) setEmptyHint(false)
        }}
        onWheel={() => setEmptyHint(false)}
        onDragOver={(e) => {
          if (canUpload) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          if (canUpload && !dialog && !fullscreen) {
            bgUpload.current = false
            importFile(e.dataTransfer.files[0])
          }
        }}
      >
        <Board
          ref={board}
          fullscreen={fullscreen}
          snapshot={displayed}
          editor={editing ? editor : undefined}
          previewAs={previewAs}
          selectedId={fullscreen || previewAs || editor.mode !== 'none' ? null : selectedId}
          selectedIds={
            grouping && !fullscreen && !previewAs && editor.mode === 'none' ? selection : undefined
          }
          multiple={multiple && !fullscreen}
          assetId={tool === 'place' ? (asset?.id ?? null) : null}
          assetUrl={assetUrl}
          tool={tool}
          penColor={penColor}
          penWidth={penWidth}
          onZoom={setZoom}
          onSelect={fullscreen ? () => {} : select}
          onPreview={s.preview}
          onCommand={dispatch}
          onCancel={() => setTool('select')}
          disabled={!!dialog || !!s.status || !!previewAs}
        />
        {previewAs && (
          <div className="float">
            {t('Viewing as {name}', {
              name: members.find((m) => m.id === previewAs)?.name ?? t('new player'),
            })}
            {icon(t('Stop player preview'), X, editor.cancel)}
          </div>
        )}
        {!gm &&
          !grouping &&
          protectedScene(scene) &&
          !scene.optics?.revealed &&
          !scene.pieces.length &&
          tool === 'select' && (
            <div className="float">{t('Waiting for the GM to reveal an entry or place a token.')}</div>
          )}
        {fullscreen && (
          <button
            type="button"
            className="icon exitFullscreen"
            aria-label={t('Exit full screen')}
            title={t('Exit full screen (Esc)')}
            onClick={exitMap}
          >
            <Minimize />
          </button>
        )}
        {showEmpty && (
          <div className="welcome">
            <img src="/peaks.svg" draggable="false" alt="" />
            <h2>{gm ? t('Set the scene') : t('Your adventure awaits')}</h2>
            <p>
              {gm
                ? t('Start with a map or draw directly on the board.')
                : t('Add your first token to join the adventure.')}
            </p>
            <button onClick={() => pick(gm)}>
              <ImagePlus />
              {gm ? t('Set background') : t('Add a token')}
            </button>
          </div>
        )}
        {(tool === 'draw' || tool === 'erase') && gm && (
          <div className="float pen">
            {tool === 'draw' && (
              <>
                <input
                  aria-label={t('Ink color')}
                  type="color"
                  value={penColor}
                  onChange={(e) => setPenColor(e.target.value)}
                />
                <input
                  aria-label={t('Pen size')}
                  type="range"
                  min="1"
                  max="60"
                  value={penWidth}
                  onChange={(e) => setPenWidth(+e.target.value)}
                />
                <span>{penWidth} px</span>
              </>
            )}
            {tool === 'erase' && <span>{t('Tap a stroke to erase')}</span>}
            {icon(
              t('Clear drawings'),
              Trash2,
              () =>
                confirm(
                  t('Clear all drawings?'),
                  t('This removes every stroke in {name}.', { name: scene.name }),
                  t('Clear drawings'),
                  { type: 'clearDrawings' },
                  true,
                ),
              false,
              !scene.strokes.length,
            )}
            {icon(t('Finish drawing'), Check, cancel)}
          </div>
        )}
        {(tool === 'place' || tool === 'ping') && (
          <div className="float">
            <span>
              {tool === 'place'
                ? t('Choose where to place {name}', { name: asset?.name ?? '' })
                : t('Choose a point to ping')}
            </span>
            {icon(t('Cancel'), X, cancel)}
          </div>
        )}
        {gm && selectedId && scene.strokes.some((st) => st.id === selectedId) && tool === 'select' && (
          <div className="float">
            {t('Drawing')} {icon(t('Delete drawing'), Trash2, deleteSelection)}
            {icon(t('Deselect'), X, cancel)}
          </div>
        )}
        {grouping && tool === 'select' && !previewAs && editor.mode === 'none' && (
          <div className="float tt-selection">
            <output>
              {selection.size ? t('{count} selected', { count: selection.size }) : t('Tap pieces to select')}
            </output>
            {!!selection.size && <span>{t('Drag to move')}</span>}
            {icon(t('Clear selection'), X, cancel)}
          </div>
        )}
        {selected && tool === 'select' && (
          <PieceControls
            key={selected.id}
            session={s}
            selected={selected}
            gm={gm}
            mine={!!mine}
            editSenses={() => showPanel('Tools')}
            deleteSelection={deleteSelection}
            cancel={cancel}
          />
        )}
      </div>
    )
  }

  function renderSidebar() {
    if (collapsed) return null
    return (
      <>
        <button className="scrim" aria-label={t('Close sidebar')} onClick={() => setCollapsed(true)} />
        <aside>
          <nav>
            {editing ? (
              <button onClick={() => showPanel('Table')}>
                <ArrowLeft />
                {t('Back to table')}
              </button>
            ) : (
              tabs.map(([panelName, I]) => (
                <button
                  key={panelName}
                  className={panelName === tab ? 'active' : ''}
                  onClick={() => setPanel(panelName)}
                >
                  <I />
                  {t(panelName)}
                </button>
              ))
            )}
            <button
              className="icon mobileOnly"
              aria-label={t('Close panel')}
              onClick={() => setCollapsed(true)}
            >
              <X />
            </button>
          </nav>
          <div className="scroll" key={tab}>
            {editing && (
              <fieldset className="sceneToolsPanel">
                <SceneTools
                  editor={editor}
                  snapshot={s.data}
                  selectedId={selectedId}
                  selectPiece={(id) => {
                    select(id)
                    setTool('select')
                    setEmptyHint(false)
                  }}
                />
              </fieldset>
            )}
            {tab === 'Table' && (
              <>
                <section className="group">
                  <h3>
                    {t('Participants')} <small>{online.length}</small>
                  </h3>
                  {members
                    .filter((m) => online.includes(m.id) || m.gm)
                    .map((m) => (
                      <div key={m.id} className="member">
                        <Avatar user={m} />
                        <div>
                          <b>
                            {m.name}
                            {m.id === me.id && <em> {t('(you)')}</em>}
                          </b>
                          <span>
                            {m.gm ? t('Gamemaster') : t('Player')}
                            {!online.includes(m.id) ? ' · ' + t('Offline') : ''}
                          </span>
                        </div>
                        {m.gm ? (
                          <Crown className="gold" />
                        ) : (
                          gm &&
                          icon(t('Appoint {name} as GM', { name: m.name }), Crown, () =>
                            confirm(
                              t('Appoint {name}?', { name: m.name }),
                              t('They will have full access to every scene and upload.'),
                              t('Appoint GM'),
                              { type: 'appoint', userId: m.id },
                            ),
                          )
                        )}
                      </div>
                    ))}
                  {!gms.length && (
                    <div className="roleBox">
                      <Crown />
                      <h4>{t('No gamemaster yet')}</h4>
                      <p>
                        {mobile
                          ? t('Someone on desktop or web can claim the GM role.')
                          : t('Manage scenes, set the map and draw on the board.')}
                      </p>
                      {!mobile && (
                        <button onClick={() => s.act({ type: 'claim' })}>{t('Claim GM role')}</button>
                      )}
                    </div>
                  )}
                  {me.gm && mobile && <p>{t('Open Discord on desktop or web to use GM tools.')}</p>}
                </section>
                {gm && (
                  <section className="group">
                    <h3>{t('Gamemaster')}</h3>
                    <button className="line" onClick={() => settings()}>
                      <Settings2 />
                      {t('Board settings')}
                    </button>
                    <button className="line" onClick={() => pick(true)}>
                      <ImageIcon />
                      {t('Set background')}
                    </button>
                    <button className="line" onClick={() => showPanel('Scenes')}>
                      <Layers />
                      {t('Manage scenes')}
                      <small>{scenes.length}</small>
                    </button>
                    <button className="line" onClick={() => showPanel('Tools')}>
                      <SunMoon />
                      {t('Walls, light & vision')}
                    </button>
                  </section>
                )}
                <section className="group">
                  <h3>
                    {t('On the board')} <small>{scene.pieces.length}</small>
                  </h3>
                  {!scene.pieces.length && (
                    <div className="noPieces">
                      <Circle />
                      <p>{t('Placed tokens and artwork will appear here.')}</p>
                    </div>
                  )}
                  {scene.pieces.map((p) => {
                    const a = assets.find((a) => a.id === p.assetId)!
                    return (
                      <button
                        key={p.id}
                        className={'entry ' + (selection.has(p.id) ? 'marked' : '')}
                        aria-pressed={selection.has(p.id)}
                        onClick={(event) => {
                          if (tool !== 'select') changeTool('select')
                          select(p.id, multiple || event.shiftKey || event.ctrlKey || event.metaKey)
                          if (phone() && !multiple) setCollapsed(true)
                        }}
                      >
                        <img
                          className={p.kind}
                          src={assetUrl(p.assetId)}
                          alt=""
                          style={{ borderColor: p.color }}
                        />
                        <span>
                          <b>{a.name}</b>
                          <em>{p.ownerId ? members.find((m) => m.id === p.ownerId)?.name : t('GM')}</em>
                        </span>
                      </button>
                    )
                  })}
                  {gm && !!scene.strokes.length && (
                    <details>
                      <summary>{t('Drawings ({count})', { count: scene.strokes.length })}</summary>
                      {scene.strokes.map((st, i) => (
                        <div className="row" key={st.id}>
                          <i style={{ background: st.color }} />
                          {t('Stroke {number}', { number: i + 1 })}
                          <div className="spacer" />
                          {icon(t('Erase stroke {number}', { number: i + 1 }), Trash2, () =>
                            s.act({ type: 'erase', strokeId: st.id }),
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                </section>
              </>
            )}
            {tab === 'Library' && (
              <ImageLibrary
                session={s}
                gm={gm}
                canUpload={canUpload}
                pick={() => pick()}
                place={place}
                removeUpload={removeUpload}
              />
            )}
            {tab === 'Scenes' && gm && (
              <section className="group">
                <h3>
                  {t('Scenes')} <small>{scenes.length}</small>
                </h3>
                <button className="primary full" onClick={() => askScene(true)}>
                  <Plus />
                  {t('New scene')}
                </button>
                <button
                  className="line"
                  onClick={() => {
                    setFile(undefined)
                    setDialog('uvtt')
                  }}
                >
                  <FileUp />
                  {t('Import UVTT')}
                </button>
                <p>{t('Open any scene privately. Reveal it when your players are ready.')}</p>
                <SceneChoices
                  scenes={scenes}
                  activeId={activeId}
                  currentId={scene.id}
                  view={(id) => {
                    s.view(id)
                    if (phone()) setCollapsed(true)
                  }}
                />
                <hr />
                <h3>{t('Current scene')}</h3>
                {!isLive && (
                  <button className="line" onClick={reveal}>
                    <Eye />
                    {t('Show to players')}
                  </button>
                )}
                <button className="line" onClick={() => askScene(false)}>
                  <PencilLine />
                  {t('Rename')}
                </button>
                <button className="line" onClick={removeScene} disabled={isLive && scenes.length > 1}>
                  <Trash2 />
                  {t('Delete scene')}
                </button>
                {isLive && scenes.length > 1 && (
                  <p>{t('Reveal a replacement before deleting a live scene.')}</p>
                )}
              </section>
            )}
          </div>
          <div className="asideBottom">
            {gm ? (
              <span title={t('Three months since last play')}>
                {t('Table expires {date}', { date: date(lastPlay) })}
              </span>
            ) : (
              <span>
                <i style={{ background: me.color }} />
                {me.gm ? t('Gamemaster') : t('Your player color')}
              </span>
            )}
            {s.config?.local && <button onClick={() => setDialog('account')}>{t('Local test')}</button>}
          </div>
        </aside>
      </>
    )
  }

  function renderDialogs() {
    return (
      <>
        {dialog === 'prompt' && prompt && <PromptDialog prompt={prompt} close={close} />}
        {dialog === 'settings' && gm && (
          <SettingsDialog
            snapshot={s.data}
            background={asset}
            apply={(v) => {
              if (!asset && settingsRevision !== s.data.revision) {
                setSettingsRevision(s.data.revision)
                return Promise.reject(
                  new Error(
                    'The board changed while you were editing. Review the updated preview before applying.',
                  ),
                )
              }
              return s.commit({ type: 'configure', ...v })
            }}
            close={close}
            choose={() => pick(true)}
          />
        )}
        {dialog === 'import' && file && (
          <ImportDialog
            file={file}
            snapshot={s.data}
            background={bgUpload.current}
            close={close}
            done={imported}
          />
        )}
        {dialog === 'uvtt' && gm && (
          <UvttImport
            file={file}
            close={close}
            apply={async (map, canvas) => {
              const packet = await encodeBackground(canvas)
              const result = await saveMap(
                s.data,
                map.name,
                { type: 'importMap', ...map, backgroundId: '' },
                packet,
              )
              s.view(result.sceneId)
              showPanel('Tools')
            }}
          />
        )}
        {dialog === 'account' && (
          <Modal title={t('My profile')} close={close}>
            <div className="member">
              <Avatar user={me} />
              <div>
                <b>{me.name}</b>
                <span>{me.gm ? t('Gamemaster') : t('Player')}</span>
              </div>
            </div>
            {gm && (
              <button
                className="line"
                onClick={() =>
                  confirm(
                    t('Step down as GM?'),
                    (s.data.gmOnly ? t('Stepping down closes this GM session.') + ' ' : '') +
                      (gms.length === 1
                        ? t(
                            'The next player to claim GM will gain access to all private scenes. Your GM pieces stay under GM control.',
                          )
                        : t('The other GMs will keep control of GM pieces.')),
                    t('Step down'),
                    { type: 'stepDown' },
                    true,
                  )
                }
              >
                <LogOut />
                {t('Step down as GM')}
              </button>
            )}
            {s.data.gmOnly && (
              <p>
                {t(
                  'You’re running the original server table as GM. For owner recovery, open Waystone directly in that server channel.',
                )}
              </p>
            )}
            {!mobile && !s.data.gmOnly && !!gms.length && (
              <button
                className="line"
                onClick={() =>
                  ask({
                    title: t('Reset GM appointments?'),
                    body: t(
                      'Only the Discord server owner can clear all GM appointments in this channel. Content stays intact. The next claimant can access every scene. Current GMs include {names}.',
                      { names: gms.map((m) => m.name).join(', ') },
                    ),
                    run: resetRoles,
                    danger: true,
                    action: t('Verify owner & reset'),
                  })
                }
              >
                <Shield />
                {t('Server owner recovery')}
              </button>
            )}
            {s.config?.local && (
              <>
                <hr />
                <h3>{t('Local test seats')}</h3>
                <p>
                  {t('Open another seat in a new tab to test multiplayer. Seat 1 acts as the server owner.')}
                </p>
                <div className="seats">
                  {s.config.names?.map((name, i) => {
                    const href = new URL(location.href)
                    href.searchParams.set('seat', String(i + 1))
                    return (
                      <a
                        key={name}
                        className={seat === i + 1 ? 'active' : ''}
                        target="_blank"
                        rel="noreferrer"
                        href={href.href}
                      >
                        <UserRound />
                        {name}
                      </a>
                    )
                  })}
                </div>
              </>
            )}
            <footer>
              <button className="soft" onClick={() => setDialog('help')}>
                <CircleHelp />
                {t('Help & privacy')}
              </button>
            </footer>
          </Modal>
        )}
        {dialog === 'help' && (
          <Modal title={t('Tabletop guide')} close={close}>
            <div className="guide">
              {guideSections.map(([heading, body]) => (
                <p key={body}>
                  {heading && <b>{t(heading)}</b>}
                  {heading && ' '}
                  {t(body)}
                </p>
              ))}
              <a target="_blank" rel="noreferrer" href={'/privacy.html?lang=' + currentLanguage()}>
                {t('Privacy, deletion and reporting')}
              </a>
              <a target="_blank" rel="noreferrer" href={'/terms.html?lang=' + currentLanguage()}>
                {t('Terms of Service')}
              </a>
              <a href="/waystone-source.tar.gz" download>
                {t('Source code')} · GPL-3.0-or-later
              </a>
              <a target="_blank" rel="noreferrer" href="/THIRD_PARTY_NOTICES.txt">
                {t('Third-party notices')}
              </a>
              {s.config?.support && <a href={'mailto:' + s.config.support}>{s.config.support}</a>}
            </div>
          </Modal>
        )}
      </>
    )
  }

  return (
    <div className={fullscreen ? 'app fullscreen' : 'app'} ref={app}>
      <input
        type="file"
        ref={picker}
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          importFile(e.currentTarget.files?.[0])
          e.currentTarget.value = ''
        }}
      />
      <TableHeader
        session={s}
        gm={gm}
        collapsed={collapsed}
        rename={() => askScene(false)}
        reveal={reveal}
        setDialog={setDialog}
        setCollapsed={setCollapsed}
      />
      <div className="workspace">
        <section className="stage" aria-label={t('Game board')}>
          {renderToolbar()}
          {renderBoard()}
          <BoardStatus scene={scene} isLive={isLive} online={online.length} />
        </section>
        {renderSidebar()}
      </div>
      {!!(s.notice || s.status) && (
        <div className="toast" role="alert">
          {uiMessage(s.status || s.notice)}
          {s.status && s.canRetry && <button onClick={s.retry}>{t('Retry')}</button>}
          {!s.status && icon(t('Dismiss'), X, () => s.setNotice(''))}
        </div>
      )}
      {renderDialogs()}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
