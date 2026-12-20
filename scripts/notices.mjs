import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'

const project = resolve(import.meta.dirname, '..')
const noticeFile = 'THIRD_PARTY_NOTICES.txt'
const publicFile = join(project, 'src/client/public', noticeFile)
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const manifest = (file) => JSON.parse(read(join(project, file)))
const digest = (data) => createHash('sha256').update(data).digest('hex')
const byName = (a, b) => a.localeCompare(b, 'en')

// Review the shipped license text and asset provenance before updating this list.
const production = {
  '@discord/embedded-app-sdk': 'MIT',
  '@fontsource-variable/dm-sans': 'OFL-1.1',
  '@fontsource-variable/fraunces': 'OFL-1.1',
  '@types/lodash': 'MIT',
  '@types/lodash.transform': 'MIT',
  '@types/uuid': 'MIT',
  'big-integer': 'Unlicense',
  'decimal.js-light': 'MIT',
  eventemitter3: 'MIT',
  'lodash.transform': 'MIT',
  'lucide-react': 'ISC', // The same file also contains the Feather MIT notice.
  react: 'MIT',
  'react-dom': 'MIT',
  scheduler: 'MIT',
  uuid: 'MIT',
  zod: 'MIT',
}
// Vite, Rollup and esbuild can inject small helpers into the generated code.
const helpers = { vite: 'MIT', rollup: 'MIT', esbuild: 'MIT' }
const artwork = {
  'mark.svg': '982eb0bb1c7691af5b584ad03ec48ff982b0a8939f57c45646336138cd974f27',
  'peaks.svg': '0b6ae9dbdf55d72d65860e6ddd927101c8f575c340f554611fec4e15fac40aea',
}

export function reviewPackage(name, license) {
  const packages = { ...production, ...helpers }
  const expected = Object.hasOwn(packages, name) && packages[name]
  assert.ok(expected && license === expected, 'Review the package and license for ' + name)
}

function packageText(name, packages) {
  const folder = 'node_modules/' + name
  const pkg = manifest(folder + '/package.json')
  assert.equal(pkg.name, name)
  assert.equal(
    pkg.version,
    packages[folder]?.version,
    'Install the locked version of ' + name + ' with npm ci',
  )
  reviewPackage(name, pkg.license)
  const path = join(project, folder)
  const files = readdirSync(path)
    .filter((file) => /^(?:licen[cs]e|copying|notice)(?:\.(?:md|txt))?$/i.test(file))
    .sort(byName)
  assert.ok(files.length, 'Missing license for ' + name)
  let body = files.map((file) => read(join(path, file)).trimEnd()).join('\n\n')
  const helper = Object.hasOwn(helpers, name)
  if (helper) body = body.split('\n# Licenses of bundled dependencies')[0].trimEnd()
  assert.ok(body.length > 100, 'Review the license text for ' + name)
  return name + ' ' + pkg.version + (helper ? ' (generated helpers)' : '') + '\n\n' + body
}

function sdkNotices() {
  const sdk = join(project, 'node_modules/@discord/embedded-app-sdk/output/lib')
  // The Embedded App SDK vendors tslib in addition to the npm production graph.
  assert.deepEqual(
    readdirSync(sdk).sort(byName),
    ['big-integer', 'decimal.js-light', 'eventemitter3', 'lodash.transform', 'tslib', 'uuid', 'zod'],
    'Review the SDK bundle',
  )
  const header = /^\/\*+\n([\s\S]*?)\n\*+ \*\//.exec(read(join(sdk, 'tslib/tslib.es6.mjs')))
  assert.ok(header?.[1].includes('Copyright (c) Microsoft Corporation.'), 'Review SDK tslib notice')
  return 'tslib (bundled by the Discord Embedded App SDK)\n\n' + header[1]
}

export function renderNotices() {
  const { packages } = manifest('package-lock.json')
  assert.deepEqual(
    manifest('package.json').dependencies,
    packages[''].dependencies,
    'Update package-lock.json',
  )
  const runtime = Object.keys(packages)
    .filter((k) => k && !packages[k].dev)
    .sort(byName)
  assert.deepEqual(
    runtime,
    Object.keys(production)
      .map((n) => 'node_modules/' + n)
      .sort(byName),
    'Review changed production dependencies in scripts/notices.mjs',
  )
  const entries = [
    'Waystone · Third-party notices\n\nThese components retain their upstream licenses. This inventory includes the\nproduction dependency graph, type declarations and generated code helpers.',
    ...Object.keys(production)
      .sort(byName)
      .map((name) => packageText(name, packages)),
    sdkNotices(),
    ...Object.keys(helpers)
      .sort(byName)
      .map((name) => packageText(name, packages)),
  ]
  return (
    entries
      .join('\n\n' + '='.repeat(72) + '\n\n')
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n') + '\n'
  )
}

const media = new Set(
  'avif bmp gif heic ico jpg jpeg png apng svg svgz tif tiff webp woff woff2 otf ttf eot mp3 wav flac ogg opus mp4 webm mov m4a glb gltf'.split(
    ' ',
  ),
)

function hasExternalMedia(source) {
  if (/data:(?:image|audio|video|font)\//i.test(source)) return true
  if (/url\(\s*['"]?(?:https?:)?\/\//i.test(source)) return true
  if (/\b(?:src|srcset|poster)\s*=\s*(?:[{(]\s*)?['"]?(?:https?:)?\/\//i.test(source)) return true
  for (const [tag] of source.matchAll(/<image\b[^<>]*/gi)) {
    if (/\bhref\s*=\s*(?:[{(]\s*)?['"]?(?:https?:)?\/\//i.test(tag)) return true
  }
  return false
}

// A dependency marked dev-only in the lock can still end up in the deployed
// bundle if application code imports it directly.
function reviewImports(source, name) {
  for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
    if (fileName.startsWith('.')) continue
    const pkg = fileName
      .split('/')
      .slice(0, fileName.startsWith('@') ? 2 : 1)
      .join('/')
    assert.ok(Object.hasOwn(production, pkg), 'Review the app dependency ' + pkg + ' in ' + name)
  }
}

function fontDigests() {
  const result = new Set()
  for (const [family, subsets] of [
    ['dm-sans', ['latin', 'latin-ext']],
    ['fraunces', ['latin', 'latin-ext', 'vietnamese']],
  ]) {
    for (const subset of subsets) {
      const file = family + '-' + subset + '-wght-normal.woff2'
      result.add(
        digest(readFileSync(join(project, 'node_modules/@fontsource-variable', family, 'files', file))),
      )
    }
  }
  return result
}

export function reviewMedia(directory, built = false) {
  const expected = new Map(
    Object.entries(artwork).map(([name, hash]) => [built ? name : 'client/public/' + name, hash]),
  )
  const fonts = built ? fontDigests() : new Set()
  for (const relative of readdirSync(directory, { recursive: true })) {
    const name = relative.replaceAll('\\', '/')
    const file = join(directory, relative)
    if (/\.(?:html?|css|[mc]?[jt]sx?|svg|json)$/i.test(name)) {
      const source = read(file)
      assert.ok(!hasExternalMedia(source), 'Review external or embedded media in ' + name)
      if (!built && /\.[mc]?[jt]sx?$/i.test(name)) reviewImports(source, name)
    }
    if (!media.has(name.split('.').at(-1).toLowerCase())) continue
    if (built && name.endsWith('.woff2') && fonts.delete(digest(readFileSync(file)))) continue
    assert.ok(expected.has(name), 'Review new media file ' + name)
    assert.equal(digest(read(file)), expected.get(name), 'Review changed artwork ' + name)
    expected.delete(name)
  }
  assert.equal(expected.size, 0, 'Review missing artwork ' + [...expected.keys()].join(', '))
  assert.equal(fonts.size, 0, 'Review changes to the five bundled Fontsource files')
}

export function checkNotices(mode = '--check', outDir = join(project, 'dist')) {
  assert.ok(['--check', '--write', '--dist'].includes(mode), 'Use --check, --write or --dist')
  const text = renderNotices()
  reviewMedia(join(project, 'src'))
  if (mode === '--write') writeFileSync(publicFile, text)
  assert.ok(read(publicFile) === text, 'Review upstream changes and run npm run notices')
  if (mode === '--dist') {
    assert.ok(read(join(outDir, noticeFile)) === text, 'Rebuild the client with the current notices')
    reviewMedia(outDir, true)
  }
}

if (import.meta.main) {
  checkNotices(process.argv[2])
  console.log(
    'Checked Waystone media and third-party notices' +
      (process.argv[2] === '--dist' ? ' including the built client.' : '.'),
  )
}
