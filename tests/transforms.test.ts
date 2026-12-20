import test from 'node:test'
import assert from 'node:assert/strict'
import { editCommand, editPiece } from '../src/client/pieceEdit'
import {
  addAsset,
  applyCommand,
  ensureMember,
  newTable,
  snapshot,
  validatePreview,
} from '../src/shared/engine'
import { fitPosition, pieceSize, rotatedSize } from '../src/shared/geometry'
import type { Asset, Command, Identity, TableState } from '../src/shared/types'

const user = (id: string): Identity => ({ id, name: id, channelId: 'room', mobile: false })
const gm = user('gm')
const alice = user('alice')
const bob = user('bob')
const center = { x: 120, y: 120 }
const act = (t: TableState, actor: Identity, command: Command) => applyCommand(t, actor, t.activeId, command)

function placed(kind: 'token' | 'art') {
  let t = newTable()
  for (const actor of [gm, alice, bob]) ensureMember(t, actor)
  t = act(t, gm, { type: 'claim' })
  const creator = kind === 'token' ? alice : gm
  const upload: Asset = {
    id: 'source',
    kind,
    name: 'Image',
    ownerId: null,
    color: '',
    mime: 'image/png',
    width: 100,
    height: 100,
    bytes: 42,
    unusedSince: null,
  }
  t = act(addAsset(t, creator, upload), creator, { type: 'place', assetId: upload.id, position: center })
  const scene = t.scenes[0]
  return { t, scene, pieceId: scene.pieces[0].id }
}

test('only the owner and desktop GMs can rotate a piece, independently of other copies', () => {
  const { t, pieceId } = placed('token')
  const turn = { type: 'rotate', pieceId, rotation: -45 } as const
  assert.throws(() => act(t, bob, turn))
  assert.throws(() => act(t, { ...gm, mobile: true }, turn))
  const turned = act(t, { ...alice, mobile: true }, turn)
  const copy = act(turned, gm, { type: 'duplicate', pieceId })
  const updated = act(copy, gm, { ...turn, rotation: 450 })
  const saved = snapshot(JSON.parse(JSON.stringify(updated)), bob, t.activeId, [])
  assert.deepEqual(
    saved.scene.pieces.map((p) => [p.rotation, p.ownerId]),
    [
      [90, alice.id],
      [315, alice.id],
    ],
  )
  assert.equal(t.scenes[0].pieces[0].rotation, undefined)
  assert.throws(() => act(updated, alice, { type: 'resize', pieceId, size: 2 }))
})

test('an art edge can stretch one axis and shift the center without changing the source upload', () => {
  const { t, scene, pieceId } = placed('art')
  const resize = { type: 'resize', pieceId, size: 200, height: 100, position: { x: 170, y: 120 } } as const
  assert.throws(() => act(t, alice, resize))
  assert.throws(() => act(t, bob, { type: 'rotate', pieceId, rotation: 90 }))
  const wide = act(t, gm, resize)
  const art = wide.scenes[0].pieces[0]
  assert.deepEqual(pieceSize(art, scene.grid), { width: 200, height: 100 })
  assert.equal(art.x - art.size / 2, center.x - 50)
  assert.equal(art.y, center.y)
  assert.equal(wide.assets[0].width, 100)
  assert.equal(wide.assets[0].height, 100)
  const flat = act(wide, gm, { ...resize, height: 50 })
  const copied = act(flat, gm, { type: 'duplicate', pieceId })
  const smaller = act(copied, gm, { type: 'resize', pieceId, size: 100 })
  assert.deepEqual(
    smaller.scenes[0].pieces.map((p) => pieceSize(p, scene.grid)),
    [
      { width: 100, height: 25 },
      { width: 200, height: 50 },
    ],
  )
})

test('individual dimension fields merge on the latest artwork and remain GM-only', () => {
  const { t, scene, pieceId } = placed('art')
  const width = { type: 'setDimension', pieceId, axis: 'width', value: 250 } as const
  assert.throws(() => act(t, alice, width))
  assert.throws(() => act(t, gm, { ...width, value: -1 }))
  assert.throws(() => act(t, gm, { ...width, axis: 'depth' } as unknown as Command))
  const token = placed('token')
  assert.throws(() => act(token.t, gm, { ...width, pieceId: token.pieceId }))
  const wide = act(t, gm, width)
  const flat = act(wide, gm, { ...width, axis: 'height', value: 75 })
  assert.deepEqual(pieceSize(flat.scenes[0].pieces[0], scene.grid), { width: 250, height: 75 })
})

test('dragging a turned edge uses local axes and clamps a corner at the map boundary', () => {
  const { t, scene, pieceId } = placed('art')
  const turned = act(t, gm, { type: 'rotate', pieceId, rotation: 90 })
  const piece = turned.scenes[0].pieces[0]
  const east = editPiece(scene, piece, 'e', { x: 120, y: 170 }, { x: 150, y: 270 }, false)!
  assert.deepEqual(pieceSize(east, scene.grid), { width: 200, height: 100 })
  assert.equal(east.x, 120)
  assert.equal(east.y, 170)
  const saved = act(turned, gm, editCommand(east, 'e'))
  assert.deepEqual(saved.scenes[0].pieces[0], east)

  const corner = editPiece(scene, scene.pieces[0], 'nw', { x: 70, y: 70 }, { x: -70, y: 30 }, false)!
  const { width, height } = pieceSize(corner, scene.grid)
  assert.equal(corner.x - width / 2, 0)
  assert.equal(corner.x + width / 2, 170)
  assert.equal(corner.y + height / 2, 170)
  assert.equal(height, 120)
})

test('rotation supports 15-degree increments and dragging a token rim keeps its shape', () => {
  const { scene } = placed('token')
  const piece = scene.pieces[0]
  const from = { x: 120, y: 80 }
  const to = { x: 150, y: 80 }
  assert.equal(editPiece(scene, piece, 'rotate', from, to, false)?.rotation, 37)
  assert.equal(editPiece(scene, piece, 'rotate', from, to, true)?.rotation, 30)
  const enlarged = editPiece(scene, piece, 'radius', from, { x: 120, y: 38 }, false)!
  assert.equal(enlarged.size, 2)
  assert.deepEqual(pieceSize(enlarged, scene.grid), { width: 160, height: 160 })
})

test('rotated artwork stays on the board through movement, preview, duplication and scene resizing', () => {
  const { t, scene, pieceId } = placed('art')
  const wide = act(t, gm, { type: 'resize', pieceId, size: 200, height: 100 })
  const turned = act(wide, gm, { type: 'rotate', pieceId, rotation: 90 })
  const art = turned.scenes[0].pieces[0]
  assert.deepEqual(rotatedSize(art, scene.grid), { width: 100, height: 200 })
  const edge = { x: scene.width, y: 0 }
  const expected = { x: scene.width - 50, y: 100 }
  const drag = validatePreview(turned, gm, scene.id, { type: 'drag', pieceId, position: edge, start: true })
  assert.ok(drag.type === 'drag')
  assert.deepEqual(drag.position, expected)
  const moved = act(turned, gm, { type: 'move', pieceId, position: edge })
  const copy = act(moved, gm, { type: 'duplicate', pieceId })
  for (const p of copy.scenes[0].pieces) {
    assert.deepEqual({ x: p.x, y: p.y }, expected)
    assert.equal(p.rotation, 90)
  }
  const exact = act(copy, gm, {
    type: 'configure',
    width: 100,
    height: 200,
    grid: scene.grid,
    backgroundId: null,
  })
  assert.deepEqual(exact.scenes[0].pieces[0], { ...art, x: 50, y: 100 })
  assert.throws(() => act(exact, gm, { type: 'rotate', pieceId, rotation: 45 }), /cannot fit/)
  assert.equal(exact.scenes[0].pieces[0].rotation, 90)
})

test('oblique artwork uses its bounding box, circular tokens retain grid snapping at every angle', () => {
  const { scene } = placed('art')
  const art = { ...scene.pieces[0], size: 200, aspect: 2, rotation: 45 }
  const corner = fitPosition(scene, art, { x: 0, y: 0 })!
  const extent = 150 * Math.SQRT1_2
  assert.ok(Math.abs(corner.x - extent) < 1e-8 && Math.abs(corner.y - extent) < 1e-8)
  const token = placed('token').scene.pieces[0]
  for (const kind of ['square', 'hex-flat', 'hex-pointy'] as const) {
    const board = { ...scene, grid: { ...scene.grid, kind } }
    const position = fitPosition(board, token, center)
    assert.ok(position)
    for (const rotation of [0, 45, 90, 120, 280]) {
      const turned = { ...token, rotation }
      assert.deepEqual(rotatedSize(turned, board.grid), pieceSize(token, board.grid))
      assert.deepEqual(fitPosition(board, turned, center), position)
    }
  }
})

test('invalid transform inputs fail without mutating state or changing a circular token into an ellipse', () => {
  const { t, pieceId } = placed('art')
  const original = structuredClone(t)
  for (const rotation of [NaN, Infinity, '90', null]) {
    assert.throws(() => act(t, gm, { type: 'rotate', pieceId, rotation } as Command))
  }
  for (const height of [0, -5, Infinity, NaN, 16385, null, '100']) {
    assert.throws(() => act(t, gm, { type: 'resize', pieceId, size: 100, height } as Command))
  }
  assert.throws(() => act(t, gm, { type: 'resize', pieceId, size: 100, position: { x: NaN, y: 0 } }))
  assert.deepEqual(t, original)
  const token = placed('token')
  const resize = { type: 'resize', pieceId: token.pieceId, size: 2 } as const
  assert.throws(() => act(token.t, gm, { ...resize, height: 1 }))
  assert.throws(() => act(token.t, gm, { ...resize, position: center }))
})
