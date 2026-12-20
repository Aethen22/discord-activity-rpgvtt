import type { Env } from './env'
import type { Identity } from '../shared/types'
import { resolveLaunch } from './launch'

const DISCORD = 'https://discord.com/api/v10'
const encoder = new TextEncoder()
const snowflake = /^\d{1,22}$/
export const sampleNames = ['Avery', 'Morgan', 'Robin', 'Jules', 'Rowan', 'Finley', 'Kai', 'Sam']
export function localMode(url: URL, env: Env) {
  return env.LOCAL_DEV === 'true' && ['127.0.0.1', 'localhost'].includes(url.hostname)
}
export class AccessError extends Error {
  constructor(
    message: string,
    public status = 403,
  ) {
    super(message)
  }
}
export function localIdentity(url: URL): Identity {
  const seat = Number(url.searchParams.get('seat') || 1)
  const channelId = url.searchParams.get('room') || '1'
  if (!Number.isInteger(seat) || !sampleNames[seat - 1] || !snowflake.test(channelId))
    throw new AccessError('Unknown test seat or room.')
  return {
    id: String(seat),
    name: sampleNames[seat - 1],
    channelId,
    mobile: url.searchParams.get('mobile') === '1',
    owner: seat === 1,
  }
}

type Session = Identity & {
  guildId: string | null
  instanceId: string
  expiresAt: number
  serverJoinedAt?: number
  gmSource?: { guildId: string; channelId: string }
}
async function secret(env: Env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
    throw new AccessError('Server session secret is not configured.', 503)
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(env.SESSION_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}
const encode = (data: Uint8Array) =>
  btoa(String.fromCodePoint(...data))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
const decode = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.codePointAt(0)!)
export async function makeCookie(session: Session, env: Env) {
  const value = encode(encoder.encode(JSON.stringify(session)))
  const signature = await crypto.subtle.sign('HMAC', await secret(env), encoder.encode(value))
  return (
    '__Host-table=' +
    value +
    '.' +
    encode(new Uint8Array(signature)) +
    '; Path=/; Max-Age=21600; Secure; HttpOnly; SameSite=None; Partitioned'
  )
}
export async function sessionFor(request: Request, env: Env): Promise<Session> {
  const match = /(?:^|;\s*)__Host-table=([\w-]+)\.([\w-]+)(?:;|$)/.exec(request.headers.get('Cookie') || '')
  if (match) {
    const key = await secret(env)
    try {
      if (await crypto.subtle.verify('HMAC', key, decode(match[2]), encoder.encode(match[1]))) {
        const session = JSON.parse(new TextDecoder().decode(decode(match[1]))) as Session
        if (session.expiresAt > Date.now()) return session
      }
    } catch {
      /* malformed ticket */
    }
  }
  throw new AccessError('Your session expired. Reopen the Activity.', 401)
}

async function discordResult<T>(response: Response): Promise<T> {
  if (!response.ok)
    throw new AccessError(
      response.status === 429
        ? 'Discord is busy. Please retry shortly.'
        : 'Discord could not verify access to this Activity.',
      response.status === 429 ? 429 : 403,
    )
  return response.json<T>()
}
async function discord<T>(path: string, init: RequestInit): Promise<T> {
  return discordResult<T>(await fetch(DISCORD + path, init))
}
export async function exchange(code: unknown, env: Env) {
  if (typeof code !== 'string' || !code || code.length > 512)
    throw new AccessError('Invalid sign-in request.', 400)
  const body = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    client_secret: env.DISCORD_CLIENT_SECRET,
    grant_type: 'authorization_code',
    code,
  })
  return (
    await discord<{ access_token: string }>('/oauth2/token', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
  ).access_token
}

async function activity(instanceId: string, env: Env) {
  if (!/^[\w-]{1,256}$/.test(instanceId)) throw new AccessError('Invalid Activity instance.')
  const response = await fetch(
    DISCORD + '/applications/' + env.DISCORD_CLIENT_ID + '/activity-instances/' + instanceId,
    {
      headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN },
    },
  )
  if (response.status === 404) return null
  const { location, users } = await discordResult<{
    location: { kind: string; channel_id: string; guild_id?: string | null }
    users: string[]
  }>(response)
  if (!Array.isArray(users)) throw new AccessError('Could not verify Activity participants.')
  if (typeof location?.channel_id !== 'string' || !snowflake.test(location.channel_id))
    throw new AccessError('Discord did not provide a valid channel for this Activity.')
  // Discord reports both DMs and group DMs as private channels. Its API can
  // omit guild_id or send null. Normalize both for later session checks.
  const guildId = location.guild_id ?? null
  const privateChannel = location.kind === 'pc' && guildId === null
  const serverChannel = location.kind === 'gc' && typeof guildId === 'string' && snowflake.test(guildId)
  if (!privateChannel && !serverChannel) throw new AccessError('Invalid Discord channel location.')
  return { guildId, channelId: location.channel_id, users }
}

export async function instance(instanceId: string, env: Env, userId: string, previous?: Session | null) {
  const current = await activity(instanceId, env)
  if (!current?.users.includes(userId)) {
    // Reloading the original frame after leaving voice can only resume a
    // signed session for this exact instance. The table must still confirm GM.
    if (
      previous?.guildId &&
      previous.id === userId &&
      previous.instanceId === instanceId &&
      (!current || (current.guildId === previous.guildId && current.channelId === previous.channelId))
    )
      return { guildId: previous.guildId, channelId: previous.channelId, resume: true }
    throw new AccessError('Join this Activity in Discord before opening the table.')
  }
  return { guildId: current.guildId, channelId: current.channelId }
}

// Only an already authenticated session can continue after voice ends. API
// errors and a different channel must never be treated as leaving voice.
export async function stillInActivity(session: Session, env: Env) {
  const current = await activity(session.instanceId, env)
  if (!current) return false
  if (current.channelId !== session.channelId || current.guildId !== session.guildId)
    throw new AccessError('The channel has changed.')
  return current.users.includes(session.id)
}

async function desktopSession(request: Request, userId: string, env: Env) {
  const previous = await sessionFor(request, env).catch((error) => {
    if (error instanceof AccessError && error.status === 401) return null
    throw error
  })
  return previous?.id === userId && !previous.mobile ? previous : null
}

function previousTable(previous: Session, session: Session) {
  // A retry in the same private Activity can resume but cannot propagate
  // access from one private call to a different one.
  if (
    !previous.guildId &&
    (previous.channelId !== session.channelId || previous.instanceId !== session.instanceId)
  )
    return null
  const target =
    previous.gmSource ?? (previous.guildId && { guildId: previous.guildId, channelId: previous.channelId })
  if (!target) return null
  session.expiresAt = Math.min(session.expiresAt, previous.expiresAt)
  return { ...target, first: false, serverJoinedAt: session.guildId ? undefined : previous.serverJoinedAt }
}

export async function signIn(data: Record<string, unknown>, env: Env, request?: Request) {
  if (typeof data.token !== 'string' || data.token.length > 512 || typeof data.instanceId !== 'string')
    throw new AccessError('Invalid sign-in request.', 400)
  const auth = await discord<{
    application: { id: string }
    user?: { id: string; global_name?: string; username: string }
    expires: string
  }>('/oauth2/@me', { headers: { Authorization: 'Bearer ' + data.token } })
  if (auth.application.id !== env.DISCORD_CLIENT_ID || !auth.user)
    throw new AccessError('Wrong application identity.')
  const expires = Date.parse(auth.expires)
  if (!Number.isFinite(expires) || expires <= Date.now())
    throw new AccessError('Sign-in expired. Reopen the Activity.', 401)
  const previous =
    request && data.mobile !== true && request.headers.has('Cookie')
      ? await desktopSession(request, auth.user.id, env)
      : null
  const { resume, ...location } = await instance(data.instanceId, env, auth.user.id, previous)
  const session: Session = {
    ...location,
    instanceId: data.instanceId,
    id: auth.user.id,
    name: (auth.user.global_name || auth.user.username).slice(0, 48),
    mobile: data.mobile === true,
    expiresAt: Math.min(Date.now() + 21600000, expires),
  }
  await checkLaunch(session, env, previous, resume)
  return makeCookie(session, env)
}

async function findLaunch(session: Session, env: Env, resume?: boolean) {
  // An explicit server launch takes precedence over a signed voice session.
  // Never take a source guild, channel or role from the request body.
  let launch =
    env.DISCORD_PUBLIC_KEY && !resume ? await resolveLaunch(env, session.id, session.instanceId) : null
  // Discord may start loading the frame before the callback response reaches
  // the Worker. Only a private launch needs to wait for a missing mapping.
  if (!session.guildId && env.DISCORD_PUBLIC_KEY && !launch) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    launch = await resolveLaunch(env, session.id, session.instanceId)
  }
  return launch
}

async function checkLaunch(session: Session, env: Env, previous: Session | null, resume?: boolean) {
  const launch = await findLaunch(session, env, resume)
  if (resume || !session.guildId || launch?.gmCommand) {
    if (session.mobile) throw new AccessError('Use Discord desktop or web to join as GM.')
    const source = launch ?? (previous && previousTable(previous, session))
    if (!source)
      throw new AccessError(
        'Open Waystone in your server channel first so this call can continue the same table.',
      )
    if (session.guildId && (session.guildId !== source.guildId || session.channelId !== source.channelId))
      throw new AccessError('Discord opened a different server channel. Launch from the original channel.')
    const table = env.TABLES.get(env.TABLES.idFromName(source.channelId))
    const result = await table.fetch('https://table/__join-gm', {
      method: 'POST',
      body: JSON.stringify({
        id: session.id,
        name: session.name,
        channelId: source.channelId,
        first: source.first,
        serverJoinedAt: 'serverJoinedAt' in source ? source.serverJoinedAt : undefined,
      }),
    })
    if (!result.ok) {
      const { error } = await result.json<{ error: string }>()
      throw new AccessError(error, result.status)
    }
    session.gmSource = { guildId: source.guildId, channelId: source.channelId }
  } else if (!session.mobile) {
    session.serverJoinedAt = Date.now()
  }
}

export async function verifyOwner(code: unknown, session: Session, env: Env) {
  if (!session.guildId || session.gmSource)
    throw new AccessError('Open the server channel directly for owner recovery.')
  const token = await exchange(code, env)
  const headers = { Authorization: 'Bearer ' + token }
  const me = await discord<{ id: string }>('/users/@me', { headers })
  if (me.id !== session.id) throw new AccessError('Your Discord account changed.')
  const guilds = await discord<{ id: string; owner: boolean }[]>('/users/@me/guilds', { headers })
  if (!guilds.some((g) => g.id === session.guildId && g.owner === true))
    throw new AccessError('Only the Discord server owner can reset appointments.')
}
