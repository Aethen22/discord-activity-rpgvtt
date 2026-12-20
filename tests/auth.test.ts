import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  AccessError,
  exchange,
  instance,
  localIdentity,
  localMode,
  makeCookie,
  sessionFor,
  signIn,
  verifyOwner,
} from '../src/server/auth'
import type { Env } from '../src/server/env'
import worker from '../src/server/index'

// These tests use dummy credentials and replace every Discord request in-process.
const env = {
  DISCORD_CLIENT_ID: '101',
  DISCORD_CLIENT_SECRET: 'test-client-secret',
  DISCORD_BOT_TOKEN: 'test-bot-token',
  SESSION_SECRET: 'test-only-session-signing-key-with-32-bytes',
} as Env
const origin = 'https://101.discordsays.com/'
const api = 'https://discord.com/api/v10'
const session = {
  id: '18',
  name: 'Élodie 🧙',
  mobile: false,
  guildId: '51',
  channelId: '27',
  instanceId: 'i-test_123',
  expiresAt: Date.now() + 60_000,
}
const auth = {
  application: { id: env.DISCORD_CLIENT_ID },
  user: { id: session.id, global_name: session.name, username: 'testplayer' },
  expires: new Date(session.expiresAt).toISOString(),
}
const current = {
  location: { kind: 'gc', channel_id: session.channelId, guild_id: session.guildId },
  users: [session.id, '29'],
}
const privateCall = {
  location: { kind: 'pc', channel_id: session.channelId },
  users: current.users,
}
const activity = '/applications/101/activity-instances/i-test_123'

type Expected = { path: string; result: unknown; authorization?: string; status?: number }

function mockDiscord(t: TestContext, ...requests: Expected[]) {
  let index = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const expected = requests[index++]
    assert.ok(expected, 'Unexpected request')
    assert.equal(url, api + expected.path)
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), expected.authorization ?? null)
    if (expected.path === '/oauth2/token') {
      assert.equal(init.method, 'POST')
      assert.equal(headers.get('Content-Type'), 'application/x-www-form-urlencoded')
      assert.ok(init.body instanceof URLSearchParams)
      assert.deepEqual(Object.fromEntries(init.body), {
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: 'code with & symbols',
      })
    }
    return Response.json(expected.result, { status: expected.status ?? 200 })
  })
  t.after(() => assert.equal(index, requests.length))
}

function request(cookie: string) {
  return new Request(origin, { headers: { Cookie: cookie } })
}

const denied = (status: number) => (error: unknown) => error instanceof AccessError && error.status === status

test('test seats require the explicit local flag and loopback hostname', () => {
  const local = { ...env, LOCAL_DEV: 'true' }
  const url = new URL('http://127.0.0.1:8787/?seat=3&room=72&mobile=1')
  assert.equal(localMode(url, local), true)
  assert.equal(localMode(new URL('http://localhost:8787'), local), true)
  assert.equal(localMode(url, env), false)
  assert.equal(localMode(new URL(origin), local), false)
  assert.equal(localMode(new URL('https://localhost.example.com'), local), false)
  assert.deepEqual(localIdentity(url), {
    id: '3',
    name: 'Robin',
    owner: false,
    channelId: '72',
    mobile: true,
  })
  assert.equal(localIdentity(new URL('http://localhost:8787/')).owner, true)
  for (const invalid of ['?seat=0', '?seat=1.5', '?seat=9', '?room=x']) {
    assert.throws(() => localIdentity(new URL(invalid, url)), denied(403))
  }
})

test('signed sessions survive cookie packing and retain Unicode names and verified channel', async () => {
  const cookie = await makeCookie(session, env)
  for (const flag of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=None', 'Partitioned']) {
    assert.ok(cookie.split('; ').includes(flag))
  }
  assert.ok(cookie.startsWith('__Host-table='))
  assert.ok(!cookie.toLowerCase().includes('domain='))
  const header = 'other=a; ' + cookie.split(';')[0] + '; more=b'
  assert.deepEqual(await sessionFor(request(header), env), session)
})

test('absent, expired, malformed or incorrectly signed tickets cannot authenticate', async () => {
  const expired = await makeCookie({ ...session, expiresAt: Date.now() - 1 }, env)
  const wrongKey = await makeCookie(session, {
    ...env,
    SESSION_SECRET: 'other-test-only-signing-key-with-32-bytes',
  })
  for (const invalid of ['', expired, wrongKey, '__Host-table=abc.zz', '__Host-table=!!!.%%%']) {
    await assert.rejects(sessionFor(request(invalid), env), denied(401))
  }
  await assert.rejects(makeCookie(session, { ...env, SESSION_SECRET: '' }), denied(503))
})

test('sign-in obtains identity, membership and channel from Discord, independent of user-supplied role and channel', async (t) => {
  mockDiscord(
    t,
    { path: '/oauth2/@me', authorization: 'Bearer access', result: auth },
    { path: activity, authorization: 'Bot test-bot-token', result: current },
  )
  const cookie = await signIn(
    {
      instanceId: session.instanceId,
      token: 'access',
      mobile: true,
      owner: true,
      id: '99',
      channelId: '88',
    },
    env,
  )
  assert.deepEqual(await sessionFor(request(cookie), env), { ...session, mobile: true })
})

test('embedded sign-in checks the proxy origin and returns the support address with a signed cookie', async (t) => {
  mockDiscord(
    t,
    { path: '/oauth2/@me', authorization: 'Bearer access', result: auth },
    { path: activity, authorization: 'Bot test-bot-token', result: current },
  )
  const post = (origin: string) =>
    worker.fetch(
      new Request('https://worker.example.org/.proxy/api/session', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'access', instanceId: session.instanceId }),
      }),
      { ...env, SUPPORT_EMAIL: 'help@example.org' },
    )
  const wrongApp = await post('https://202.discordsays.com')
  assert.equal(wrongApp.status, 403)
  assert.equal(wrongApp.headers.has('Set-Cookie'), false)
  const before = Date.now()
  const response = await post('https://101.discordsays.com')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, support: 'help@example.org' })
  const { serverJoinedAt, ...ticket } = await sessionFor(request(response.headers.get('Set-Cookie')!), env)
  assert.ok(serverJoinedAt && serverJoinedAt >= before && serverJoinedAt <= Date.now())
  assert.deepEqual(ticket, session)
})

test('a private continuation cannot extend the signed desktop session or use another account or call', async (t) => {
  const login = { path: '/oauth2/@me', authorization: 'Bearer access', result: auth }
  const call = { path: activity, authorization: 'Bot test-bot-token', result: privateCall }
  const gmSource = { guildId: '55', channelId: '78' }
  const previous = {
    ...session,
    ...gmSource,
    instanceId: 'i-server',
    expiresAt: session.expiresAt - 15_000,
    serverJoinedAt: Date.now(),
  }
  const wrong = [
    { ...previous, id: 'other' },
    { ...previous, mobile: true },
    { ...previous, expiresAt: Date.now() - 1 },
    { ...previous, guildId: null, gmSource },
  ]
  mockDiscord(t, ...Array.from({ length: wrong.length + 1 }, () => [login, call]).flat())
  const data = {
    token: 'access',
    instanceId: session.instanceId,
    channelId: '99',
    guildId: '99',
    first: true,
  }
  for (const prior of wrong) {
    const cookie = await makeCookie(prior, env)
    await assert.rejects(signIn(data, env, request(cookie)), denied(403))
  }
  const linked = {
    ...env,
    TABLES: {
      idFromName: (key: string) => key,
      get: (channelId: string) => ({
        fetch: async (url: string, init: RequestInit) => {
          assert.equal(channelId, gmSource.channelId)
          assert.equal(url, 'https://table/__join-gm')
          assert.deepEqual(JSON.parse(String(init.body)), {
            id: session.id,
            name: session.name,
            channelId,
            first: false,
            serverJoinedAt: previous.serverJoinedAt,
          })
          return new Response(null, { status: 204 })
        },
      }),
    },
  } as unknown as Env
  const cookie = await signIn(data, linked, request(await makeCookie(previous, env)))
  assert.deepEqual(await sessionFor(request(cookie), env), {
    ...session,
    guildId: null,
    gmSource,
    expiresAt: previous.expiresAt,
  })
})

test('invalid request parameters fail before contacting Discord', async (t) => {
  mockDiscord(t)
  for (const code of ['', undefined, true, 'x'.repeat(513)])
    await assert.rejects(exchange(code, env), denied(400))
  await assert.rejects(signIn({ token: 1 }, env), denied(400))
  await assert.rejects(instance('', env, session.id), denied(403))
})

test('OAuth credentials for another application or missing a user cannot start a session', async (t) => {
  mockDiscord(
    t,
    { path: '/oauth2/@me', authorization: 'Bearer access', result: { ...auth, application: { id: '202' } } },
    { path: '/oauth2/@me', authorization: 'Bearer access', result: { ...auth, user: undefined } },
  )
  for (let i = 0; i < 2; i++) {
    await assert.rejects(signIn({ instanceId: session.instanceId, token: 'access' }, env), denied(403))
  }
})

test('private calls normalize a missing guild and cannot choose a server or use owner recovery', async (t) => {
  mockDiscord(
    t,
    { path: '/oauth2/@me', authorization: 'Bearer access', result: auth },
    { path: activity, authorization: 'Bot test-bot-token', result: privateCall },
    {
      path: activity,
      authorization: 'Bot test-bot-token',
      result: { ...privateCall, location: { ...privateCall.location, guild_id: null } },
    },
  )
  const gmSource = { guildId: '51', channelId: '88' }
  await assert.rejects(
    signIn({ token: 'access', instanceId: session.instanceId, ...gmSource, gmSource, owner: true }, env),
    denied(403),
  )
  const verified = { ...session, guildId: null, gmSource }
  const cookie = await makeCookie(verified, env)
  assert.deepEqual(await instance(verified.instanceId, env, verified.id), {
    guildId: null,
    channelId: session.channelId,
  })
  await assert.rejects(verifyOwner('code', verified, env), denied(403))
  const reset = await worker.fetch(
    new Request(origin + '.proxy/api/reset', {
      method: 'POST',
      headers: { Origin: new URL(origin).origin, Cookie: cookie.split(';')[0] },
    }),
    env,
  )
  assert.equal(reset.status, 403)
})

test('a late launch callback still links the verified private session to the original table on desktop', async (t) => {
  const identity = { path: '/oauth2/@me', authorization: 'Bearer access', result: auth }
  const active = { path: activity, authorization: 'Bot test-bot-token', result: privateCall }
  mockDiscord(t, identity, active, identity, active)
  let lookups = 0
  let claims = 0
  const gmSource = { guildId: '51', channelId: '88' }
  const configured = {
    ...env,
    DISCORD_PUBLIC_KEY: '1'.repeat(64),
    QUOTA: {
      idFromName: () => 'global',
      get: () => ({
        fetch: async () =>
          ++lookups === 1
            ? new Response(null, { status: 404 })
            : Response.json({ ...gmSource, gmCommand: false, first: true }),
      }),
    },
    TABLES: {
      idFromName: (key: string) => key,
      get: (key: string) => ({
        fetch: async () => {
          assert.equal(key, gmSource.channelId)
          claims++
          return new Response(null, { status: 204 })
        },
      }),
    },
  } as unknown as Env
  const data = { token: 'access', instanceId: session.instanceId }
  const cookie = await signIn(data, configured)
  assert.deepEqual(await sessionFor(request(cookie), configured), { ...session, guildId: null, gmSource })
  assert.equal(lookups, 2)
  await assert.rejects(signIn({ ...data, mobile: true }, configured), denied(403))
  assert.equal(claims, 1)
})

test('connections stay with the verified channel across launches and reject changed membership or location', async (t) => {
  const anotherCall = { ...privateCall, location: { ...privateCall.location, channel_id: '98' } }
  const responses = [current, current, privateCall, anotherCall, current, { ...privateCall, users: [] }]
  mockDiscord(
    t,
    ...responses.map((result, i) => ({
      path: i === 1 ? '/applications/101/activity-instances/i-relaunch' : activity,
      authorization: 'Bot test-bot-token',
      result,
    })),
  )
  const tables = {
    idFromName: (key: string) => key,
    get: (key: string) => ({
      fetch: async (_url: string, init: RequestInit) => {
        const actor = JSON.parse(decodeURIComponent(new Headers(init.headers).get('x-table-user')!))
        return Response.json({ key, gmOnly: actor.gmOnly, owner: actor.owner })
      },
    }),
  } as unknown as Env['TABLES']
  async function connect(guildId: string | null, instanceId = session.instanceId) {
    const gmSource = guildId ? undefined : { guildId: '51', channelId: '88' }
    const cookie = await makeCookie({ ...session, guildId, instanceId, gmSource }, env)
    return worker.fetch(
      new Request(origin + '.proxy/api/ws?room=99&private=1', {
        headers: { Origin: new URL(origin).origin, Cookie: cookie.split(';')[0], Upgrade: 'websocket' },
      }),
      { ...env, TABLES: tables },
    )
  }
  for (const id of [session.instanceId, 'i-relaunch']) {
    assert.deepEqual(await (await connect(session.guildId, id)).json(), {
      key: '27',
      gmOnly: false,
      owner: false,
    })
  }
  assert.deepEqual(await (await connect(null)).json(), {
    key: '88',
    gmOnly: true,
    owner: false,
  })
  for (let i = 0; i < 3; i++) assert.equal((await connect(null)).status, 403)
})

test('nonparticipants and inconsistent or incomplete Discord locations are rejected', async (t) => {
  const responses = [
    { ...current, users: ['78'] },
    { ...privateCall, users: ['78'] },
    { ...current, location: { channel_id: '13' } },
    { ...current, location: { kind: 'gc', channel_id: '13' } },
    { ...current, location: { ...current.location, channel_id: 'invalid' } },
    { ...current, location: { ...current.location, kind: 'pc' } },
    { ...privateCall, location: { kind: 'pc' } },
    { ...privateCall, location: { kind: 'pc', channel_id: 27 } },
    { ...privateCall, location: { kind: 'unknown', channel_id: '27' } },
  ]
  mockDiscord(
    t,
    ...responses.map((result) => ({ path: activity, authorization: 'Bot test-bot-token', result })),
  )
  for (const _ of responses) await assert.rejects(instance(session.instanceId, env, session.id), denied(403))
})

test('Discord authorization errors and rate limits fail closed without leaking provider responses', async (t) => {
  mockDiscord(
    t,
    ...[401, 429, 500].map((status) => ({ path: '/oauth2/token', status, result: { info: 'sensitive' } })),
  )
  for (const code of [403, 429, 403]) {
    await assert.rejects(
      exchange('code with & symbols', env),
      (err) => denied(code)(err) && !(err as Error).message.includes('sensitive'),
    )
  }
})

test('server recovery requires fresh authorization for the same user and exact server owner flag', async (t) => {
  const token = { path: '/oauth2/token', result: { access_token: 'fresh' } }
  const me = { path: '/users/@me', authorization: 'Bearer fresh', result: { id: session.id } }
  const guilds = (id: string, owner: boolean) => ({
    path: '/users/@me/guilds',
    authorization: 'Bearer fresh',
    result: [{ id, owner }],
  })
  mockDiscord(
    t,
    token,
    { ...me, result: { id: '45' } },
    token,
    me,
    guilds('55', true),
    token,
    me,
    guilds(session.guildId, false),
    token,
    me,
    guilds(session.guildId, true),
  )
  const verify = () => verifyOwner('code with & symbols', session, env)
  await assert.rejects(verify(), denied(403))
  await assert.rejects(verify(), denied(403))
  await assert.rejects(verify(), denied(403))
  await verify()
})
