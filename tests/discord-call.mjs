import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import { unstable_startWorker } from 'wrangler'

// Intercept all Worker subrequests. No test credentials leave the local runtime.
async function discord(request, voice) {
  const url = new URL(request.url)
  assert.equal(url.origin, 'https://discord.com')
  const callback = /^\/api\/v10\/interactions\/(\d+)\/test-(\d+)\/callback$/.exec(url.pathname)
  if (callback && request.method === 'POST' && url.search === '?with_response=true') {
    assert.deepEqual(await request.json(), { type: 12 })
    const instanceId = callback[2] === '49' ? 'i-server' : 'i-call-' + callback[2]
    return Response.json({
      interaction: { id: callback[1], type: 2, activity_instance_id: instanceId },
      resource: { type: 12, activity_instance: { id: instanceId } },
    })
  }
  const authorization = request.headers.get('Authorization')
  if (url.pathname === '/api/v10/oauth2/token') return Response.json({ access_token: 'owner' })
  if (authorization === 'Bearer owner' && url.pathname === '/api/v10/users/@me')
    return Response.json({ id: '29' })
  if (authorization === 'Bearer owner' && url.pathname === '/api/v10/users/@me/guilds')
    return Response.json([{ id: '51', owner: true }])
  const user = /^Bearer (\d+)$/.exec(authorization ?? '')
  if (url.pathname === '/api/v10/oauth2/@me' && user)
    return Response.json({
      application: { id: '101' },
      user: { id: user[1], username: 'Player ' + user[1] },
      expires: new Date(Date.now() + 3600000).toISOString(),
    })

  const instance = /^\/api\/v10\/applications\/101\/activity-instances\/(i-call-\d+|i-server)$/.exec(
    url.pathname,
  )
  if (instance && authorization === 'Bot test-bot-token') {
    if (instance[1] === 'i-server' && voice.closed) return new Response(null, { status: 404 })
    return Response.json({
      application_id: '101',
      instance_id: instance[1],
      location:
        instance[1] === 'i-server'
          ? { kind: 'gc', guild_id: '51', channel_id: '27' }
          : { kind: 'pc', channel_id: '98' },
      users: instance[1] === 'i-server' ? voice.users : ['18', '29', '39', '49'],
    })
  }
  return new Response(null, { status: 404 })
}

const origin = 'https://101.discordsays.com'
const nextEvent = (socket, type) => once(socket, type, { signal: AbortSignal.timeout(5000) })

async function snapshot(socket) {
  const [event] = await nextEvent(socket, 'message')
  const message = JSON.parse(event.data)
  assert.equal(message.type, 'snapshot')
  return message.data
}

export async function testDiscordCall() {
  await runDiscord(false)
  await runDiscord(true)
}

async function runDiscord(withInteractions) {
  const voice = { users: ['18', '29', '39', '49'], closed: false }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const vars = {
    DISCORD_CLIENT_ID: '101',
    DISCORD_BOT_TOKEN: 'test-bot-token',
    SESSION_SECRET: 'test-only-session-signing-key-with-32-bytes',
    LOCAL_DEV: 'false',
  }
  if (withInteractions)
    vars.DISCORD_PUBLIC_KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex')
  const worker = await unstable_startWorker({
    config: 'wrangler.jsonc',
    bindings: Object.fromEntries(
      Object.entries(vars).map(([name, value]) => [name, { type: 'plain_text', value }]),
    ),
    dev: {
      server: { hostname: '127.0.0.1', port: 0 },
      persist: false,
      watch: false,
      inspector: false,
      logLevel: 'error',
      outboundService: (request) => discord(request, voice),
    },
  })
  const host = (await worker.url).host
  const sockets = []

  async function launch(userId, data) {
    const body = JSON.stringify({
      id: '14900000000000000' + userId,
      application_id: '101',
      type: 2,
      data,
      token: 'test-' + userId,
      guild_id: '51',
      channel_id: '27',
      member: { user: { id: userId } },
    })
    const timestamp = String(Math.floor(Date.now() / 1000))
    const response = await fetch('http://' + host + '/api/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Signature-Timestamp': timestamp,
        'X-Signature-Ed25519': sign(null, Buffer.from(timestamp + body), privateKey).toString('hex'),
      },
      body,
    })
    assert.equal(response.status, 202, 'Discord must receive an acknowledgement for the launch')
  }

  async function session(userId, instanceId, expected = 200, previous) {
    const response = await fetch('http://' + host + '/api/session', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(previous && { Cookie: previous }) },
      body: JSON.stringify({ token: userId, instanceId, mobile: false }),
    })
    assert.equal(response.status, expected, await response.text())
    const cookie = response.headers.get('Set-Cookie')
    if (expected !== 200) return assert.equal(cookie, null)
    assert.ok(cookie?.startsWith('__Host-table='))
    return cookie.split(';')[0]
  }

  async function join(cookie) {
    const socket = new WebSocket('ws://' + host + '/api/ws', { headers: { Origin: origin, Cookie: cookie } })
    sockets.push(socket)
    return { socket, data: await snapshot(socket) }
  }

  try {
    if (!withInteractions) {
      // Start on the ordinary server table, with no public key or app handler.
      const ownerCookie = await session('18', 'i-server')
      const original = await join(ownerCookie)
      const playerCookie = await session('29', 'i-server')
      const player = await join(playerCookie)
      assert.equal(original.data.me.gm, false)
      voice.users = ['29']
      await session('39', 'i-call-18', 403, ownerCookie)
      const privateCookie = await session('18', 'i-call-18', 200, ownerCookie)
      const gm = await join(privateCookie)
      assert.equal(gm.data.gmOnly, true)
      assert.equal(gm.data.me.gm, true)
      assert.equal(gm.data.scene.id, original.data.scene.id)
      await session('29', 'i-call-18', 403, playerCookie)

      // The original open frame can edit and upload even if the user left voice.
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      )
      const upload = (cookie) =>
        fetch('http://' + host + '/api/assets?kind=background&sceneId=' + gm.data.scene.id, {
          method: 'POST',
          headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'image/png' },
          body: png,
        })
      const uploaded = await upload(ownerCookie)
      assert.equal(uploaded.status, 201)
      const { asset } = await uploaded.json()
      voice.closed = true
      const reconnected = await join(ownerCookie)
      assert.equal(reconnected.data.me.gm, true)
      assert.equal(reconnected.data.gmOnly, true)
      assert.equal(reconnected.data.scene.id, player.data.scene.id)
      assert.ok(reconnected.data.assets.some((a) => a.id === asset.id))
      assert.equal((await upload(playerCookie)).status, 403)
      await session('18', 'i-server', 403)
      await session('29', 'i-server', 403, playerCookie)
      await session('18', 'i-server', 200, ownerCookie)
      const revoked = nextEvent(reconnected.socket, 'message')
      gm.socket.send(
        JSON.stringify({
          type: 'command',
          id: 'leave-gm',
          revision: reconnected.data.revision,
          sceneId: gm.data.scene.id,
          command: { type: 'stepDown' },
        }),
      )
      assert.equal(JSON.parse((await revoked)[0].data).type, 'gmRevoked')
      await session('18', 'i-call-18', 403, ownerCookie)
      await session('18', 'i-call-18', 403, privateCookie)
      await session('18', 'i-server', 403, ownerCookie)
      assert.equal((await upload(ownerCookie)).status, 403)
      console.log(
        'Voice to private session without setup, shared table, post-voice upload, reconnect and revocation passed',
      )
      return
    }
    await launch('18', { type: 4, name: 'launch' })
    // Both account and instance must match the signed server launch.
    await session('29', 'i-call-18', 403)
    await session('18', 'i-call-29', 403)
    const gm = await join(await session('18', 'i-call-18'))
    assert.equal(gm.data.me.gm, true)
    assert.equal(gm.data.gmOnly, true)
    await session('18', 'i-call-18')

    const playerCookie = await session('29', 'i-server')
    const player = await join(playerCookie)
    assert.equal(player.data.me.gm, false)
    assert.equal(player.data.gmOnly, false)
    assert.equal(player.data.members.find((member) => member.id === '18')?.gm, true)
    assert.equal(player.data.scene.id, gm.data.scene.id)

    await launch('39', { type: 1, name: 'join-as-gm' })
    await session('39', 'i-call-39', 403)

    const revoked = nextEvent(gm.socket, 'close')
    const update = snapshot(player.socket)
    gm.socket.send(
      JSON.stringify({
        type: 'command',
        id: 'step-down',
        revision: player.data.revision,
        sceneId: gm.data.scene.id,
        command: { type: 'stepDown' },
      }),
    )
    const [[closed], table] = await Promise.all([revoked, update])
    assert.equal(closed.code, 4003)
    assert.equal(
      table.members.some((member) => member.gm),
      false,
    )
    await session('18', 'i-call-18', 403)
    // An earlier denied claim cannot silently succeed once the role is vacant.
    await session('39', 'i-call-39', 403)
    // Discord can also run the slash command directly in the original guild.
    await launch('49', { type: 1, name: 'join-as-gm' })
    const replacement = await join(await session('49', 'i-server'))
    assert.equal(replacement.data.scene.id, gm.data.scene.id)
    assert.equal(replacement.data.me.gm, true)
    assert.equal(replacement.data.gmOnly, true)
    const resetNotice = nextEvent(replacement.socket, 'message')
    const changed = snapshot(player.socket)
    const result = await fetch('http://' + host + '/api/reset', {
      method: 'POST',
      headers: { Origin: origin, Cookie: playerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'test-owner-code' }),
    })
    assert.equal(result.status, 200)
    assert.deepEqual(JSON.parse((await resetNotice)[0].data), { type: 'gmRevoked' })
    assert.equal(
      (await changed).members.some((m) => m.gm),
      false,
    )
    await session('49', 'i-server', 403)
    console.log(
      'Signed server launch, private call isolation, GM claim, reconnect, step-down and owner reset passed',
    )
  } finally {
    for (const socket of sockets) socket.close()
    await worker.dispose()
  }
}
