import type { Env } from './env'
import { rememberLaunch } from './launch'

const MAX_BYTES = 64 * 1024
const LAUNCH_ACTIVITY = 12
const snowflake = (value: unknown): value is string => typeof value === 'string' && /^\d{1,22}$/.test(value)
const fromHex = (text: string) => Uint8Array.from(text.match(/../g)!, (byte) => Number.parseInt(byte, 16))
const empty = (status: number) => new Response(null, { status })

type Interaction = {
  id: string
  type: number
  application_id: string
  token: string
  data?: { type: number; name: string }
  guild_id?: string | null
  channel_id?: string
  member?: { user?: { id: string } }
}

type Callback = {
  interaction: { id: string; type: number; activity_instance_id?: string }
  resource?: { type: number; activity_instance?: { id: string } }
}

// Discord signs the timestamp followed by the exact request bytes. Enforce the
// limit while reading, even if the request omits Content-Length.
async function signedBytes(request: Request, timestamp: string) {
  const reader = request.body?.getReader()
  if (!reader || Number(request.headers.get('Content-Length')) > MAX_BYTES) return null
  const bytes = new Uint8Array(timestamp.length + MAX_BYTES)
  bytes.set(new TextEncoder().encode(timestamp))
  let size = timestamp.length
  while (true) {
    const { done, value } = await reader.read()
    if (done) return bytes.subarray(0, size)
    if (size + value.length > bytes.length) {
      await reader.cancel()
      return null
    }
    bytes.set(value, size)
    size += value.length
  }
}

async function launch(id: string, token: string) {
  // An inline launch response doesn't tell us which Activity instance Discord opened.
  const response = await fetch(
    'https://discord.com/api/v10/interactions/' +
      id +
      '/' +
      encodeURIComponent(token) +
      '/callback?with_response=true',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: LAUNCH_ACTIVITY }),
      redirect: 'manual',
    },
  )
  if (!response.ok) return null
  const result = await response.json<Callback>()
  if (result?.interaction?.id !== id || result.interaction.type !== 2) return null
  if (result.resource && result.resource.type !== LAUNCH_ACTIVITY) return null
  const resourceId = result.resource?.activity_instance?.id
  const instanceId = result.interaction.activity_instance_id ?? resourceId
  if (resourceId !== undefined && resourceId !== instanceId) return null
  return typeof instanceId === 'string' && /^[\w-]{1,256}$/.test(instanceId) ? instanceId : null
}

export async function interactions(request: Request, env: Env): Promise<Response> {
  const publicKey = env.DISCORD_PUBLIC_KEY
  if (!publicKey || !/^[a-f0-9]{64}$/i.test(publicKey)) return empty(503)
  const signature = request.headers.get('X-Signature-Ed25519')
  const timestamp = request.headers.get('X-Signature-Timestamp')
  if (
    !signature ||
    !/^[a-f0-9]{128}$/i.test(signature) ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
  )
    return empty(401)

  let command: Interaction
  try {
    const bytes = await signedBytes(request, timestamp)
    if (!bytes) return empty(413)
    const key = await crypto.subtle.importKey('raw', fromHex(publicKey), 'Ed25519', false, ['verify'])
    if (!(await crypto.subtle.verify('Ed25519', key, fromHex(signature), bytes))) return empty(401)
    command = JSON.parse(new TextDecoder().decode(bytes.subarray(timestamp.length)))
  } catch {
    return empty(400)
  }
  if (command?.application_id !== env.DISCORD_CLIENT_ID) return empty(400)
  if (command.type === 1) return Response.json({ type: 1 })
  if (command.type !== 2) return empty(400)
  return launchActivity(command, env)
}

async function launchActivity(command: Interaction, env: Env) {
  const gmCommand = command.data?.type === 1 && command.data.name === 'join-as-gm'
  if (!gmCommand && command.data?.type !== 4) return empty(400)

  const { id, token, guild_id: guildId, channel_id: channelId } = command
  // The frame can resume a signed desktop session when Discord moves a
  // server GM into a private call. An unlinked call gets no table access.
  if (guildId == null && !gmCommand) return Response.json({ type: LAUNCH_ACTIVITY })
  const userId = command.member?.user?.id
  if (
    !snowflake(id) ||
    !snowflake(guildId) ||
    !snowflake(channelId) ||
    !snowflake(userId) ||
    typeof token !== 'string' ||
    !/^[\w.+=-]{1,512}$/.test(token) ||
    token === '.' ||
    token === '..'
  )
    return empty(400)
  try {
    const instanceId = await launch(id, token)
    if (!instanceId) return empty(502)
    await rememberLaunch(env, { userId, instanceId, guildId, channelId, gmCommand })
    return empty(202)
  } catch {
    // The callback URL contains an interaction token. Never expose upstream errors.
    return empty(502)
  }
}
