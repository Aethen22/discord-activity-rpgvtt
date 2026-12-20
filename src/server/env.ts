export interface Env {
  TABLES: DurableObjectNamespace
  QUOTA: DurableObjectNamespace
  DISCORD_CLIENT_ID: string
  DISCORD_PUBLIC_KEY?: string
  DISCORD_CLIENT_SECRET: string
  DISCORD_BOT_TOKEN: string
  SESSION_SECRET: string
  SUPPORT_EMAIL: string
  LOCAL_DEV?: string
}
