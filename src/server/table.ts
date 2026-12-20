import {
  addAsset,
  applyCommand,
  BlockedDrag,
  canMovePiece,
  canReadAsset,
  ensureMember,
  newTable,
  nextExpiry,
  prune,
  snapshot,
  tableExpiry,
  validatePreview,
} from '../shared/engine'
import type {
  ClientMessage,
  Command,
  Identity,
  Point,
  Preview,
  Scene,
  ServerMessage,
  TableState,
} from '../shared/types'
import type { Env } from './env'
import { InputError, MiB, readUpload } from './images'
import { account } from './quota'
import { protectedScene, visibleAt } from '../shared/visibility'
import { PROTECTED_MIME } from '../shared/protectedMap'
import { protectedMapResponse } from './protectedMap'

type Session = { user: Identity; generation: string; sceneId: string }
type Edit = Extract<ClientMessage, { type: 'command' }>
type Lease = { socket: WebSocket; sceneId: string; gm: boolean; until: number }
type Change = { receipt?: string; upload?: { id: string; bytes: Uint8Array } }
const attachment = (socket: WebSocket): Session => socket.deserializeAttachment()
const expired = (user: Identity) => (user.expiresAt ?? Infinity) <= Date.now()
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'The table is temporarily unavailable.'
const send = (socket: WebSocket, message: ServerMessage) => {
  if (socket.readyState === 1) socket.send(JSON.stringify(message))
}
function revokeGM(socket: WebSocket) {
  // Hide the board immediately, even when the close handshake takes time.
  send(socket, { type: 'gmRevoked' })
  socket.close(4003, 'GM access ended.')
}

function sameSession(current: Identity, user: Identity) {
  return (
    current.id === user.id &&
    current.expiresAt === user.expiresAt &&
    current.mobile === user.mobile &&
    current.instanceId === user.instanceId
  )
}

function visiblePreview(scene: Scene, userId: string, event: Preview) {
  const sees = (point: Point) => visibleAt(scene, userId, point)
  if (event.type === 'drawing') return event.points.every(sees)
  if (event.type === 'drag' || event.type === 'cancelDrag') {
    const piece = scene.pieces.find((p) => p.id === event.pieceId)
    if (!piece || (piece.ownerId !== userId && !sees(piece))) return false
  }
  return !('position' in event) || !event.position || sees(event.position)
}

// Hold the input gate only for operations which await other objects. Catch inside
// the gate so a rejected upload never resets the object and disconnects the party.
async function exclusive<T>(ctx: DurableObjectState, action: () => Promise<T>): Promise<T> {
  const result = await ctx.blockConcurrencyWhile(async () => {
    try {
      return { value: await action() }
    } catch (error) {
      return { error }
    }
  })
  if ('error' in result) throw result.error
  return result.value
}

/** One object per authenticated Discord channel. The snapshot and all associated
 * image changes and retry receipts are committed in the same SQLite transaction. */
export class Table {
  private readonly sql: SqlStorage
  private game: TableState | null
  private generation: string
  private due = Infinity
  private readonly locks = new Map<string, Lease>()
  private readonly pings = new Map<string, number>()
  private readonly rates = new WeakMap<WebSocket, { since: number; count: number }>()

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS game (id INTEGER PRIMARY KEY, generation TEXT, state TEXT);
      CREATE TABLE IF NOT EXISTS images (asset TEXT, part INTEGER, data BLOB, PRIMARY KEY (asset, part));
      CREATE TABLE IF NOT EXISTS receipts (seq INTEGER PRIMARY KEY, request TEXT UNIQUE);
    `)
    const row = this.sql
      .exec<{ generation: string; state: string }>('SELECT generation,state FROM game WHERE id=1')
      .toArray()[0]
    this.game = row ? JSON.parse(row.state) : null
    this.generation = row?.generation ?? crypto.randomUUID()
    if (this.game) this.due = nextExpiry(this.game)
  }

  private save(next: TableState, change: Change = {}) {
    const keep = new Set(next.assets.map((asset) => asset.id))
    const removed = this.game?.assets.filter((asset) => !keep.has(asset.id)) ?? []
    this.ctx.storage.transactionSync(() => {
      if (change.upload) {
        const { id, bytes } = change.upload
        for (let i = 0; i < bytes.length; i += MiB) {
          this.sql.exec('INSERT INTO images VALUES (?,?,?)', id, i / MiB, bytes.slice(i, i + MiB).buffer)
        }
      }
      for (const asset of removed) this.sql.exec('DELETE FROM images WHERE asset=?', asset.id)
      this.sql.exec('INSERT OR REPLACE INTO game VALUES (1,?,?)', this.generation, JSON.stringify(next))
      if (change.receipt) {
        this.sql.exec('INSERT INTO receipts (request) VALUES (?)', change.receipt)
        this.sql.exec('DELETE FROM receipts WHERE seq <= (SELECT MAX(seq)-512 FROM receipts)')
      }
    })
    this.game = next
    this.due = nextExpiry(next)
  }

  private report(reserve = 0) {
    return account(this.env, {
      tableId: this.ctx.id.toString(),
      bytes: this.game?.assets.reduce((n, a) => n + a.bytes, 0) ?? 0,
      dbSize: this.sql.databaseSize,
      reserve,
      due: this.game ? this.due : null,
    })
  }

  // The coordinator already counts reserved bytes. A missed reconciliation errs
  // on the side of keeping them charged until the next report or maintenance job.
  private async reconcile() {
    try {
      await this.ctx.storage.sync()
      await this.report()
    } catch {
      await this.ctx.storage.setAlarm(Math.min(this.due, Date.now() + 60_000))
    }
  }

  private async maintain() {
    const now = Date.now()
    if (this.game && now >= tableExpiry(this.game)) {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM images; DELETE FROM game; DELETE FROM receipts;')
      })
      this.game = null
      this.due = Infinity
      this.generation = crypto.randomUUID()
      this.locks.clear()
      this.pings.clear()
      for (const socket of this.ctx.getWebSockets())
        socket.close(4001, 'This table expired. Reopen to start a new one.')
    } else if (this.game && now >= this.due) {
      this.save(prune(this.game, now))
      this.broadcast()
    }
    if (this.game) await this.ctx.storage.setAlarm(this.due)
    else await this.ctx.storage.deleteAlarm()
    await this.reconcile()
  }

  async alarm() {
    await exclusive(this.ctx, () => this.maintain())
  }

  async fetch(request: Request) {
    try {
      const url = new URL(request.url)
      const { pathname } = url
      const encoded = request.headers.get('x-table-user')
      if (pathname === '/__maintain' && !encoded) {
        await this.alarm()
        return new Response(null, { status: 204 })
      }
      // Internal Worker-to-object request only. No public route forwards
      // this path. Resolve the vacancy once, before issuing a session cookie.
      if (pathname === '/__join-gm' && request.method === 'POST' && !encoded) {
        const { id, name, channelId, first, serverJoinedAt } = await request.json<{
          id: string
          name: string
          channelId: string
          first: boolean
          serverJoinedAt?: number
        }>()
        if (this.due <= Date.now()) await this.alarm()
        return await exclusive(this.ctx, () =>
          this.joinGM({ id, name, channelId, mobile: false }, first, serverJoinedAt),
        )
      }
      if (!encoded) throw new InputError('Sign in to join the table.', 401)
      const user: Identity = JSON.parse(decodeURIComponent(encoded))
      if (expired(user)) throw new InputError('Session expired. Reconnect to Discord.', 401)
      if (this.due <= Date.now()) await this.alarm()
      if (pathname === '/api/ws' && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        return await exclusive(this.ctx, () => this.connect(user))
      }
      return await this.tableAction(request, url, user)
    } catch (error) {
      return Response.json(
        { error: errorText(error) },
        { status: error instanceof InputError ? error.status : 400 },
      )
    }
  }

  private requireConnectedMember(user: Identity) {
    if (!this.authorized(user)) throw new InputError('Your GM access ended.', 403)
    const sockets = this.connected().filter((socket) => sameSession(attachment(socket).user, user))
    if (!this.game?.members.some((m) => m.id === user.id) || !sockets.length)
      throw new InputError('Join the table first.', 403)
    // An upload may be the first indication that voice ended. Keep this
    // session's existing sockets open, but revoke them on any loss of GM.
    if (user.gmOnly) {
      for (const socket of sockets) {
        const current = attachment(socket)
        if (!current.user.gmOnly) socket.serializeAttachment({ ...current, user })
      }
    }
    return this.game
  }

  private async tableAction(request: Request, { pathname, searchParams }: URL, user: Identity) {
    const game = this.requireConnectedMember(user)
    if (request.method === 'GET' && pathname.startsWith('/api/assets/')) {
      return this.image(user, pathname.slice('/api/assets/'.length), searchParams.get('known'))
    }
    if (request.method === 'POST' && pathname === '/api/assets') {
      const generation = this.generation
      const upload = await readUpload(request)
      return exclusive(this.ctx, () => this.upload(user, generation, searchParams.get('sceneId'), upload))
    }
    if (request.method === 'POST' && pathname === '/api/reset' && user.owner === true) {
      const next = applyCommand(game, user, game.activeId, { type: 'reset' }, Date.now())
      this.save(next)
      this.clearDrags()
      this.broadcast()
      return Response.json({ ok: true })
    }
    throw new InputError('Unknown table action.', 404)
  }

  private image(user: Identity, id: string, known: string | null) {
    const game = this.game!
    const asset = game.assets.find((a) => a.id === id)
    if (!asset || !canReadAsset(game, user, id, Date.now())) throw new InputError('Image not found.', 404)
    // Full legacy maps can use the same sequential read as a single raster.
    // Thumbnail requests can still skip all but the center tile.
    if (asset.mime === PROTECTED_MIME && known) {
      const read = (part: number) => {
        const row = this.sql
          .exec<{ data: ArrayBuffer }>('SELECT data FROM images WHERE asset=? AND part=?', id, part)
          .toArray()[0]
        if (!row) throw new InputError('Image incomplete.', 503)
        return new Uint8Array(row.data)
      }
      return protectedMapResponse({ size: asset.bytes, chunkSize: MiB, read }, () => true, known)
    }
    const bytes = new Uint8Array(asset.bytes)
    let offset = 0
    for (const { data } of this.sql.exec<{ data: ArrayBuffer }>(
      'SELECT data FROM images WHERE asset=? ORDER BY part',
      id,
    )) {
      bytes.set(new Uint8Array(data), offset)
      offset += data.byteLength
    }
    if (offset !== bytes.length) throw new InputError('Image incomplete.', 503)
    return new Response(bytes, {
      headers: {
        'Content-Type': asset.mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  private async upload(
    user: Identity,
    generation: string,
    sceneId: string | null,
    { asset, bytes, edit }: Awaited<ReturnType<typeof readUpload>>,
  ) {
    if (!this.game || this.generation !== generation || expired(user))
      throw new InputError('Reconnect before uploading.', 409)
    if (!this.authorized(user)) throw new InputError('Your GM access ended.', 403)
    const gm = this.desktopGM(user)
    if (!this.game.scenes.some((s) => s.id === sceneId) || (!gm && sceneId !== this.game.activeId)) {
      throw new InputError('The scene changed. Select the image again.', 409)
    }
    if (this.due <= Date.now()) throw new InputError('The table changed. Try again.', 409)
    let next = addAsset(this.game, user, asset, Date.now())
    if (edit) {
      if (!gm || !sceneId) throw new InputError('Only a GM can prepare a map.', 403)
      if (edit.command.type !== 'importMap' && edit.revision !== this.game.revision)
        throw new InputError('The board changed. Please review the settings and try again.', 409)
      next = applyCommand(next, user, sceneId, { ...edit.command, backgroundId: asset.id })
    }
    await this.report(bytes.length)
    try {
      if (this.due <= Date.now() || expired(user)) throw new InputError('Reconnect before uploading.', 409)
      this.save(next, { upload: { id: asset.id, bytes } })
    } finally {
      await this.reconcile()
    }
    this.broadcast()
    return Response.json(
      {
        asset: next.assets.find((a) => a.id === asset.id),
        sceneId: edit?.command.type === 'importMap' ? next.scenes.at(-1)?.id : sceneId,
      },
      { status: 201 },
    )
  }

  private desktopGM(user: Identity) {
    return !user.mobile && !!this.game?.members.some((m) => m.id === user.id && m.gm)
  }

  private authorized(user: Identity) {
    return !user.gmOnly || this.desktopGM(user)
  }

  private async initialize(first: TableState) {
    await account(this.env, {
      tableId: this.ctx.id.toString(),
      bytes: 0,
      dbSize: this.sql.databaseSize,
      reserve: 0,
      due: nextExpiry(first),
    })
    await this.ctx.storage.setAlarm(nextExpiry(first))
    this.save(first)
  }

  private async joinGM(user: Identity, first: boolean, serverJoinedAt?: number) {
    const appointments = this.game?.members.filter((m) => m.gm) ?? []
    if (appointments.some((m) => m.id === user.id)) return new Response(null, { status: 204 })
    if (appointments.length)
      throw new InputError('This table already has a GM. Ask them to appoint you in the server channel.', 403)
    // A desktop member who just opened a vacant server table can finish
    // claiming it in a private call. Pre-reset sessions cannot claim it back.
    const recentJoin =
      serverJoinedAt !== undefined &&
      serverJoinedAt > (this.game?.gmVacatedAt ?? 0) &&
      serverJoinedAt <= Date.now() &&
      Date.now() - serverJoinedAt <= 5 * 60_000 &&
      this.game?.members.some((member) => member.id === user.id)
    if (!first && !recentJoin)
      throw new InputError('Your GM access ended. Launch again from the server channel.', 403)
    const table = this.game ? structuredClone(this.game) : newTable()
    ensureMember(table, user)
    const next = applyCommand(table, user, table.activeId, { type: 'claim' })
    if (this.game) this.save(next)
    else await this.initialize(next)
    this.clearDrags()
    this.broadcast()
    return new Response(null, { status: 204 })
  }

  private async connect(user: Identity) {
    if (!this.authorized(user)) throw new InputError('Your GM access ended.', 403)
    if (!this.game) {
      const first = newTable(Date.now())
      ensureMember(first, user)
      await this.initialize(first)
    } else {
      const member = this.game.members.find((m) => m.id === user.id)
      if (member?.name !== user.name) {
        const next = structuredClone(this.game)
        ensureMember(next, user)
        this.save(next)
      }
    }
    const [client, socket] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(socket)
    socket.serializeAttachment({
      user,
      generation: this.generation,
      sceneId: this.game!.activeId,
    } satisfies Session)
    this.broadcast()
    return new Response(null, { status: 101, webSocket: client })
  }

  private connected() {
    return this.ctx.getWebSockets().filter((socket) => {
      if (socket.readyState !== 1) return false
      const session = attachment(socket)
      if (session && !this.authorized(session.user)) {
        revokeGM(socket)
        return false
      }
      if (session?.generation === this.generation && !expired(session.user)) return true
      socket.close(4001, 'Reconnect to refresh your session.')
      return false
    })
  }

  private broadcast(previousLive?: string) {
    const game = this.game
    if (!game) return
    const sockets = this.connected()
    const online = [...new Set(sockets.map((socket) => attachment(socket).user.id))]
    for (const socket of sockets) {
      const session = attachment(socket)
      const canPreview = this.desktopGM(session.user)
      const target =
        canPreview && session.sceneId !== previousLive && game.scenes.some((s) => s.id === session.sceneId)
          ? session.sceneId
          : game.activeId
      const data = snapshot(game, session.user, target, online)
      if (session.sceneId !== data.scene.id)
        socket.serializeAttachment({ ...session, sceneId: data.scene.id })
      send(socket, { type: 'snapshot', data })
    }
  }

  private relay(sender: WebSocket, event: Preview, includeSender = false) {
    const { user, sceneId } = attachment(sender)
    const message: ServerMessage = { type: 'preview', sceneId, userId: user.id, event }
    const scene = this.game?.scenes.find((s) => s.id === sceneId)
    for (const peer of this.connected()) {
      const target = attachment(peer)
      if ((!includeSender && peer === sender) || target.sceneId !== sceneId) continue
      if (
        scene &&
        protectedScene(scene) &&
        !this.desktopGM(target.user) &&
        !visiblePreview(scene, target.user.id, event)
      )
        continue
      send(peer, message)
    }
  }

  private endDrag(pieceId: string, notifyOwner = false) {
    const lock = this.locks.get(pieceId)
    if (!lock) return
    this.locks.delete(pieceId)
    this.relay(lock.socket, { type: 'cancelDrag', pieceId }, notifyOwner)
  }

  private clearDrags(socket?: WebSocket) {
    for (const [pieceId, lease] of this.locks) {
      if (!socket || lease.socket === socket) this.endDrag(pieceId, true)
    }
  }

  private holdDrag(
    socket: WebSocket,
    user: Identity,
    sceneId: string,
    { pieceId, start }: Extract<Preview, { type: 'drag' }>,
    now: number,
  ) {
    const lease = this.locks.get(pieceId)
    if (start === true) {
      const gm = this.desktopGM(user)
      if (lease && lease.until > now && lease.socket !== socket && (!gm || lease.gm))
        throw new InputError('Someone else is moving that piece.')
      // The client may have restarted this drag. A cancellation for its old
      // lease would also cancel the new gesture, which has the same piece ID.
      if (lease) this.endDrag(pieceId, lease.socket !== socket)
      this.clearDrags(socket)
      this.locks.set(pieceId, { socket, gm, sceneId, until: now + 5000 })
      return true
    }
    if (lease?.socket !== socket || lease.sceneId !== sceneId) return false
    if (lease.until <= now) {
      this.endDrag(pieceId, true)
      return false
    }
    lease.until = now + 5000
    return true
  }

  private preview(socket: WebSocket, user: Identity, sceneId: string, input: Preview) {
    const now = Date.now()
    const game = this.game!
    let event: Preview
    try {
      event = validatePreview(game, user, sceneId, input)
    } catch (error) {
      // Ownership has been checked. The pointer can briefly cross a barrier
      // even on the first sample. Keep the lease but never relay that sample.
      // applyCommand independently checks the final drop against current walls.
      if (!(error instanceof BlockedDrag) || input.type !== 'drag') throw error
      this.holdDrag(socket, user, sceneId, input, now)
      return
    }
    if (event.type === 'ping') {
      if (now - (this.pings.get(user.id) ?? 0) < 1000)
        throw new InputError('Wait a second before pinging again.')
      this.pings.set(user.id, now)
      this.save({ ...game, lastPlay: now })
      if (new Date(game.lastPlay).toDateString() !== new Date(now).toDateString()) this.broadcast()
    }
    if (event.type === 'drag' && !this.holdDrag(socket, user, sceneId, event, now)) return
    if (event.type === 'cancelDrag') {
      if (this.locks.get(event.pieceId)?.socket === socket) this.endDrag(event.pieceId)
      return
    }
    this.relay(socket, event)
  }

  private validateEdit(socket: WebSocket, sceneId: string, { command, revision }: Edit) {
    const game = this.game!
    if (command.type === 'reset') throw new InputError('Verify server ownership before a reset.')
    // Independent edits from the same scene may arrive together. Changes which
    // apply to a whole scene, role list or deletion confirmation need a fresh view.
    const independent = [
      'place',
      'move',
      'rotate',
      'setDimension',
      'draw',
      'duplicate',
      'erase',
      'createScene',
      'deletePiece',
    ]
    if (
      !Number.isSafeInteger(revision) ||
      revision > game.revision ||
      revision < Math.max(0, game.revision - 511) ||
      (!independent.includes(command.type) && revision !== game.revision)
    ) {
      throw new InputError('The table changed. Check the latest state before trying again.')
    }
    if (
      command.type === 'appoint' &&
      !this.connected().some((ws) => attachment(ws).user.id === command.userId)
    ) {
      throw new InputError('Choose a connected participant.')
    }
    if (command.type === 'move') {
      const lock = this.locks.get(command.pieceId)
      if (lock?.socket !== socket || lock.sceneId !== sceneId || lock.until <= Date.now()) {
        throw new InputError('That drag ended. Move the piece again.')
      }
    }
  }

  private checkTransformLocks(socket: WebSocket, user: Identity, command: Command) {
    // Group previews stay on the initiating device. Enforce the same lease
    // priority as a transform on every affected piece before making any change.
    const affected = new Set<string>(command.type === 'moveGroup' ? command.pieceIds : [])
    if (command.type === 'rotate' || command.type === 'resize' || command.type === 'setDimension')
      affected.add(command.pieceId)
    for (const id of affected) {
      const lock = this.locks.get(id)
      if (lock && lock.socket !== socket && lock.until > Date.now()) {
        if (!this.desktopGM(user) || lock.gm) throw new InputError('Someone else is moving that piece.')
      }
    }
    return affected
  }

  private finishGestures(
    socket: WebSocket,
    session: Session,
    command: Command,
    affected: ReadonlySet<string>,
  ) {
    const next = this.game!
    if (command.type === 'move') this.endDrag(command.pieceId)
    if (command.type === 'draw')
      this.relay(socket, { type: 'drawing', points: [], width: 1, color: '#000000' })
    if (command.type === 'createScene' || command.type === 'importMap') {
      this.clearDrags(socket)
      this.relay(socket, { type: 'pointer', position: null })
      socket.serializeAttachment({ ...session, sceneId: next.scenes.at(-1)!.id })
    }
    if (['reveal', 'claim', 'stepDown', 'appoint'].includes(command.type)) this.clearDrags()
    for (const [pieceId, lock] of this.locks) {
      if (
        (command.type === 'configure' && lock.sceneId === session.sceneId) ||
        affected.has(pieceId) ||
        !canMovePiece(next, attachment(lock.socket).user, lock.sceneId, pieceId)
      )
        this.endDrag(pieceId, true)
    }
  }

  private command(socket: WebSocket, session: Session, msg: Edit) {
    const { user, sceneId } = session
    const { id, command } = msg
    const game = this.game!
    const receipt = user.id + ':' + id
    if (this.sql.exec('SELECT 1 FROM receipts WHERE request=?', receipt).toArray().length) {
      send(socket, { type: 'ack', id })
      return
    }
    this.validateEdit(socket, sceneId, msg)
    const next = applyCommand(game, user, sceneId, command, Date.now())
    const affected = this.checkTransformLocks(socket, user, command)
    this.save(next, { receipt })
    this.finishGestures(socket, session, command, affected)
    this.broadcast(game.activeId)
    send(socket, { type: 'ack', id })
  }

  private currentSession(socket: WebSocket) {
    const session = attachment(socket)
    if (!this.game || session.generation !== this.generation || expired(session.user)) {
      socket.close(4001, 'Reconnect to refresh your session.')
      return
    }
    if (!this.authorized(session.user)) {
      revokeGM(socket)
      return
    }
    return session
  }

  private readMessage(socket: WebSocket, raw: string | ArrayBuffer, now: number) {
    if (typeof raw !== 'string' || raw.length > 131072) throw new InputError('Invalid or oversized message.')
    const msg: ClientMessage = JSON.parse(raw)
    const rate = this.rates.get(socket)
    if (!rate || now - rate.since >= 1000) this.rates.set(socket, { since: now, count: 1 })
    else if (++rate.count > 60 && msg.type === 'preview') return
    else if (rate.count > 120) throw new InputError('Please wait a moment before editing again.')
    if (msg.type === 'command' && (typeof msg.id !== 'string' || !msg.id.length || msg.id.length > 128))
      throw new InputError('Invalid request ID.')
    return msg
  }

  private rejectGesture(socket: WebSocket, action?: Command, preview?: Preview) {
    if (action?.type === 'move' && this.locks.get(action.pieceId)?.socket === socket)
      this.endDrag(action.pieceId)
    if (preview?.type === 'drag' && typeof preview.pieceId === 'string') {
      if (this.locks.get(preview.pieceId)?.socket === socket) this.endDrag(preview.pieceId)
      const { user, sceneId } = attachment(socket)
      send(socket, {
        type: 'preview',
        sceneId,
        userId: user.id,
        event: { type: 'cancelDrag', pieceId: preview.pieceId },
      })
    }
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    let id: string | undefined
    let action: Command | undefined
    let preview: Preview | undefined
    try {
      const now = Date.now()
      if (now >= this.due) await this.alarm()
      const session = this.currentSession(socket)
      if (!session) return
      const msg = this.readMessage(socket, raw, now)
      if (msg === undefined) return
      const { user, sceneId } = session
      if (msg.type === 'view') {
        const data = snapshot(this.game!, user, msg.sceneId, [
          ...new Set(this.connected().map((s) => attachment(s).user.id)),
        ])
        this.clearDrags(socket)
        this.relay(socket, { type: 'pointer', position: null })
        socket.serializeAttachment({ ...session, sceneId: data.scene.id })
        send(socket, { type: 'snapshot', data })
        return
      }
      if (msg.type === 'command') {
        id = msg.id
        action = msg.command
      }
      if (msg.sceneId !== sceneId) throw new InputError('That scene is no longer open.')
      if (msg.type === 'preview') {
        preview = msg.event
        this.preview(socket, user, sceneId, msg.event)
      } else if (msg.type === 'command') {
        this.command(socket, session, msg)
        if (action?.type === 'deleteAsset') await exclusive(this.ctx, () => this.reconcile())
      } else throw new InputError('Invalid message.')
    } catch (error) {
      this.rejectGesture(socket, action, preview)
      send(socket, { type: 'error', id, error: errorText(error) })
    }
  }

  webSocketClose(socket: WebSocket) {
    this.clearDrags(socket)
    this.relay(socket, { type: 'pointer', position: null })
    if (this.game && Date.now() < this.due) this.broadcast()
  }

  webSocketError(socket: WebSocket) {
    this.webSocketClose(socket)
  }
}
