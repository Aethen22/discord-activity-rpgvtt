import assert from 'node:assert/strict'
import { reloadPage } from './coverage.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })

export async function testWallSnap(host, player) {
  const panel = host.locator('.st-panel')
  const toggle = (name, checked) => panel.getByRole('switch', { name, checked, exact: true })
  const walls = '.tt-board [data-gm-walls]'
  await button(host, 'Board settings').first().click()
  await host.locator('dialog select').selectOption('hex-pointy')
  await host.getByLabel('X offset').fill('7')
  await host.getByLabel('Y offset').fill('13')
  await button(host, 'Apply changes').click()
  await player.getByText('Hex · 80 px').waitFor()
  await button(host, 'Scene tools').click()
  await toggle('Walls', false).click()
  await toggle('Walls', true).waitFor()
  await toggle('Snap walls to grid', false).waitFor()
  // The top corners of the first row repeat every 80 px horizontally
  // and every three hex radii vertically. Drag nearby, deliberately off grid.
  const vertex = (x, y) => [7 + 40 + 80 * x, 13 + 3 * (80 / Math.sqrt(3)) * y]
  const first = [...vertex(6, 3), ...vertex(14, 4)]
  const second = [...vertex(9, 7), ...vertex(20, 6)]
  async function draw([ax, ay, bx, by]) {
    await button(panel, 'Wall').click()
    const board = await host.locator('.tt-paper').boundingBox()
    const move = (x, y) =>
      host.mouse.move(board.x + (board.width * (x + 12)) / 2400, board.y + (board.height * (y + 9)) / 1600)
    await move(ax, ay)
    await host.mouse.down()
    await move(bx, by)
    await host.mouse.up()
    await button(panel, 'Delete wall').waitFor()
    await button(panel, 'Done').click()
    await host.locator(walls).waitFor()
  }
  async function expectVertices(points) {
    await host.waitForFunction(
      ({ walls, points }) => {
        const path = document.querySelector(walls + ' path')?.getAttribute('d')
        const coordinates = path?.match(/-?[\d.]+/g)?.map(Number)
        return (
          coordinates?.length === points.length && points.every((v, i) => Math.abs(coordinates[i] - v) < 1e-6)
        )
      },
      { walls, points },
    )
  }
  await draw(first)
  await button(panel, 'Snap existing walls').click()
  await button(panel, 'Apply snapping').click()
  await expectVertices(first)
  await toggle('Snap walls to grid', false).click()
  await toggle('Snap walls to grid', true).waitFor()
  await draw(second)
  await expectVertices([...first, ...second])
  await panel.getByLabel('Preview as').selectOption({ label: 'Morgan' })
  await host.locator(walls).waitFor({ state: 'detached' })
  await button(panel, 'Exit preview').click()
  await button(host, 'Back to table').click()
  await host.locator(walls).waitFor()
  assert.equal(await host.locator(walls).getAttribute('pointer-events'), 'none')
  await button(host, 'Full screen').click()
  await host.locator('.app.fullscreen ' + walls).waitFor()
  await button(host, 'Exit full screen').click()
  assert.equal(await player.locator(walls).count(), 0)
  await reloadPage(host)
  await host.locator(walls).waitFor()
  await button(host, 'Scene tools').click()
  await toggle('Snap walls to grid', true).waitFor()
  console.log(
    'GM wall visibility, player isolation, hex corner snapping, bulk alignment and saved preference passed',
  )
}

export async function testProtectExistingMap(host, player) {
  // No other images or tokens exist in this room.
  const buffer = await player.screenshot({ clip: { x: 150, y: 200, width: 192, height: 96 } })
  await button(host, 'Set background').first().click()
  await host
    .locator('input[accept*="image/png"]')
    .setInputFiles({ name: 'Ordinary map.png', mimeType: 'image/png', buffer })
  await button(host, 'Preview board').click()
  await button(host, 'Apply changes').click()
  const raster = player.locator('.tt-board image')
  const original = new URL(await raster.getAttribute('href'))
  assert.equal(original.hostname, '127.0.0.1')
  assert.equal((await fetch(original)).status, 200)
  await button(host, 'Scene tools').click()
  const fog = (checked) => host.getByRole('switch', { name: 'Fog of war', exact: true, checked })
  const requests = []
  player.on('request', (req) => {
    if (req.url().includes('/api/assets/')) requests.push(req.url())
  })
  await fog(false).click()
  await fog(true).waitFor()
  await player.locator('.tt-board [data-fog]').waitFor()
  assert.equal(await raster.getAttribute('href'), original.href)
  await fog(true).click()
  await fog(false).waitFor()
  await player.locator('.tt-board [data-fog]').waitFor({ state: 'detached' })
  assert.equal(await raster.getAttribute('href'), original.href)
  assert.deepEqual(requests, [])
  console.log('Existing map stays mounted without conversion or another download across fog toggles')
}

// Start in an empty table with one desktop GM and one ordinary player.
export async function testEditor(host, player) {
  const panel = host.locator('.st-panel')
  const field = (name) => panel.getByLabel(name, { exact: true })
  const sw = (name, checked) => panel.getByRole('switch', { name, checked, exact: true })
  async function toggle(name, on = true) {
    const control = sw(name, !on)
    await control.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await control.click()
    await sw(name, on).waitFor()
  }
  async function drag(from, to) {
    await host.mouse.move(from.x, from.y)
    await host.mouse.down()
    await host.mouse.move(to.x, to.y, { steps: 10 })
    await host.mouse.up()
  }
  assert.equal(await button(player, 'Scene tools').count(), 0)
  const buffer = await player.locator('.welcome img').screenshot()
  await player
    .locator('input[accept*="image/png"]')
    .setInputFiles({ name: 'Torchbearer.png', mimeType: 'image/png', buffer })
  await button(player, 'Save & place').click()
  await player.locator('.tt-board[data-tool=place]').waitFor()
  const portrait = player.locator('.tt-board [data-piece]')
  const board = await player.locator('.tt-paper').boundingBox()
  await player.mouse.click(board.x + board.width / 2, board.y + board.height / 2)
  await portrait.waitFor()
  await host.locator('.tt-board [data-piece]').click()
  await button(host, 'Token senses').click()
  await toggle('Token lights')
  await toggle('Assign light')
  await field('Darkvision range').fill('6')
  await field('Light range').fill('4')
  await button(host, 'Save token settings').click()
  await button(host, 'Turn light off').waitFor()
  await portrait.click()
  await button(player, 'Turn light off').click()
  await button(host, 'Turn light on').waitFor()
  await button(player, 'Turn light on').click()
  await button(host, 'Turn light off').waitFor()
  assert.equal(await button(player, 'Token senses').count(), 0)
  await button(host, 'Back to table').click()
  await button(host, 'Scene tools').click()
  assert.equal(await field('Darkvision range').inputValue(), '6')
  for (const name of [
    'Walls',
    'Object outlines',
    'Doors',
    'Windows',
    'Movement collision',
    'Token vision',
    'Fog of war',
    'Dynamic lighting',
    'Darkvision',
  ])
    await toggle(name)
  await toggle('Movement collision', false)
  for (const name of [
    'Walls',
    'Object outlines',
    'Doors',
    'Windows',
    'Token vision',
    'Fog of war',
    'Dynamic lighting',
    'Token lights',
    'Darkvision',
  ])
    assert.equal(await sw(name, true).count(), 1)
  await toggle('Movement collision')
  await player.locator('.tt-board [data-fog]').waitFor()
  await player.locator('.tt-board [data-lighting]').waitFor()
  await player.locator('.tt-board [data-glow]').waitFor()
  await player.waitForFunction(() => {
    const center = document.querySelector('.tt-board [data-piece]').transform.baseVal.getItem(0).matrix
    const sight = document.querySelector('.tt-board [data-sight]')
    if (!sight) return false
    return [0, 0.163, 1.3, 2.4, 3.8, 5.15].every((theta) => {
      const at = (r) => new DOMPoint(center.e + r * Math.cos(theta), center.f + r * Math.sin(theta))
      return sight.isPointInFill(at(639.5)) && !sight.isPointInFill(at(640.5))
    })
  })
  // This point is just outside the character's eight-cell radius. It becomes
  // visible only when the GM adds a lamp within sight later in this test.
  const distantPointCovered = () =>
    !document.querySelector('.tt-board [data-sight]')?.isPointInFill(new DOMPoint(504, 888))
  assert.equal(await player.evaluate(distantPointCovered), true)
  await field('Vision sharing').selectOption('individual')
  await host
    .locator('.st-panel select[aria-label="Vision sharing"] option[value="individual"]:checked')
    .waitFor({ state: 'attached' })

  const b = await host.locator('.tt-paper').boundingBox()
  const at = (x, y) => ({ x: b.x + x * b.width, y: b.y + y * b.height })
  await button(panel, 'Wall').click()
  await drag(at(0.28, 0.45), at(0.72, 0.45))
  await button(panel, 'Delete wall').waitFor()
  await button(panel, 'Door').click()
  await drag(at(0.47, 0.45), at(0.53, 0.45))
  await button(panel, 'Delete door').waitFor()
  // The wall is split around the new opening, one cell north of the token.
  assert.equal(await host.locator('.st-overlay [data-geometry]').count(), 3)
  await button(player, 'Open door').click()
  await sw('Open', true).waitFor()
  await button(player, 'Close door').click()
  await sw('Open', false).waitFor()
  await toggle('Locked')
  await button(player, 'Open door').waitFor({ state: 'detached' })
  await toggle('Secret')
  await player.locator('.tt-board [data-door]').waitFor({ state: 'detached' })
  await button(panel, 'Select').click()
  const handle = host.locator('.st-overlay [data-endpoint="a"]')
  const left = at(0.28, 0.45)
  await host.mouse.click(left.x + 28, left.y)
  await handle.waitFor()
  const original = await handle.locator('circle').first().getAttribute('cy')
  await drag(left, at(0.28, 0.32))
  await host
    .locator('.st-overlay [data-endpoint="a"] circle:not([cy="' + original + '"])')
    .first()
    .waitFor()
  await button(panel, 'Light').click()
  const lamp = at(0.4, 0.55)
  await host.mouse.click(lamp.x, lamp.y)
  await field('Light range').fill('7')
  await toggle('Shadows', false)
  await button(panel, 'Save light').click()
  await player.waitForFunction(
    () =>
      document.querySelector('.tt-board [data-lit-sight]')?.isPointInFill(new DOMPoint(504, 888)) &&
      document.querySelector('.tt-board [data-los]')?.isPointInFill(new DOMPoint(504, 888)),
  )
  await button(panel, 'Dusk').click()
  await panel.locator('[aria-pressed="true"]').filter({ hasText: 'Dusk' }).waitFor()
  await player.screenshot({ path: 'test-results/player-light.png' })
  await button(panel, 'Select').click()
  await host.mouse.click(lamp.x, lamp.y)
  assert.equal(await field('Light range').inputValue(), '7')
  assert.equal(await sw('Shadows', false).count(), 1)
  await button(panel, 'Reveal').click()
  await drag(at(0.08, 0.12), at(0.2, 0.12))
  await host.locator('[data-fog-brush="reveal"]').waitFor()
  await button(panel, 'Conceal').click()
  await drag(at(0.12, 0.75), at(0.3, 0.75))
  await host.locator('[data-fog-brush="conceal"]').waitFor()
  await host.screenshot({ path: 'test-results/scene-tools.png' })
  await button(panel, 'Reset exploration').click()
  await button(panel, 'Reset fog').click()
  await host.locator('[data-fog-brush]').first().waitFor({ state: 'detached' })
  // The left wall is diagonal. After deleting exploration
  // memory, the near and far sides must differ even one board pixel apart.
  const cut = await host.locator('.st-overlay [data-geometry] path').evaluateAll((paths) => {
    const diagonal = paths.find((p) => {
      const start = p.getPointAtLength(0),
        end = p.getPointAtLength(p.getTotalLength())
      return Math.abs(start.y - end.y) > 100
    })
    const m = diagonal.getPointAtLength(diagonal.getTotalLength() / 2)
    return { x: m.x, y: m.y }
  })
  await player.waitForFunction(({ x, y }) => {
    const sight = document.querySelector('.tt-board [data-sight]')
    return sight?.isPointInFill(new DOMPoint(x, y + 1)) && !sight.isPointInFill(new DOMPoint(x, y - 1))
  }, cut)
  await player.screenshot({ path: 'test-results/player-wall.png' })
  assert.match(await player.locator('.tt-board [data-sight]').getAttribute('d'), /A640 640/)
  await field('Preview as').selectOption({ label: 'Morgan' })
  await host.locator('.tt-board [data-fog]').waitFor()
  assert.equal(await host.locator('.st-overlay').count(), 0)
  await button(panel, 'Exit preview').click()
  await host.locator('.tt-board [data-fog]').waitFor({ state: 'detached' })
  console.log(
    'GM scene controls, token senses, carried light, portal editing, player door access, fog tools and preview passed',
  )
}
