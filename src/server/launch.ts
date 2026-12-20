import type { Env } from './env'

export type Launch = {
  userId: string
  instanceId: string
  guildId: string
  channelId: string
  gmCommand: boolean
}
type Source = Pick<Launch, 'guildId' | 'channelId' | 'gmCommand'> & { first: boolean }

function coordinator(env: Env) {
  return env.QUOTA.get(env.QUOTA.idFromName('global'))
}

// Only the signature-verified interaction handler can create a mapping. The
// caller and the instance returned by Discord must both match at sign-in.
export async function rememberLaunch(env: Env, launch: Launch) {
  const response = await coordinator(env).fetch('https://quota/launch', {
    method: 'POST',
    body: JSON.stringify(launch),
  })
  if (!response.ok) throw new Error('Could not save the Discord launch.')
}

export async function resolveLaunch(env: Env, userId: string, instanceId: string) {
  const response = await coordinator(env).fetch('https://quota/resolve', {
    method: 'POST',
    body: JSON.stringify({ userId, instanceId }),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Could not check the Discord launch.')
  return response.json<Source>()
}
