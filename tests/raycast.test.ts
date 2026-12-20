import test from 'node:test'
import assert from 'node:assert/strict'
import { createRaycaster } from '../src/shared/raycast'
import { blankFog, inMask, readMask, paintFog, layout, maskPath } from '../src/shared/exploration'
import { defaultEnvironment, visibleAt, playerScene, remember } from '../src/shared/visibility'
import { newTable } from '../src/shared/engine'
import type { Point } from '../src/shared/types'

function inside(points: Point[], x: number, y: number) {
  let result = false
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) result = !result
  }
  return result
}
const eye = { x: 212.3, y: 185.4 }
test('vision is centered on the exact token position, independent of tile or snap boundaries', () => {
  const r = 96.75
  const polygon = createRaycaster([]).polygon(eye, r)
  assert.ok(polygon.length >= 96)
  for (const p of polygon) assert.ok(Math.abs(Math.hypot(p.x - eye.x, p.y - eye.y) - r) < 1e-8)
  for (let i = 0; i < 200; i++) {
    const theta = (i * Math.PI) / 100
    for (const d of [r - 0.2, r + 0.2])
      assert.equal(inside(polygon, eye.x + d * Math.cos(theta), eye.y + d * Math.sin(theta)), d < r)
  }
})
test('rays stop at the nearest wall even when both ends are outside the radius', () => {
  const obstacles = Array.from({ length: 25 }, (_, i) => ({
    a: { x: 270 + i, y: -500 },
    b: { x: 270 + i, y: 800 },
  }))
  const rays = createRaycaster(obstacles)
  const polygon = rays.polygon(eye, 120)
  assert.ok(inside(polygon, 269.99, 199))
  assert.ok(!inside(polygon, 270.01, 199))
  assert.ok(!rays.blocked(eye, { x: 269.99, y: 199 }))
  assert.ok(rays.blocked(eye, { x: 270.01, y: 199 }))
  assert.ok(!rays.blocked(eye, { x: 270.01, y: 199 }, obstacles[0]))
  assert.ok(inside(rays.polygon(eye, 120, false), 300, 199))
})
test('axis-aligned rays hit endpoints and ignore walls outside their path', () => {
  const wall = { a: { x: 2, y: 5 }, b: { x: 7, y: 5 } }
  const rays = createRaycaster([
    wall,
    ...Array.from({ length: 6 }, (_, i) => ({ a: { x: 10 + i * 10, y: 5 }, b: { x: 15 + i * 10, y: 5 } })),
  ])
  const vertical = (x: number) => rays.blocked({ x, y: 0 }, { x, y: 10 })
  assert.equal(vertical(1), false)
  assert.equal(vertical(2), true)
  assert.equal(vertical(7), true)
  assert.equal(vertical(8), false)
  assert.equal(rays.blocked({ x: 0, y: 4 }, { x: 10, y: 4 }), false)
  assert.equal(rays.blocked({ x: 0, y: 6 }, { x: 10, y: 6 }), false)
  const center = { x: 0, y: 5 }
  assert.equal(rays.blocked(center, { x: 70, y: 5 }), false)
  const outside = createRaycaster([wall, { a: center, b: center }])
  assert.deepEqual(outside.polygon(center, 1), createRaycaster([]).polygon(center, 1))
})
test('a narrow opening casts a continuous wedge, including across angle wraparound', () => {
  const walls = [
    { a: { x: 150, y: 0 }, b: { x: 150, y: 185 } },
    { a: { x: 150, y: 186 }, b: { x: 150, y: 500 } },
  ]
  const rays = createRaycaster(walls),
    polygon = rays.polygon(eye, 180)
  assert.ok(inside(polygon, 50, 185.4))
  assert.ok(!inside(polygon, 50, 190))
  assert.ok(!inside(polygon, 50, 180))
  assert.equal(rays.blocked(eye, { x: 50, y: 185.4 }), false)
  assert.deepEqual(rays.polygon(eye, 0), [])
})
test('a first fog brush at the map edge skips rows whose samples lie outside its radius', () => {
  const scene = newTable().scenes[0]
  scene.width = scene.height = 96
  const corner = { x: 0, y: 0 }
  const fog = paintFog(scene, 'reveal', [corner], 2.5)
  assert.equal(maskPath(scene, fog.concealed), '')
  assert.equal(maskPath(scene, fog.revealed), 'M0 0h2v2H0Z')
  assert.equal(inMask(scene, fog.revealed, corner), true)
  assert.equal(inMask(scene, fog.revealed, { x: 0, y: 3 }), false)
})
test('old exploration masks survive a save and current visibility is continuous at the configured radius', () => {
  const scene = newTable().scenes[0]
  scene.environment = defaultEnvironment(true)
  scene.grid.size = 83.5
  scene.pieces = [
    {
      ...eye,
      id: 'a',
      kind: 'token',
      size: 1,
      ownerId: 'a',
      aspect: 1,
      assetId: 'asset',
      color: '#abcdef',
      senses: { vision: 1, darkvision: 0 },
    },
  ]
  scene.fog = { ...blankFog(), explored: { party: '1' } }
  remember(scene)
  const optics = playerScene(scene, 'a').optics!
  assert.equal(inMask(scene, optics.explored, { x: 10, y: 15 }), true)
  assert.equal(inMask(scene, optics.explored, { x: 55, y: 15 }), false)
  assert.equal(visibleAt(scene, 'a', { x: eye.x + 83.499, y: eye.y }), true)
  assert.equal(visibleAt(scene, 'a', { x: eye.x + 83.501, y: eye.y }), false)
  assert.ok(!('perception' in playerScene(scene, 'a')))
  const reloaded = JSON.parse(JSON.stringify(scene))
  assert.deepEqual(readMask(reloaded, optics.explored), readMask(scene, optics.explored))
  assert.equal(readMask(scene, optics.explored).length, layout(scene).size)
  assert.ok(maskPath(scene, optics.explored).startsWith('M'))
  const full = paintFog(scene, 'conceal', [eye], 4096)
  assert.equal(readMask(scene, full.concealed).every(Boolean), true)
  assert.equal(full.explored.party, '')
})
