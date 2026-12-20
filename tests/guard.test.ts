import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkConfig, checkAccount, releaseSettings } from '../scripts/guard.mjs'

const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
const vars = { DISCORD_CLIENT_ID: '123456789012345678', SUPPORT_EMAIL: 'support@example.org' }
const workers = {
  WORKERS_CI: '1',
  WORKERS_CI_BRANCH: 'main',
  WAYSTONE_FREE_ACCOUNT_ID: 'a'.repeat(32),
  ...vars,
}

test('deployment permits only the approved bindings and production configuration', () => {
  checkConfig({ ...config, vars })
  for (const key of ['r2_buckets', 'ai', 'd1_databases', 'images', 'env'])
    assert.throws(() => checkConfig({ ...config, vars, [key]: {} }))
  assert.throws(() => checkConfig({ ...config, vars: { ...vars, LOCAL_DEV: true } }))
  assert.throws(() => checkConfig({ ...config, name: 'another-project', vars }))
})

test('POLICY-01 a public contact must be displayable by the policy pages', () => {
  const check = (SUPPORT_EMAIL: string) => checkConfig({ ...config, vars: { ...vars, SUPPORT_EMAIL } })
  check('Support+waystone@example.org')
  for (const value of [
    'a@example.org?cc=other',
    'mailto:user@example.org',
    'x'.repeat(250) + '@example.org',
  ]) {
    assert.throws(() => check(value), /SUPPORT_EMAIL/)
  }
})

test('Workers Builds pins the verified Free account and passes only the two public values to Wrangler', () => {
  const env = { ...workers, CLOUDFLARE_API_TOKEN: 'mock', CF_BILLING_READ_TOKEN: 'read-only' }
  const release = releaseSettings(config, env, '--workers-builds', { SUPPORT_EMAIL: 'ignored@example.org' })
  assert.equal(release.account, workers.WAYSTONE_FREE_ACCOUNT_ID)
  assert.equal(release.approved, release.account)
  assert.deepEqual(release.args, [
    '--var',
    'DISCORD_CLIENT_ID:' + vars.DISCORD_CLIENT_ID,
    '--var',
    'SUPPORT_EMAIL:' + vars.SUPPORT_EMAIL,
  ])
})

test('Git deployment blocks previews, missing setup, cross-account builds and unapproved bindings', () => {
  for (const patch of [
    { WORKERS_CI: undefined },
    { WORKERS_CI_BRANCH: undefined },
    { WORKERS_CI_BRANCH: 'feat/preview' },
    { WAYSTONE_FREE_ACCOUNT_ID: '' },
    { CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32) },
    { DISCORD_CLIENT_ID: '' },
    { SUPPORT_EMAIL: '' },
  ])
    assert.throws(() => releaseSettings(config, { ...workers, ...patch }, '--workers-builds', vars))
  assert.throws(() => releaseSettings({ ...config, r2_buckets: [] }, workers, '--workers-builds'))
  assert.throws(() => releaseSettings(config, workers, workers.WAYSTONE_FREE_ACCOUNT_ID, vars))
})

test('local deployment uses the ignored settings and still requires explicit confirmation', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: workers.WAYSTONE_FREE_ACCOUNT_ID }
  const release = releaseSettings(config, env, undefined, vars)
  assert.equal(release.approved, undefined)
  assert.throws(() => releaseSettings(config, env, undefined, { ...vars, LOCAL_DEV: 'true' }))
  await assert.rejects(checkAccount(release.account, 'mock', release.approved), /Verify Workers Free/)
})
test('subscription preflight stops on missing confirmation, unknown plans, API failures or metered subscriptions', async () => {
  const id = 'a'.repeat(32)
  const verify = (body: unknown, confirmed = id) =>
    checkAccount(id, 'mock', confirmed, async () => Response.json(body))
  await verify({ success: true, result: [] })
  await verify({ success: true, result: [{ rate_plan: { id: 'free' }, state: 'Provisioned', price: 0 }] })
  await assert.rejects(checkAccount(id, '', id), /CF_BILLING_READ_TOKEN/)
  await assert.rejects(checkAccount(id, 'mock', id, async () => new Response(null, { status: 403 })))
  await assert.rejects(
    verify({ success: true, result: [{ rate_plan: { id: 'free' }, state: 'Provisioned', price: 1 }] }),
  )
  await assert.rejects(verify({ success: true, result: [] }, 'different'))
  await assert.rejects(verify({ success: false, result: [] }))
  await assert.rejects(verify({ success: true, result: [], result_info: { total_pages: 2 } }))
  await assert.rejects(verify({ success: true, result: [{ state: 'Paid', rate_plan: { id: 'workers' } }] }))
  await assert.rejects(verify({ success: true, result: [{ price: 0, rate_plan: { id: 'r2' } }] }))
  await assert.rejects(verify({ success: true, result: [{}] }))
})
