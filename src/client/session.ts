import type { DiscordSDK } from '@discord/embedded-app-sdk'
import type { Asset, ClientMessage, Command, Preview, ServerMessage, Snapshot } from '../shared/types'
import { useEffect, useRef, useState } from 'react'
import { setLanguage, useLanguage } from './i18n'

type Config = { local: boolean; names?: string[]; support?: string }
const params = new URLSearchParams(location.search)
// Discord already supplies the public application ID in its proxy hostname.
// The Worker independently checks the exact origin, OAuth app and membership.
const activityId = /^(\d{15,22})\.discordsays\.com$/.exec(location.hostname)?.[1]
const base = activityId ? '/.proxy/api/' : '/api/'
let sdk: DiscordSDK | undefined
let localeRequested = false
let local = false
export const seat = Number(params.get('seat') || 1)
export function urlFor(path: string, query: Record<string, string> = {}) {
  const url = new URL(base + path, location.href)
  if (local)
    for (const key of ['seat', 'room', 'mobile'])
      if (params.has(key)) url.searchParams.set(key, params.get(key)!)
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
  return url.href
}
export const assetUrl = (id: string) => urlFor('assets/' + encodeURIComponent(id))
export const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Please try again.'

async function api<T>(url: string, data?: object, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = { signal }
  if (data) {
    init.method = 'POST'
    if (data instanceof Blob) init.body = data
    else {
      init.body = JSON.stringify(data)
      init.headers = { 'Content-Type': 'application/json' }
    }
  }
  const response = await fetch(url, init)
  const body = await response
    .json()
    .catch(() => ({ error: 'The table service is unavailable. Try again shortly.' }))
  if (!response.ok || body.error) throw new Error(body.error || 'Could not complete the request.')
  return body
}

const preparing = 'Preparing Waystone…'
const handshake = 'Connecting to Discord…'
const authorizing = 'Waiting for Discord authorization…'
const authenticating = 'Confirming your Discord identity…'
const gmRevoked = 'Your GM access ended. Open Waystone in the server channel to join as a player.'
const launchFromDiscord = 'Launch Waystone in a Discord server channel or use /join-as-gm there.'
const relaunch = 'Discord did not respond. Close Waystone and launch it again from the App Launcher.'

function readUpdate(raw: string): ServerMessage {
  const msg: ServerMessage = JSON.parse(raw)
  if (!msg?.type || (msg.type === 'snapshot' && !msg.data?.scene)) throw new Error('Invalid board update.')
  return msg
}

async function loadLanguage(discord: DiscordSDK) {
  try {
    const { locale } = await discord.commands.userSettingsGetLocale()
    setLanguage(locale)
  } catch {
    setLanguage()
  }
}

async function startSession(step: (label: string) => void, signal: AbortSignal): Promise<Config> {
  if (!activityId) {
    if (!['localhost', '127.0.0.1'].includes(location.hostname)) throw new Error(launchFromDiscord)
    const config = await api<Config>(urlFor('config'), undefined, signal)
    if (!config.local) throw new Error(launchFromDiscord)
    setLanguage(navigator.language)
    return config
  }
  if (!params.get('instance_id')) throw new Error(launchFromDiscord)
  // Discord sends READY once per frame. Keep the handshake across retries.
  if (!sdk) {
    const { DiscordSDK } = await import('@discord/embedded-app-sdk')
    signal.throwIfAborted()
    sdk = new DiscordSDK(activityId)
  }
  step(handshake)
  await sdk.ready()
  step(authorizing)
  const { code } = await sdk.commands.authorize({
    client_id: sdk.clientId,
    response_type: 'code',
    scope: ['identify'],
    prompt: 'none',
  })
  step('Signing in to Waystone…')
  const { token } = await api<{ token: string }>(urlFor('token'), { code }, signal)
  step(authenticating)
  await sdk.commands.authenticate({ access_token: token })
  // The locale command requires identify. Older clients may never reply, so
  // let the normal session request and board connection proceed in parallel.
  if (!localeRequested) {
    localeRequested = true
    void loadLanguage(sdk)
  }
  step('Checking access to this channel…')
  const { support } = await api<{ support?: string }>(
    urlFor('session'),
    { token, instanceId: sdk.instanceId, mobile: sdk.platform === 'mobile' },
    signal,
  )
  return { local: false, support }
}

export async function resetRoles() {
  const auth = await sdk?.commands.authorize({
    client_id: sdk.clientId,
    response_type: 'code',
    scope: ['identify', 'guilds'],
  })
  await api(urlFor('reset'), { code: auth?.code })
}
export async function discordImage() {
  if (!sdk) return
  const { image_url } = await sdk.commands.initiateImageUpload()
  const src = new URL(image_url)
  if (!['cdn.discordapp.com', 'media.discordapp.net'].includes(src.hostname) || src.protocol !== 'https:')
    throw new Error('Unexpected image host.')
  const response = await fetch(src)
  if (!response.ok) throw new Error('Could not read the selected Discord image.')
  return new File([await response.blob()], decodeURIComponent(src.pathname.split('/').pop() || 'Image'), {
    type: response.headers.get('Content-Type') || '',
  })
}
export async function upload(sceneId: string, kind: Asset['kind'], color: string, name: string, file: Blob) {
  return (await api<{ asset: Asset }>(urlFor('assets', { kind, color, name, sceneId }), file)).asset
}
// A prepared background and its rules share a transaction and a storage reservation.
export function saveMap(data: Snapshot, name: string, command: Command, packet: Blob) {
  const meta = new TextEncoder().encode(JSON.stringify({ revision: data.revision, command }))
  if (meta.length > 131072) throw new Error('Map features exceed the 128 KiB import limit.')
  const header = new DataView(new ArrayBuffer(4))
  header.setUint32(0, meta.length)
  return api<{ sceneId: string }>(
    urlFor('assets', { kind: 'background', sceneId: data.scene.id, name, bundle: '1' }),
    new Blob([header.buffer, meta, packet]),
  )
}

export function useSession() {
  useLanguage()
  const [config, setConfig] = useState<Config>()
  const [data, setData] = useState<Snapshot>()
  const [status, setStatus] = useState(preparing)
  const [failed, setFailed] = useState(false)
  const [launch, setLaunch] = useState(0)
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const socket = useRef<WebSocket | null>(null)
  const receive = useRef<(msg: Extract<ServerMessage, { type: 'preview' }>) => void>(() => {})
  const pending = useRef(new Map<string, { ok: () => void; fail: (e: Error) => void }>())
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(id)
  }, [notice])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer = 0,
      deadline = 0,
      refresh = 0,
      attempt = 0,
      renewed = false
    function cancelPending() {
      pending.current.forEach((job) =>
        job.fail(new Error('Connection lost. Check the table after reconnecting.')),
      )
      pending.current.clear()
      setSaving(false)
    }
    function stop() {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(deadline)
      clearTimeout(refresh)
      socket.current?.close()
      cancelPending()
    }
    function fail(error: unknown) {
      if (signal.aborted) return
      stop()
      setFailed(true)
      setStatus(message(error))
    }
    function revokeGM() {
      setData(undefined)
      fail(new Error(gmRevoked))
    }
    function step(label: string) {
      signal.throwIfAborted()
      setStatus(label)
      clearTimeout(deadline)
      // Only a human approval can legitimately wait indefinitely.
      if (label === authorizing) return
      const timeout =
        label === handshake || label === authenticating ? relaunch : label + ' Timed out. Please try again.'
      deadline = window.setTimeout(() => fail(new Error(timeout)), 60_000)
    }
    function connect() {
      if (signal.aborted) return
      step(attempt ? 'Reconnecting to your table…' : 'Connecting to your table…')
      const ws = new WebSocket(urlFor('ws').replace(/^http/, 'ws'))
      socket.current = ws
      let firstBoardAt: number | undefined
      ws.onopen = () => {
        if (signal.aborted || socket.current !== ws) return
        step('Loading the board…')
        // Request the current scene once if the initial push never arrives.
        refresh = window.setTimeout(() => {
          if (firstBoardAt === undefined && socket.current === ws && ws.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify({ type: 'view' } satisfies ClientMessage))
        }, 4000)
      }
      ws.onmessage = ({ data: raw }) => {
        if (signal.aborted || socket.current !== ws) return
        let msg: ServerMessage
        try {
          msg = readUpdate(raw)
        } catch {
          fail(new Error('Waystone received an unreadable board update. Please reconnect.'))
          return
        }
        switch (msg.type) {
          case 'gmRevoked':
            return revokeGM()
          case 'snapshot':
            clearTimeout(refresh)
            clearTimeout(deadline)
            firstBoardAt ??= performance.now()
            setData(msg.data)
            setStatus('')
            break
          case 'preview':
            receive.current(msg)
            break
          case 'error':
          case 'ack': {
            if (firstBoardAt === undefined && msg.type === 'error') return fail(new Error(msg.error))
            const job = msg.id ? pending.current.get(msg.id) : undefined
            if (msg.id) pending.current.delete(msg.id)
            setSaving(pending.current.size > 0)
            if (msg.type === 'ack') job?.ok()
            else if (job) job.fail(new Error(msg.error))
            else setNotice(msg.error)
          }
        }
      }
      ws.onclose = ({ code }) => {
        if (signal.aborted || socket.current !== ws) return
        if (code === 4003) return revokeGM()
        clearTimeout(refresh)
        clearTimeout(deadline)
        cancelPending()
        // A server that sends a board and immediately drops the socket must
        // not reset the retry budget. Only a stable connection earns a reset.
        if (firstBoardAt !== undefined && performance.now() - firstBoardAt >= 30_000) {
          attempt = 0
          renewed = false
        }
        if (++attempt >= 5)
          return fail(new Error('The table connection failed five times. Check your connection and retry.'))
        setStatus('Reconnecting…')
        timer = window.setTimeout(
          async () => {
            try {
              // Only renew automatically when the server reports an expired session.
              if (code === 4001 && !local && !renewed) {
                renewed = true
                setConfig(await startSession(step, signal))
              }
              connect()
            } catch (e) {
              fail(e)
            }
          },
          Math.min(15000, 600 * 2 ** attempt),
        )
      }
    }
    setFailed(false)
    step(preparing)
    startSession(step, signal)
      .then((c) => {
        signal.throwIfAborted()
        setConfig(c)
        local = c.local
        connect()
      })
      .catch(fail)
    return stop
  }, [launch])
  function send(msg: ClientMessage) {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(msg))
    return true
  }
  function commit(command: Command) {
    return new Promise<void>((ok, fail) => {
      const id = crypto.randomUUID()
      if (
        !data ||
        status ||
        !send({ type: 'command', id, revision: data.revision, sceneId: data.scene.id, command })
      ) {
        fail(new Error('Waiting for a connection.'))
        return
      }
      pending.current.set(id, { ok, fail })
      setSaving(true)
      setTimeout(() => {
        if (pending.current.has(id)) socket.current?.close()
      }, 12000)
    })
  }
  function act(command: Command) {
    return commit(command).catch((e) => setNotice(message(e)))
  }
  function preview(event: Preview) {
    if (data && !status) send({ type: 'preview', sceneId: data.scene.id, event })
  }
  function view(sceneId: string) {
    send({ type: 'view', sceneId })
  }
  return {
    config,
    data,
    status,
    failed,
    canRetry: ![handshake, authorizing, authenticating, relaunch, gmRevoked].includes(status),
    retry: () => {
      setData(undefined)
      setNotice('')
      setLaunch((n) => n + 1)
    },
    notice,
    setNotice,
    saving,
    act,
    commit,
    preview,
    view,
    receive,
  }
}
export type Session = ReturnType<typeof useSession> & { data: Snapshot }
