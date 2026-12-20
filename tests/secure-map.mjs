// Exercise the real Worker and SQLite-backed table through a disposable channel.
// Check the bytes available to each user independently of the visible fog overlay.
export async function testSecureMap(page) {
  const result = await page.evaluate(async () => {
    function check(ok, label) {
      if (!ok) throw new Error('Protected map: ' + label)
    }
    async function until(test, label) {
      const deadline = performance.now() + 7000
      while (!test()) {
        check(performance.now() < deadline, 'timeout waiting for ' + label)
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    const clients = new Set()
    function endpoint(id, path, query = {}) {
      return '/api/' + path + '?' + new URLSearchParams({ room: '61', seat: id, ...query })
    }
    async function join(id) {
      const ws = new WebSocket(location.origin.replace('http', 'ws') + endpoint(id, 'ws'))
      const client = { id, ws, replies: new Map(), previews: [] }
      clients.add(client)
      ws.onmessage = ({ data }) => {
        const m = JSON.parse(data)
        if (m.type === 'snapshot') client.data = m.data
        else if (m.id) client.replies.set(m.id, m)
        else if (m.type === 'preview') client.previews.push(m.event)
      }
      await until(() => client.data, 'join')
      return client
    }
    function send(client, message) {
      const { revision, scene } = client.data
      client.ws.send(JSON.stringify({ revision, sceneId: scene.id, ...message }))
    }
    async function sync(client) {
      await until(() => [...clients].every((c) => c.data.revision === client.data.revision), 'all snapshots')
    }
    async function act(client, command, denied = false) {
      const id = crypto.randomUUID()
      send(client, { type: 'command', id, command })
      await until(() => client.replies.has(id), command.type)
      const reply = client.replies.get(id)
      check(
        reply.type === (denied ? 'error' : 'ack'),
        command.type + ' ' + (reply.error || 'unexpectedly allowed'),
      )
      if (!denied) await sync(client)
      return reply
    }

    // Two differently colored rooms, with a wall, an ordinary door and a secret door.
    async function colorTile(color) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 48
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 48, 48)
      return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    }
    const left = await colorTile('#6ac884'),
      right = await colorTile('#313180')
    const tiles = Array.from({ length: 18 }, (_, i) => (i % 6 < 3 ? left : right))
    const directory = new DataView(new ArrayBuffer(8 + tiles.length * 2))
    directory.setUint32(0, 0x57534d31)
    directory.setUint16(4, 288)
    directory.setUint16(6, 144)
    tiles.forEach((tile, i) => directory.setUint16(8 + i * 2, tile.size))
    const packet = new Blob([directory.buffer, ...tiles])
    const features = {
      walls: true,
      objects: true,
      doors: true,
      windows: true,
      lighting: true,
      vision: true,
      fog: true,
      collision: true,
      darkvision: true,
      tokenLights: true,
      shared: false,
    }
    const lamp = { color: '#ffeebb', range: 4, intensity: 0.6, shadows: true, enabled: true }
    const environment = {
      features,
      ambient: '#ffffff',
      baked: false,
      lights: [{ ...lamp, id: 'hidden-light', x: 216, y: 72 }],
      barriers: ['upper', 'entry', 'hidden-portal'].map((id, i) => ({
        id,
        kind: i ? 'door' : 'wall',
        a: { x: 144, y: i * 48 },
        b: { x: 144, y: (i + 1) * 48 },
        sight: true,
        movement: true,
        open: false,
        locked: false,
        secret: i === 2,
      })),
    }
    function upload(client, kind, body, extra = {}) {
      const path = endpoint(client.id, 'assets', { kind, sceneId: client.data.scene.id, ...extra })
      return fetch(path, { method: 'POST', body })
    }
    function bundle(client, gridSize) {
      const grid = { ...client.data.scene.grid, kind: 'square', size: gridSize }
      const command = { type: 'importMap', environment, name: 'Two rooms', grid }
      const meta = new TextEncoder().encode(JSON.stringify({ revision: client.data.revision, command }))
      const header = new DataView(new ArrayBuffer(4))
      header.setUint32(0, meta.length)
      return upload(client, 'background', new Blob([header.buffer, meta, packet]), { bundle: 1 })
    }
    const get = (client, id, known) =>
      fetch(endpoint(client.id, 'assets/' + id, known ? { known } : {}), { cache: 'no-store' })
    async function expectMap(client, id, known) {
      const res = await get(client, id, known)
      check(res.ok && res.headers.get('Cache-Control')?.includes('no-store'), 'missing private map')
      const data = await res.arrayBuffer()
      const view = new DataView(data)
      check(view.getUint32(0) === 0x57534d31, 'map returned an original or unsupported container')
      let end = directory.byteLength
      for (let i = 0; i < tiles.length; i++) {
        const length = view.getUint16(8 + i * 2)
        check(length === (known === 'fffff' ? 1 : tiles[i].size), 'incorrect legacy preload at tile ' + i)
        if (length > 1) {
          const bytes = new Uint8Array(await tiles[i].arrayBuffer())
          check(
            bytes.every((v, n) => view.getUint8(end + n) === v),
            'incorrect tile data',
          )
          end += length
        }
      }
      check(end === data.byteLength, 'extra payload after legacy background')
    }

    try {
      const gm = await join(1)
      let a = await join(2)
      const b = await join(3)
      await until(() => gm.data.online.length === 3, 'connections')
      await act(gm, { type: 'claim' })
      const before = gm.data.revision
      check(!(await bundle(b, 48)).ok, 'a player imported a map')
      check(!(await bundle(gm, 0)).ok, 'invalid grid accepted')
      const imported = await bundle(gm, 48)
      check(imported.ok, 'valid import failed')
      const { asset, sceneId } = await imported.json()
      await until(() => gm.data.scenes.some((s) => s.id === sceneId), 'private scene creation')
      check(
        gm.data.revision === before + 2 && gm.data.scenes.length === 2 && gm.data.usedBytes === packet.size,
        'failed import left data or counted twice',
      )
      send(gm, { type: 'view', sceneId })
      await until(() => gm.data.scene.id === sceneId, 'private view')
      check(
        !a.data.scenes.some((s) => s.id === sceneId) && (await get(a, asset.id)).status === 404,
        'private map leaked',
      )
      await expectMap(gm, asset.id)

      async function place(client, tile, x) {
        const portrait = (await (await upload(client, 'token', tile)).json()).asset
        await until(() => gm.data.assets.some((o) => o.id === portrait.id), 'token upload')
        await act(gm, { type: 'place', assetId: portrait.id, position: { x, y: 72 } })
        return gm.data.scene.pieces.find((p) => p.assetId === portrait.id)
      }
      const hero = await place(a, left, 120)
      const enemy = await place(gm, right, 216)
      await act(gm, { type: 'senses', pieceId: hero.id, senses: { vision: 8, darkvision: 2, light: lamp } })
      await act(gm, { type: 'reveal' })
      const discoverable = JSON.stringify(a.data)
      for (const value of ['hidden-light', 'upper', 'hidden-portal', enemy.id, enemy.assetId])
        check(!discoverable.includes(value), 'private object in player snapshot')
      check(!a.data.scene.fog && !b.data.scene.fog, 'another player’s exploration history leaked')
      check((await get(a, enemy.assetId)).status === 404, 'unseen enemy image accessible')
      await expectMap(a, asset.id)
      await expectMap(a, asset.id, 'fffff')
      await expectMap(b, asset.id, '00000')
      await act(a, { type: 'door', id: 'hidden-portal' }, true)
      await act(b, { type: 'door', id: 'entry' }, true)
      await act(b, { type: 'tokenLight', pieceId: hero.id }, true)
      await act(a, { type: 'tokenLight', pieceId: hero.id })
      check(!gm.data.scene.pieces.find((p) => p.id === hero.id).senses.light.enabled, 'owner light toggle')
      // The first sample or a subsequent sample can hit a wall. Keep the
      // gesture alive so that the player can return to a legal destination.
      const drag = (x, start = false) =>
        send(a, { type: 'preview', event: { type: 'drag', start, position: { x, y: 72 }, pieceId: hero.id } })
      const drop = (x, denied = false) =>
        act(a, { type: 'move', position: { x, y: 72 }, pieceId: hero.id }, denied)
      const movedTo = (x) => gm.data.scene.pieces.find((p) => p.id === hero.id)?.x === x
      drag(168, true)
      drag(72)
      await drop(72)
      check(movedTo(72), 'blocked first sample cancelled the gesture')
      drag(72, true)
      drag(168)
      drag(120)
      await drop(120)
      check(movedTo(120), 'blocked intermediate sample cancelled the gesture')
      drag(168, true)
      const refused = await drop(168, true)
      check(/barrier/i.test(refused.error) && movedTo(120), 'closed door must reject the final drop')
      check(
        !gm.previews.some((p) => p.type === 'drag' && p.pieceId === hero.id && p.position.x === 168),
        'blocked preview reached the GM',
      )
      // Start over straight away, including a replacement for an unclosed
      // gesture. An old cancellation must not end the replacement drag.
      drag(120, true)
      drag(72, true)
      await drop(72)
      check(movedTo(72), 'movement stuck after refused drop')
      drag(120, true)
      await drop(120)
      check(
        !a.previews.some((p) => p.type === 'cancelDrag' && p.pieceId === hero.id),
        'stale drag cancellation sent to the owner',
      )
      await act(a, { type: 'door', id: 'entry' })
      check(
        a.data.scene.pieces.some((p) => p.id === enemy.id),
        'opening did not expose enemy',
      )
      check((await get(a, enemy.assetId)).ok, 'visible portrait denied')
      drag(168, true)
      await drop(168)
      await act(a, { type: 'door', id: 'entry' })
      check(!b.previews.some((p) => p.pieceId === hero.id), 'hidden movement was broadcast')
      await expectMap(a, asset.id)
      await expectMap(b, asset.id)

      a.ws.close()
      clients.delete(a)
      await until(() => gm.data.online.length === 2, 'disconnect')
      a = await join(2)
      await expectMap(a, asset.id)
      check(!!a.data.scene.optics.explored && !a.data.scene.perception, 'reconnect forgot the first room')
      const share = (shared) =>
        act(gm, { type: 'environment', ambient: '#ffffff', baked: false, features: { ...features, shared } })
      await share(true)
      check(
        b.data.scene.pieces.some((p) => p.id === enemy.id),
        'party vision missing',
      )
      await act(b, { type: 'door', id: 'entry' }, true)
      await share(false)
      await expectMap(b, asset.id)
      await act(gm, { type: 'appoint', userId: b.data.me.id })
      await expectMap(b, asset.id)
      await act(b, { type: 'stepDown' })
      await expectMap(b, asset.id)
      await act(gm, { type: 'deleteAsset', assetId: asset.id })
      check(
        (await get(gm, asset.id)).status === 404 && !a.data.scene.backgroundId,
        'deleted protected background still available',
      )
      return 'Atomic import, full active preload, private scene and enemy protection, collision recovery, exploration, reconnect and GM revocation passed'
    } finally {
      for (const client of clients) client.ws.close()
    }
  })
  console.log(result)
}
