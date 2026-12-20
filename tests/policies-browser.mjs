import { strict as assert } from 'node:assert'
import { gunzipSync } from 'node:zlib'
import { collectCoverage, finishCoverage } from './coverage.mjs'
export async function testPolicies(browser, origin) {
  const page = await browser.newPage({
    locale: 'en-US',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  page.setDefaultTimeout(7500)
  await collectCoverage(page)
  try {
    await page.goto(origin + '/?room=86&seat=1')
    await page.getByRole('button', { name: 'Tabletop help', exact: true }).click()
    const guide = page.getByRole('dialog')
    for (const href of [
      '/privacy.html?lang=en',
      '/terms.html?lang=en',
      '/waystone-source.tar.gz',
      '/THIRD_PARTY_NOTICES.txt',
    ]) {
      await guide.locator('a[href="' + href + '"]').waitFor()
    }
    await page.keyboard.press('Escape')
    await guide.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Tabletop help', exact: true }).click()
    await guide.waitFor()
    await page.mouse.click(1, 1)
    await guide.waitFor({ state: 'detached' })
    await page.route('**/api/config', (route) => route.fulfill({ json: { support: 'operator@example.org' } }))
    for (const [lang, terms, privacy] of [
      ['en', 'Terms of Service', 'Privacy and support'],
      ['es', 'Condiciones de servicio', 'Privacidad y asistencia'],
      ['fr', 'Conditions d’utilisation', 'Confidentialité et assistance'],
      ['pt', 'Termos de Serviço', 'Privacidade e suporte'],
    ]) {
      for (const [path, title, linked] of [
        ['terms', terms, 'privacy'],
        ['privacy', privacy, 'terms'],
      ]) {
        await finishCoverage(page)
        await collectCoverage(page)
        const response = await page.goto(origin + '/' + path + '.html?lang=' + lang)
        assert.ok(response.ok())
        await page.locator('#contact a[href="mailto:operator@example.org"]').waitFor()
        assert.equal(await page.locator('html').getAttribute('lang'), lang)
        assert.ok((await page.locator('h1').innerText()).includes(title))
        assert.equal(await page.locator('nav a[hreflang]').count(), 4)
        assert.ok(await page.locator('a[href="/' + linked + '.html?lang=' + lang + '"]').count())
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      }
    }
    for (const [file, text] of [
      ['LICENSE.txt', 'GNU GENERAL PUBLIC LICENSE'],
      ['THIRD_PARTY_NOTICES.txt', 'Lucide Contributors'],
    ]) {
      assert.ok((await (await fetch(origin + '/' + file)).text()).includes(text))
    }
    const archive = await fetch(origin + '/waystone-source.tar.gz')
    assert.equal(archive.status, 200)
    assert.ok(gunzipSync(await archive.arrayBuffer()).includes('src/server/index.ts'))
    await finishCoverage(page)
    console.log('Policy pages, contact, notices and matching source downloads passed in all four languages')
  } finally {
    await page.close()
  }
}
