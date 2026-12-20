import assert from 'node:assert/strict'
import { reloadPage } from './coverage.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByLabel(name, { exact: true })

async function enter(page, label, value) {
  const input = field(page, label)
  await input.fill(String(value))
  await input.press('Enter')
}

async function center(locator) {
  const { x, y, width, height } = await locator.boundingBox()
  return { x: x + width / 2, y: y + height / 2 }
}

async function waitForAngle(page, id, degrees, tolerance = 0.01) {
  await page.waitForFunction(
    ({ id, degrees, tolerance }) => {
      const piece = document.querySelector(`.tt-board [data-piece="${id}"]`)
      const angle = piece?.getAttribute('transform')?.match(/rotate\(([-.\d]+)/)
      return angle && Math.abs(Number(angle[1]) - degrees) < tolerance
    },
    { id, degrees, tolerance },
  )
}

async function checkFullscreen(page) {
  // Start zoomed in so fitting on exit cannot masquerade as restoring the old view.
  await button(page, 'Zoom in').click()
  const normal = await page.locator('.tt-paper').boundingBox()
  for (const escape of [true, false]) {
    await button(page, 'Full screen').click()
    const exit = button(page, 'Exit full screen')
    await exit.waitFor()
    await page.waitForFunction(() => {
      const rect = document.querySelector('.app.fullscreen .tt-board')?.getBoundingClientRect()
      const map = document.querySelector('.tt-paper')?.getBoundingClientRect()
      return (
        rect &&
        map &&
        rect.width >= innerWidth - 2 &&
        rect.height >= innerHeight - 2 &&
        Math.abs(map.left + map.right - innerWidth) < 1 &&
        Math.abs(map.top + map.bottom - innerHeight) < 1 &&
        Math.min(Math.abs(map.width - innerWidth), Math.abs(map.height - innerHeight)) < 1
      )
    })
    assert.equal(await page.getByRole('button').count(), 1)
    assert.equal(
      await page
        .locator('.top:visible, .strip:visible, aside:visible, .foot:visible, .float:visible')
        .count(),
      0,
    )
    assert.equal(await page.locator('.tt-board [data-handle]:visible').count(), 0)
    if (escape) await page.screenshot({ path: 'test-results/fullscreen.png' })
    if (escape) await page.keyboard.press('Escape')
    else await exit.click()
    await button(page, 'Full screen').waitFor()
    await page.locator('aside').waitFor()
    assert.equal(await exit.count(), 0)
    assert.deepEqual(await page.locator('.tt-paper').boundingBox(), normal)
  }
  await page.getByTitle('Fit board').click()
}

// The browser suite has placed one artwork and Morgan's token before this step.
export async function testEditing(host, player) {
  const art = host.locator('.tt-board [data-piece]:has(image:not([clip-path]))')
  const image = art.locator('image')
  const artId = await art.getAttribute('data-piece')
  const sharedArt = player.locator(`.tt-board [data-piece="${artId}"]`)
  await art.click()
  // Commit both fields before the browser can receive the first response.
  await host.locator('.pieceField input[aria-label^="Artwork"]').evaluateAll((fields) => {
    for (const field of fields) {
      field.focus()
      field.value = '100'
      field.blur()
    }
  })
  await art.locator('image[width="100"][height="100"]').waitFor()
  await sharedArt.locator('image[width="100"][height="100"]').waitFor()
  await enter(host, 'Artwork width', 200)
  await art.locator('image[width="200"][height="100"]').waitFor()
  await sharedArt.locator('image[width="200"][height="100"]').waitFor()
  assert.equal(await image.getAttribute('preserveAspectRatio'), 'none')

  // Dragging the right edge keeps the left edge fixed at the current zoom.
  const before = await image.boundingBox()
  const edge = await center(host.locator('[data-handle="e"]'))
  assert.equal(
    await host.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-handle]')?.getAttribute('data-handle'),
      edge,
    ),
    'e',
  )
  await host.mouse.move(edge.x, edge.y)
  await host.mouse.down()
  await host.mouse.move(edge.x + 42, edge.y, { steps: 8 })
  await host.mouse.up()
  await art.locator('image:not([width="200"])').waitFor()
  await sharedArt.locator('image:not([width="200"])').waitFor()
  const after = await image.boundingBox()
  assert.ok(Math.abs(after.x - before.x) < 1)
  assert.ok(Math.abs(after.width - before.width - 42) < 1)
  assert.ok(Math.abs(Number(await image.getAttribute('height')) - 100) < 0.01)

  // Rotate a quarter turn around the image center, independent of board scale.
  const handle = await center(host.locator('[data-handle="rotate"]'))
  const pivot = await center(image)
  await host.mouse.move(handle.x, handle.y)
  await host.mouse.down()
  await host.mouse.move(pivot.x - (handle.y - pivot.y), pivot.y + (handle.x - pivot.x), { steps: 10 })
  await host.mouse.up()
  await waitForAngle(player, artId, 90, 3)
  await waitForAngle(host, artId, 90, 3)
  await host.screenshot({ path: 'test-results/artwork.png' })

  await sharedArt.click()
  await player.locator('.float.selected').waitFor()
  assert.equal(await field(player, 'Rotation').count(), 0)
  assert.equal(await field(player, 'Artwork width').count(), 0)
  assert.equal(await player.locator('[data-handle]').count(), 0)
  const token = player.locator('.tt-board [data-piece]:has(image[clip-path])').first()
  const tokenId = await token.getAttribute('data-piece')
  await token.click()
  assert.equal(await field(player, 'Token size').count(), 0)
  await enter(player, 'Rotation', 45)
  await waitForAngle(host, tokenId, 45)
  await reloadPage(player)
  await waitForAngle(player, tokenId, 45)
  await waitForAngle(player, artId, 90, 3)
  await checkFullscreen(host)
  console.log(
    'Independent artwork dimensions, edge dragging, rotation permissions, reload and fullscreen passed',
  )
}
