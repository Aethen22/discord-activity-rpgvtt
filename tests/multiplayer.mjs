// Run from the local browser harness so these additional clients use real WebSockets
// (including Origin headers) connected to a separate disposable channel.
export async function playtest(page) {
  return page.evaluate(async () => {
    const seats = []
    const room = 17
    function waitFor(test, label) {
      return new Promise((ok, fail) => {
        const start = performance.now()
        const id = setInterval(() => {
          if (test()) {
            clearInterval(id)
            ok()
          } else if (performance.now() - start > 7000) {
            clearInterval(id)
            fail(new Error('Timeout: ' + label))
          }
        }, 15)
      })
    }
    function join(id) {
      const ws = new WebSocket(location.origin.replace('http', 'ws') + '/api/ws?room=' + room + '&seat=' + id)
      const player = { ws }
      seats.push(player)
      const pending = new Map()
      player.send = (msg) =>
        ws.send(
          JSON.stringify({
            ...msg,
            sceneId: player.data.scene.id,
            revision: msg.revision ?? player.data.revision,
          }),
        )
      player.action = (command, id = crypto.randomUUID(), revision) =>
        new Promise((resolve, reject) => {
          const deadline = setTimeout(() => reject(new Error('No action receipt: ' + command.type)), 7000)
          pending.set(id, (msg) => {
            clearTimeout(deadline)
            msg.type === 'ack' ? resolve() : reject(new Error(msg.error))
          })
          player.send({ type: 'command', id, command, revision })
        })
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data)
        if (msg.type === 'snapshot') player.data = msg.data
        else if (msg.id) {
          pending.get(msg.id)?.(msg)
          pending.delete(msg.id)
        } else if (msg.type === 'preview') player.preview = msg.event
      }
      return player
    }
    const a = join(1),
      b = join(2)
    for (let i = 3; i <= 8; i++) join(i)
    await waitFor(() => seats.every((s) => s.data?.online.length === 8), 'join all eight')
    const claims = await Promise.allSettled([a.action({ type: 'claim' }), b.action({ type: 'claim' })])
    if (claims.filter((c) => c.status === 'fulfilled').length !== 1) throw new Error('GM race failed')
    const [gm, owner] = claims[0].status === 'fulfilled' ? [a, b] : [b, a]
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const png = await new Promise((r) => canvas.toBlob(r))
    const path =
      '/api/assets?room=' + room + '&seat=' + owner.data.me.id + '&kind=token&sceneId=' + owner.data.scene.id
    const { asset } = await (await fetch(path, { method: 'POST', body: png })).json()
    const position = { x: 120, y: 120 }
    const put = { type: 'place', assetId: asset.id, position }
    await owner.action(put, 'retry-me')
    await owner.action(put, 'retry-me')
    if (owner.data.scene.pieces.length !== 1) throw new Error('Duplicate request created another token')
    const pieceId = owner.data.scene.pieces[0].id
    const drag = { type: 'preview', event: { type: 'drag', pieceId, position, start: true } }
    owner.send(drag)
    await waitFor(() => gm.preview?.type === 'drag', 'drag preview')
    gm.send(drag)
    await waitFor(() => owner.preview?.type === 'drag', 'GM takeover')
    await owner.action({ type: 'rotate', pieceId, rotation: 90 }).then(
      () => {
        throw new Error('Rotation interrupted a GM drag')
      },
      (error) => {
        if (!error.message.includes('moving')) throw error
      },
    )
    await owner.action({ ...put, position: { x: 240, y: 120 } })
    const second = owner.data.scene.pieces[1].id
    const move = { type: 'moveGroup', pieceIds: [pieceId, second], delta: { x: 20, y: 10 } }
    const revision = owner.data.revision
    async function blocked(action, expected) {
      await action.then(
        () => {
          throw new Error('A conflicting group move succeeded')
        },
        (error) => {
          if (!error.message.includes(expected)) throw error
        },
      )
    }
    await blocked(owner.action(move), 'moving')
    await blocked(owner.action(move, 'stale-group', revision - 1), 'table changed')
    if (owner.data.revision !== revision || owner.data.scene.pieces[1].x !== 240)
      throw new Error('Partial group move')
    await waitFor(() => gm.data.revision === revision, 'GM sees both pieces')
    await gm.action(move, 'group-retry')
    await gm.action(move, 'group-retry')
    if (gm.data.revision !== revision + 1 || gm.data.scene.pieces[1].x !== 260)
      throw new Error('Duplicate group move')
    await waitFor(() => owner.data.revision === gm.data.revision, 'group replicated')
    gm.preview = undefined
    owner.send(drag)
    await waitFor(() => gm.preview?.type === 'drag', 'player restarts drag')
    await gm.action(move)
    await blocked(owner.action({ type: 'move', pieceId, position }), 'drag ended')
    await gm.action({ type: 'deletePiece', pieceId: second })
    gm.preview = undefined
    owner.send(drag)
    await waitFor(() => gm.preview?.type === 'drag', 'fresh drag before deletion')
    await gm.action({ type: 'deletePiece', pieceId })
    let rejected = false
    try {
      await owner.action({ type: 'move', pieceId, position })
    } catch (e) {
      rejected = e.message.includes('drag ended')
    }
    if (!rejected || owner.data.scene.pieces.length) throw new Error('Stale drag was not rejected')
    const started = performance.now()
    for (let i = 0; i < 300; i++) {
      if (i < 100)
        await owner.action({ ...put, position: { x: 120 + (i % 20) * 90, y: 120 + Math.floor(i / 20) * 90 } })
      else
        await gm.action({
          type: 'draw',
          width: 8,
          color: '#12888f',
          points: [
            { x: 20, y: i },
            { x: 30, y: i + 5 },
          ],
        })
      if (i % 30 === 29) await new Promise((r) => setTimeout(r, 350))
    }
    await waitFor(
      () => seats.every((s) => s.data.scene.pieces.length === 100 && s.data.scene.strokes.length === 200),
      'all edits replicated',
    )
    if (new Set(seats.map((s) => JSON.stringify(s.data.scene))).size !== 1)
      throw new Error('Divergent scenes')
    const last = seats.pop()
    last.ws.close()
    await waitFor(() => gm.data.online.length === 7, 'disconnect')
    const reconnect = join(8)
    await waitFor(() => reconnect.data?.revision === gm.data.revision, 'reconnect')
    if (JSON.stringify(reconnect.data.scene) !== JSON.stringify(gm.data.scene))
      throw new Error('Reloaded scene differs')
    for (const seat of seats) seat.ws.close()
    return (
      'Eight sessions converged on 100 pieces and 200 strokes in ' +
      Math.round(performance.now() - started) +
      ' ms including deliberate pauses. GM race, retry, drag override and reconnect passed.'
    )
  })
}
