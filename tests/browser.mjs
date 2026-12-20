import { chromium } from 'playwright'
import { unstable_dev } from 'wrangler'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { playtest } from './multiplayer.mjs'
import { testLaunch } from './launch.mjs'
import { testDiscordCall } from './discord-call.mjs'
import { testSceneMenu } from './scene-menu.mjs'
import { testEditing } from './editing.mjs'
import { testSecureMap } from './secure-map.mjs'
import { testUvtt } from './uvtt-browser.mjs'
import { testGroupMovement } from './group-browser.mjs'
import { testPolicies } from './policies-browser.mjs'
import { collectCoverage, finishCoverage, reloadPage, saveMaps } from './coverage.mjs'
import { testEditor, testProtectExistingMap, testWallSnap } from './editor-browser.mjs'

await testDiscordCall()
const worker = await unstable_dev('src/server/index.ts', {
  config: 'wrangler.jsonc',
  local: true,
  ip: '127.0.0.1',
  port: 0,
  inspectorPort: 0,
  vars: { LOCAL_DEV: 'true' },
  persist: false,
  logLevel: 'error',
  experimental: { disableExperimentalWarning: true, watch: false, disableDevRegistry: true },
})
const origin = 'http://127.0.0.1:' + worker.port
const pages = [],
  errors = []
let browser
async function open(seat, mobile = false, room = 1) {
  const page = await browser.newPage({
    locale: 'en-US',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 825 },
    hasTouch: mobile,
  })
  pages.push(page)
  await collectCoverage(page)
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => {
    errors.push(e)
    console.error(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  await page.goto(origin + '/?room=' + room + '&seat=' + seat + (mobile ? '&mobile=1' : ''))
  await page.locator('.tt-board').waitFor()
  await page.evaluate(() => document.fonts.ready)
  return page
}
const btn = (page, name) => page.getByRole('button', { name, exact: true })
async function snap(page, name) {
  await page.screenshot({ path: 'test-results/' + name + '.png' })
}
try {
  await mkdir('test-results', { recursive: true })
  const config = await (await fetch(origin + '/api/config')).json()
  assert.equal(config.local, true)
  browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
  const host = await open(1)
  await testLaunch(browser, host, origin)
  await snap(host, 'desktop')
  await btn(host, 'Claim GM role').click()
  await btn(host, 'New scene').or(btn(host, 'Scenes')).first().waitFor()
  await snap(host, 'gm')
  const player = await open(2)
  const phone = await open(3, true)
  await snap(phone, 'mobile')
  const image = await player.locator('.welcome img').screenshot()
  async function pick(page, name = 'summit', buffer = image) {
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: name + '.png', mimeType: 'image/png', buffer })
    await page.locator('dialog').waitFor()
  }
  const dialogButton = (p, name) => btn(p.locator('dialog'), name)
  const clickBoard = async (p, x = 0.5, y = 0.5) => {
    const b = await p.locator('.tt-paper').boundingBox()
    await p.mouse.click(b.x + b.width * x, b.y + b.height * y)
  }
  const piece = (p) => p.locator('.tt-board [data-piece]').first()
  await pick(player, 'invalid', Buffer.from('x'))
  await player.getByRole('alert').waitFor()
  await dialogButton(player, 'Cancel').click()
  await pick(player)
  await dialogButton(player, 'Save & place').waitFor()
  await player.locator('canvas.portrait').waitFor()
  await snap(player, 'crop')
  await dialogButton(player, 'Save & place').click()
  await player.locator('.tt-board[data-tool=place]').waitFor()
  await clickBoard(player)
  await piece(host).waitFor()
  await piece(phone).waitFor()
  const original = await piece(host).getAttribute('transform')
  const pieceId = await piece(host).getAttribute('data-piece')
  await player.mouse.move(530, 455)
  await player.mouse.down()
  await player.mouse.move(622, 400, { steps: 8 })
  await player.mouse.up()
  await host.waitForFunction(
    (t) => document.querySelector('[data-piece]')?.getAttribute('transform') !== t,
    original,
  )
  await btn(player, 'Duplicate piece').click()
  await host.locator('[data-piece]').nth(1).waitFor()
  await btn(player, 'Delete piece').click()
  await host.locator('[data-piece]').nth(1).waitFor({ state: 'detached' })
  await btn(host, 'Board settings').first().click()
  await host.locator('dialog select').selectOption('hex-flat')
  await snap(host, 'settings')
  await btn(host, 'Apply changes').click()
  await player.getByText('Hex · 80 px').waitFor()
  await piece(host).click()
  await host.getByLabel('Token size').selectOption('2')
  await host.waitForFunction(() => document.querySelector('[aria-label="Token size"]')?.value === '2')
  await btn(host, 'Draw (D)').click()
  await host.mouse.move(230, 320)
  await host.mouse.down()
  await host.mouse.move(450, 380, { steps: 10 })
  await host.mouse.up()
  await player.locator('[data-stroke]').first().waitFor()
  await snap(host, 'play')
  await btn(host, 'Undo last stroke').click()
  await player.locator('[data-stroke]').first().waitFor({ state: 'detached' })
  await btn(phone, 'Ping (P)').tap()
  await phone.touchscreen.tap(155, 420)
  await player.locator('.tt-ping').first().waitFor()
  console.log('Upload, movement, duplication, deletion, grid, GM resize, drawing, touch ping passed')

  const forged = await phone.evaluate(
    (pieceId) =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(location.origin.replace('http', 'ws') + '/api/ws?room=1&seat=3&mobile=1')
        socket.onmessage = ({ data }) => {
          const m = JSON.parse(data)
          if (m.type === 'snapshot')
            socket.send(
              JSON.stringify({
                type: 'command',
                id: 'denied',
                sceneId: m.data.scene.id,
                revision: m.data.revision,
                command: { type: 'deletePiece', pieceId },
              }),
            )
          if (m.type === 'error' || m.type === 'ack') {
            socket.close()
            resolve(m.type)
          }
        }
        socket.onerror = () => reject(new Error('WebSocket connection failed'))
      }),
    pieceId,
  )
  assert.equal(forged, 'error')
  await pick(phone, 'Mobile portrait')
  await dialogButton(phone, 'Save & place').tap()
  await phone.locator('.tt-board[data-tool=place]').waitFor()
  await phone.touchscreen.tap(105, 480)
  await player.locator('[data-piece]').nth(1).waitFor()
  const ownPortrait = phone.locator('.tt-board [data-piece]').nth(1)
  await ownPortrait.tap()
  await phone.locator('[data-handle="rotate"]').waitFor()
  assert.equal(await phone.locator('[data-handle="radius"]').count(), 0)
  const angle = phone.getByLabel('Rotation', { exact: true })
  await angle.fill('30')
  await angle.press('Enter')
  await host.locator('.tt-board [data-piece][transform$="rotate(30)"]').waitFor()
  await snap(phone, 'mobile-rotation')
  await btn(phone, 'Deselect').tap()
  for (const [label, expected, x] of [
    ['Red', '#dc3545', 0.15],
    ['Ally', '#16a34a', 0.35],
    ['Neutral', '#f58221', 0.55],
    ['Place as artwork', null, 0.75],
  ]) {
    await pick(host, label)
    await dialogButton(host, label).click()
    await dialogButton(host, 'Save & place').click()
    await host.locator('.tt-board[data-tool=place]').waitFor()
    await clickBoard(host, x, 0.25)
    if (expected) await player.locator('[data-piece] circle[stroke="' + expected + '"]').waitFor()
    else await player.locator('[data-piece]').nth(5).waitFor()
  }
  await btn(host, 'Library').click()
  await btn(host, 'Remove Neutral').click()
  await host.getByText('Affected scenes include Scene 1.').waitFor()
  await btn(host, 'Remove everywhere').click()
  await player.locator('[data-piece] circle[stroke="#f58221"]').waitFor({ state: 'detached' })
  console.log('Mobile upload, GM color choices, artwork and library removal passed')
  await testEditing(host, player)
  await btn(host, 'Scenes').click()
  await btn(host, 'New scene').click()
  await host.getByLabel('Scene name').fill('Hidden peak')
  await btn(host, 'Create scene').click()
  await host.locator('.sceneName').getByText('Hidden peak').waitFor()
  await testSceneMenu(host, player)
  assert.equal(await player.getByText('Hidden peak').count(), 0)
  await btn(host, 'Set background').first().click()
  await pick(host, 'map')
  await btn(host, 'Preview board').click()
  await btn(host, 'Apply changes').click()
  await host.locator('dialog').waitFor({ state: 'detached' })
  const img = host.locator('.tt-board image').first()
  await img.waitFor()
  const file = new URL(await img.getAttribute('href'))
  file.searchParams.set('seat', '2')
  assert.equal((await fetch(file)).status, 404)
  await btn(host, 'Show to players').first().click()
  await dialogButton(host, 'Show to players').click()
  await player.locator('.sceneName').getByText('Hidden peak').waitFor()
  assert.equal((await fetch(file)).status, 200)
  file.searchParams.set('seat', '3')
  assert.equal((await fetch(file)).status, 403)
  file.searchParams.set('seat', '2')
  file.searchParams.set('room', '2')
  assert.equal((await fetch(file)).status, 403)
  await reloadPage(player)
  await player.locator('.sceneName').getByText('Hidden peak').waitFor()
  await btn(player, 'Library').click()
  await player.locator('.entry').filter({ hasText: 'summit' }).click()
  await clickBoard(player)
  await piece(host).waitFor()
  await btn(host, 'Table').click()
  await btn(host, 'Appoint Morgan as GM').click()
  await dialogButton(host, 'Appoint GM').click()
  await btn(player, 'Scenes').waitFor()
  await btn(player, 'My profile').click()
  await btn(player, 'Step down as GM').click()
  await dialogButton(player, 'Step down').click()
  await btn(player, 'Scenes').waitFor({ state: 'detached' })
  await btn(host, 'My profile').click()
  await btn(host, 'Server owner recovery').click()
  await btn(host, 'Verify owner & reset').click()
  await btn(player, 'Table').click()
  await btn(player, 'Claim GM role').waitFor()
  assert.equal(await piece(player).count(), 1)
  console.log(
    'Server authorization, hidden scenes, channel isolation, reconnect, reuse and GM recovery passed',
  )
  await testSecureMap(host)
  for (const [room, test] of [
    [55, testUvtt],
    [56, testEditor],
    [57, testProtectExistingMap],
    [58, testWallSnap],
    [59, testGroupMovement],
  ]) {
    const gm = await open(1, false, room)
    await btn(gm, 'Claim GM role').click()
    await btn(gm, 'Scenes').waitFor()
    const participant = await open(2, test === testGroupMovement, room)
    await test(gm, participant)
  }
  await testPolicies(browser, origin)
  console.log(await playtest(host))
  assert.deepEqual(errors, [])
  for (const page of pages) await finishCoverage(page)
  await saveMaps()
  console.log('Browser checks passed')
} catch (error) {
  for (const [i, page] of pages.entries()) {
    console.error((await page.locator('body').innerText()).slice(0, 600))
    await snap(page, 'error-' + i)
  }
  throw error
} finally {
  await browser?.close()
  await worker.stop()
}
