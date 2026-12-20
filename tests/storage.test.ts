import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { QuotaCoordinator, MAX_CHANNEL_BYTES, MAX_UPLOAD_BYTES } from '../src/server/quota'
import { Table } from '../src/server/table'
import { addAsset, applyCommand, ensureMember, newTable, nextExpiry, tableExpiry } from '../src/shared/engine'
import { inspectImage, readUpload } from '../src/server/images'
import type { Asset, Command, Identity, Preview, ServerMessage, TableState } from '../src/shared/types'
import { defaultEnvironment } from '../src/shared/visibility'
import { makeDirectory, RETAIN, setTileLength } from '../src/shared/protectedMap'

// Same SQL statements and serialization as production with a fresh in-memory SQLite
// store for each object. Browser tests separately exercise workerd's storage bindings.
function storage(id: string) {
  const db = new DatabaseSync(':memory:')
  const sockets: WebSocket[] = []
  let alarm: number | null = null
  const sql = {
    exec(query: string, ...params: SQLInputValue[]) {
      if (!params.length && query.trim().endsWith(';')) {
        db.exec(query)
        return
      }
      const rows = db
        .prepare(query)
        .all(...params.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)))
      return { one: () => rows[0], toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() }
    },
    get databaseSize() {
      return 16384
    },
  }
  const ctx = {
    id,
    storage: {
      sql,
      transactionSync: (f: () => void) => {
        db.exec('BEGIN')
        try {
          f()
          db.exec('COMMIT')
        } catch (e) {
          db.exec('ROLLBACK')
          throw e
        }
      },
      setAlarm: (value: number) => {
        alarm = value
      },
      deleteAlarm: () => {
        alarm = null
      },
      sync: async () => {},
    },
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (fn: () => unknown) => fn(),
  }
  return { db, ctx: ctx as never, alarm: () => alarm, sockets }
}

test('global quota serializes competing reservations, accounts for pending bytes, and reconciles without double releases', async () => {
  const { ctx } = storage('quota')
  const coordinator = new QuotaCoordinator(ctx, {} as never)
  const reserve = (tableId: string, bytes: number, reserve: number, due: number | null = 1000, dbSize = 0) =>
    coordinator.fetch(
      new Request('https://quota/account', {
        method: 'POST',
        body: JSON.stringify({ tableId, bytes, reserve, due, dbSize }),
      }),
    )
  for (let i = 0; i < 16; i++) assert.equal((await reserve('t' + i, 0, MAX_UPLOAD_BYTES / 16)).status, 204)
  assert.equal((await reserve('new', 0, 1)).status, 413)
  await reserve('t0', 0, 0, null)
  await reserve('t0', 0, 0, null)
  const attempts = await Promise.all([reserve('a', 0, 200e6), reserve('b', 0, 200e6)])
  assert.deepEqual(attempts.map((r) => r.status).sort(), [204, 413])
  assert.equal((await reserve('a', 200e6, 0)).status, 204)
  assert.equal((await reserve('b', 0, 51e6)).status, 413)
  assert.equal((await reserve('a', MAX_CHANNEL_BYTES, 1)).status, 413)
  assert.equal((await reserve('b', 0, 1, 1000, 1e9)).status, 413)
})

test('a launch allows one automatic claim and expires independently of table cleanup', async () => {
  const { ctx, db } = storage('quota')
  const coordinator = new QuotaCoordinator(ctx, {} as never)
  const data = { userId: '9', instanceId: 'i-call', channelId: '25', guildId: '89', gmCommand: true }
  const post = (path: string) =>
    coordinator.fetch(
      new Request('https://quota/' + path, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    )
  assert.equal((await post('launch')).status, 204)
  const claims = await Promise.all([post('resolve'), post('resolve')])
  assert.deepEqual(
    (await Promise.all(claims.map((r) => r.json()))).map((claim) => claim.first),
    [true, false],
  )
  db.exec('UPDATE launches SET expires=0')
  assert.equal((await post('resolve')).status, 404)
  await post('sweep')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM launches').get()!.n, 0)
})

const user = { id: '1', channelId: '2', name: 'Player', mobile: false }
const day = 86400000
function setup() {
  const table = storage('table'),
    quota = storage('quota')
  const coordinator = new QuotaCoordinator(quota.ctx, {} as never)
  const env = {
    QUOTA: {
      get: () => ({ fetch: (url: string, opts: RequestInit) => coordinator.fetch(new Request(url, opts)) }),
      idFromName: () => 1,
    },
  }
  const fresh = () => new Table(table.ctx, env as never)
  fresh()
  const row = () => table.db.prepare('SELECT state FROM game').get()
  const bytes = () => table.db.prepare('SELECT COUNT(*) AS n FROM images').get()!.n
  const asset: Asset = {
    kind: 'token',
    id: 'a',
    bytes: 1,
    width: 1,
    height: 1,
    mime: 'image/png',
    name: 'A',
    ownerId: user.id,
    color: '#6677ff',
    unusedSince: null,
  }
  const start = Date.UTC(2025, 0, 1)
  let state = newTable(start)
  ensureMember(state, user)
  state = addAsset(state, user, asset, start)
  const save = (game: typeof state) => {
    table.db.prepare('INSERT INTO game VALUES(1,?,?)').run('gen1', JSON.stringify(game))
    table.db.prepare('INSERT INTO images VALUES(?,?,?)').run('a', 0, new Uint8Array([0]))
    table.db.prepare('INSERT INTO receipts (request) VALUES (?)').run('request')
  }
  return { fresh, table, quota, row, bytes, state, save, start }
}

test('a first GM launch initializes one accounted table and blocks a second claimant', async () => {
  const { fresh, row, table, quota } = setup()
  const join = (id: string) =>
    fresh().fetch(
      new Request('https://table/__join-gm', {
        method: 'POST',
        body: JSON.stringify({ ...user, id, first: true }),
      }) as never,
    )
  assert.equal((await join(user.id)).status, 204)
  const game = JSON.parse(String(row()!.state))
  assert.equal(table.alarm(), nextExpiry(game))
  assert.equal(quota.db.prepare('SELECT bytes FROM usage').get()!.bytes, 0)
  assert.equal((await join('other')).status, 403)
  assert.deepEqual(JSON.parse(String(row()!.state)), game)
})

test('only a fresh server join can claim a vacancy, while an appointed GM can keep working', async (t) => {
  const { fresh, row, state, save, start } = setup()
  const now = start + day
  t.mock.method(Date, 'now', () => now)
  const assigned = applyCommand(state, user, state.activeId, { type: 'claim' }, start)
  const reset = applyCommand(
    assigned,
    { ...user, owner: true },
    state.activeId,
    { type: 'reset' },
    now - 10_000,
  )
  save(reset)
  const resume = async (serverJoinedAt: number, id = user.id) => {
    const response = await fresh().fetch(
      new Request('https://table/__join-gm', {
        method: 'POST',
        body: JSON.stringify({ ...user, id, first: false, serverJoinedAt }),
      }) as never,
    )
    return response.status
  }
  assert.equal(await resume(now - 20_000), 403)
  assert.equal(await resume(now - 1000, '42'), 403)
  assert.equal(await resume(now - 1000), 204)
  assert.equal(await resume(now - 20 * 60_000), 204)
  assert.equal(JSON.parse(String(row()!.state)).members[0].gm, true)
})

test('a stale voice session cannot take a vacant table even without a prior reset', async (t) => {
  const { fresh, state, save, start } = setup()
  save(state)
  t.mock.method(Date, 'now', () => start + day)
  const response = await fresh().fetch(
    new Request('https://table/__join-gm', {
      method: 'POST',
      body: JSON.stringify({ ...user, first: false, serverJoinedAt: start }),
    }) as never,
  )
  assert.equal(response.status, 403)
})

test('delayed alarm purges unused bytes, preserves active game, repairs accounting and reschedules', async (t) => {
  const { table, quota, fresh, row, bytes, state, save, start } = setup()
  const updated = applyCommand(
    state,
    user,
    state.activeId,
    { type: 'place', assetId: 'a', position: { x: 200, y: 200 } },
    start + day,
  )
  const nowUnused = applyCommand(
    updated,
    user,
    state.activeId,
    { type: 'deletePiece', pieceId: updated.scenes[0].pieces[0].id },
    start + 2 * day,
  )
  nowUnused.lastPlay = start + 60 * day
  save(nowUnused)
  t.mock.method(Date, 'now', () => nextExpiry(nowUnused) + 1)
  await fresh().alarm()
  await fresh().alarm()
  assert.equal(bytes(), 0)
  assert.deepEqual(JSON.parse(String(row()!.state)).assets, [])
  assert.equal(table.alarm(), tableExpiry(nowUnused))
  assert.equal(quota.db.prepare('SELECT bytes FROM usage').get()!.bytes, 0)
})
test('table expiry deletes images, appointments, receipts and quota state even with a repeated alarm', async (t) => {
  const { table, quota, fresh, row, bytes, state, save } = setup()
  state.members[0].gm = true
  save(state)
  t.mock.method(Date, 'now', () => tableExpiry(state) - 1)
  const obj = fresh()
  await obj.alarm()
  assert.equal(bytes(), 1)
  assert.ok(row())
  assert.equal(quota.db.prepare('SELECT bytes FROM usage').get()!.bytes, 1)
  t.mock.method(Date, 'now', () => tableExpiry(state))
  await obj.alarm()
  await fresh().alarm()
  assert.equal(table.alarm(), null)
  assert.equal(row(), undefined)
  assert.equal(bytes(), 0)
  assert.equal(table.db.prepare('SELECT * FROM receipts').get(), undefined)
  assert.equal(quota.db.prepare('SELECT * FROM usage').get(), undefined)
})

function portrait() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
}
test('upload verification ignores declared format, rejects oversized and broken files', async () => {
  const png = portrait()
  assert.equal(inspectImage(png).mime, 'image/png')
  assert.throws(() => inspectImage(png.subarray(0, 40)))
  const upload = (size: number) =>
    readUpload(
      new Request('https://table/api/assets?kind=token', {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(size) },
        body: png,
      }) as never,
    )
  assert.equal((await upload(png.length)).asset.mime, 'image/png')
  await assert.rejects(upload(5 * 1024 * 1024 + 1))
  await assert.rejects(upload(png.length - 1))
  png[43] ^= 1
  assert.throws(() => inspectImage(png))
})

// Model hibernated connections. The object recovers its state from SQLite and
// must check each attachment again before using it or forwarding any message.
const gm = { ...user, id: '2', name: 'GM', instanceId: 'original' }
const position = { x: 200, y: 200 }
function liveTable(t: TestContext, fog = false) {
  const { fresh, table, row, state, save, start, bytes } = setup()
  let now = start + day
  t.mock.method(Date, 'now', () => now)
  ensureMember(state, gm)
  const assigned = applyCommand(state, gm, state.activeId, { type: 'claim' }, start)
  const placed = applyCommand(
    assigned,
    user,
    state.activeId,
    { type: 'place', assetId: 'a', position },
    start,
  )
  const scene = placed.scenes[0]
  if (fog) {
    scene.environment = defaultEnvironment(true)
    scene.environment.features.shared = false
  }
  save(placed)
  const object = fresh()
  const current = (): TableState => JSON.parse(String(row()!.state))
  const request = (path: string, identity?: Identity, options: RequestInit = {}) => {
    const headers = new Headers(options.headers)
    if (identity) headers.set('x-table-user', encodeURIComponent(JSON.stringify(identity)))
    return object.fetch(new Request('https://table/' + path, { ...options, headers }) as never)
  }
  function seat(identity: Identity) {
    let session = { generation: 'gen1', sceneId: scene.id, user: identity }
    const messages: ServerMessage[] = []
    const socket = {
      readyState: 1,
      deserializeAttachment: () => session,
      serializeAttachment: (value: typeof session) => {
        session = value
      },
      send: (text: string) => messages.push(JSON.parse(text)),
      close: (code: number) => {
        socket.readyState = 3
        socket.closeCode = code
      },
      closeCode: 0,
    }
    table.sockets.push(socket as never)
    const raw = (data: string | ArrayBuffer) => object.webSocketMessage(socket as never, data)
    const send = (payload: object) => raw(JSON.stringify({ sceneId: session.sceneId, ...payload }))
    const edit = (command: Command, revision = current().revision, id: string = crypto.randomUUID()) =>
      send({ type: 'command', command, revision, id })
    const preview = (event: Preview) => send({ type: 'preview', event })
    const last = () => messages.at(-1)
    return { socket, messages, last, send, raw, edit, preview }
  }
  return {
    object,
    current,
    request,
    scene,
    seat,
    bytes,
    advance: (ms: number) => {
      now += ms
    },
  }
}

test('HTTP actions require the same live session and a verified owner for reset', async (t) => {
  const { request, seat, current } = liveTable(t)
  const path = 'api/assets/a'
  assert.equal((await request('__maintain')).status, 204)
  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path, { ...user, expiresAt: Date.now() })).status, 401)
  assert.equal((await request(path, user)).status, 403)
  const player = seat(user)
  const editor = seat(gm)
  const reconnect = { ...gm, gmOnly: true }
  assert.equal((await request(path, { ...gm, instanceId: 'other' })).status, 403)
  assert.equal((await request(path, { ...gm, mobile: true })).status, 403)
  assert.equal((await request(path, { ...gm, expiresAt: Date.now() + 1 })).status, 403)
  assert.equal((await request(path, reconnect)).status, 200)
  assert.equal(editor.socket.deserializeAttachment().user.gmOnly, true)
  const post = { method: 'POST' }
  assert.equal((await request('api/reset', user, post)).status, 404)
  assert.equal((await request('api/reset', { ...user, owner: true }, post)).status, 200)
  assert.equal(
    current().members.some((m) => m.gm),
    false,
  )
  assert.deepEqual(editor.last(), { type: 'gmRevoked' })
  assert.equal(editor.socket.closeCode, 4003)
  assert.equal(player.last()?.type, 'snapshot')
  assert.equal((await request(path, reconnect)).status, 403)
  const denied = await request('api/ws', reconnect, { headers: { Upgrade: 'websocket' } })
  assert.equal(denied.status, 403)
})

test('the upload endpoint checks the open scene, stores image bytes and removes them on deletion', async (t) => {
  const { request, seat, current, scene, bytes } = liveTable(t)
  const player = seat(user)
  const png = portrait()
  const upload = (sceneId: string) =>
    request('api/assets?kind=token&sceneId=' + sceneId, user, {
      method: 'POST',
      headers: { 'Content-Length': String(png.length) },
      body: png,
    })
  assert.equal((await upload('missing')).status, 409)
  const response = await upload(scene.id)
  assert.equal(response.status, 201)
  const { asset } = await response.json()
  assert.equal(asset.ownerId, user.id)
  assert.equal(bytes(), 2)
  const path = 'api/assets/' + asset.id
  const download = await request(path, user)
  assert.equal(download.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)
  await player.edit({ type: 'deleteAsset', assetId: asset.id })
  assert.equal(player.last()?.type, 'ack')
  assert.equal(current().assets.length, 1)
  assert.equal(bytes(), 1)
  assert.equal((await request(path, user)).status, 404)
})

test('legacy map thumbnails cannot bypass private scene access or stale board checks', async (t) => {
  const { request, scene, seat, bytes, current } = liveTable(t)
  seat(gm)
  seat(user)
  const tile = portrait()
  const directory = makeDirectory(1, 1)
  setTileLength(directory, 0, tile.length)
  const map = Buffer.concat([Buffer.from(directory.buffer), tile])
  const upload = (command: object) => {
    const meta = Buffer.from(JSON.stringify({ revision: 0, command }))
    const size = Buffer.alloc(4)
    size.writeUInt32BE(meta.length)
    const body = Buffer.concat([size, meta, map])
    return request('api/assets?kind=background&bundle=1&sceneId=' + scene.id, gm, {
      method: 'POST',
      headers: { 'Content-Length': String(body.length) },
      body,
    })
  }
  assert.equal((await upload({ type: 'configure' })).status, 409)
  assert.equal(bytes(), 1)
  const response = await upload({
    type: 'importMap',
    grid: scene.grid,
    name: 'Hidden',
    environment: defaultEnvironment(true),
  })
  assert.equal(response.status, 201)
  const { asset, sceneId } = await response.json()
  assert.equal(current().scenes[1].id, sceneId)
  assert.equal(current().activeId, scene.id)
  const url = 'api/assets/' + asset.id + '?known=1'
  assert.equal((await request(url, user)).status, 404)
  const thumbnail = await request(url, gm)
  setTileLength(directory, 0, RETAIN)
  assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()), Buffer.from(directory.buffer))
})

test('the table rejects invalid requests without saving and applies each retry only once', async (t) => {
  const { current, scene, seat } = liveTable(t)
  const editor = seat(gm)
  const initial = current()
  const create: Command = { type: 'createScene', name: 'Private' }
  await editor.raw(new ArrayBuffer(16))
  await editor.raw('x'.repeat(131073))
  await editor.send({ type: 'other' })
  await editor.edit(create, initial.revision, '')
  await editor.edit(create, initial.revision + 1)
  await editor.edit({ type: 'reset' })
  await editor.edit({ type: 'appoint', userId: user.id })
  await editor.edit({ type: 'stepDown' }, initial.revision - 1)
  assert.deepEqual(
    editor.messages.map((m) => m.type),
    Array(8).fill('error'),
  )
  assert.deepEqual(current(), initial)
  const player = seat(user)
  await editor.edit(create, initial.revision, 'first')
  const updated = current()
  assert.equal(updated.scenes.length, 2)
  assert.equal(editor.socket.deserializeAttachment().sceneId, updated.scenes[1].id)
  assert.equal(player.socket.deserializeAttachment().sceneId, scene.id)
  await editor.edit(create, initial.revision, 'first')
  assert.deepEqual(editor.last(), { type: 'ack', id: 'first' })
  assert.deepEqual(current(), updated)
  await player.send({ type: 'view', sceneId: updated.scenes[1].id })
  assert.equal(player.last()?.type, 'error')
  await editor.send({ type: 'view', sceneId: scene.id })
  assert.equal(editor.socket.deserializeAttachment().sceneId, scene.id)
  await editor.edit({ type: 'appoint', userId: user.id })
  assert.equal(
    current().members.every((m) => m.gm),
    true,
  )
})

test('a GM takes over a player lease and another device cannot commit a conflicting group edit', async (t) => {
  const { current, scene, seat } = liveTable(t)
  const player = seat(user)
  const editor = seat(gm)
  const pieceId = scene.pieces[0].id
  await player.edit({ type: 'duplicate', pieceId })
  const pieceIds = current().scenes[0].pieces.map((p) => p.id)
  const group: Command = { type: 'moveGroup', pieceIds, delta: { x: 50, y: 0 } }
  const start = { type: 'drag', position, start: true, pieceId } as const
  await player.preview(start)
  await editor.edit(group)
  assert.equal(editor.last()?.type, 'ack')
  assert.equal(
    player.messages.some((m) => m.type === 'preview' && m.event.type === 'cancelDrag'),
    true,
  )
  await editor.preview(start)
  const before = current()
  await player.edit(group)
  assert.equal(player.last()?.type, 'error')
  await player.edit({ type: 'rotate', pieceId, rotation: 30 })
  assert.equal(player.last()?.type, 'error')
  await player.preview(start)
  assert.equal(player.messages.at(-2)?.type, 'preview')
  assert.equal(player.last()?.type, 'error')
  assert.deepEqual(current(), before)
  await editor.edit({ type: 'move', pieceId, position })
  assert.equal(editor.last()?.type, 'ack')
  await editor.edit({ type: 'move', pieceId, position })
  assert.equal(editor.last()?.type, 'error')
})

test('a rejected move releases its lease and a stale scene cannot reuse it', async (t) => {
  const { scene, seat, advance } = liveTable(t)
  const player = seat(user)
  const pieceId = scene.pieces[0].id
  const start = { type: 'drag', position, start: true, pieceId } as const
  const move = { type: 'move', pieceId, position } as const
  await player.preview(start)
  await player.send({ type: 'command', sceneId: 'old', command: move, id: 'old' })
  assert.deepEqual(player.last(), { type: 'error', id: 'old', error: 'That scene is no longer open.' })
  await player.edit(move)
  assert.equal(player.last()?.type, 'error')
  await player.preview(start)
  advance(5000)
  await player.edit(move)
  assert.equal(player.last()?.type, 'error')
  await player.preview(start)
  await player.preview({ ...start, position: { x: -1e6, y: 0 } })
  assert.equal(player.last()?.type, 'error')
  await player.edit(move)
  assert.equal(player.last()?.type, 'error')
})

test('drag samples renew a live lease and expiry or disconnection cancels remote previews', async (t) => {
  const { scene, object, seat, advance } = liveTable(t)
  const player = seat(user)
  const editor = seat(gm)
  const pieceId = scene.pieces[0].id
  const drag = { type: 'drag', position, pieceId } as const
  await player.preview({ ...drag, start: true })
  advance(4000)
  await player.preview(drag)
  advance(4000)
  await player.preview(drag)
  assert.equal(editor.messages.length, 3)
  advance(5000)
  await player.preview(drag)
  const cancelled = editor.last()
  assert.ok(cancelled?.type === 'preview')
  assert.deepEqual(cancelled.event, { type: 'cancelDrag', pieceId })
  await player.preview({ ...drag, start: true })
  player.socket.close(1006)
  object.webSocketError(player.socket as never)
  assert.deepEqual(editor.messages.at(-3), cancelled)
  const update = editor.last()
  assert.ok(update?.type === 'snapshot')
  assert.deepEqual(update.data.online, [gm.id])
})

test('pings renew play but a second ping within one second cannot extend retention', async (t) => {
  const { current, seat, advance } = liveTable(t)
  const player = seat(user)
  const editor = seat(gm)
  const ping = () => player.preview({ type: 'ping', position })
  const now = Date.now()
  await ping()
  assert.equal(current().lastPlay, now)
  assert.equal(editor.last()?.type, 'preview')
  advance(999)
  await ping()
  assert.equal(player.last()?.type, 'error')
  assert.equal(current().lastPlay, now)
  advance(1)
  await ping()
  assert.equal(current().lastPlay, now + 1000)
})

test('individual sight filters remote drags, strokes and pointers while leaving the GM view intact', async (t) => {
  const { scene, seat } = liveTable(t, true)
  const editor = seat(gm)
  const mobile = seat({ ...gm, mobile: true })
  const player = seat(user)
  const far = { x: 2000, y: 1000 }
  const stroke = { width: 3, color: '#000000', points: [position, far] }
  const pieceId = scene.pieces[0].id
  await player.preview({ type: 'drag', pieceId, position, start: true })
  await player.preview({ type: 'cancelDrag', pieceId })
  assert.equal(editor.messages.length, 2)
  assert.equal(mobile.messages.length, 0)
  await editor.preview({ type: 'pointer', position: far })
  await editor.preview({ type: 'drawing', ...stroke })
  await editor.preview({ type: 'drag', pieceId, position: far, start: true })
  assert.equal(player.messages.length, 0)
  await editor.preview({ type: 'pointer', position })
  assert.equal(player.last()?.type, 'preview')
  assert.equal(mobile.messages.length, 0)
  await editor.edit({ type: 'draw', ...stroke })
  assert.equal(editor.last()?.type, 'ack')
  const update = player.last()
  assert.ok(update?.type === 'snapshot')
  assert.deepEqual(update.data.scene.strokes, [])
})

test('message limits reset after one second and expired or revoked sessions close before dispatch', async (t) => {
  const { seat, advance } = liveTable(t)
  const editor = seat(gm)
  const player = seat({ ...user, expiresAt: Date.now() + 2000 })
  const point = () => player.preview({ type: 'pointer', position })
  await Promise.all(Array.from({ length: 121 }, point))
  assert.equal(editor.messages.length, 60)
  await player.send({ type: 'view' })
  assert.equal(player.last()?.type, 'error')
  advance(1000)
  await point()
  assert.equal(editor.messages.length, 61)
  advance(1000)
  await point()
  assert.equal(player.socket.closeCode, 4001)
  const revoked = seat({ ...user, gmOnly: true })
  await revoked.send({ type: 'view' })
  assert.equal(revoked.socket.closeCode, 4003)
  assert.deepEqual(revoked.last(), { type: 'gmRevoked' })
})
