import assert from 'node:assert/strict'
import test from 'node:test'
import { configureEntry } from '../scripts/discord-entry.mjs'

const clientId = '123456789012345678'
const origin = 'https://waystone-rpgvtt.example.workers.dev'
const token = 'dummy-credential'
const entry = { id: '17', type: 4, name: 'Play', handler: 2 }
const enable = ['--enable', origin]
const base = 'https://discord.com/api/v10/applications/'
const path = clientId + '/commands'

function setup() {
  const app = { id: clientId, interactions_endpoint_url: origin + '/api/interactions' }
  const commands: Array<Record<string, unknown>> = [{ ...entry }, { id: '18', type: 1, name: 'unrelated' }]
  const writes: string[] = []
  async function request(url: string, init: RequestInit) {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bot ' + token)
    assert.equal(init.redirect, 'error')
    if (init.method === 'GET') {
      if (url === base + '@me') return Response.json(app)
      assert.equal(url, base + path)
      return Response.json(commands)
    }
    writes.push(init.method!)
    const body = init.body && JSON.parse(String(init.body))
    switch (init.method) {
      case 'POST':
        assert.equal(url, base + path)
        assert.equal(body.type, 1)
        assert.equal(body.name, 'join-as-gm')
        assert.deepEqual(body.contexts, [0])
        commands.push({ id: '19', ...body })
        return Response.json(commands.at(-1), { status: 201 })
      case 'PATCH':
        assert.equal(url, base + path + '/17')
        assert.deepEqual(Object.keys(body), ['handler'])
        return Response.json(Object.assign(commands[0], body))
      case 'DELETE':
        assert.equal(url, base + path + '/19')
        commands.pop()
        return new Response(null, { status: 204 })
      default:
        assert.fail('Unexpected Discord request')
    }
  }
  return {
    app,
    commands,
    writes,
    run: (args: string[]) => configureEntry(args, { clientId, token, request }),
  }
}

test('Discord setup and restore are repeatable and preserve custom entry names and other commands', async () => {
  const { commands, writes, run } = setup()
  const original = structuredClone(commands)
  assert.match(await run([]), /Discord handles/)
  assert.deepEqual(writes, [])
  await run(enable)
  await run(enable)
  assert.match(await run(['--status']), /Waystone handles/)
  assert.deepEqual(commands[0], { ...entry, handler: 1 })
  assert.deepEqual(writes, ['POST', 'PATCH'])
  await run(['--restore'])
  await run(['--restore'])
  assert.deepEqual(writes, ['POST', 'PATCH', 'PATCH', 'DELETE'])
  assert.deepEqual(commands, original)
})

test('Discord setup rejects the wrong app, endpoint, ambiguous entries and command collisions before writes', async () => {
  const { app, commands, writes, run } = setup()
  await assert.rejects(run(['--enable', 'https://wrong.example.org']), /Use --status/)
  await assert.rejects(run(['--enable', origin + '/api/interactions']), /Use --status/)
  await assert.rejects(run(['--enable', 'https://wrong.example.workers.dev']), /Developer Portal/)
  app.id = '987654321098765432'
  await assert.rejects(run(enable), /different application/)
  app.id = clientId
  commands.push({ ...entry, id: '20' })
  await assert.rejects(run(enable), /one Activity entry point/)
  commands.pop()
  commands.push({ type: 1, name: 'join-as-gm', description: 'Unrelated' })
  await assert.rejects(run(enable), /unrelated/)
  await run(['--restore'])
  assert.deepEqual(writes, [])
})

test('Discord setup keeps credentials and provider error bodies out of errors', async () => {
  const request = async () => new Response(token, { status: 401 })
  await assert.rejects(
    configureEntry(enable, { clientId, token, request }),
    (error: Error) => error.message.includes('401') && !error.message.includes(token),
  )
})
