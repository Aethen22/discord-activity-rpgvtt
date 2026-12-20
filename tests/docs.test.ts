import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'

const read = (file: string) => readFileSync(file, 'utf8')
const files = new Set(read('scripts/source-files.txt').trim().split(/\r?\n/))

test('SDD-01 every release requirement has a plan, task and documented evidence', () => {
  const spec = read('docs/spec.md')
  const rows = [...spec.matchAll(/^\| ([A-Z]+-\d\d) \| (.+?) \| (.+?) \|\r?$/gm)]
  const ids = new Set(rows.map((match) => match[1]))
  assert.ok(ids.size > 0, 'No requirements found')
  assert.equal(ids.size, rows.length, 'Duplicate requirement')
  for (const file of ['docs/plan.md', 'docs/tasks.md']) {
    const refs = new Set(read(file).match(/\b[A-Z]+-\d\d\b/g))
    assert.deepEqual(refs, ids, file)
  }
  for (const [, id, behavior, evidence] of rows) {
    assert.ok(behavior.trim() && evidence.trim(), id)
    for (const [, path] of evidence.matchAll(/`(tests\/[^`]+)`/g)) assert.ok(files.has(path), id + ' ' + path)
  }
})

test('RELEASE-01 relative documentation links and heading targets work in the distributed source', () => {
  for (const file of files) {
    if (!file.endsWith('.md')) continue
    for (const [, href] of read(file).matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:)/.test(href)) continue
      const [path, fragment] = href.split('#')
      const target = path ? posix.join(posix.dirname(file), decodeURIComponent(path)) : file
      assert.ok(files.has(target), file + ' links to missing ' + target)
      if (!fragment) continue
      const anchors = [...read(target).matchAll(/^#{1,6} (.+)$/gm)].map(([, s]) =>
        s
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, '')
          .replace(/ /g, '-'),
      )
      assert.ok(anchors.includes(decodeURIComponent(fragment)), file + ' links to unknown heading ' + href)
    }
  }
})

test('HOST-01 the setup guide separates production builds from runtime and uses portable defaults', () => {
  const config = JSON.parse(read('wrangler.jsonc'))
  const pkg = JSON.parse(read('package.json'))
  const guide = read('docs/discord-setup.md')
  assert.deepEqual(config.vars, { DISCORD_CLIENT_ID: '', SUPPORT_EMAIL: '' })
  assert.equal(pkg.scripts['deploy:git'], 'node scripts/deploy.mjs --workers-builds')
  for (const value of [
    config.name,
    config.compatibility_date,
    'npm run deploy:git',
    ...config.durable_objects.bindings.map((b: { name: string }) => b.name),
    '/privacy.html',
    '/terms.html',
    'https://127.0.0.1',
  ])
    assert.ok(guide.includes(value), value)
  const build = guide.split('## 5.')[1].split('## 6.')[0]
  const runtime = guide.split('## 6.')[1].split('## 7.')[0]
  for (const [name, type] of Object.entries({
    DISCORD_CLIENT_ID: 'Secret',
    WAYSTONE_FREE_ACCOUNT_ID: 'Secret',
    SUPPORT_EMAIL: 'Variable',
    CF_BILLING_READ_TOKEN: 'Secret',
  })) {
    assert.ok(build.includes('| `' + name + '` | ' + type + ' |'), name)
  }
  for (const name of ['DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN', 'SESSION_SECRET']) {
    const setting = '| `' + name + '` |'
    assert.ok(runtime.includes(setting) && !build.includes(setting), name)
  }
  const hosts = [...guide.matchAll(/([\w.-]+)\.workers\.dev\b/gi)].map((match) => match[1])
  assert.deepEqual(new Set(hosts), new Set([config.name + '.YOUR-SUBDOMAIN']))
})
