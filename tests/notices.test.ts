import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkNotices, renderNotices, reviewMedia, reviewPackage } from '../scripts/notices.mjs'

test('LICENSE-02 public notices match the installed production graph and upstream texts', () => {
  checkNotices()
  const notices = renderNotices()
  for (const attribution of [
    'Discord Inc.',
    'Meta Platforms, Inc.',
    'Lucide Contributors',
    'Cole Bemis',
    'The Fraunces Project Authors',
    'The DM Sans Project Authors',
    'SIL OPEN FONT LICENSE Version 1.1',
    'tslib (bundled by the Discord Embedded App SDK)',
    'Michael Mclaughlin',
  ])
    assert.ok(notices.includes(attribution), attribution)
})

test('LICENSE-02 requires review of changed licenses and new production packages', () => {
  reviewPackage('react', 'MIT')
  assert.throws(() => reviewPackage('react', 'UNLICENSED'), /Review the package/)
  assert.throws(() => reviewPackage('unreviewed', 'MIT'), /Review the package/)
  assert.throws(() => reviewPackage('constructor', undefined), /Review the package/)
})

test('LICENSE-02 detects new media, altered SVGs, external images and inline data', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'waystone-notices-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const folder = join(root, 'client', 'public')
  mkdirSync(folder, { recursive: true })
  for (const name of ['mark.svg', 'peaks.svg'])
    copyFileSync(join('src/client/public', name), join(folder, name))
  reviewMedia(root)
  const entry = join(root, 'client', 'main.ts')
  writeFileSync(entry, "import sharp from 'sharp'")
  assert.throws(() => reviewMedia(root), /Review the app dependency sharp/)
  writeFileSync(entry, "const sdk=import('@discord/embedded-app-sdk')")
  reviewMedia(root)
  const html = join(folder, 'sample.html')
  for (const sample of [
    '<img src="https://example.org/a">',
    '<img src="data:image/png;base64,AAAA">',
    '<image x="0" xlink:href = "//example.org/upload" />',
    '<image href={ "https://example.org/a" } />',
    'background:url( //example.org/map )',
    '<video poster = { "//example.org/a" } />',
  ]) {
    writeFileSync(html, sample)
    assert.throws(() => reviewMedia(root), /external or embedded/)
  }
  rmSync(html)
  const extra = join(folder, 'map.webp')
  writeFileSync(extra, 'unreviewed')
  assert.throws(() => reviewMedia(root), /new media/)
  rmSync(extra)
  writeFileSync(join(folder, 'mark.svg'), '<svg/>')
  assert.throws(() => reviewMedia(root), /changed artwork/)
})
