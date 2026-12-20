import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { policyPages, sourceArchive, sourcePaths } from '../scripts/release-assets.mjs'

test('POLICY-01 both static pages keep their English text, navigation and complete translations', () => {
  const pages = policyPages()
  for (const [id, title] of [
    ['terms', 'Terms of Service'],
    ['privacy', 'Privacy and support'],
  ]) {
    const html = pages[id]
    assert.ok(html.includes('<html lang="en">'))
    assert.ok(html.includes('<title>Waystone · ' + title + '</title>'))
    assert.ok(html.includes('Contact the operator'))
    assert.ok(html.includes('/waystone-source.tar.gz'))
    assert.ok(html.includes('/' + (id === 'terms' ? 'privacy' : 'terms') + '.html?lang=en'))
    assert.doesNotMatch(html, /\{\{|<!-- content -->/)
    const data = html.split('id="policy-languages">')[1].split('</script>')[0]
    const labels = JSON.parse(data)
    for (const [, key] of html.matchAll(/data-copy="(\w+)"/g)) {
      for (const locale of ['es', 'fr', 'pt']) assert.ok(labels[locale][key]?.trim(), locale + ' ' + key)
    }
  }
})

test('LICENSE-01 the public archive contains the buildable source and no operator state', () => {
  const files = sourcePaths()
  for (const name of [
    'LICENSE',
    'package.json',
    'package-lock.json',
    'wrangler.jsonc',
    'src/client/main.tsx',
    'src/server/index.ts',
    'src/client/public/THIRD_PARTY_NOTICES.txt',
    'scripts/source-files.txt',
    'scripts/deploy.mjs',
    'scripts/release-assets.mjs',
    'docs/discord-setup.md',
  ])
    assert.ok(files.includes(name), name)
  const data = gunzipSync(sourceArchive())
  let offset = 0
  for (const name of files) {
    assert.doesNotMatch(
      name,
      /(^|\/)(?:\.env|\.dev|\.wrangler|\.git\/|waystone\.local|progress\.jsonl|node_modules|dist|test-results)/,
    )
    const header = data.subarray(offset, offset + 512)
    assert.equal(header.subarray(0, 100).toString().replace(/\0.*$/, ''), name)
    const size = parseInt(header.subarray(124, 136).toString(), 8)
    offset += 512
    assert.deepEqual(data.subarray(offset, offset + size), readFileSync(name))
    offset += Math.ceil(size / 512) * 512
  }
  assert.deepEqual(data.subarray(offset), Buffer.alloc(1024))
})
test('RELEASE-01 package, lock, license and changelog agree', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  assert.equal(pkg.license, 'GPL-3.0-or-later')
  assert.equal(pkg.license, lock.packages[''].license)
  assert.equal(pkg.version, lock.version)
  assert.equal(lock.version, lock.packages[''].version)
  assert.ok(readFileSync('CHANGELOG.md', 'utf8').includes('## ' + pkg.version))
  assert.match(readFileSync('LICENSE', 'utf8'), /Version 3, 29 June 2007/)
})
