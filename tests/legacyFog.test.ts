import assert from 'node:assert/strict'
import test from 'node:test'
import { applyCommand, ensureMember, newTable } from '../src/shared/engine'
import { blankFog, inMask, readMask } from '../src/shared/exploration'
import { migrateLegacyFog } from '../src/shared/sightTiles'
import type { Barrier } from '../src/shared/types'
import { defaultEnvironment, localOptics } from '../src/shared/visibility'

const door: Barrier = {
  id: 'a',
  kind: 'door',
  sight: true,
  movement: true,
  open: true,
  locked: false,
  secret: false,
  a: { x: 24, y: 0 },
  b: { x: 24, y: 48 },
}
const wall: Barrier = {
  ...door,
  id: 'b',
  kind: 'wall',
  open: false,
  a: { x: 0, y: 24 },
  b: { x: 48, y: 24 },
}

test('legacy region ordering includes open doors and preserves offline histories before a wall edit', () => {
  const gm = { id: 'gm', name: 'GM', channelId: 'test', mobile: false }
  const table = newTable()
  ensureMember(table, gm)
  const state = applyCommand(table, gm, table.activeId, { type: 'claim' })
  const s = state.scenes[0]
  s.width = 96
  s.height = 48
  s.environment = { ...defaultEnvironment(true), barriers: [wall, door] }
  // The door splits right then left. Each half is then split top to bottom.
  s.fog = {
    ...blankFog(),
    explored: { party: '3', 'user-away': '1' },
    partial: { party: { 0: 4 }, 'user-away': { 0: 2 } },
  }
  const original = structuredClone(s)
  const check = (mask: string) =>
    [
      [12, 12],
      [12, 36],
      [36, 12],
      [36, 36],
      [60, 12],
    ].map(([x, y]) => inMask(s, mask, { x, y }))
  const view = localOptics(s, 'party-member')
  assert.deepEqual(check(view.explored), [true, false, false, false, true])
  const next = applyCommand(state, gm, s.id, { type: 'removeFeature', id: wall.id })
  const fog = next.scenes[0].fog!
  assert.equal(fog.partial, undefined)
  assert.equal(fog.explored.party, view.explored)
  assert.deepEqual(check(fog.explored['user-away']), [false, false, false, true, false])
  assert.deepEqual(s, original)
})

test('legacy partial regions clip to the last row and column and preserve neighboring bits', () => {
  const s = newTable().scenes[0]
  s.width = 120
  s.height = 72
  s.fog = {
    ...blankFog(),
    explored: { party: '03', cleared: '01' },
    partial: { party: { 5: 1 }, cleared: { 5: 1 } },
  }
  const diagonal = { ...wall, a: { x: 96, y: 48 }, b: { x: 120, y: 72 } }
  const restored = migrateLegacyFog(s, [diagonal])!
  assert.ok(inMask(s, restored.explored.party, { x: 72, y: 60 }))
  assert.ok(inMask(s, restored.explored.party, { x: 116, y: 52 }))
  assert.ok(!inMask(s, restored.explored.party, { x: 100, y: 68 }))
  assert.deepEqual(readMask(s, restored.explored.cleared), readMask(s, '01'))
})

test('legacy regions stop at eight subdivisions and leave already converted histories untouched', () => {
  const s = newTable().scenes[0]
  s.width = 96
  s.height = 96
  const cuts = Array.from({ length: 8 }, (_, i) => {
    const x = 5 * (i + 1)
    return { ...wall, id: String(i), a: { x, y: 0 }, b: { x, y: 48 } }
  })
  s.fog = {
    ...blankFog(),
    explored: { party: '1', converted: '~A', invalid: '1' },
    partial: { party: { 0: 1 }, converted: { 0: 1 }, invalid: { 0: -1 }, absent: { 0: 1 } },
  }
  // A repeated segment in an old save must not consume a region twice.
  const fog = migrateLegacyFog(s, [cuts[0], ...cuts])!
  assert.ok(inMask(s, fog.explored.party, { x: 37, y: 18 }))
  assert.ok(!inMask(s, fog.explored.party, { x: 33, y: 18 }))
  assert.equal(fog.explored.converted, '~A')
  assert.equal(fog.explored.invalid, '')
  assert.equal(fog.explored.absent, undefined)
  assert.equal(migrateLegacyFog(s, cuts), fog)
})

test('unresolvable legacy regions stay hidden while full tiles and manual overrides survive', () => {
  const s = newTable().scenes[0]
  s.width = 144
  s.height = 48
  s.fog = { explored: { party: '7' }, partial: { party: { 0: 8, 1: 1 } }, revealed: '4', concealed: '2' }
  const saved = readMask(s, '4').slice()
  const fog = migrateLegacyFog(s, [wall])!
  assert.deepEqual(readMask(s, fog.explored.party), saved)
  assert.equal(fog.revealed, '4')
  assert.equal(fog.concealed, '2')
  assert.equal(migrateLegacyFog({ ...s, fog }, []), fog)
})
