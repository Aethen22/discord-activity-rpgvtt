import assert from 'node:assert/strict'
import { collectCoverage, finishCoverage } from './coverage.mjs'

// Use the real bundled Discord SDK in a cross-origin frame. Intercept every
// request in this browser context so the test never calls Discord or production.
export async function testLaunch(browser, host, origin) {
  const page = await browser.newPage({ locale: 'fr-CA' })
  const id = '123456789012345678'
  const app = 'https://' + id + '.discordsays.com'
  const calls = []
  const errors = []
  const sockets = []
  let documents = 0
  page.on('pageerror', (e) => errors.push(e))
  page.setDefaultTimeout(7500)
  try {
    // Verify that a view request without a scene ID returns the current board
    // through the normal permission checks, using a separate local test room.
    const board = await host.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(location.origin.replace('http', 'ws') + '/api/ws?room=45&seat=3')
          const timer = setTimeout(() => {
            ws.close()
            reject(new Error('Missing local snapshot'))
          }, 5000)
          let skipped = false
          ws.onmessage = ({ data }) => {
            if (!skipped) {
              skipped = true
              ws.send(JSON.stringify({ type: 'view' }))
              return
            }
            clearTimeout(timer)
            ws.close()
            resolve(data)
          }
        }),
    )
    assert.equal(JSON.parse(board).type, 'snapshot')

    await page.clock.install()
    await page.addInitScript((clientId) => {
      if (window !== window.top) return
      window.handshakes = 0
      window.authorizations = 0
      window.localeRequests = 0
      window.addEventListener('message', ({ data, source, origin }) => {
        if (!Array.isArray(data)) return
        const [opcode, frame] = data
        const respond = (payload) => source.postMessage([1, payload], origin)
        if (opcode === 0 && frame.client_id === clientId) {
          window.handshakes++
          window.ready = () =>
            respond({
              cmd: 'DISPATCH',
              evt: 'READY',
              nonce: null,
              data: { v: 1, config: { api_endpoint: '', environment: 'test' } },
            })
        } else if (frame.cmd === 'AUTHORIZE') {
          window.authorizations++
          window.approve = () => {
            delete window.approve
            respond({ cmd: 'AUTHORIZE', evt: null, nonce: frame.nonce, data: { code: 'test-code' } })
          }
        } else if (frame.cmd === 'USER_SETTINGS_GET_LOCALE') {
          window.localeRequests++
          // Keep the command pending through retries. The table must load
          // without waiting, then repaint when Discord eventually replies.
          window.answerLocale = (locale) =>
            respond({
              cmd: frame.cmd,
              nonce: frame.nonce,
              evt: locale === null ? 'ERROR' : null,
              data: locale === null ? { code: 4000, message: 'Locale unavailable' } : { locale },
            })
        } else if (frame.cmd === 'AUTHENTICATE' && frame.args.access_token === 'test-token') {
          respond({
            cmd: 'AUTHENTICATE',
            evt: null,
            nonce: frame.nonce,
            data: {
              access_token: 'test-token',
              // Future Discord scopes must still use the SDK's unknown-value fallback.
              scopes: ['identify', 'future.scope'],
              expires: new Date(Date.now() + 60000).toISOString(),
              user: { username: 'test', discriminator: '0', id: '3', public_flags: 0 },
              application: { id: clientId, name: 'Test', description: '' },
            },
          })
        }
      })
    }, id)
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === 'https://discord.com')
        return route.fulfill({
          contentType: 'text/html',
          body:
            '<iframe width="1024" height="700" src="' +
            app +
            '/?instance_id=i-test&frame_id=f&platform=desktop"></iframe>',
        })
      if (url.origin !== app) return route.abort()
      if (url.pathname === '/') documents++
      if (url.pathname.startsWith('/assets/index-') && url.pathname.endsWith('.js'))
        await collectCoverage(page, route.request().frame())
      if (url.pathname.startsWith('/.proxy/api/')) {
        const path = url.pathname.split('/').pop()
        calls.push(path)
        if (path === 'config') return route.abort()
        const body = route.request().postDataJSON()
        if (path === 'token' && body.code === 'test-code')
          return route.fulfill({ json: { token: 'test-token' } })
        if (path === 'session' && body.token === 'test-token' && body.instanceId === 'i-test') {
          if (calls.length === 2)
            return route.fulfill({ status: 503, json: { error: 'Test service unavailable.' } })
          return route.fulfill({ json: { ok: true, support: 'help@example.org' } })
        }
        return route.abort()
      }
      const response = await page.request.get(origin + url.pathname)
      return route.fulfill({ response })
    })
    await page.routeWebSocket('**/*', (ws) => {
      assert.equal(ws.url(), app.replace('https:', 'wss:') + '/.proxy/api/ws')
      sockets.push(ws)
      if (sockets.length > 1) {
        ws.send(board)
        return
      }
      // Simulate a lost first snapshot. Only the client's recovery request gets a response.
      ws.onMessage((raw) => {
        calls.push(JSON.parse(raw).type)
        ws.send(board)
      })
    })
    await page.goto('https://discord.com/', { waitUntil: 'domcontentloaded' })
    const frame = page.frameLocator('iframe')
    const retry = frame.getByRole('button', { name: 'Retry' })
    await page.waitForFunction(() => !!window.ready)
    await page.clock.fastForward(13_000)
    await frame.getByText(/App Launcher/).waitFor()
    assert.equal(await retry.count(), 0)
    await page.evaluate(() => window.ready())
    await frame.getByText('Waiting for Discord authorization…').waitFor()
    await page.waitForFunction(() => !!window.approve)
    await page.clock.fastForward(65_000)
    await frame.getByText(/App Launcher/).waitFor()
    assert.equal(await retry.count(), 0)
    await page.evaluate(() => window.approve())
    await frame.getByText('Test service unavailable.').waitFor()
    await retry.click()
    await page.waitForFunction(() => !!window.approve)
    await page.evaluate(() => window.approve())
    await frame.getByText('Loading the board…').waitFor()
    await page.clock.fastForward(4500)
    await frame.locator('.tt-board').waitFor()
    // Drop a series of sockets just after the board arrives. A stable interval
    // earns a reset, but briefly seeing a board cannot cause a retry loop.
    const toast = frame.locator('.toast')
    for (const delay of [1300, 1300, 2500, 4900, 9700]) {
      if (sockets.length === 2) await page.clock.fastForward(31_000)
      const count = sockets.length
      await sockets.at(-1).close({ code: 1011 })
      await toast.filter({ hasText: 'Reconnecting…' }).waitFor()
      await page.clock.fastForward(delay)
      await toast.waitFor({ state: 'detached' })
      assert.equal(sockets.length, count + 1)
    }
    await sockets.at(-1).close({ code: 1011 })
    await toast.filter({ hasText: 'failed five times' }).waitFor()
    await page.clock.fastForward(120_000)
    assert.equal(sockets.length, 6)
    assert.equal(await page.evaluate(() => window.authorizations), 2)
    assert.deepEqual(calls, ['token', 'session', 'token', 'session', 'view'])
    await retry.click()
    await page.waitForFunction(() => !!window.approve)
    await page.evaluate(() => window.approve())
    await frame.locator('.tt-board').waitFor()
    assert.equal(sockets.length, 7)
    assert.equal(documents, 1)
    assert.equal(await page.evaluate(() => window.handshakes), 1)
    assert.equal(await page.evaluate(() => window.authorizations), 3)
    assert.deepEqual(calls, ['token', 'session', 'token', 'session', 'view', 'token', 'session'])
    // A cross-origin Activity without fullscreen permission still gets a map-only view.
    const expand = frame.getByRole('button', { name: 'Full screen', exact: true })
    assert.equal(await expand.evaluate(() => document.fullscreenEnabled), false)
    await expand.click()
    const exit = frame.getByRole('button', { name: 'Exit full screen' })
    await exit.waitFor()
    assert.equal(await frame.getByRole('button').count(), 1)
    const viewport = await frame.locator('.tt-board').boundingBox()
    assert.deepEqual([viewport.width, viewport.height], [1024, 700])
    await exit.click()
    await expand.waitFor()
    assert.equal(await page.evaluate(() => window.localeRequests), 1)
    assert.equal(await frame.locator('html').getAttribute('lang'), 'en')
    await page.evaluate(() => window.answerLocale('es-MX'))
    await frame.getByRole('button', { name: 'Pantalla completa', exact: true }).waitFor()
    assert.equal(await frame.locator('html').getAttribute('lang'), 'es')
    assert.equal(await frame.locator('title').first().textContent(), 'Waystone · Mesa de juego')
    assert.equal(await frame.locator('.sceneName b').textContent(), JSON.parse(board).data.scene.name)
    await frame.getByRole('button', { name: 'Ayuda del tablero' }).click()
    await frame.getByRole('dialog', { name: 'Guía del tablero' }).waitFor()
    assert.equal(
      await frame.getByRole('link', { name: 'Condiciones de servicio' }).getAttribute('href'),
      '/terms.html?lang=es',
    )
    await frame.getByRole('button', { name: 'Cerrar diálogo' }).click()
    assert.equal(sockets.length, 7)
    assert.deepEqual(calls, ['token', 'session', 'token', 'session', 'view', 'token', 'session'])
    // Revocation closes the GM view immediately, without reconnecting as a player.
    sockets.at(-1).send(JSON.stringify({ type: 'gmRevoked' }))
    await frame.getByRole('alert').filter({ hasText: 'Ya no tienes acceso de DJ' }).waitFor()
    assert.equal(await frame.getByRole('button', { name: 'Reintentar' }).count(), 0)
    assert.equal(await retry.count(), 0)
    assert.equal(await frame.locator('.tt-board').count(), 0)
    await page.clock.fastForward(30_000)
    assert.equal(sockets.length, 7)
    // A fresh Activity frame that never receives READY must not spin or reload forever.
    await finishCoverage(page)
    await page.goto('https://discord.com/', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.ready)
    await page.clock.fastForward(61_000)
    await frame.getByRole('alert').filter({ hasText: 'Discord did not respond' }).waitFor()
    assert.equal(await retry.count(), 0)
    assert.equal(documents, 2)
    assert.equal(await page.evaluate(() => window.handshakes), 1)
    assert.equal(await page.evaluate(() => window.authorizations), 0)
    await finishCoverage(page)
    for (const response of ['de-DE', null]) {
      const requestCount = calls.length
      await testEnglishFallback(page, frame, response)
      await finishCoverage(page)
      assert.deepEqual(calls.slice(requestCount), ['token', 'session'])
    }
    assert.deepEqual(errors, [])
    console.log(
      'Single SDK handshake, slow approval, retries, recovery, bounded reconnects, late locale and English fallback passed',
    )
  } finally {
    await page.close()
  }
  await testLocalLanguages(browser, origin)
}

async function testEnglishFallback(page, frame, response) {
  await page.goto('https://discord.com/', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.ready)
  await page.evaluate(() => window.ready())
  await page.waitForFunction(() => !!window.approve)
  await page.evaluate(() => window.approve())
  await page.waitForFunction(() => !!window.answerLocale)
  await frame.locator('.tt-board').waitFor()
  // Wait for the app to apply the SDK response. Checking the initial English
  // document alone would pass even if the command were still pending.
  await frame.locator('html').evaluate((root) => {
    const observer = new MutationObserver(() => {
      observer.disconnect()
      root.dataset.localeApplied = 'true'
    })
    observer.observe(root, { attributeFilter: ['lang'] })
  })
  await page.evaluate((locale) => window.answerLocale(locale), response)
  const root = frame.locator('html[data-locale-applied]')
  assert.equal(await root.evaluate(() => navigator.language), 'fr-CA')
  assert.equal(await root.getAttribute('lang'), 'en')
  assert.equal(await root.evaluate(() => document.title), 'Waystone · Tabletop')
  await frame.getByRole('button', { name: 'Tabletop help', exact: true }).click()
  const help = frame.getByRole('dialog')
  await help.locator('a[href="/terms.html?lang=en"]').waitFor()
  await help.locator('a[href="/privacy.html?lang=en"]').waitFor()
  assert.equal(await page.evaluate(() => window.localeRequests), 1)
}

// The loopback server uses browser language in place of the Discord command.
// Both clients share a room. A user-authored name that is also a translation
// key must survive the round trip in both languages.
async function testLocalLanguages(browser, origin) {
  const host = await browser.newPage({ locale: 'fr-CA', viewport: { width: 1024, height: 740 } })
  const phone = await browser.newPage({
    locale: 'pt-BR',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const errors = []
  try {
    await collectCoverage(host)
    await collectCoverage(phone)
    for (const page of [host, phone]) {
      page.setDefaultTimeout(7500)
      page.on('pageerror', (error) => errors.push(error))
    }
    await host.goto(origin + '/?room=200&seat=1')
    await button(host, 'Devenir MJ').click()
    await button(host, 'Outils de scène').click()
    await host.getByRole('switch', { name: 'Brouillard de guerre' }).waitFor()
    assert.equal(await host.locator('html').getAttribute('lang'), 'fr')
    await host.evaluate(() => document.fonts.ready)
    assert.ok(
      await host.locator('.strip').evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
      'The GM toolbar should fit beside the open panel, including full screen',
    )
    assert.ok(
      await host.locator('.st-tools button').evaluateAll((buttons) =>
        buttons.every((button) => {
          const label = document.createRange()
          label.selectNodeContents(button.lastChild)
          return label.getClientRects().length === 1
        }),
      ),
      'Scene tool labels should fit on one line',
    )
    await host.locator('.sceneName').click()
    await host.getByRole('menuitem').click()
    await host.locator('dialog input').fill('Player')
    await host.locator('dialog footer button.primary').click()
    await host.locator('.sceneName').getByText('Player', { exact: true }).waitFor()
    await phone.goto(origin + '/?room=200&seat=2&mobile=1')
    await button(phone, 'Adicionar token').waitFor()
    await button(phone, 'Seleção múltipla').tap()
    assert.equal(await phone.locator('html').getAttribute('lang'), 'pt')
    assert.equal(await phone.locator('.sceneName b').textContent(), 'Player')
    await button(phone, 'Ajuda da mesa').tap()
    await phone.getByRole('dialog', { name: 'Guia da mesa' }).waitFor()
    await button(phone, 'Fechar janela').tap()
    await host.screenshot({ path: 'test-results/locale-fr.png' })
    await phone.screenshot({ path: 'test-results/locale-pt.png' })
    await finishCoverage(host)
    await finishCoverage(phone)
    assert.deepEqual(errors, [])
    console.log('French desktop and Portuguese mobile share the original scene name')
  } finally {
    await Promise.all([host.close(), phone.close()])
  }
}
