import assert from 'node:assert/strict'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const pieces = (page) => page.locator('.tt-board [data-piece]')
const positions = (page) =>
  pieces(page).evaluateAll((nodes) =>
    nodes.map((el) => {
      const { e: x, f: y } = el.transform.baseVal.getItem(0).matrix
      return { x, y }
    }),
  )
async function center(locator) {
  const b = await locator.boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function drag(page, peer, idx, indices) {
  const old = await positions(page)
  const [x, y] = await center(pieces(page).nth(idx))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 24, y + 18, { steps: 6 })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  const moved = await positions(page)
  const deltaX = moved[idx].x - old[idx].x
  const deltaY = moved[idx].y - old[idx].y
  assert.ok(deltaX > 0 && deltaY > 0)
  for (let i = 0; i < old.length; i++) {
    assert.ok(Math.abs(moved[i].x - old[i].x - (indices.includes(i) ? deltaX : 0)) < 0.01)
    assert.ok(Math.abs(moved[i].y - old[i].y - (indices.includes(i) ? deltaY : 0)) < 0.01)
  }
  assert.deepEqual(await positions(peer), old)
  await page.mouse.up()
  await peer.waitForFunction((expected) => {
    const all = [...document.querySelectorAll('.tt-board [data-piece]')]
    return (
      all.length === expected.length &&
      all.every((node, i) => {
        const { e: x, f: y } = node.transform.baseVal.getItem(0).matrix
        return Math.abs(x - expected[i].x) < 0.01 && Math.abs(y - expected[i].y) < 0.01
      })
    )
  }, moved)
}

// Fresh room, desktop GM and a touch-enabled mobile player.
export async function testGroupMovement(host, phone) {
  const buffer = await host.locator('.welcome img').screenshot()
  async function place(page, x, y, count) {
    await page
      .locator('input[accept*="image/png"]')
      .setInputFiles({ name: 'Map marker.png', mimeType: 'image/png', buffer })
    if (page === host) await button(page, 'Place as artwork').click()
    await button(page, 'Save & place').click()
    await page.locator('.tt-board[data-tool=place]').waitFor()
    const b = await page.locator('.tt-paper').boundingBox()
    await page.mouse.click(b.x + b.width * x, b.y + b.height * y)
    await pieces(host)
      .nth(count - 1)
      .waitFor()
    await pieces(phone)
      .nth(count - 1)
      .waitFor()
  }
  await place(phone, 0.3, 0.4, 1)
  await place(phone, 0.55, 0.5, 2)
  await button(phone, 'Select multiple').tap()
  await pieces(phone).first().tap()
  await pieces(phone).last().tap()
  await phone.getByText('2 selected', { exact: true }).waitFor()
  await phone.screenshot({ path: 'test-results/group-touch.png' })
  await drag(phone, host, 1, [0, 1])
  await button(phone, 'Clear selection').tap()
  await place(host, 0.74, 0.24, 3)
  // The artwork layer comes before the two token sprites in the SVG.
  await pieces(host).nth(1).click()
  await pieces(host)
    .nth(0)
    .click({ modifiers: ['Shift'] })
  await host.getByText('2 selected', { exact: true }).waitFor()
  assert.equal(await host.locator('.tt-board [data-handle]').count(), 0)
  await pieces(host)
    .nth(2)
    .click({ modifiers: ['Control'] })
  await host.getByText('3 selected', { exact: true }).waitFor()
  await pieces(host)
    .nth(2)
    .click({ modifiers: ['Meta'] })
  await host.getByText('2 selected', { exact: true }).waitFor()
  await drag(host, phone, 0, [0, 1])
  await host.keyboard.press('Escape')
  await host.locator('.tt-selection').waitFor({ state: 'detached' })
  await button(phone, 'Select multiple').tap()
  await pieces(phone).nth(1).tap()
  await pieces(phone).nth(0).tap()
  await phone.getByText('Select only pieces you control.', { exact: true }).waitFor()
  assert.equal(await phone.locator('.tt-board [data-selected]').count(), 1)
  await phone.touchscreen.tap(...(await center(phone.locator('.tt-paper'))))
  await phone.locator('.tt-selection').waitFor({ state: 'detached' })
  console.log('MOVE-01 and MOVE-02 touch selection, modifiers, group previews and atomic mixed drops passed')
}
