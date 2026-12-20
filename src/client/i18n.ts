import { useSyncExternalStore } from 'react'
import es from './translations/es.json' with { type: 'json' }
import fr from './translations/fr.json' with { type: 'json' }
import pt from './translations/pt.json' with { type: 'json' }

export type Message = keyof typeof es
const catalogs = { es, fr, pt } satisfies Record<string, Record<Message, string>>
export type Language = 'en' | keyof typeof catalogs
type Fields = Record<string, string | number>
const listeners = new Set<() => void>()
let language: Language = 'en'

export function resolveLanguage(locale?: unknown): Language {
  if (typeof locale !== 'string') return 'en'
  const code = locale.trim().replaceAll('_', '-')
  try {
    const base = new Intl.Locale(code).language
    return Object.hasOwn(catalogs, base) ? (base as keyof typeof catalogs) : 'en'
  } catch {
    return 'en'
  }
}

export function setLanguage(locale?: unknown) {
  language = resolveLanguage(locale)
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language
    document.title = t('Waystone · Tabletop')
  }
  listeners.forEach((update) => update())
}

export function currentLanguage() {
  return language
}
function subscribe(update: () => void) {
  listeners.add(update)
  return () => listeners.delete(update)
}
export function useLanguage() {
  return useSyncExternalStore(subscribe, currentLanguage)
}

// Keys are the original English messages. Interpolate only once so names that
// happen to contain braces, dollar signs or message keys always stay literal.
export function t(key: Message, fields?: Fields): string {
  const pattern = language === 'en' ? key : (catalogs[language][key] ?? key)
  if (!fields) return pattern
  return pattern.replace(/\{(\w+)\}/g, (token, name: string) =>
    Object.hasOwn(fields, name) ? String(fields[name]) : token,
  )
}

// Status and validation messages arrive as English strings. Leave unrecognized
// messages alone, including diagnostics from other versions of the service.
export function uiMessage(value: string): string {
  if (language === 'en') return value
  if (Object.hasOwn(es, value)) return t(value as Message)
  const timeout = ' Timed out. Please try again.'
  if (value.endsWith(timeout))
    return uiMessage(value.slice(0, -timeout.length)) + ' ' + t('Timed out. Please try again.')
  const size = /^This image exceeds the ([\d.]+) MiB file limit\.$/.exec(value)
  if (size) return t('This image exceeds the {size} MiB file limit.', { size: size[1] })
  const field = /^Invalid (.+)\.$/.exec(value)
  const list = /^Invalid or oversized (.+) list\.$/.exec(value)
  const name = list?.[1] ?? field?.[1]
  if (name && Object.hasOwn(es, name))
    return t(list ? 'Invalid or oversized {field} list.' : 'Invalid {field}.', { field: t(name as Message) })
  return value
}
