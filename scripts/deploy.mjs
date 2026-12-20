import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { checkAccount, releaseSettings } from './guard.mjs'

const mode = process.argv[2]
const source = readFileSync('wrangler.jsonc', 'utf8')
const local =
  mode !== '--workers-builds' && existsSync('waystone.local.json')
    ? JSON.parse(readFileSync('waystone.local.json', 'utf8'))
    : {}
const release = releaseSettings(JSON.parse(source), process.env, mode, local)
if (mode === '--check-config') {
  console.log('The local public settings and Worker configuration passed. No account was contacted.')
  process.exit(0)
}
const { CF_BILLING_READ_TOKEN, CLOUDFLARE_API_TOKEN } = process.env
if (mode !== '--workers-builds' && !CLOUDFLARE_API_TOKEN)
  throw new Error('Provide a scoped deployment token with no billing permissions.')
delete process.env.CF_BILLING_READ_TOKEN
delete process.env.CLOUDFLARE_API_TOKEN
await checkAccount(release.account, CF_BILLING_READ_TOKEN, release.approved)
function run(script, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' })
  if (result.status !== 0) throw new Error('Release stopped at ' + script)
}
run('node_modules/typescript/bin/tsc', '--noEmit')
run('node_modules/typescript/bin/tsc', '-p', 'tsconfig.worker.json')
run('node_modules/tsx/dist/cli.mjs', '--test', 'tests/*.test.ts')
run('node_modules/vite/bin/vite.js', 'build')
run('scripts/release-assets.mjs')
if (readFileSync('wrangler.jsonc', 'utf8') !== source) throw new Error('Worker config changed during build.')
process.env.CLOUDFLARE_ACCOUNT_ID = release.account
if (CLOUDFLARE_API_TOKEN) process.env.CLOUDFLARE_API_TOKEN = CLOUDFLARE_API_TOKEN
run('node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', 'wrangler.jsonc', ...release.args)
