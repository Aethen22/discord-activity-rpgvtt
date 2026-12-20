import test from 'node:test'
import assert from 'node:assert/strict'
import { applyCommand, ensureMember, groupDestinations, newTable, snapshot } from '../src/shared/engine'
import { fitPosition, gridLayout, rotatedSize } from '../src/shared/geometry'
import { defaultEnvironment, inMask, remember } from '../src/shared/visibility'
import type { Grid, Piece, Point, Scene } from '../src/shared/types'

const gm = { name: 'GM', id: 'gm', channelId: 'table', mobile: false }
const alice = { ...gm, name: 'Alice', id: 'a' }
const bob = { ...gm, name: 'Bob', id: 'b' }
const token: Piece = {
  id: 'a1',
  assetId: 'asset',
  ownerId: alice.id,
  kind: 'token',
  size: 1,
  aspect: 1,
  x: 200,
  y: 200,
  color: '#134f32',
}
const art: Piece = {
  ...token,
  id: 'art',
  ownerId: null,
  kind: 'art',
  size: 100,
  aspect: 2,
  x: 675.25,
  y: 368.5,
  rotation: 90,
}
function fixture(kind: Grid['kind'] = 'off') {
  const game = newTable()
  for (const u of [gm, alice, bob]) ensureMember(game, u)
  const table = applyCommand(game, gm, game.activeId, { type: 'claim' })
  const s = table.scenes[0]
  s.width = 900
  s.height = 600
  s.grid = { ...s.grid, size: 48.5, kind, offsetX: 7.25, offsetY: -4.5 }
  s.pieces = [
    token,
    { ...token, id: 'a2', x: 370, y: 330, size: 2 },
    art,
    { ...token, id: 'b1', x: 491, y: 138, ownerId: bob.id },
  ].map((piece) => ({ ...piece, ...fitPosition(s, piece, piece)! }))
  return table
}
const group = (pieceIds = ['a1', 'a2'], delta: Point = { x: 83.25, y: 29 }) =>
  ({ type: 'moveGroup', pieceIds, delta }) as const
function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-7, a + ' differs from ' + b)
}
function rigid(before: Scene, after: Scene, ids: string[]) {
  const i = before.pieces.findIndex((p) => ids.includes(p.id))
  const shift = { x: after.pieces[i].x - before.pieces[i].x, y: after.pieces[i].y - before.pieces[i].y }
  assert.ok(Math.hypot(shift.x, shift.y) > 1)
  before.pieces.forEach((p, index) => {
    const updated = after.pieces[index]
    if (!ids.includes(p.id)) {
      assert.deepEqual(updated, p)
      return
    }
    close(updated.x - p.x, shift.x)
    close(updated.y - p.y, shift.y)
    assert.deepEqual({ ...updated, x: p.x, y: p.y }, p)
    const fitted = fitPosition(after, updated, updated)!
    close(updated.x, fitted.x)
    close(updated.y, fitted.y)
  })
  return shift
}

test('MOVE-02 saves an owned formation in one revision, including mobile play', () => {
  const table = fixture()
  const before = structuredClone(table)
  const moved = applyCommand(table, { ...alice, mobile: true }, table.activeId, group())
  assert.equal(moved.revision, table.revision + 1)
  assert.deepEqual(rigid(table.scenes[0], moved.scenes[0], group().pieceIds), group().delta)
  assert.deepEqual(table, before)
})
test('MOVE-02 rejects unauthorized, duplicate, malformed and stale groups without partial movement', () => {
  const table = fixture()
  const before = structuredClone(table)
  for (const ids of [[], ['a1'], ['a1', 'a1'], ['a1', 'gone'], ['a1', 'b1'], ['a1', 'art']]) {
    assert.throws(() => applyCommand(table, alice, table.activeId, group(ids)))
  }
  assert.throws(() => applyCommand(table, alice, table.activeId, group(undefined, { x: NaN, y: 1 })))
  assert.throws(() => applyCommand(table, { ...gm, mobile: true }, table.activeId, group()))
  const privateScene = applyCommand(table, gm, table.activeId, { type: 'createScene', name: 'Private' })
  assert.throws(() => applyCommand(privateScene, alice, privateScene.scenes[1].id, group()))
  assert.deepEqual(table, before)
})
for (const kind of ['square', 'hex-flat', 'hex-pointy'] as const) {
  test('MOVE-02 keeps token centers aligned and artwork offsets intact on ' + kind, () => {
    const table = fixture(kind)
    const s = table.scenes[0]
    const tile = gridLayout(s.grid)
    const expected =
      kind === 'square'
        ? { x: s.grid.size, y: -s.grid.size }
        : { x: tile.centers[1].x - tile.centers[0].x, y: tile.centers[1].y - tile.centers[0].y }
    const cmd = group(['art', 'a2', 'b1', 'a1'], { x: expected.x - 1, y: expected.y + 2 })
    const moved = applyCommand(table, gm, table.activeId, cmd)
    const shift = rigid(s, moved.scenes[0], cmd.pieceIds)
    close(shift.x, expected.x)
    close(shift.y, expected.y)
    const edge = applyCommand(table, gm, table.activeId, group(cmd.pieceIds, { x: 2000, y: 1500 }))
    rigid(s, edge.scenes[0], cmd.pieceIds)
  })
}
test('MOVE-02 rejects a stale formation that cannot fit or would change spacing on snap', () => {
  const table = fixture('square')
  const scene = table.scenes[0]
  const first = scene.pieces[0]
  const second = scene.pieces[1]
  for (const stale of [
    { ...second, size: 50 },
    { ...second, x: second.x + 1 },
  ]) {
    scene.pieces = [first, stale]
    const saved = structuredClone(table)
    assert.throws(() => applyCommand(table, alice, scene.id, group()), /The group cannot move there/)
    assert.deepEqual(table, saved)
  }
})

test('MOVE-02 bounds the entire group by the rotated artwork footprint', () => {
  const table = fixture()
  const s = table.scenes[0]
  const cmd = group(['a1', 'art'], { x: 999, y: 999 })
  const moved = applyCommand(table, gm, table.activeId, cmd).scenes[0]
  rigid(s, moved, cmd.pieceIds)
  const piece = moved.pieces[2]
  const size = rotatedSize(piece, moved.grid)
  close(piece.x + size.width / 2, moved.width)
  close(piece.y + size.height / 2, moved.height)
})
test('MOVE-02 checks every path and rim, updates grouped viewer history once and allows GM crossing', () => {
  const table = fixture()
  const s = table.scenes[0]
  s.environment = defaultEnvironment(true)
  s.environment.features.shared = false
  s.environment.barriers = [
    {
      id: 'wall',
      kind: 'wall',
      a: { x: 450, y: 280 },
      b: { x: 450, y: 405 },
      sight: true,
      movement: true,
      open: false,
      locked: false,
      secret: false,
    },
  ]
  remember(s)
  const before = structuredClone(table)
  const overlap = group(undefined, { x: 55, y: 0 })
  const across = group(undefined, { x: 200, y: 0 })
  assert.throws(() => applyCommand(table, alice, s.id, overlap))
  assert.throws(() => applyCommand(table, gm, s.id, overlap))
  assert.throws(() => applyCommand(table, alice, s.id, across))
  const local = snapshot(table, alice).scene
  assert.equal(
    groupDestinations(
      local,
      local.pieces.filter((p) => p.ownerId === alice.id),
      across.delta,
      false,
    ),
    null,
  )
  assert.deepEqual(table, before)
  const moved = applyCommand(table, gm, s.id, across)
  const current = snapshot(moved, alice).scene
  assert.ok(
    inMask(
      current,
      current.optics!.explored,
      current.pieces.find((p) => p.id === 'a2')!,
    ),
  )
  rigid(s, moved.scenes[0], across.pieceIds)
})
