import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addAsset,
  afterThreeMonths,
  applyCommand,
  canMovePiece,
  canReadAsset,
  ensureMember,
  expiredImages,
  GM_COLORS,
  newTable,
  nextExpiry,
  prune,
  snapshot,
  tableExpiry,
  validatePreview,
} from '../src/shared/engine'
import { fitPosition, gridLayout, pieceSize, placementPiece } from '../src/shared/geometry'
import { blankFog } from '../src/shared/exploration'
import type { Asset, Command, Grid, Identity, Point, Scene, TableState } from '../src/shared/types'

const start = Date.UTC(2026, 0, 28, 12, 0)
const day = 86_400_000
const pos = { x: 320, y: 430 }
const identity = (id: string): Identity => ({ id, channelId: 'test', name: id, mobile: false })
const gm = identity('gm'),
  alice = identity('alice'),
  bob = identity('bob')
const mobile = { ...alice, mobile: true }
const owner = { ...bob, owner: true }

function game() {
  const table = newTable(start)
  for (const actor of [gm, alice, bob]) ensureMember(table, actor)
  return table
}

function act(t: TableState, actor: Identity, cmd: Command, sceneId = t.activeId, now = start) {
  return applyCommand(t, actor, sceneId, cmd, now)
}

const claimed = () => act(game(), gm, { type: 'claim' })
const portrait: Asset = {
  id: 'alice-token',
  kind: 'token',
  name: 'A portrait',
  color: GM_COLORS.red,
  ownerId: null,
  width: 256,
  height: 256,
  bytes: 9333,
  mime: 'image/png',
  unusedSince: null,
}
const map: Asset = {
  ...portrait,
  kind: 'background',
  id: 'gm-map',
  name: 'Private fortress',
  width: 3000,
  height: 2000,
}

function place(t: TableState, actor: Identity, assetId = portrait.id, sceneId = t.activeId, now = start) {
  return act(t, actor, { type: 'place', assetId, position: pos }, sceneId, now)
}

function party() {
  return place(addAsset(claimed(), alice, portrait, start), alice)
}

function configure(
  scene: Scene,
  backgroundId: string | null,
  kind: Grid['kind'] = 'off',
): Command & { type: 'configure' } {
  return {
    type: 'configure',
    width: scene.width,
    height: scene.height,
    grid: { ...scene.grid, kind },
    backgroundId,
  }
}

test('GM claims are exclusive, additional GMs need appointment and disconnects never clear the list', () => {
  const original = game()
  const t = act(original, gm, { type: 'claim' })
  assert.equal(
    original.members.some((m) => m.gm),
    false,
  )
  assert.throws(() => act(original, mobile, { type: 'claim' }))
  assert.throws(() => act(t, bob, { type: 'claim' }))
  assert.throws(() => act(t, alice, { type: 'appoint', userId: bob.id }))
  const two = act(t, gm, { type: 'appoint', userId: alice.id })
  const one = act(two, gm, { type: 'stepDown' })
  assert.throws(() => act(one, gm, { type: 'claim' }))
  const loaded = JSON.parse(JSON.stringify(one)) as TableState
  ensureMember(loaded, { ...alice, name: 'New nickname' })
  assert.equal(loaded.members.length, 3)
  assert.equal(loaded.members.find((m) => m.gm)?.name, 'New nickname')
  assert.throws(() => act(loaded, bob, { type: 'claim' }))
  const vacant = act(loaded, alice, { type: 'stepDown' })
  assert.equal(act(vacant, bob, { type: 'claim' }).members.find((m) => m.gm)?.id, bob.id)
})

test('verified owner recovery only clears appointments and never gives the owner GM rights', () => {
  const t = act(party(), gm, { type: 'appoint', userId: alice.id })
  assert.throws(() => act(t, bob, { type: 'reset' }))
  assert.throws(() => act(t, gm, { type: 'reset' }))
  const reset = act(t, owner, { type: 'reset' })
  assert.equal(
    reset.members.some((m) => m.gm),
    false,
  )
  assert.deepEqual(reset.assets, t.assets)
  assert.deepEqual(reset.scenes, t.scenes)
  assert.throws(() => act(reset, owner, { type: 'createScene', name: 'Secret' }))
})

test('large groups receive distinct colors outside the reserved GM palette', () => {
  const table = game()
  for (let i = 0; i < 20; i++) ensureMember(table, identity('guest-' + i))
  const colors = new Set(table.members.map((m) => m.color))
  assert.equal(colors.size, table.members.length)
  for (const reserved of Object.values(GM_COLORS)) assert.equal(colors.has(reserved), false)
})

test('colors survive role changes, GM uploads stay with the GM group, phone has player controls', () => {
  const t = party()
  const original = snapshot(t, alice, t.activeId, [], start)
  assert.equal(new Set(original.members.map((m) => m.color)).size, 3)
  assert.ok(!Object.values(GM_COLORS).some((c) => c === original.me.color))
  assert.equal(t.assets[0].color, original.me.color)
  assert.equal(t.assets[0].ownerId, alice.id)
  const promoted = act(t, gm, { type: 'appoint', userId: alice.id })
  assert.equal(snapshot(promoted, mobile, t.activeId, [], start).me.color, GM_COLORS.red)
  assert.throws(() => addAsset(promoted, mobile, map, start))
  const ally = { ...portrait, id: 'ally', color: GM_COLORS.green, ownerId: alice.id }
  const created = place(addAsset(promoted, alice, ally, start), alice, ally.id)
  const [playerPiece, gmPiece] = created.scenes[0].pieces
  assert.equal(gmPiece.ownerId, null)
  assert.equal(gmPiece.color, GM_COLORS.green)
  assert.ok(canMovePiece(created, mobile, created.activeId, playerPiece.id))
  assert.ok(!canMovePiece(created, mobile, created.activeId, gmPiece.id))
  const playerAgain = act(created, alice, { type: 'stepDown' })
  assert.equal(snapshot(playerAgain, alice, playerAgain.activeId, [], start).me.color, original.me.color)
  assert.ok(canMovePiece(playerAgain, alice, t.activeId, playerPiece.id))
  assert.ok(!canMovePiece(playerAgain, alice, t.activeId, gmPiece.id))
  assert.ok(canMovePiece(playerAgain, gm, t.activeId, gmPiece.id))
  assert.throws(() => addAsset(t, gm, { ...ally, color: '#ffffff' }, start))
  assert.throws(() => addAsset(t, alice, { ...ally, kind: 'art' }, start))
  assert.throws(() => addAsset(t, alice, map, start))
})

test('players cannot act on other uploads and GM-created copies inherit player ownership and size', () => {
  const t = party()
  const pieceId = t.scenes[0].pieces[0].id
  for (const cmd of [
    { type: 'move', pieceId, position: pos },
    { type: 'resize', pieceId, size: 2 },
    { type: 'duplicate', pieceId },
    { type: 'deletePiece', pieceId },
    { type: 'place', assetId: portrait.id, position: pos },
    { type: 'deleteAsset', assetId: portrait.id },
  ] satisfies Command[])
    assert.throws(() => act(t, bob, cmd))
  assert.throws(() => act(t, alice, { type: 'resize', pieceId, size: 2 }))
  const resized = act(t, gm, { type: 'resize', pieceId, size: 2 })
  const copied = act(resized, gm, { type: 'duplicate', pieceId })
  const duplicate = copied.scenes[0].pieces[1]
  assert.equal(duplicate.size, 2)
  assert.equal(duplicate.ownerId, alice.id)
  assert.notEqual(duplicate.id, pieceId)
  const removed = act(copied, alice, { type: 'deletePiece', pieceId })
  assert.deepEqual(removed.scenes[0].pieces, [duplicate])
  assert.equal(removed.assets[0].unusedSince, null)
  const moved = act(removed, gm, { type: 'move', pieceId: duplicate.id, position: { x: -1, y: 9999 } })
  assert.equal(moved.scenes[0].pieces[0].x, 80)
  assert.equal(moved.scenes[0].pieces[0].y, 1520)
  assert.ok(canMovePiece(moved, alice, t.activeId, duplicate.id))
})

test('hidden scene data and images stay private until reveal and stale player edits cannot cross scenes', () => {
  const t = party()
  const secret = act(t, gm, { type: 'createScene', name: 'Undercroft' })
  const hidden = secret.scenes[1]
  const withMap = addAsset(secret, gm, map, start)
  const prepared = act(withMap, gm, configure(hidden, map.id), hidden.id)
  const player = snapshot(prepared, alice, prepared.activeId, [], start)
  assert.equal(player.scenes.length, 1)
  assert.ok(!JSON.stringify(player).includes('Undercroft'))
  assert.ok(!JSON.stringify(player).includes(map.name))
  assert.equal(player.usedBytes, portrait.bytes)
  assert.ok(!canReadAsset(prepared, alice, map.id, start))
  assert.ok(canReadAsset(prepared, gm, map.id, start))
  assert.throws(() => snapshot(prepared, alice, hidden.id, [], start))
  assert.throws(() => snapshot(prepared, { ...gm, mobile: true }, hidden.id, [], start))
  assert.throws(() => place(prepared, alice, portrait.id, hidden.id))
  assert.throws(() => act(prepared, gm, { type: 'deleteScene' }))
  const live = act(prepared, gm, { type: 'reveal' }, hidden.id)
  assert.ok(canReadAsset(live, bob, map.id, start))
  assert.ok(!canReadAsset(live, bob, portrait.id, start))
  assert.ok(canReadAsset(live, alice, portrait.id, start))
  assert.equal(live.scenes[1].pieces.length, 0)
  assert.throws(() =>
    act(live, alice, { type: 'deletePiece', pieceId: t.scenes[0].pieces[0].id }, t.activeId),
  )
  const again = place(live, alice)
  assert.notEqual(again.scenes[0].pieces[0].id, again.scenes[1].pieces[0].id)
  const deleted = act(again, alice, { type: 'deleteAsset', assetId: portrait.id })
  assert.ok(deleted.scenes.every((s) => s.pieces.length === 0))
  assert.deepEqual(
    deleted.assets.map((a) => a.id),
    [map.id],
  )
})

test('deleting a shared background removes only its fog and preserves the original state', () => {
  const table = addAsset(party(), gm, map, start)
  const live = act(table, gm, configure(table.scenes[0], map.id))
  const prepared = act(live, gm, { type: 'createScene', name: 'Private' })
  const other = prepared.scenes[1]
  const shared = act(prepared, gm, configure(other, map.id), other.id)
  const before = act(shared, gm, { type: 'createScene', name: 'Unrelated' })
  for (const scene of before.scenes) scene.fog = blankFog()
  const saved = structuredClone(before)
  const removed = act(before, gm, { type: 'deleteAsset', assetId: map.id })
  assert.deepEqual(before, saved)
  for (const scene of removed.scenes.slice(0, 2)) {
    assert.equal(scene.backgroundId, null)
    assert.equal(scene.fog, undefined)
  }
  assert.deepEqual(removed.scenes[2], saved.scenes[2])
  assert.deepEqual(removed.scenes[0].pieces, saved.scenes[0].pieces)
  assert.equal(canReadAsset(removed, gm, map.id, start), false)
})

test('last scene deletion makes a new blank board and starts unused timers', () => {
  const t = party()
  const cleared = act(t, gm, { type: 'deleteScene' }, t.activeId, start + day)
  assert.equal(cleared.scenes.length, 1)
  assert.equal(cleared.activeId, cleared.scenes[0].id)
  assert.notEqual(cleared.activeId, t.activeId)
  assert.equal(cleared.scenes[0].pieces.length, 0)
  assert.equal(cleared.scenes[0].backgroundId, null)
  assert.equal(cleared.assets[0].unusedSince, start + day)
})

test('map replacement fits the new image, hiding it preserves dimensions, invalid resize is atomic', () => {
  const t = addAsset(party(), gm, map, start)
  const config = configure(t.scenes[0], map.id, 'square')
  assert.throws(() => act(t, bob, config))
  const full = act(t, gm, config)
  assert.equal(full.scenes[0].width, map.width)
  assert.equal(full.scenes[0].height, map.height)
  assert.equal(full.scenes[0].pieces[0].x % 80, 40)
  const small = act(full, gm, { ...config, width: 160, height: 80 })
  assert.equal(small.scenes[0].pieces[0].x, 120)
  const before = structuredClone(small)
  assert.throws(() => act(small, gm, { ...config, width: 79 }))
  assert.deepEqual(small, before)
  const empty = act(small, gm, configure(small.scenes[0], null))
  assert.equal(empty.scenes[0].width, 160)
  assert.equal(empty.scenes[0].height, 80)
  assert.equal(empty.scenes[0].backgroundId, null)
})

test('GM drawing actions are isolated from pieces and undo only affects the acting GM’s own mark', () => {
  const t = act(party(), gm, { type: 'appoint', userId: alice.id })
  const pen = { type: 'draw', color: '#123456', width: 4, points: [pos] } as const
  const cmd = { ...pen, points: [pos] }
  assert.throws(() => act(t, bob, cmd))
  assert.throws(() => act(t, mobile, cmd))
  const first = act(t, gm, cmd)
  const both = act(first, alice, cmd)
  const undo = act(both, gm, { type: 'undo' })
  assert.deepEqual(
    undo.scenes[0].strokes.map((s) => s.authorId),
    [alice.id],
  )
  const empty = act(undo, gm, { type: 'erase', strokeId: undo.scenes[0].strokes[0].id })
  assert.deepEqual(empty.scenes[0].strokes, [])
  assert.deepEqual(empty.scenes[0].pieces, t.scenes[0].pieces)
  assert.deepEqual(act(both, gm, { type: 'clearDrawings' }).scenes[0].strokes, [])
})

test('untrusted previews and commands are bounded and extra fields are discarded', () => {
  const t = party()
  const pieceId = t.scenes[0].pieces[0].id
  const sceneId = t.activeId
  const hidden = { type: 'pointer', position: null } as const
  assert.deepEqual(validatePreview(t, alice, sceneId, hidden), hidden)
  assert.throws(() => validatePreview(t, alice, sceneId, { type: 'unknown' } as never), /Invalid preview/)
  assert.throws(() => validatePreview(t, bob, sceneId, { type: 'drag', pieceId, position: pos }))
  assert.throws(() => validatePreview(t, bob, sceneId, { type: 'ping', position: { x: -1, y: 1 } }))
  assert.throws(() =>
    validatePreview(t, alice, sceneId, { type: 'drawing', color: '#ffffff', width: 1, points: [pos] }),
  )
  const forged = {
    type: 'drag' as const,
    position: { ...pos, color: 'x' },
    pieceId,
    userId: 'other',
    start: true,
  }
  assert.deepEqual(validatePreview(t, alice, sceneId, forged), {
    type: 'drag',
    position: pos,
    pieceId,
    start: true,
  })
  const config = configure(t.scenes[0], null)
  for (const bad of [
    { ...config, grid: { ...config.grid, size: 0 } },
    { ...config, grid: { ...config.grid, color: 'url(https://example.com)' } },
    { ...config, grid: { ...config.grid, offsetX: Infinity } },
    { ...config, width: 400.5 },
    { type: 'move', pieceId, position: { x: NaN, y: 0 } },
    { type: 'resize', pieceId, size: 55 },
    { type: 'draw', points: Array(2049).fill(pos), color: '#123456', width: 1 },
    { type: 'createScene', name: '   ' },
    { type: 'renameScene', name: 'x'.repeat(65) },
    { type: 'sendAny' },
    null,
  ])
    assert.throws(() => act(t, gm, bad as Command))
})

test('there is no snapping off-grid or for unframed artwork, and art preserves aspect ratio', () => {
  const t = claimed()
  const asset = { ...portrait, kind: 'art' as const, width: 320, height: 160 }
  const square = act(t, gm, configure(t.scenes[0], null, 'square'))
  const placed = place(addAsset(square, gm, asset, start), gm)
  const scene = placed.scenes[0]
  assert.equal(scene.pieces[0].x, pos.x)
  assert.equal(scene.pieces[0].y, pos.y)
  assert.deepEqual(pieceSize(scene.pieces[0], scene.grid), { width: 240, height: 120 })
  assert.deepEqual(fitPosition(t.scenes[0], placementPiece(portrait, t.scenes[0]), pos), pos)
})

test('snapping minimizes distance over all legal centers, including offset hex edges and large tokens', () => {
  const base = game().scenes[0]
  for (const kind of ['square', 'hex-flat', 'hex-pointy'] as const) {
    const grid = { ...base.grid, kind, size: 53.75, offsetX: 93, offsetY: -41 }
    const scene = { ...base, grid, width: 331, height: 460 }
    const layout = gridLayout(grid)
    const hex = kind !== 'square'
    assert.equal(layout.vertices.length, hex ? 6 : 4)
    if (hex) {
      const [a, b] = layout.centers
      assert.ok(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - grid.size) < 1e-8)
      for (const v of layout.vertices)
        assert.ok(Math.abs(Math.hypot(v.x, v.y) - grid.size / Math.sqrt(3)) < 1e-8)
    }
    for (const size of [0.5, 1, 2, 4]) {
      const radius = (grid.size * size) / 2
      const candidates: Point[] = []
      for (const center of layout.centers) {
        for (let i = -10; i <= 10; i++) {
          for (let j = -10; j <= 10; j++) {
            const x = center.x + grid.offsetX + layout.width * i
            const y = center.y + grid.offsetY + layout.height * j
            if (radius <= x && x + radius <= scene.width && radius <= y && y + radius <= scene.height)
              candidates.push({ x, y })
          }
        }
      }
      for (let x = -50; x <= 400; x += 39) {
        for (let y = -50; y <= 550; y += 43) {
          const piece = { kind: 'token' as const, size, aspect: 1 }
          const dest = fitPosition(scene, piece, { x, y })
          assert.ok(dest)
          const distance = (p: Point) => Math.hypot(x - p.x, y - p.y)
          const best = Math.min(...candidates.map(distance))
          assert.ok(Math.abs(distance(dest) - best) < 1e-7)
          assert.deepEqual(fitPosition(scene, piece, dest), dest)
        }
      }
    }
  }
})

test('UTC deadlines preserve time and clamp to the last day of the destination month', () => {
  for (const [from, to] of [
    ['2027-11-30', '2028-02-29'],
    ['2026-11-30', '2027-02-28'],
    ['2026-01-31', '2026-04-30'],
    ['2026-05-01', '2026-08-01'],
  ]) {
    const time = 'T18:17:16.999Z'
    assert.equal(afterThreeMonths(Date.parse(from + time)), Date.parse(to + time))
  }
})

test('a hidden placement keeps its upload indefinitely while the table is active, reuse resets expiry', () => {
  const t = party()
  const created = act(t, gm, { type: 'createScene', name: 'Town' })
  const town = created.scenes[1]
  const live = act(created, gm, { type: 'reveal' }, town.id, start + 80 * day)
  const now = start + 100 * day
  assert.deepEqual(expiredImages(live, now), [])
  assert.equal(live.assets[0].unusedSince, null)
  const without = act(live, gm, { type: 'deleteScene' }, t.activeId, now)
  const deadline = afterThreeMonths(now)
  assert.equal(nextExpiry(without), deadline)
  const reused = place(without, alice, portrait.id, town.id, deadline - 1)
  assert.equal(reused.assets[0].unusedSince, null)
  const pieceId = reused.scenes[0].pieces[0].id
  const again = act(reused, alice, { type: 'deletePiece', pieceId }, town.id, deadline + 1)
  const refreshed = act(again, gm, { type: 'renameScene', name: 'City' }, town.id, deadline + day)
  const due = afterThreeMonths(deadline + 1)
  assert.equal(nextExpiry(refreshed), due)
  assert.deepEqual(expiredImages(refreshed, due - 1), [])
  assert.deepEqual(expiredImages(refreshed, due), [portrait.id])
  assert.ok(!canReadAsset(refreshed, gm, portrait.id, due))
  assert.throws(() => place(refreshed, alice, portrait.id, town.id, due))
  const clean = prune(refreshed, due)
  assert.equal(clean.lastPlay, refreshed.lastPlay)
  assert.equal(clean.assets.length, 0)
  assert.equal(prune(clean, due), clean)
})

test('never-used uploads expire independently and expired tables reject reads, commands and revival', () => {
  const t = addAsset(party(), gm, map, start)
  const latest = act(t, gm, { type: 'renameScene', name: 'Castle' }, t.activeId, start + 10 * day)
  assert.deepEqual(expiredImages(latest, afterThreeMonths(start)), [map.id])
  const expiry = tableExpiry(latest)
  ensureMember(latest, identity('new player'))
  assert.equal(tableExpiry(latest), expiry)
  assert.ok(canReadAsset(latest, alice, portrait.id, expiry - 1))
  assert.ok(!canReadAsset(latest, alice, portrait.id, expiry))
  assert.deepEqual(expiredImages(latest, expiry), [portrait.id, map.id])
  assert.throws(() => snapshot(latest, alice, t.activeId, [], expiry))
  assert.throws(() => act(latest, gm, { type: 'deleteScene' }, t.activeId, expiry))
  assert.throws(() => addAsset(latest, gm, portrait, expiry))
  assert.throws(() => prune(latest, expiry))
})
