import assert from 'node:assert/strict'

// Deny newly introduced infrastructure until its prices and limits have been reviewed.
export function checkConfig(config) {
  const { name, compatibility_date, vars, ...services } = config
  assert.equal(name, 'waystone-rpgvtt', 'Unexpected Worker name.')
  assert.match(compatibility_date, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(new Set(Object.keys(vars)), new Set(['DISCORD_CLIENT_ID', 'SUPPORT_EMAIL']))
  assert.match(vars.DISCORD_CLIENT_ID, /^\d{15,22}$/, 'Set the public DISCORD_CLIENT_ID for the release.')
  // Match the public address the static policy pages can display safely.
  assert.ok(
    typeof vars.SUPPORT_EMAIL === 'string' &&
      vars.SUPPORT_EMAIL.length <= 254 &&
      /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(vars.SUPPORT_EMAIL),
    'Set a public SUPPORT_EMAIL for the release.',
  )
  assert.deepEqual(
    services,
    {
      main: 'src/server/index.ts',
      workers_dev: true,
      assets: { directory: './dist', run_worker_first: ['/api/*', '/.proxy/api/*'] },
      durable_objects: {
        bindings: [
          { name: 'TABLES', class_name: 'Table' },
          { name: 'QUOTA', class_name: 'Quota' },
        ],
      },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['Table', 'Quota'] }],
      triggers: { crons: ['12 0 * * *'] },
    },
    'Cloudflare settings differ from the approved free-only configuration.',
  )
}

// Workers Builds can supply the account through its selected deploy token. Pin the
// Wrangler destination even if the build environment doesn't provide an account ID.
export function releaseSettings(config, env, mode, local = {}) {
  const automatic = mode === '--workers-builds'
  let approved = mode
  let account = env.CLOUDFLARE_ACCOUNT_ID
  let vars = { ...config.vars, ...local }
  if (automatic) {
    assert.ok(env.WORKERS_CI === '1', 'Run deploy:git only in Cloudflare Workers Builds.')
    assert.ok(env.WORKERS_CI_BRANCH === 'main', 'Only main can deploy Waystone.')
    approved = env.WAYSTONE_FREE_ACCOUNT_ID
    assert.ok(/^[a-f0-9]{32}$/.test(approved ?? ''), 'Set WAYSTONE_FREE_ACCOUNT_ID after verifying Free.')
    account ??= approved
    assert.ok(account === approved, 'Cloudflare selected an account other than the approved Free account.')
    vars = { ...config.vars, DISCORD_CLIENT_ID: env.DISCORD_CLIENT_ID, SUPPORT_EMAIL: env.SUPPORT_EMAIL }
  } else {
    assert.ok(env.WORKERS_CI !== '1', 'Use npm run deploy:git in Workers Builds.')
  }
  checkConfig({ ...config, vars })
  const args = [
    '--var',
    'DISCORD_CLIENT_ID:' + vars.DISCORD_CLIENT_ID,
    '--var',
    'SUPPORT_EMAIL:' + vars.SUPPORT_EMAIL,
  ]
  return { account, approved, args }
}

export async function checkAccount(account, readToken, confirm, request = fetch) {
  assert.match(account ?? '', /^[a-f0-9]{32}$/, 'Set CLOUDFLARE_ACCOUNT_ID to the dedicated Free account.')
  assert.ok(readToken, 'Set CF_BILLING_READ_TOKEN for the read-only subscription check.')
  assert.equal(
    confirm,
    account,
    'Verify Workers Free in the dashboard and pass that account ID to npm run deploy -- <id>.',
  )
  const response = await request(
    'https://api.cloudflare.com/client/v4/accounts/' + account + '/subscriptions',
    {
      headers: { Authorization: 'Bearer ' + readToken },
      redirect: 'error',
    },
  )
  assert.ok(response.ok, 'Could not verify Cloudflare subscriptions.')
  const { success, result, result_info } = await response.json()
  assert.ok(
    success === true &&
      Array.isArray(result) &&
      (result_info?.total_pages ?? 1) <= 1 &&
      (result_info?.total_count ?? result.length) <= result.length,
    'Incomplete Cloudflare subscription response.',
  )
  for (const sub of result) {
    if (['Cancelled', 'Expired'].includes(sub?.state)) continue
    assert.ok(
      sub?.rate_plan?.id === 'free' && sub.state === 'Provisioned' && sub.price === 0,
      'Paid or unrecognized subscription. Deployment stopped.',
    )
  }
}
