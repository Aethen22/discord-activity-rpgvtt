import { strict as assert } from 'node:assert'
import { copyFileSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { checkNotices } from './notices.mjs'

const root = resolve(import.meta.dirname, '..')
// Distribute exactly the reviewed source paths, even when building a private
// fork or rebuilding from the archive without a Git checkout.
export function sourcePaths() {
  const files = readFileSync(join(root, 'scripts/source-files.txt'), 'utf8').trim().split(/\r?\n/)
  const entries = new Set(files)
  assert.equal(files.length, entries.size, 'Duplicate source path')
  for (const name of entries) {
    assert.ok(name.length <= 100 && /^[a-zA-Z0-9._/-]+$/.test(name) && !name.startsWith('/'), name)
    let path = root
    for (const segment of name.split('/')) {
      assert.ok(
        segment && segment !== '.' && segment !== '..' && !/^\.(env|dev\.vars|git$)/.test(segment),
        name,
      )
      path = join(path, segment)
      assert.ok(!lstatSync(path).isSymbolicLink(), 'Review symlink ' + name)
    }
    assert.ok(lstatSync(path).isFile() && !/\.local\.|\.jsonl$|\.pem$|\.key$/.test(name), name)
  }
  for (const directory of ['src', 'scripts', 'tests']) {
    for (const relative of readdirSync(join(root, directory), { recursive: true })) {
      const name = directory + '/' + relative.replaceAll('\\', '/')
      if (/\.(?:[cm]?[jt]sx?|json|css|svg|html|ps1)$/.test(name)) {
        assert.ok(entries.has(name), 'Review and add to scripts/source-files.txt before distributing ' + name)
      }
    }
  }
  return files
}

// A portable ustar stream of regular files only. Fixed metadata avoids
// exposing host usernames, paths or timestamps and works on Windows and CI.
export function sourceArchive() {
  const blocks = []
  for (const name of sourcePaths()) {
    const data = readFileSync(join(root, name))
    const header = Buffer.alloc(512)
    const octal = (start, length, value) => header.write(value.toString(8).padStart(length - 1, '0'), start)
    header.write(name)
    octal(100, 8, 0o644)
    octal(108, 8, 0)
    octal(116, 8, 0)
    octal(124, 12, data.length)
    octal(136, 12, 0)
    header.fill(32, 148, 156)
    header.write('0', 156)
    header.write('ustar\x0000', 257)
    const checksum = header.reduce((a, b) => a + b, 0)
    header[154] = 0
    octal(148, 7, checksum)
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}
// Render the common navigation, support and license information at build time.
// Both complete English documents remain usable without JavaScript. Embedding
// the localized strings as inert JSON avoids a separate network request.
export function policyPages() {
  const read = (file) => readFileSync(join(root, 'src/client/policies', file), 'utf8')
  const layout = read('layout.html')
  const languages = JSON.stringify(JSON.parse(read('translations.json'))).replaceAll('<', String.raw`\u003c`)
  const titles = { privacy: 'Privacy and support', terms: 'Terms of Service' }
  const pages = {}
  for (const [id, title] of Object.entries(titles)) {
    const other = id === 'privacy' ? 'terms' : 'privacy'
    pages[id] = layout
      .replace('{{title}}', title)
      .replaceAll('{{other}}', other)
      .replace('{{otherTitle}}', titles[other])
      .replace('<!-- content -->', () => read(id + '.html'))
      .replace('{{languages}}', () => languages)
  }
  return pages
}

if (import.meta.main) {
  for (const [id, page] of Object.entries(policyPages()))
    writeFileSync(join(root, 'dist', id + '.html'), page)
  checkNotices('--dist')
  const archive = sourceArchive()
  copyFileSync(join(root, 'LICENSE'), join(root, 'dist', 'LICENSE.txt'))
  writeFileSync(join(root, 'dist', 'waystone-source.tar.gz'), archive)
  console.log('Verified media and notices. Packaged GPL and corresponding source.')
}
