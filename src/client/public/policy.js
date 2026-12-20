// The English text lives in the HTML so each policy works without scripting.
// No Discord SDK or sign-in is needed to read the public service documents.
const translations = JSON.parse(document.getElementById('policy-languages').textContent)

function policyLanguage() {
  const hint = new URLSearchParams(location.search).get('lang') ?? navigator.language
  try {
    const code = new Intl.Locale(hint.trim().replaceAll('_', '-')).language
    if (Object.hasOwn(translations, code)) return code
  } catch {
    // Invalid locale hints use the static English copy.
  }
  return 'en'
}
const language = policyLanguage()
const languageMenu = document.querySelector('nav')
const labels = translations[language]
if (labels) {
  document.documentElement.lang = language
  languageMenu.setAttribute('aria-label', labels.language)
  for (const element of document.querySelectorAll('[data-copy]')) {
    const copy = labels[element.dataset.copy]
    if (copy) element.textContent = copy
  }
  document.title = 'Waystone · ' + document.querySelector('h1').textContent
}
for (const link of document.querySelectorAll('a[data-policy]')) {
  link.setAttribute('href', '/' + link.dataset.policy + '.html?lang=' + language)
}
languageMenu.querySelector('[hreflang="' + language + '"]').setAttribute('aria-current', 'page')
languageMenu.hidden = false

async function showContact() {
  const config = /^\d+\.discordsays\.com$/i.test(location.hostname) ? '/.proxy/api/config' : '/api/config'
  const response = await fetch(config, { credentials: 'omit', redirect: 'error' })
  if (!response.ok) return
  const { support } = await response.json()
  // Render only an email address. Never display raw configuration, error
  // messages, or a request parameter supplied by a visitor.
  if (
    typeof support !== 'string' ||
    support.length > 254 ||
    !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(support)
  )
    return
  const link = document.createElement('a')
  link.textContent = support
  link.href = 'mailto:' + support
  document.getElementById('contact').replaceChildren(link)
}
try {
  await showContact()
} catch {
  // Keep the localized server-administrator contact instructions.
}
