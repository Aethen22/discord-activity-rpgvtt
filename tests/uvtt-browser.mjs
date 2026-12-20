import assert from 'node:assert/strict'
import { reloadPage } from './coverage.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function sampleMap(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 768
    canvas.height = 576
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#bca97e'
    ctx.fillRect(0, 0, 384, 576)
    ctx.fillStyle = '#4473a0'
    ctx.fillRect(384, 0, 384, 576)
    const p = (x, y) => ({ x, y })
    return JSON.stringify({
      format: 0.3,
      resolution: { map_size: p(8, 6), map_origin: p(0, 0), pixels_per_grid: 96 },
      image: canvas.toDataURL().split(',')[1],
      line_of_sight: [[p(4, 0), p(4, 6)]],
      objects_line_of_sight: [[p(5, 1), p(6, 1), p(6, 2)]],
      portals: [
        { bounds: [p(4, 2), p(4, 3)], closed: true },
        { bounds: [p(4, 4), p(4, 5)], closed: false },
      ],
      environment: { ambient_light: 'ff2e2925', baked_lighting: true },
      lights: [{ position: p(2, 2), range: 4, intensity: 1, color: 'ffffbb55', shadows: true }],
    })
  })
}

// Read the actual reveal/cover paths, including after a reconnect.
async function pixels(page, left, right) {
  await page.waitForFunction(
    ([left, right]) => {
      if (!document.querySelector('.tt-board [data-background]')) return false
      const visible = (x) => {
        const at = new DOMPoint(x, 288)
        const has = (name) => document.querySelector('.tt-board [data-' + name + ']')?.isPointInFill(at)
        return !has('fog') || (has('revealed') && !has('concealed')) ? 255 : 0
      }
      return visible(192) === left && visible(576) === right
    },
    [left, right],
  )
}

// The harness provides a fresh channel with one appointed desktop GM and one player.
export async function testUvtt(host, player) {
  const downloads = []
  player.on('response', (response) => {
    if (response.url().includes('/api/assets/') && response.ok()) downloads.push(response)
  })
  await button(host, 'Scenes').click()
  await button(host, 'Import UVTT').click()
  const dialog = host.getByRole('dialog', { name: 'Import Universal VTT' })
  const open = (body) =>
    dialog.getByLabel('Universal VTT file').setInputFiles({
      name: 'Copper Vault.dd2vtt',
      mimeType: 'application/json',
      buffer: Buffer.from(body),
    })
  await open('{')
  await dialog.getByRole('alert').waitFor()
  assert.equal(await button(dialog, 'Import scene').count(), 0)
  const body = await sampleMap(host)
  await button(dialog, 'Paste JSON').click()
  await dialog.getByLabel('Complete UVTT file contents').fill(body)
  await button(dialog, 'Read JSON').click()
  await dialog.getByText('Windows 1', { exact: true }).waitFor()
  await button(dialog, 'Choose another map').click()
  const dataTransfer = await host.evaluateHandle((text) => {
    const data = new DataTransfer()
    data.items.add(new File([text], 'Dropped.df2vtt', { type: 'application/json' }))
    return data
  }, body)
  await dialog.locator('form').dispatchEvent('drop', { dataTransfer })
  await dataTransfer.dispose()
  await dialog.getByText('Objects 2', { exact: true }).waitFor()
  assert.equal(await dialog.getByLabel('Scene name').inputValue(), 'Dropped')
  await button(dialog, 'Choose another map').click()
  await open(body)
  await dialog.getByText('Objects 2', { exact: true }).waitFor()
  await dialog.getByText('Windows 1', { exact: true }).waitFor()
  await dialog.getByText('Lights 1', { exact: true }).waitFor()
  assert.equal(await dialog.getByLabel('Scene name').inputValue(), 'Copper Vault')
  await dialog.getByLabel(/Openings marked/).selectOption('open')
  await dialog.getByText('Doors 2', { exact: true }).waitFor()
  await dialog.getByLabel(/Openings marked/).selectOption('window')
  await dialog.getByLabel('Object outlines').selectOption('ignore')
  await dialog.getByText('Objects 0', { exact: true }).waitFor()
  await dialog.getByText('Walls 3', { exact: true }).waitFor()
  await dialog.getByLabel('Lighting is baked into the image').uncheck()
  await button(dialog, 'Import scene').click()
  await host.locator('.sceneName').getByText('Copper Vault').waitFor()
  await host.getByText('Square · 96 px').waitFor()
  await pixels(host, 255, 255)
  assert.equal(await player.getByText('Copper Vault').count(), 0)
  assert.equal(await player.locator('.tt-board [data-background], .tt-board canvas').count(), 0)
  assert.equal(downloads.length, 0)
  assert.equal(await host.locator('.tt-board [data-door]').count(), 2)
  for (const name of [
    'Walls',
    'Object outlines',
    'Doors',
    'Windows',
    'Dynamic lighting',
    'Token vision',
    'Fog of war',
    'Movement collision',
    'Darkvision',
    'Token lights',
  ]) {
    assert.equal(await host.getByRole('switch', { name, exact: true }).getAttribute('aria-checked'), 'true')
  }
  await host.getByLabel('Preview as').selectOption('visitor')
  await host.locator('.tt-board [data-fog]').waitFor()
  await button(host, 'Exit preview').click()
  await host.locator('.tt-board [data-fog]').waitFor({ state: 'detached' })
  await button(host, 'Show to players').first().click()
  await button(host.locator('dialog'), 'Show to players').click()
  await player.locator('.sceneName').getByText('Copper Vault').waitFor()
  await player.locator('.tt-board [data-fog]').waitFor()
  await pixels(player, 0, 0)
  assert.equal(await player.locator('.tt-board [data-door]').count(), 0)
  assert.equal(await button(player, 'Scene tools').count(), 0)

  const brush = async (name) => {
    await button(host, name).click()
    await host.locator('.st-overlay[data-mode="' + name.toLowerCase() + '"]').waitFor()
    const box = await host.locator('.tt-paper').boundingBox()
    await host.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.5)
  }
  await player.waitForLoadState('networkidle')
  assert.equal(downloads.length, 1)
  assert.match(downloads[0].headers()['content-type'], /^image\//)
  await brush('Reveal')
  await pixels(player, 255, 0)
  assert.equal(downloads.length, 1)
  await player.route('**/api/assets/**', (route) => route.abort(), { times: 1 })
  const samples = []
  player.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      const message = JSON.parse(payload.toString())
      if (message.event?.type === 'drag') samples.push(message.event.position)
    }),
  )
  await reloadPage(player)
  await button(player, 'Retry map').click()
  await pixels(player, 255, 0)
  await brush('Conceal')
  await pixels(player, 0, 0)
  await pixels(host, 255, 255)
  await player.waitForLoadState('networkidle')
  assert.equal(downloads.length, 2)
  // Place a player portrait, then move it without fetching any more map
  // bytes. The local view must update before the drop reaches the server.
  await brush('Reveal')
  await pixels(player, 255, 0)
  const portrait = await player.screenshot({ clip: { x: 120, y: 220, width: 96, height: 96 } })
  await player
    .locator('input[accept*="image/png"]')
    .setInputFiles({ name: 'Scout.png', mimeType: 'image/png', buffer: portrait })
  await button(player, 'Save & place').click()
  await player.locator('.tt-board[data-tool=place]').waitFor()
  const bounds = await player.locator('.tt-paper').boundingBox()
  const point = (x, y) => [bounds.x + (bounds.width * x) / 768, bounds.y + (bounds.height * y) / 576]
  await player.mouse.click(...point(144, 240))
  const token = player.locator('.tt-board [data-piece]').first()
  await token.waitFor()
  await player.waitForLoadState('networkidle')
  const sight = player.locator('.tt-board [data-sight]')
  const old = await sight.getAttribute('d')
  const requests = []
  player.on('request', (req) => requests.push(req.url()))
  await player.mouse.move(...point(144, 240))
  await player.mouse.down()
  await player.mouse.move(...point(240, 336), { steps: 6 })
  const arrived = '.tt-board [data-piece][transform^="translate(240,336)"]'
  await player.locator(arrived).waitFor()
  await player.waitForFunction(
    (before) => document.querySelector('.tt-board [data-sight]')?.getAttribute('d') !== before,
    old,
  )
  const preview = await sight.getAttribute('d')
  assert.ok(preview)
  // An illegal move across the closed wall must not preview the next room.
  await player.mouse.move(...point(624, 336))
  await player.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await sight.getAttribute('d'), preview)
  // Several pointer samples within the same snapped cell should produce
  // at most one update at that position, even across the throttle interval.
  await player.mouse.move(...point(240, 336))
  await player.mouse.move(...point(254, 342), { steps: 14 })
  assert.ok(samples.length > 0)
  assert.ok(samples.every((p) => p.x < 384))
  assert.ok(samples.filter((p) => p.x === 240 && p.y === 336).length <= 1)
  await sight.evaluate((el) => {
    const original = el.getAttribute('d')
    new MutationObserver(() => {
      if (el.getAttribute('d') !== original) el.dataset.flicker = 'true'
    }).observe(el, { attributes: true, attributeFilter: ['d'] })
  })
  await player.mouse.up()
  await host.locator(arrived).waitFor()
  await player.locator('.tt-board [data-handle="rotate"]').waitFor()
  await player.waitForFunction(
    (expected) => document.querySelector('.tt-board [data-sight]')?.getAttribute('d') === expected,
    preview,
  )
  assert.equal(await sight.getAttribute('data-flicker'), null)
  assert.deepEqual(requests, [])
  assert.equal(downloads.filter((r) => r.url() === downloads[0].url()).length, 2)
  console.log(
    'UVTT, single raster preload, fog edits, reload recovery and local drag sight with zero HTTP requests passed',
  )
}
