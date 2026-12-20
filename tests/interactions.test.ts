import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Env } from '../src/server/env'
import { interactions } from '../src/server/interactions'

const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('hex')
const endpoint = 'https://worker.example/api/interactions'
const ping = { application_id: '101', type: 1 }
const command = {
  ...ping,
  type: 2,
  id: '52',
  token: 'test-token',
  data: { type: 4, name: 'Play' },
  guild_id: '33',
  channel_id: '71',
  member: { user: { id: '17' } },
}
const slash = { type: 1, name: 'join-as-gm' }
const callback = { id: command.id, type: 2, activity_instance_id: 'i-test_123' }
const resource = { type: 12, activity_instance: { id: callback.activity_instance_id } }

async function signed(payload: unknown, offset = 0) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const timestamp = String(Math.floor(Date.now() / 1000) + offset)
  const signature = await crypto.subtle.sign('Ed25519', keys.privateKey, Buffer.from(timestamp + body))
  return new Request(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Signature-Ed25519': Buffer.from(signature).toString('hex'),
      'X-Signature-Timestamp': timestamp,
    },
    body,
  })
}

function setup(t: TestContext, reply = () => Response.json({ interaction: callback, resource })) {
  const launches: unknown[] = []
  const discord = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://discord.com/api/v10/interactions/52/test-token/callback?with_response=true')
    assert.equal(init.method, 'POST')
    assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json')
    assert.deepEqual(JSON.parse(String(init.body)), { type: 12 })
    return reply()
  })
  const env = {
    DISCORD_CLIENT_ID: ping.application_id,
    DISCORD_PUBLIC_KEY: publicKey,
    QUOTA: {
      idFromName: (name: string) => name,
      get: () => ({
        async fetch(url: string, init: RequestInit) {
          assert.equal(url, 'https://quota/launch')
          assert.equal(init.method, 'POST')
          launches.push(JSON.parse(String(init.body)))
          return new Response(null, { status: 204 })
        },
      }),
    },
  } as unknown as Env
  return { env, discord, launches }
}

test('signed PING authenticates the exact bytes including whitespace and Unicode', async (t) => {
  const { env, discord } = setup(t)
  const response = await interactions(
    await signed(JSON.stringify({ ...ping, note: 'Élodie 🧙' }, null, 2)),
    env,
  )
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { type: 1 })
  assert.equal(discord.mock.callCount(), 0)
})

test('missing keys, missing or tampered signatures, altered bytes and old or future timestamps fail closed', async (t) => {
  const { env, discord } = setup(t)
  assert.equal(
    (await interactions(await signed(command), { ...env, DISCORD_PUBLIC_KEY: undefined })).status,
    503,
  )
  const missing = await signed(command)
  missing.headers.delete('X-Signature-Ed25519')
  const invalid = await signed(command)
  invalid.headers.set('X-Signature-Ed25519', '0'.repeat(128))
  const tampered = new Request(endpoint, {
    headers: (await signed(command)).headers,
    method: 'POST',
    body: JSON.stringify(command) + ' ',
  })
  for (const request of [missing, invalid, tampered, await signed(command, -600), await signed(command, 600)])
    assert.equal((await interactions(request, env)).status, 401)
  const large = await signed('x'.repeat(65537))
  assert.equal((await interactions(large, env)).status, 413)
  assert.equal(discord.mock.callCount(), 0)
})

test('rejects malformed, cross-application and unsupported commands before calling Discord', async (t) => {
  const { env, discord } = setup(t)
  for (const payload of [
    '{',
    null,
    { ...ping, application_id: '402' },
    { ...command, application_id: null },
    { ...command, type: 3 },
    { ...command, data: null },
    { ...command, data: { ...slash, name: 'other' } },
    { ...command, guild_id: null, data: slash },
    { ...command, guild_id: '' },
    { ...command, channel_id: null },
    { ...command, member: null },
    { ...command, member: { user: { id: 17 } } },
    { ...command, id: null },
    { ...command, token: null },
    { ...command, token: '../invalid' },
  ])
    assert.equal((await interactions(await signed(payload), env)).status, 400)
  assert.equal(discord.mock.callCount(), 0)
})

test('a private launch can open the frame to resume a session without binding an unverified table', async (t) => {
  const { env, discord, launches } = setup(t)
  for (const guild_id of [undefined, null]) {
    const response = await interactions(await signed({ ...command, guild_id, member: undefined }), env)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { type: 12 })
  }
  assert.equal(discord.mock.callCount(), 0)
  assert.deepEqual(launches, [])
})

test('server commands bind the source member and channel to the returned instance, with GM intent only for /join-as-gm', async (t) => {
  const { env, discord, launches } = setup(t)
  for (const data of [command.data, slash]) {
    const response = await interactions(await signed({ ...command, data }), env)
    assert.equal(response.status, 202)
    assert.equal(response.body, null)
  }
  assert.equal(discord.mock.callCount(), 2)
  assert.deepEqual(
    launches,
    [false, true].map((gmCommand) => ({
      userId: '17',
      instanceId: callback.activity_instance_id,
      guildId: '33',
      channelId: '71',
      gmCommand,
    })),
  )
})

test('either documented callback instance ID field is sufficient', async (t) => {
  const replies = [{ interaction: callback }, { interaction: { id: command.id, type: 2 }, resource }]
  const { env, launches } = setup(t, () => Response.json(replies.shift()))
  for (let i = 0; i < 2; i++) assert.equal((await interactions(await signed(command), env)).status, 202)
  assert.equal(launches.length, 2)
})

test('failed or unrelated callbacks cannot record a launch or reveal upstream errors', async (t) => {
  const replies = [
    null,
    { interaction: null },
    { interaction: { ...callback, id: '53' } },
    { interaction: { ...callback, activity_instance_id: null } },
    { interaction: { ...callback, activity_instance_id: 'bad/path' } },
    { interaction: { ...callback, activity_instance_id: 'other' }, resource },
    { interaction: callback, resource: { ...resource, type: 4 } },
  ]
  const { env, launches } = setup(t, () => {
    if (replies.length) return Response.json(replies.shift())
    throw new Error(command.token)
  })
  const count = replies.length + 1
  for (let i = 0; i < count; i++) {
    const response = await interactions(await signed(command), env)
    assert.equal(response.status, 502)
    assert.equal(await response.text(), '')
  }
  assert.deepEqual(launches, [])
})

test('an unsuccessful Discord callback status cannot authorize a launch', async (t) => {
  const { env, launches } = setup(t, () => Response.json({ interaction: callback }, { status: 429 }))
  assert.equal((await interactions(await signed(command), env)).status, 502)
  assert.deepEqual(launches, [])
})
