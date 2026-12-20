import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Keep Chrome and Node V8 data together for c8 report. A map's source names
// must be absolute before c8 applies the production-only filter after remapping.
const maps = new Map()
const profilers = new WeakMap()
let samples = 0
async function saveScript({ url, scriptId, functions }) {
  const { pathname } = new URL(url)
  let file
  if (pathname === '/policy.js') file = resolve('src/client/public/policy.js')
  else if (/^\/assets\/[\w-]+\.js$/.test(pathname)) file = resolve('dist' + pathname)
  else return
  const location = pathToFileURL(file).href
  if (pathname !== '/policy.js' && !maps.has(location)) {
    const data = JSON.parse(await readFile(file + '.map', 'utf8'))
    data.sources = data.sources.map((name) => resolve(dirname(file), name))
    maps.set(location, { data })
  }
  const result = [{ url: location, scriptId, functions }]
  await writeFile('coverage/tmp/chrome-' + ++samples + '.json', JSON.stringify({ result }))
}

// Collect directly from each renderer, including Discord's cross-origin frame.
export async function collectCoverage(page, frame) {
  if (!process.argv.includes('--coverage')) return
  let target
  try {
    target = await page.context().newCDPSession(frame ?? page)
  } catch (error) {
    // Chromium sometimes shares the Activity renderer with its parent page.
    if (!frame || !error.message.includes('does not have a separate CDP session')) throw error
    target = await page.context().newCDPSession(page)
  }
  await target.send('Profiler.enable')
  await target.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
  profilers.set(page, target)
}

export async function finishCoverage(page) {
  const target = profilers.get(page)
  if (!target) return
  profilers.delete(page)
  const { result } = await target.send('Profiler.takePreciseCoverage')
  await target.send('Profiler.stopPreciseCoverage')
  await target.detach()
  for (const script of result) {
    if (URL.canParse(script.url)) await saveScript(script)
  }
}

// Chrome can discard a document's counters as soon as navigation starts.
export async function reloadPage(page) {
  await finishCoverage(page)
  await collectCoverage(page)
  return page.reload()
}

export async function saveMaps() {
  if (!process.argv.includes('--coverage')) return
  assert.ok(maps.size > 0, 'No mapped application bundles measured')
  const data = { result: [], 'source-map-cache': Object.fromEntries(maps) }
  await writeFile('coverage/tmp/chrome-maps.json', JSON.stringify(data))
  console.log('Recorded', samples, 'Chrome scripts for c8')
}

if (import.meta.main) {
  const files = (await readFile('scripts/source-files.txt', 'utf8')).trim().split(/\r?\n/)
  const expected = files.filter(
    (file) => /^(src\/|scripts\/|vite\.config\.)/.test(file) && /\.[cm]?[jt]sx?$/.test(file),
  )
  const report = await readFile('coverage/lcov.info', 'utf8')
  const records = new Map()
  for (const block of report.split('end_of_record')) {
    const name = block.match(/^SF:(.+)$/m)?.[1]?.replaceAll('\\', '/')
    if (name) records.set(name, block)
  }
  assert.deepEqual(new Set(records.keys()), new Set(expected), 'Unexpected or missing LCOV files')
  for (const file of ['main.tsx', 'Board.tsx', 'public/policy.js', 'discordZod.ts']) {
    const source = 'src/client/' + file
    assert.match(records.get(source), /^LH:[1-9]/m, 'Missing browser hits in ' + source)
  }
}
