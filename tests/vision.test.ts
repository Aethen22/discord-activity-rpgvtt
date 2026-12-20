import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCommand,
  ensureMember,
  newTable,
  snapshot,
  validatePreview,
  canReadAsset,
} from '../src/shared/engine'
import {
  defaultEnvironment,
  inMask,
  localOptics,
  visibleAt,
  remember,
  blocked,
  doorReachable,
} from '../src/shared/visibility'
import type { Barrier, Command, Identity, Piece, Scene, TableState } from '../src/shared/types'
import { fitPosition, gridLayout } from '../src/shared/geometry'
import { validateMap } from '../src/shared/mapRules'
import { PROTECTED_MIME } from '../src/shared/protectedMap'

const gm = { id: 'g', name: 'GM', channelId: 'a', mobile: false }
const alice = { ...gm, id: 'a', name: 'A' },
  bob = { ...gm, id: 'b', name: 'B' }
function run(t: TableState, c: Command, u: Identity = gm) {
  return applyCommand(t, u, t.activeId, c)
}
const wall: Barrier = {
  id: 'wall',
  kind: 'wall',
  sight: true,
  movement: true,
  open: false,
  locked: false,
  secret: false,
  a: { x: 240, y: 0 },
  b: { x: 240, y: 240 },
}
const door: Barrier = { ...wall, id: 'door', kind: 'door', a: { x: 240, y: 96 }, b: { x: 240, y: 144 } }
const a: Piece = {
  x: 168,
  y: 120,
  id: 'a',
  ownerId: 'a',
  assetId: 'alice',
  size: 1,
  kind: 'token',
  aspect: 1,
  color: '#123456',
}
const b: Piece = { ...a, id: 'b', assetId: 'bob', ownerId: 'b', x: 408 }
const enemy: Piece = { ...a, id: 'enemy', assetId: 'dragon', ownerId: null, x: 312 }
const lamp = { range: 6, intensity: 1, enabled: true, color: '#ff9944', shadows: true }
function table() {
  let t = newTable()
  for (const u of [gm, alice, bob]) ensureMember(t, u)
  t = run(t, { type: 'claim' })
  const s = t.scenes[0]
  s.width = 480
  s.height = 240
  s.grid.size = 48
  s.grid.kind = 'square'
  s.environment = defaultEnvironment(true)
  s.environment.barriers = [wall]
  s.environment.features.shared = false
  s.pieces = [a, b, enemy]
  t.assets = s.pieces.map((p) => ({
    id: p.assetId,
    kind: 'token',
    ownerId: p.ownerId,
    width: 80,
    height: 80,
    name: p.assetId,
    bytes: 500,
    mime: 'image/png',
    color: p.color,
    unusedSince: null,
  }))
  remember(s)
  return t
}
const view = (t: TableState, user = alice) => snapshot(t, user).scene
function settings(t: TableState, flags: Partial<NonNullable<Scene['environment']>['features']>) {
  const { ambient, features, baked } = t.scenes[0].environment!
  return run(t, { type: 'environment', ambient, baked, features: { ...features, ...flags } })
}
test('adding a wall and an offset door to a plain scene leaves fog and collision disabled', () => {
  const t = table()
  const s = t.scenes[0]
  delete s.environment
  delete s.fog
  assert.doesNotThrow(() => validateMap(s))
  assert.equal(view(t), s)
  assert.equal(doorReachable(s, bob.id, door), false)
  const first = run(t, { type: 'barrier', barrier: wall })
  const offset = { ...door, a: { x: 250, y: 96 }, b: { x: 250, y: 144 } }
  const next = run(first, { type: 'barrier', barrier: offset })
  assert.deepEqual(next.scenes[0].environment?.barriers, [wall, offset])
  const player = view(next)
  assert.deepEqual(player.optics?.walls, [])
  assert.equal(player.optics?.revealed, '')
  assert.equal(player.optics?.concealed, '')
  assert.equal(player.pieces.length, s.pieces.length)
})
test('legacy scenes stay unchanged, switching visibility modes does not share individual history', () => {
  const t = table()
  assert.equal(newTable().scenes[0].environment, undefined)
  assert.deepEqual(
    view(t).pieces.map((p) => p.id),
    ['a'],
  )
  assert.equal(view(t).fog, undefined)
  assert.equal(view(t).environment?.barriers.length, 0)
  assert.equal(canReadAsset(t, alice, 'dragon'), false)
  assert.equal(canReadAsset(t, bob, 'dragon'), true)
  const shared = settings(t, { shared: true })
  assert.equal(view(shared).pieces.length, 3)
  const individual = settings(JSON.parse(JSON.stringify(shared)), { shared: false })
  assert.deepEqual(
    view(individual).pieces.map((p) => p.id),
    ['a'],
  )
  assert.ok(!inMask(view(individual), view(individual).optics!.explored, enemy))
  assert.ok(!visibleAt(t.scenes[0], 'a', enemy))
})
test('real openings block drops and drag previews. Players operate nearby unlocked visible doors only', () => {
  let t = run(table(), { type: 'barrier', barrier: door })
  const move = { type: 'move', pieceId: 'a', position: enemy } as const
  assert.equal(t.scenes[0].environment?.barriers.length, 3)
  assert.ok(doorReachable(t.scenes[0], 'a', door))
  assert.throws(() => run(t, move, alice), /barrier/)
  assert.throws(
    () => validatePreview(t, alice, t.activeId, { type: 'drag', pieceId: 'a', position: enemy }),
    /barrier/,
  )
  assert.doesNotThrow(() => run(t, move))
  const use = { type: 'door', id: 'door' } as const
  assert.throws(() => run(t, use, bob))
  for (const change of [
    { locked: true },
    { secret: true },
    { kind: 'window' as const, sight: false },
    { kind: 'window' as const, sight: true },
  ]) {
    const modified = run(t, { type: 'barrier', barrier: { ...door, ...change } })
    assert.throws(() => run(modified, use, alice))
    if ('secret' in change) assert.equal(view(modified).environment?.barriers.length, 0)
    if ('kind' in change) {
      assert.equal(visibleAt(modified.scenes[0], 'a', enemy), !change.sight)
      assert.ok(blocked(modified.scenes[0], a, enemy))
    }
  }
  t = run(t, use, alice)
  assert.equal(view(t).pieces.length, 3)
  assert.doesNotThrow(() => run(t, move, alice))
  t = run(t, use, alice)
  assert.equal(view(t).pieces.length, 1)
  assert.ok(inMask(view(t), view(t).optics!.explored, enemy))
  assert.equal(visibleAt(t.scenes[0], alice.id, enemy), false)
  assert.equal(canReadAsset(t, alice, 'dragon'), false)
})
test('an opening at the wall start preserves its ID and a movement-only remnant respects collision', () => {
  const first = { ...door, a: wall.a, b: { x: 240, y: 48 } }
  const t = run(table(), { type: 'barrier', barrier: first })
  const remainder = { ...wall, a: first.b }
  assert.deepEqual(t.scenes[0].environment?.barriers, [remainder, first])
  const movement = run(t, { type: 'barrier', barrier: { ...remainder, sight: false } })
  const optics = localOptics(movement.scenes[0])
  assert.deepEqual(optics.observers, [])
  assert.equal(optics.explored, '')
  assert.equal(optics.walls.length, 2)
  assert.equal(localOptics(settings(movement, { collision: false }).scenes[0]).walls.length, 1)
})
test('objects, walls, windows and doors can be disabled independently without losing geometry', () => {
  const zero = { walls: false, objects: false, windows: false, doors: false }
  for (const [kind, key] of [
    ['wall', 'walls'],
    ['object', 'objects'],
    ['window', 'windows'],
    ['door', 'doors'],
  ] as const) {
    const t = run(table(), { type: 'barrier', barrier: { ...wall, kind } })
    const only = settings(t, { ...zero, [key]: true })
    const except = settings(t, { [key]: false })
    assert.ok(blocked(only.scenes[0], a, enemy))
    assert.ok(!blocked(except.scenes[0], a, enemy))
    assert.ok(!visibleAt(only.scenes[0], alice.id, enemy))
    assert.ok(visibleAt(except.scenes[0], alice.id, enemy))
    assert.deepEqual(only.scenes[0].environment!.barriers, except.scenes[0].environment!.barriers)
  }
})
test('anonymous lamp and movement data do not identify hidden pieces or secret doors', () => {
  const torch = run(table(), {
    type: 'senses',
    pieceId: enemy.id,
    senses: { vision: 8, darkvision: 0, light: lamp },
  })
  const closed = run(torch, { type: 'barrier', barrier: { ...door, secret: true } })
  const player = view(closed)
  assert.equal(player.optics!.lamps.length, 1)
  assert.equal(player.optics!.lamps[0].pieceId, undefined)
  assert.equal(player.optics!.lamps[0].x, enemy.x)
  assert.ok(player.optics!.walls.every((w) => !('id' in w) && !('kind' in w) && !('secret' in w)))
  assert.ok(blocked(player, a, enemy))
  assert.equal(player.environment!.barriers.length, 0)
  assert.ok(!JSON.stringify(snapshot(closed, alice)).includes(enemy.assetId))
  assert.ok(!JSON.stringify(snapshot(closed, alice)).includes(enemy.id))
  const open = run(closed, { type: 'barrier', barrier: { ...door, secret: true, open: true } })
  assert.ok(!blocked(view(open), a, enemy))
  assert.equal(view(open).optics!.lamps[0].pieceId, enemy.id)
  const onlySight = run(closed, { type: 'barrier', barrier: { ...door, secret: true, movement: false } })
  assert.ok(!blocked(view(onlySight), a, enemy))
  assert.ok(!visibleAt(onlySight.scenes[0], alice.id, enemy))
})
test('GM overrides, exploration reset, fog-only, vision-only and collision-only scenes', () => {
  const paint = (mode: 'reveal' | 'conceal' | 'clear' | 'reset') => ({
    type: 'fog' as const,
    mode,
    points: [enemy],
    radius: 48,
  })
  let t = table()
  assert.throws(() => run(t, paint('reveal'), alice))
  assert.throws(() => run(t, { type: 'place', assetId: 'alice', position: enemy }, alice))
  t = settings(t, { vision: false })
  assert.equal(visibleAt(t.scenes[0], 'a', a), false)
  t = run(t, paint('reveal'))
  assert.equal(visibleAt(t.scenes[0], 'a', enemy), true)
  t = run(t, paint('conceal'))
  assert.equal(inMask(view(t), view(t).optics!.explored, enemy), false)
  t = run(t, paint('clear'))
  assert.equal(visibleAt(t.scenes[0], 'a', enemy), false)
  t = run(t, paint('reset'))
  assert.equal(inMask(view(t), view(t).optics!.explored, a), false)
  t = settings(t, { vision: true, fog: false, collision: false })
  assert.equal(visibleAt(t.scenes[0], 'a', enemy), false)
  assert.equal(blocked(t.scenes[0], a, enemy), false)
  t = settings(t, { vision: false, collision: true })
  assert.equal(visibleAt(t.scenes[0], 'a', enemy), true)
  assert.ok(blocked(t.scenes[0], a, enemy))
})
test('light range, wall shadows, darkvision, assigned lights, and independent switches', () => {
  let t = table()
  const s = t.scenes[0]
  s.environment!.ambient = '#000000'
  const target = { x: 72, y: 120 }
  const light = { ...lamp, x: 264, y: 120, id: 'torch' }
  t = run(t, { type: 'light', light })
  assert.ok(!visibleAt(t.scenes[0], 'a', target))
  t = run(t, { type: 'light', light: { ...light, shadows: false } })
  assert.ok(visibleAt(t.scenes[0], 'a', target))
  assert.ok(!visibleAt(t.scenes[0], 'a', enemy))
  t = run(t, { type: 'removeFeature', id: 'torch' })
  const command = { type: 'senses', pieceId: 'a', senses: { vision: 8, darkvision: 3, light: lamp } } as const
  assert.throws(() => run(t, command, alice))
  t = run(t, command)
  assert.ok(visibleAt(t.scenes[0], 'a', target))
  const toggle = { type: 'tokenLight', pieceId: 'a' } as const
  assert.throws(() => run(t, toggle, bob))
  t = run(t, toggle, alice)
  assert.ok(visibleAt(t.scenes[0], 'a', target))
  t = settings(t, { darkvision: false })
  assert.ok(!visibleAt(t.scenes[0], 'a', target))
  t = run(t, toggle, alice)
  assert.ok(visibleAt(t.scenes[0], 'a', target))
  t = settings(t, { tokenLights: false })
  assert.ok(!visibleAt(t.scenes[0], 'a', target))
  assert.throws(() => run(t, toggle, alice))
  t = settings(t, { lighting: false })
  assert.ok(visibleAt(t.scenes[0], 'a', target))
  assert.deepEqual(localOptics(t.scenes[0], 'a').lamps, [])
})
test('a wall hides pieces and direct image requests beyond it at their exact positions', () => {
  const t = table()
  const s = t.scenes[0]
  const target = { ...enemy, x: 236 }
  s.pieces = [a, target]
  s.environment!.barriers = Array.from({ length: 24 }, (_, i) => ({
    ...wall,
    id: 'w' + i,
    a: { x: 230 + i * 5, y: 0 },
    b: { x: 230 + i * 5, y: 240 },
  }))
  remember(s)
  assert.equal(view(t).optics!.walls.length, 24)
  assert.equal(visibleAt(s, alice.id, target), false)
  assert.equal(visibleAt(s, alice.id, { x: 226, y: 120 }), true)
  assert.deepEqual(
    view(t).pieces.map((p) => p.id),
    [a.id],
  )
  assert.equal(canReadAsset(t, alice, 'dragon'), false)
  const revealed = run(t, { type: 'fog', points: [target], radius: 48, mode: 'reveal' })
  assert.ok(canReadAsset(revealed, alice, 'dragon'))
})
test('concealing an area clears shared and individual history, including users without a token', () => {
  let t = table()
  t = settings(t, { shared: true })
  t = run(t, { type: 'deletePiece', pieceId: 'b' })
  assert.ok(inMask(view(t), view(t).optics!.explored, enemy))
  for (const mode of ['conceal', 'clear'] as const)
    t = run(t, { type: 'fog', points: [enemy], radius: 48, mode })
  assert.ok(!inMask(view(t), view(t).optics!.explored, enemy))
  t = settings(t, { shared: false })
  assert.ok(!inMask(view(t, bob), view(t, bob).optics!.explored, enemy))
})
test('player duplicates cannot grant additional GM-assigned lights or special senses', () => {
  const t = run(table(), { type: 'senses', pieceId: 'a', senses: { vision: 8, darkvision: 6, light: lamp } })
  const copy = { type: 'duplicate', pieceId: 'a' } as const
  const playerCopy = run(t, copy, alice).scenes[0].pieces.at(-1)!
  assert.equal(playerCopy.senses, undefined)
  assert.equal(playerCopy.ownerId, alice.id)
  assert.deepEqual(run(t, copy).scenes[0].pieces.at(-1)?.senses?.light, lamp)
})
test('night preset needs darkvision or a light to see nearby terrain', () => {
  const t = table()
  const s = t.scenes[0]
  const target = { x: 120, y: 120 }
  s.environment!.ambient = '#101623'
  remember(s)
  assert.equal(visibleAt(s, alice.id, target), false)
  const lit = run(t, { type: 'senses', pieceId: 'a', senses: { vision: 8, darkvision: 2 } })
  assert.ok(visibleAt(lit.scenes[0], alice.id, target))
})
test('lamps extend sight in daylight and darkness only from observers with clear sight', () => {
  let t = run(table(), { type: 'senses', pieceId: 'a', senses: { vision: 1, darkvision: 0 } })
  const far = { x: 24, y: 120 }
  const torch = { ...lamp, ...far, range: 1.75, id: 'distant' }
  assert.ok(!visibleAt(t.scenes[0], alice.id, far))
  t = run(t, { type: 'light', light: torch })
  const scene = view(t)
  assert.ok(visibleAt(t.scenes[0], alice.id, far))
  const blind = run(t, { type: 'senses', pieceId: 'a', senses: { vision: 0, darkvision: 0 } })
  assert.ok(!visibleAt(blind.scenes[0], alice.id, far))
  assert.equal(scene.optics!.observers[0].range, 48)
  assert.ok(!visibleAt(t.scenes[0], alice.id, { x: 24, y: 24 }))
  assert.equal(scene.optics!.lamps[0].color, torch.color)
  assert.deepEqual(scene.environment!.lights, [])
  assert.ok(!visibleAt(t.scenes[0], bob.id, far))
  assert.ok(!visibleAt(t.scenes[0], 'visitor', far))
  assert.ok(!visibleAt(settings(t, { lighting: false }).scenes[0], alice.id, far))
  const baked = run(t, {
    type: 'environment',
    ambient: '#101623',
    features: t.scenes[0].environment!.features,
    baked: true,
  })
  assert.ok(visibleAt(baked.scenes[0], alice.id, far))
  assert.equal(view(baked).optics!.daylight, true)
  assert.equal(view(baked).environment!.baked, true)
  const dark = run(t, {
    type: 'environment',
    ambient: '#101623',
    features: t.scenes[0].environment!.features,
    baked: false,
  })
  assert.ok(visibleAt(dark.scenes[0], alice.id, far))
  const behind = run(dark, { type: 'light', light: { ...torch, id: 'other', x: enemy.x, shadows: false } })
  assert.equal(canReadAsset(behind, alice, enemy.assetId), false)
  const through = run(behind, { type: 'barrier', barrier: { ...door, open: true } })
  assert.equal(canReadAsset(through, alice, enemy.assetId), true)
  const hidden = run(through, { type: 'fog', points: [enemy], radius: 48, mode: 'conceal' })
  assert.equal(canReadAsset(hidden, alice, enemy.assetId), false)
  const noVision = settings(dark, { vision: false })
  assert.ok(!visibleAt(noVision.scenes[0], alice.id, far))
  const carried = run(run(dark, { type: 'removeFeature', id: torch.id }), {
    type: 'senses',
    pieceId: 'a',
    senses: { vision: 1, darkvision: 0, light: lamp },
  })
  assert.ok(visibleAt(carried.scenes[0], alice.id, far))
  assert.ok(!visibleAt(run(carried, { type: 'tokenLight', pieceId: 'a' }, alice).scenes[0], alice.id, far))
})
test('sight reaches the wall and remembers the near side across reconnects', () => {
  const t = table()
  const s = t.scenes[0]
  s.environment!.barriers = [{ ...wall, a: { x: 202, y: 0 }, b: { x: 202, y: 240 } }]
  s.pieces = [a, { ...enemy, x: 228 }]
  delete s.fog
  remember(s)
  const near = { x: 201.99, y: 120 }
  assert.ok(visibleAt(s, alice.id, near))
  assert.ok(!visibleAt(s, alice.id, { x: 202.01, y: 120 }))
  assert.equal(view(t).optics!.walls[0].a.x, 202)
  assert.equal(canReadAsset(t, alice, enemy.assetId), false)
  const out = run(t, { type: 'deletePiece', pieceId: a.id })
  const saved = view(JSON.parse(JSON.stringify(out))).optics!
  assert.equal(saved.observers.length, 0)
  assert.ok(inMask(s, saved.explored, near))
  assert.equal(inMask(s, saved.explored, { x: 205, y: 120 }), false)
  const distant = run(out, {
    type: 'barrier',
    barrier: { ...wall, id: 'far', a: { x: 400, y: 0 }, b: { x: 400, y: 240 } },
  })
  assert.equal(view(distant).optics!.explored, saved.explored)
  const changed = run(distant, {
    type: 'barrier',
    barrier: { ...wall, a: { x: 160, y: 0 }, b: { x: 160, y: 240 } },
  })
  assert.ok(inMask(s, view(changed).optics!.explored, near))
  assert.equal(view(t).fog, undefined)
})
test('token rims can touch hex sides and slide along them without overlapping the wall', () => {
  for (const kind of ['hex-pointy', 'hex-flat'] as const) {
    const t = table(),
      s = t.scenes[0]
    s.width = s.height = 640
    s.grid = { ...s.grid, kind, offsetX: 3.25, offsetY: 5.5 }
    const here = fitPosition(s, a, { x: 260, y: 260 })!
    const origin = { ...a, ...here }
    const v = gridLayout(s.grid).vertices
    const point = (i: number) => ({ x: origin.x + v[i].x, y: origin.y + v[i].y })
    s.pieces = [origin]
    s.environment!.barriers = [{ ...wall, a: point(1), b: point(2) }]
    const to = (x: number, y: number) =>
      ({ type: 'move', pieceId: a.id, position: { x: origin.x + x, y: origin.y + y } }) as const
    const sideways = kind === 'hex-pointy' ? to(0, 84) : to(84, 0)
    const across = kind === 'hex-pointy' ? to(48, 0) : to(0, 48)
    assert.doesNotThrow(() => run(t, sideways, alice))
    assert.throws(() => run(t, across, alice), /barrier/)
    assert.doesNotThrow(() => run(t, across, gm))
    assert.throws(() => run(t, { type: 'resize', pieceId: a.id, size: 2 }), /barrier/)
    assert.throws(() => run(t, { type: 'barrier', barrier: { ...wall, a: origin, b: point(2) } }), /overlap/)
  }
})
test('placement and movement cannot land inside a wall and legacy trapped tokens can move out', () => {
  const t = table(),
    s = t.scenes[0]
  s.grid.kind = 'off'
  const landing = { x: 232, y: 120 }
  for (const user of [gm, alice]) {
    assert.throws(() => run(t, { type: 'move', pieceId: a.id, position: landing }, user), /barrier/)
    assert.throws(() => run(t, { type: 'place', assetId: a.assetId, position: landing }, user), /barrier/)
    assert.throws(
      () => validatePreview(t, user, t.activeId, { type: 'drag', pieceId: a.id, position: landing }),
      /barrier/,
    )
  }
  s.pieces = [{ ...a, x: 240 + 1e-9 }]
  assert.doesNotThrow(() => run(t, { type: 'move', pieceId: a.id, position: a }, alice))
  assert.doesNotThrow(() =>
    run(settings(t, { collision: false }), { type: 'move', pieceId: a.id, position: landing }, alice),
  )
})
test('legacy map conversion requires a matching replacement and resets prior fog only on success', () => {
  const t = table()
  const s = t.scenes[0]
  const { features, ambient, baked } = s.environment!
  const original = {
    ...t.assets[0],
    id: 'plain',
    kind: 'background' as const,
    ownerId: null,
    width: s.width,
    height: s.height,
  }
  const tiled = { ...original, id: 'tiled', mime: PROTECTED_MIME }
  t.assets.push(original, tiled, { ...tiled, id: 'cropped', width: s.width - 1 })
  s.backgroundId = original.id
  s.fog = { ...s.fog!, revealed: '1' }
  const convert = (backgroundId: string): Command => ({
    type: 'environment',
    features,
    ambient,
    baked,
    backgroundId,
  })
  for (const id of ['absent', 'cropped', original.id, a.assetId]) {
    assert.throws(() => run(t, convert(id)), /map changed/)
  }
  const converted = run(t, convert(tiled.id))
  assert.equal(converted.scenes[0].backgroundId, tiled.id)
  assert.equal(converted.scenes[0].fog?.revealed, '')
  assert.equal(s.backgroundId, original.id)
  assert.equal(s.fog.revealed, '1')
  assert.throws(() => run(converted, convert(tiled.id)), /map changed/)
})
test('malformed scene data and unsupported protected map changes fail atomically', () => {
  const t = table(),
    original = structuredClone(t)
  const s = t.scenes[0]
  for (const cmd of [
    { type: 'light', light: { ...lamp, x: 5, y: -1, id: 'sample' } },
    { type: 'light', light: { ...lamp, x: 5, y: 5, intensity: NaN, id: 'sample' } },
    { type: 'barrier', barrier: { ...wall, b: wall.a } },
    { type: 'fog', points: Array(513).fill(a), mode: 'reveal', radius: 1 },
    { type: 'configure', width: 4097, height: 100, grid: s.grid, backgroundId: null },
    {
      type: 'environment',
      features: { ...s.environment!.features, fog: 'yes' },
      ambient: '#ffffff',
      baked: false,
    },
  ] as Command[])
    assert.throws(() => run(t, cmd))
  assert.deepEqual(t, original)
})
