import type {
  Asset,
  Command,
  Grid,
  Identity,
  Member,
  Piece,
  Point,
  Preview,
  Scene,
  Snapshot,
  Stroke,
  TableState,
} from './types'
import { fitPieces, fitPosition, fitTranslation, placementPiece, TOKEN_SIZES } from './geometry'
import { editMap, importedEnvironment, validateMap } from './mapRules'
import { blocked, overlapsBarrier, playerScene, remember, sceneFog, visibleAt } from './visibility'
import { mapLayout } from './protectedMap'

export const GM_COLORS = { red: '#dc3545', green: '#16a34a', orange: '#f58221' } as const
const PALETTE = ['#4861de', '#a855f7', '#0891b2', '#db3592', '#b69d1e', '#2854a2', '#7c35be', '#0b8497']
const MAX_MAP_SIZE = 16384
export const MAX_STATE_BYTES = 1024 * 1024

function check(condition: unknown, message = 'Invalid action.'): asserts condition {
  if (!condition) throw new Error(message)
}

function inRange(value: number, min: number, max: number) {
  check(Number.isFinite(value) && value >= min && value <= max)
  return value
}

function dimension(value: number) {
  check(Number.isInteger(value), 'Board dimensions must be whole pixels.')
  return inRange(value, 1, MAX_MAP_SIZE)
}

function color(value: string) {
  check(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), 'Invalid color.')
  return value
}

function sceneName(name: string) {
  check(
    typeof name === 'string' && name.trim() && name.trim().length <= 64,
    'Enter a scene name between 1 and 64 characters.',
  )
  return name.trim()
}

function newScene(name: string): Scene {
  return {
    id: crypto.randomUUID(),
    name,
    width: 2400,
    height: 1600,
    grid: { kind: 'off', size: 80, offsetX: 0, offsetY: 0, color: '#475569', opacity: 0.35 },
    backgroundId: null,
    strokes: [],
    pieces: [],
  }
}

export function newTable(now = Date.now()): TableState {
  const scene = newScene('Scene 1')
  return {
    version: 1,
    revision: 0,
    activeId: scene.id,
    lastPlay: now,
    members: [],
    scenes: [scene],
    assets: [],
  }
}

/** Server-verified identities only. Joining and reconnecting never count as play. */
export function ensureMember(table: TableState, actor: Identity) {
  const existing = table.members.find((m) => m.id === actor.id)
  if (existing) {
    existing.name = actor.name
    return
  }
  const i = table.members.length
  // After the base palette, distribute new colors over blue, purple, cyan and pink.
  // Never reuse a former player's color, even while they are absent or a GM.
  const hue = 180 + ((i * 67) % 151)
  const playerColor = PALETTE[i] ?? `hsl(${hue} 68% ${40 + (Math.floor(i / 151) % 24)}%)`
  check(
    new TextEncoder().encode(JSON.stringify(table)).byteLength < MAX_STATE_BYTES,
    'This table is full. Ask a GM to remove unused content.',
  )
  table.members.push({ id: actor.id, name: actor.name, color: playerColor, gm: false })
}

export function afterThreeMonths(ms: number) {
  const date = new Date(ms)
  const day = date.getUTCDate()
  // Day zero of the following month is the target month's last day.
  date.setUTCMonth(date.getUTCMonth() + 4, 0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return date.getTime()
}

export const tableExpiry = (table: Pick<TableState, 'lastPlay'>) => afterThreeMonths(table.lastPlay)

function references(scenes: Scene[]) {
  const ids = new Set<string>()
  for (const scene of scenes) {
    if (scene.backgroundId) ids.add(scene.backgroundId)
    for (const piece of scene.pieces) ids.add(piece.assetId)
  }
  return ids
}

function refreshUnused(table: TableState, now: number) {
  const used = references(table.scenes)
  table.assets = table.assets.map((a) => ({
    ...a,
    unusedSince: used.has(a.id) ? null : (a.unusedSince ?? now),
  }))
}

function unusedExpired(asset: Asset, now: number) {
  return asset.unusedSince !== null && afterThreeMonths(asset.unusedSince) <= now
}

export function nextExpiry(table: TableState) {
  let earliest = tableExpiry(table)
  for (const asset of table.assets) {
    if (asset.unusedSince !== null) earliest = Math.min(earliest, afterThreeMonths(asset.unusedSince))
  }
  return earliest
}

export function expiredImages(table: TableState, now = Date.now()) {
  if (tableExpiry(table) <= now) return table.assets.map((a) => a.id)
  const used = references(table.scenes)
  return table.assets.filter((a) => unusedExpired(a, now) && !used.has(a.id)).map((a) => a.id)
}

function checkActive(table: TableState, now: number) {
  check(now < tableExpiry(table), 'This table has expired. Reopen the Activity to start a new one.')
}

export function prune(table: TableState, now = Date.now()): TableState {
  checkActive(table, now)
  const expired = new Set(expiredImages(table, now))
  if (!expired.size) return table
  return { ...table, revision: table.revision + 1, assets: table.assets.filter((a) => !expired.has(a.id)) }
}

function member(table: TableState, id: string) {
  const found = table.members.find((m) => m.id === id)
  check(found, 'Participant not found.')
  return found
}

function access(table: TableState, actor: Identity, sceneId: string) {
  const me = member(table, actor.id)
  const gm = me.gm && !actor.mobile
  const scene = table.scenes.find((s) => s.id === sceneId)
  check(scene && (gm || table.activeId === sceneId), 'This scene is unavailable.')
  return { scene, gm, me }
}

export function canMovePiece(table: TableState, actor: Identity, sceneId: string, pieceId: string) {
  const me = table.members.find((m) => m.id === actor.id)
  const gm = me?.gm && !actor.mobile
  const piece = table.scenes.find((s) => s.id === sceneId)?.pieces.find((p) => p.id === pieceId)
  return !!(me && piece && (gm || (table.activeId === sceneId && piece.ownerId === actor.id)))
}

export function canReadAsset(table: TableState, actor: Identity, assetId: string, now = Date.now()) {
  const me = table.members.find((m) => m.id === actor.id)
  const asset = table.assets.find((a) => a.id === assetId)
  if (!me || !asset || now >= tableExpiry(table) || unusedExpired(asset, now)) return false
  if ((me.gm && !actor.mobile) || asset.ownerId === me.id) return true
  const active = table.scenes.find((s) => s.id === table.activeId)
  if (active?.backgroundId === assetId) return true
  return !!active?.pieces.some((p) => p.assetId === assetId && visibleAt(active, actor.id, p))
}

function publicMember(m: Member): Member {
  return m.gm ? { ...m, color: GM_COLORS.red } : m
}

export function snapshot(
  table: TableState,
  actor: Identity,
  sceneId = table.activeId,
  online: string[] = [],
  now = Date.now(),
): Snapshot {
  checkActive(table, now)
  const { scene: source, gm, me } = access(table, actor, sceneId)
  const scene = gm ? source : playerScene(source, me.id)
  const visible = references([scene])
  const assets = table.assets
    .filter((a) => !unusedExpired(a, now) && (gm || a.ownerId === me.id || visible.has(a.id)))
    .map((a) => {
      // Don't expose hidden-scene reference counts, timers or original file names.
      if (gm) return a
      return { ...a, unusedSince: null, name: a.ownerId === me.id ? a.name : 'Image' }
    })
  const usage: Record<string, string[]> | undefined = gm ? {} : undefined
  if (usage)
    for (const saved of table.scenes) {
      for (const assetId of references([saved])) {
        usage[assetId] ??= []
        usage[assetId].push(saved.name)
      }
    }
  return {
    revision: table.revision,
    activeId: table.activeId,
    lastPlay: table.lastPlay,
    me: publicMember(me),
    mobile: actor.mobile,
    gmOnly: actor.gmOnly === true,
    members: table.members.map(publicMember),
    online,
    scenes: (gm ? table.scenes : [scene]).map(({ id, name }) => ({ id, name })),
    scene,
    assets,
    usage,
    usedBytes: assets.reduce((sum, asset) => sum + asset.bytes, 0),
  }
}

function requireGM(gm: boolean) {
  check(gm, 'This action requires a GM on desktop or web.')
}

function commit(table: TableState, now?: number) {
  table.revision++
  if (now !== undefined) table.lastPlay = now
  check(
    new TextEncoder().encode(JSON.stringify(table)).byteLength <= MAX_STATE_BYTES,
    'This table has reached its save limit. Remove unused content before adding more.',
  )
  return table
}

/** The upload path verifies the actual media type, dimensions and bytes before
 * calling this function. Control and tint come from the current role. */
export function addAsset(table: TableState, actor: Identity, asset: Asset, now = Date.now()): TableState {
  checkActive(table, now)
  const me = member(table, actor.id)
  check(!me.gm || !actor.mobile, 'Use desktop or web to upload as a GM.')
  check(['token', 'art', 'background'].includes(asset.kind))
  check(me.gm || asset.kind === 'token', 'Players can only upload portraits.')
  check(!table.assets.some((a) => a.id === asset.id), 'Duplicate upload.')
  const tint = me.gm ? asset.color || GM_COLORS.red : me.color
  if (me.gm && asset.kind === 'token') {
    check(Object.values<string>(GM_COLORS).includes(tint), 'Choose a GM token color.')
  }
  const stored: Asset = {
    ...asset,
    ownerId: me.gm ? null : me.id,
    color: asset.kind === 'token' ? tint : '',
    unusedSince: now,
  }
  return commit({ ...table, assets: [...table.assets, stored] }, now)
}

function point(input: Point, scene?: Scene): Point {
  check(input && typeof input === 'object')
  return {
    x: inRange(input.x, scene ? 0 : -MAX_MAP_SIZE, scene?.width ?? MAX_MAP_SIZE * 2),
    y: inRange(input.y, scene ? 0 : -MAX_MAP_SIZE, scene?.height ?? MAX_MAP_SIZE * 2),
  }
}

function grid(input: Grid): Grid {
  check(input && ['off', 'square', 'hex-flat', 'hex-pointy'].includes(input.kind))
  return {
    kind: input.kind,
    size: inRange(input.size, 8, 1024),
    offsetX: inRange(input.offsetX, -MAX_MAP_SIZE, MAX_MAP_SIZE),
    offsetY: inRange(input.offsetY, -MAX_MAP_SIZE, MAX_MAP_SIZE),
    color: color(input.color),
    opacity: inRange(input.opacity, 0, 1),
  }
}

function drawing(input: Pick<Stroke, 'width' | 'color' | 'points'>, scene: Scene) {
  check(Array.isArray(input.points) && input.points.length <= 2048, 'Stroke is too long.')
  return {
    width: inRange(input.width, 1, 128),
    color: color(input.color),
    points: input.points.map((p) => point(p, scene)),
  }
}

function controlledPiece(scene: Scene, pieceId: string, gm: boolean, me: Member) {
  const piece = scene.pieces.find((p) => p.id === pieceId)
  check(piece && (gm || piece.ownerId === me.id), 'You cannot control this piece.')
  return piece
}

function position(scene: Scene, piece: Piece, target: Point) {
  const pos = fitPosition(scene, piece, target)
  check(pos, 'This piece cannot fit. Adjust its size or change the grid first.')
  return pos
}

export class BlockedDrag extends Error {}

/** Shared prediction and validation. Members are in scene order so neither
 * the grabbed piece nor the order of selection can influence a snap tie. */
export function groupDestinations(scene: Scene, pieces: Piece[], delta: Point, gm: boolean) {
  const offset = fitTranslation(scene, pieces, delta)
  if (!offset) return null
  const positions = new Map<string, Point>()
  for (const piece of pieces) {
    const target = { x: piece.x + offset.x, y: piece.y + offset.y }
    const pos = fitPosition(scene, piece, target)
    if (!pos || Math.hypot(pos.x - target.x, pos.y - target.y) > 1e-6) return null
    if ((!gm && blocked(scene, piece, pos)) || overlapsBarrier(scene, piece, pos)) return null
    positions.set(piece.id, pos)
  }
  return positions
}

// Rebuild every preview from allowed fields. Never forward a client-supplied actor,
// scene, ownership, styling or arbitrary extra data to other participants.
export function validatePreview(
  table: TableState,
  actor: Identity,
  sceneId: string,
  event: Preview,
): Preview {
  const { scene, gm, me } = access(table, actor, sceneId)
  check(event && typeof event === 'object')
  switch (event.type) {
    case 'pointer':
      return { type: 'pointer', position: event.position === null ? null : point(event.position, scene) }
    case 'ping':
      return { type: 'ping', position: point(event.position, scene) }
    case 'drag': {
      const piece = controlledPiece(scene, event.pieceId, gm, me)
      const target = position(scene, piece, point(event.position))
      if ((!gm && blocked(scene, piece, target)) || overlapsBarrier(scene, piece, target))
        throw new BlockedDrag('A barrier blocks that path.')
      return {
        type: 'drag',
        pieceId: piece.id,
        start: event.start === true,
        position: target,
      }
    }
    case 'cancelDrag':
      return { type: 'cancelDrag', pieceId: controlledPiece(scene, event.pieceId, gm, me).id }
    case 'drawing':
      requireGM(gm)
      return { type: 'drawing', ...drawing(event, scene) }
    default:
      throw new Error('Invalid preview.')
  }
}

function configure(
  scene: Scene,
  command: Extract<Command, { type: 'configure' }>,
  assets: Asset[],
  now: number,
) {
  const { backgroundId } = command
  let width = dimension(command.width)
  let height = dimension(command.height)
  if (backgroundId !== null) {
    const asset = assets.find((a) => a.id === backgroundId)
    check(asset?.kind === 'background' && !unusedExpired(asset, now), 'This background is unavailable.')
    if (backgroundId !== scene.backgroundId) {
      width = asset.width
      height = asset.height
    }
  }
  const changed = { ...scene, backgroundId, width, height, grid: grid(command.grid) }
  const pieces = fitPieces(changed)
  check(pieces, 'A piece will not fit. Resize it or adjust the board and grid first.')
  return { ...changed, pieces }
}

function importScene(next: TableState, command: Extract<Command, { type: 'importMap' }>, now: number) {
  const map = next.assets.find(
    (a) => a.id === command.backgroundId && a.kind === 'background' && !unusedExpired(a, now),
  )
  check(map, 'A prepared background is required.')
  mapLayout(map.width, map.height)
  const fresh = newScene(sceneName(command.name))
  fresh.width = map.width
  fresh.height = map.height
  fresh.grid = grid(command.grid)
  fresh.backgroundId = map.id
  fresh.environment = importedEnvironment(fresh, command.environment)
  validateMap(fresh)
  next.scenes.push(fresh)
}

function duplicatePiece(scene: Scene, original: Scene, pieceId: string, gm: boolean, me: Member) {
  const piece = controlledPiece(scene, pieceId, gm, me)
  const target = { x: piece.x + scene.grid.size, y: piece.y }
  const dest = position(scene, piece, target)
  check(!overlapsBarrier(scene, piece, dest), 'The copy would overlap a barrier.')
  check(
    gm || (!blocked(scene, piece, dest) && visibleAt(original, me.id, dest)),
    'The copy needs a clear, visible destination.',
  )
  scene.pieces = [
    ...scene.pieces,
    { ...piece, ...dest, ...(!gm && piece.senses ? { senses: undefined } : {}), id: crypto.randomUUID() },
  ]
}

function moveGroup(scene: Scene, command: Extract<Command, { type: 'moveGroup' }>, gm: boolean, me: Member) {
  const { pieceIds } = command
  check(Array.isArray(pieceIds) && pieceIds.length >= 2, 'Choose at least two different pieces.')
  const ids = new Set(pieceIds)
  check(ids.size === pieceIds.length, 'Choose at least two different pieces.')
  const pieces = scene.pieces.filter((p) => ids.has(p.id) && (gm || p.ownerId === me.id))
  check(pieces.length === ids.size, 'Select only pieces you control.')
  const moves = groupDestinations(scene, pieces, point(command.delta), gm)
  check(moves, 'The group cannot move there.')
  scene.pieces = scene.pieces.map((p) => (moves.has(p.id) ? { ...p, ...moves.get(p.id)! } : p))
}

function resizePiece(piece: Piece, command: Extract<Command, { type: 'resize' }>): Point {
  piece.size = inRange(command.size, 0.5, MAX_MAP_SIZE)
  if (piece.kind === 'token') {
    check(
      TOKEN_SIZES.includes(command.size) && command.height === undefined && command.position === undefined,
      'Invalid token size.',
    )
    return piece
  }
  if (command.height !== undefined) piece.aspect = piece.size / inRange(command.height, 0.5, MAX_MAP_SIZE)
  return command.position === undefined ? piece : point(command.position)
}

function transformPiece(
  scene: Scene,
  command: Extract<Command, { type: 'move' | 'rotate' | 'setDimension' | 'resize' }>,
  gm: boolean,
  me: Member,
) {
  const updated = { ...controlledPiece(scene, command.pieceId, gm, me) }
  let target: Point = updated
  switch (command.type) {
    case 'move':
      target = point(command.position)
      break
    case 'rotate': {
      check(Number.isFinite(command.rotation), 'Invalid rotation.')
      const angle = command.rotation % 360
      updated.rotation = angle < 0 ? (angle + 360) % 360 : Math.abs(angle)
      break
    }
    case 'setDimension': {
      requireGM(gm)
      check(updated.kind === 'art' && (command.axis === 'width' || command.axis === 'height'))
      // The GM can tab to the other field before the first change arrives.
      // Take the unedited dimension from the latest placement on the server.
      const value = inRange(command.value, 0.5, MAX_MAP_SIZE)
      const height = command.axis === 'height' ? value : updated.size / updated.aspect
      if (command.axis === 'width') updated.size = value
      updated.aspect = updated.size / height
      break
    }
    case 'resize':
      requireGM(gm)
      target = resizePiece(updated, command)
      break
  }
  const pos = position(scene, updated, target)
  check(gm || !blocked(scene, updated, pos), 'A barrier blocks that path.')
  if (command.type !== 'rotate')
    check(!overlapsBarrier(scene, updated, pos), 'That token would overlap a barrier.')
  scene.pieces = scene.pieces.map((p) => (p.id === updated.id ? { ...updated, ...pos } : p))
}

function deleteAsset(next: TableState, assetId: string, gm: boolean, me: Member, now: number) {
  const asset = next.assets.find((a) => a.id === assetId)
  check(
    asset && !unusedExpired(asset, now) && (gm || asset.ownerId === me.id),
    'You cannot delete this image.',
  )
  next.assets = next.assets.filter((a) => a.id !== asset.id)
  next.scenes = next.scenes.map((s) => ({
    ...s,
    pieces: s.pieces.filter((p) => p.assetId !== asset.id),
    backgroundId: s.backgroundId === asset.id ? null : s.backgroundId,
    ...(s.backgroundId === asset.id ? { fog: undefined } : {}),
  }))
}

function validateSceneEdit(scene: Scene, original: Scene, type: Command['type']) {
  if (!scene.environment) return
  if (
    [
      'importMap',
      'deleteScene',
      'deleteAsset',
      'createScene',
      'reveal',
      'renameScene',
      'draw',
      'erase',
      'undo',
      'clearDrawings',
    ].includes(type)
  )
    return
  validateMap(scene)
  if (['barrier', 'snapWalls', 'configure', 'door', 'environment'].includes(type)) {
    check(
      !scene.pieces.some(
        (p, i) => overlapsBarrier(scene, p) && !overlapsBarrier(original, original.pieces[i]),
      ),
      'A barrier would overlap a token. Move the token or adjust the barrier first.',
    )
  }
  if (!['rotate', 'resize', 'setDimension', 'deletePiece'].includes(type)) remember(scene, original)
}

/** The channel object serializes commands, checks revisions and owns drag locks.
 * Build a new state only after validating the submitted operation against current
 * permissions. The old state remains intact if validation or persistence fails. */
export function applyCommand(
  table: TableState,
  actor: Identity,
  sceneId: string,
  command: Command,
  now = Date.now(),
): TableState {
  checkActive(table, now)
  check(command && typeof command === 'object')
  const { gm, me, scene: original } = access(table, actor, sceneId)
  const scene = { ...original }
  if (original.fog?.partial) scene.fog = sceneFog(original)
  const next = { ...table, scenes: table.scenes.map((s) => (s.id === sceneId ? scene : s)) }
  switch (command.type) {
    case 'claim':
      check(!actor.mobile, 'Use desktop or web to claim GM.')
      check(!table.members.some((m) => m.gm), 'A GM is already appointed.')
      next.members = table.members.map((m) => (m.id === me.id ? { ...m, gm: true } : m))
      return commit(next)
    case 'appoint':
      requireGM(gm)
      check(!member(table, command.userId).gm, 'This participant is already a GM.')
      next.members = table.members.map((m) => (m.id === command.userId ? { ...m, gm: true } : m))
      return commit(next)
    case 'stepDown':
      requireGM(gm)
      next.members = table.members.map((m) => (m.id === me.id ? { ...m, gm: false } : m))
      if (!next.members.some((m) => m.gm)) next.gmVacatedAt = now
      return commit(next)
    case 'reset':
      check(
        actor.owner === true && !actor.mobile && !actor.gmOnly,
        'Only the verified server owner can reset appointments.',
      )
      next.members = table.members.map((m) => ({ ...m, gm: false }))
      next.gmVacatedAt = now
      return commit(next)
    case 'createScene':
      requireGM(gm)
      next.scenes.push(newScene(sceneName(command.name)))
      break
    case 'importMap':
      requireGM(gm)
      importScene(next, command, now)
      break
    case 'snapWalls':
    case 'environment':
    case 'barrier':
    case 'light':
    case 'senses':
    case 'removeFeature':
    case 'fog':
    case 'door':
    case 'tokenLight':
      editMap(scene, command, actor.id, gm, table.assets)
      break
    case 'renameScene':
      requireGM(gm)
      scene.name = sceneName(command.name)
      break
    case 'reveal':
      requireGM(gm)
      check(scene.id !== table.activeId, 'This scene is already live.')
      next.activeId = scene.id
      break
    case 'deleteScene':
      requireGM(gm)
      check(
        table.scenes.length === 1 || scene.id !== table.activeId,
        'Reveal a replacement before deleting the live scene.',
      )
      next.scenes = next.scenes.filter((s) => s.id !== scene.id)
      if (!next.scenes.length) {
        const blank = newScene('Scene 1')
        next.scenes.push(blank)
        next.activeId = blank.id
      }
      break
    case 'configure':
      requireGM(gm)
      Object.assign(scene, configure(scene, command, table.assets, now))
      if (
        scene.width !== original.width ||
        scene.height !== original.height ||
        scene.backgroundId !== original.backgroundId
      )
        delete scene.fog
      break
    case 'place': {
      const asset = table.assets.find((a) => a.id === command.assetId)
      check(
        asset && !unusedExpired(asset, now) && (gm || asset.ownerId === me.id),
        'You cannot place this image.',
      )
      const piece = placementPiece(asset, scene)
      const pos = position(scene, piece, point(command.position))
      check(!overlapsBarrier(scene, piece, pos), 'Choose a position clear of the barrier.')
      check(
        gm || visibleAt(original, actor.id, pos),
        'Place on visible ground. Ask the GM to reveal an entry or place your portrait.',
      )
      scene.pieces = [...scene.pieces, { ...piece, ...pos, id: crypto.randomUUID() }]
      break
    }
    case 'duplicate':
      duplicatePiece(scene, original, command.pieceId, gm, me)
      break
    case 'deletePiece':
      controlledPiece(scene, command.pieceId, gm, me)
      scene.pieces = scene.pieces.filter((p) => p.id !== command.pieceId)
      break
    case 'moveGroup':
      moveGroup(scene, command, gm, me)
      break
    case 'move':
    case 'rotate':
    case 'setDimension':
    case 'resize':
      transformPiece(scene, command, gm, me)
      break
    case 'deleteAsset':
      deleteAsset(next, command.assetId, gm, me, now)
      break
    case 'draw': {
      requireGM(gm)
      const stroke = drawing(command, scene)
      check(stroke.points.length > 0, 'Draw at least one mark.')
      scene.strokes = [...scene.strokes, { ...stroke, id: crypto.randomUUID(), authorId: me.id }]
      break
    }
    case 'erase':
      requireGM(gm)
      scene.strokes = scene.strokes.filter((s) => s.id !== command.strokeId)
      check(scene.strokes.length !== original.strokes.length, 'Stroke not found.')
      break
    case 'undo': {
      requireGM(gm)
      const last = scene.strokes.findLast((s) => s.authorId === me.id)
      check(last, 'No stroke to undo.')
      scene.strokes = scene.strokes.filter((s) => s.id !== last.id)
      break
    }
    case 'clearDrawings':
      requireGM(gm)
      scene.strokes = []
      break
    default:
      throw new Error('Unknown command.')
  }
  validateSceneEdit(scene, original, command.type)
  refreshUnused(next, now)
  return commit(next, now)
}
