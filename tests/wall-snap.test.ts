import assert from 'node:assert/strict'
import test from 'node:test'
import { applyCommand, ensureMember, newTable } from '../src/shared/engine'
import { gridLayout } from '../src/shared/geometry'
import { defaultEnvironment } from '../src/shared/visibility'
import { moveWall, snapExistingWalls, snapVertex } from '../src/shared/wallSnap'
import type { Barrier, Grid, Point } from '../src/shared/types'

function board(kind: Grid['kind'], offsetX = 0, offsetY = 0, size = 80) {
  return { width: 615, height: 449, grid: { kind, size, offsetX, offsetY, color: '#000000', opacity: 1 } }
}
const point = (x: number, y: number) => ({ x, y })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
function line(id: string, a: Point, b: Point, kind: Barrier['kind'] = 'wall'): Barrier {
  return { id, a, b, kind, sight: true, movement: true, secret: false, locked: false, open: false }
}

test('wall snapping uses the closest visible corner on square and both hex layouts with fractional offsets', () => {
  for (const kind of ['square', 'hex-pointy', 'hex-flat'] as const) {
    const scene = board(kind, -188.75, 96.125, 62.5)
    const tile = gridLayout(scene.grid)
    const visible: Point[] = []
    // Brute force the actual drawn pattern's vertices, including partial cells.
    for (let i = -5; i < 18; i++)
      for (let j = -5; j < 18; j++)
        for (const c of tile.centers)
          for (const v of tile.vertices) {
            const x = scene.grid.offsetX + tile.width * i + c.x + v.x
            const y = scene.grid.offsetY + tile.height * j + c.y + v.y
            if (x >= 0 && y >= 0 && x <= scene.width && y <= scene.height) visible.push(point(x, y))
          }
    for (let i = 0; i < 101; i++) {
      const p = point((i * 73) % scene.width, (i * 39) % scene.height)
      const got = snapVertex(scene, p)!
      const d = Math.min(...visible.map((v) => distance(v, p)))
      assert.ok(visible.some((v) => distance(got, v) < 1e-6))
      assert.ok(Math.abs(distance(got, p) - d) < 1e-6)
    }
  }
  assert.equal(snapVertex(board('off'), point(250, 300)), null)
  assert.equal(snapVertex({ ...board('square', 40, 40), width: 10, height: 10 }, point(1, 1)), null)
})

test('axis-locked drawing and whole-wall translations preserve alignment and angle even against board edges', () => {
  for (const kind of ['square', 'hex-pointy', 'hex-flat'] as const) {
    const scene = board(kind, 7, -11, 75.2)
    const a = snapVertex(scene, point(120, 120))!
    const b = snapVertex(scene, point(237, 268))!
    const horizontal = snapVertex(scene, point(440, a.y), 'y')!
    const vertical = snapVertex(scene, point(a.x, 395), 'x')!
    assert.ok(Math.abs(horizontal.y - a.y) < 1e-6 && horizontal.x > a.x)
    assert.ok(Math.abs(vertical.x - a.x) < 1e-6 && vertical.y > a.y)
    for (const [x, y] of [
      [320, 100],
      [-2000, 2300],
      [5000, -1500],
    ]) {
      const wall = moveWall(scene, line('west', a, b), x, y)
      assert.ok(distance(a, wall.a) > 1)
      assert.ok(Math.abs(wall.b.y - wall.a.y - (b.y - a.y)) < 1e-6)
      assert.ok(Math.abs(wall.b.x - wall.a.x - (b.x - a.x)) < 1e-6)
      for (const p of [wall.a, wall.b]) {
        assert.ok(p.x >= 0 && p.x <= scene.width && p.y >= 0 && p.y <= scene.height)
        assert.ok(distance(snapVertex(scene, p)!, p) < 1e-6)
      }
    }
  }
})

test('dragging a freehand wall snaps each end unless it would collapse the wall', () => {
  const scene = board('square')
  const wall = line('freehand', point(15, 16), point(70, 72))
  assert.deepEqual(moveWall(scene, wall, 75, 74), line('freehand', point(80, 80), point(160, 160)))
  assert.equal(moveWall(scene, wall, -100, -100), wall)
  assert.equal(moveWall(board('off'), wall, 75, 74), wall)
})

test('a wall spanning the whole board can only move parallel to the edge, and cropped ends stay put', () => {
  const scene = { ...board('hex-pointy'), width: 560 }
  const top = 40 / Math.sqrt(3)
  const full = line('full', point(0, top), point(scene.width, top))
  const shifted = moveWall(scene, full, 25, 170)
  assert.equal(shifted.a.x, 0)
  assert.equal(shifted.b.x, scene.width)
  assert.ok(shifted.a.y > top)
  const cropped = line('cropped', point(5, top), point(scene.width + 10, top))
  const [aligned] = snapExistingWalls(scene, [cropped])
  assert.equal(aligned.a.x, 0)
  assert.equal(aligned.b, cropped.b)
})

test('bulk alignment moves connected openings without touching objects or isolated doors', () => {
  const scene = board('square')
  const all = [
    line('west', point(6, 178), point(150, 178)),
    line('door', point(150, 178.1), point(252, 177.99), 'door'),
    line('east', point(252, 178), point(495, 178)),
    line('north', point(495, 178), point(495, 13)),
    line('object', point(50, 60), point(120, 89), 'object'),
    line('freestanding', point(350, 350), point(390, 375), 'window'),
  ]
  const original = structuredClone(all)
  const snapped = snapExistingWalls(scene, all)
  assert.deepEqual(all, original)
  assert.deepEqual(snapped[0].a, point(0, 160))
  assert.deepEqual(snapped[1].a, point(160, 160))
  assert.deepEqual(snapped[1].b, point(240, 160))
  for (let i = 0; i < 3; i++) assert.deepEqual(snapped[i].b, snapped[i + 1].a)
  assert.deepEqual(snapped.slice(4), all.slice(4))
  assert.deepEqual(snapExistingWalls(scene, snapped), snapped)
  assert.deepEqual(snapExistingWalls(board('off'), all), original)
})

test('only a desktop GM can set the snap preference or move existing walls, and opting in leaves the map intact', () => {
  const table = newTable()
  const gm = { id: 'g', name: 'GM', channelId: 'a', mobile: false }
  const player = { ...gm, id: 'p', name: 'Player' }
  ensureMember(table, gm)
  ensureMember(table, player)
  const s = table.scenes[0]
  s.environment = defaultEnvironment()
  s.environment.barriers = [line('east', point(37, 13), point(268, 259))]
  const claimed = applyCommand(table, gm, s.id, { type: 'claim' })
  const command = { type: 'snapWalls' as const, enabled: true }
  assert.throws(() => applyCommand(claimed, player, s.id, command), /GM/)
  assert.throws(() => applyCommand(claimed, { ...gm, mobile: true }, s.id, command), /GM/)
  assert.throws(() => applyCommand(claimed, gm, s.id, { ...command, applyExisting: true }), /square or hex/)
  const enabled = applyCommand(claimed, gm, s.id, command)
  assert.equal(enabled.scenes[0].environment?.snapWalls, true)
  assert.deepEqual(enabled.scenes[0].environment?.barriers, s.environment.barriers)
  const configured = applyCommand(enabled, gm, s.id, {
    type: 'configure',
    width: s.width,
    height: s.height,
    grid: board('square').grid,
    backgroundId: null,
  })
  const snapped = applyCommand(configured, gm, s.id, { ...command, applyExisting: true })
  assert.deepEqual(snapped.scenes[0].environment?.barriers, [line('east', point(0, 0), point(240, 240))])
})

test('bulk snapping preserves a narrow opening and its shared joints instead of collapsing or deleting it', () => {
  const scene = board('square')
  const all = [
    line('west', point(11, 95), point(148, 95)),
    line('narrow', point(148, 95), point(177, 95), 'window'),
    line('east', point(177, 95), point(492, 95)),
  ]
  const snapped = snapExistingWalls(scene, all)
  assert.deepEqual(snapped[1], all[1])
  assert.deepEqual(snapped[0].b, snapped[1].a)
  assert.deepEqual(snapped[2].a, snapped[1].b)
  assert.deepEqual(snapped[0].a, point(0, 80))
  assert.deepEqual(snapped[2].b, point(480, 80))
})
