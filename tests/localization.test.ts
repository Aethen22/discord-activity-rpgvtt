import test from 'node:test'
import assert from 'node:assert/strict'
import { currentLanguage, resolveLanguage, setLanguage, t, uiMessage } from '../src/client/i18n'
import es from '../src/client/translations/es.json' with { type: 'json' }
import fr from '../src/client/translations/fr.json' with { type: 'json' }
import pt from '../src/client/translations/pt.json' with { type: 'json' }
import { array, string } from '../src/client/discordZod'

test('SECURITY-01 the SDK validator enforces the collection limit before validating items', () => {
  let visits = 0
  const schema = array(
    string().transform((value) => {
      visits++
      return value
    }),
  )
  assert.equal(schema.safeParse(Array(4097).fill('scope')).success, false)
  assert.equal(visits, 0)
  assert.deepEqual(schema.parse(['identify']), ['identify'])
  assert.equal(visits, 1)
})

test('LANG-01 resolves Discord regional variants and safely falls back to English', () => {
  for (const [code, expected] of [
    ['en-GB', 'en'],
    ['es-419', 'es'],
    ['es-ES', 'es'],
    [' ES_mx ', 'es'],
    ['pt', 'pt'],
    ['pt-BR', 'pt'],
    ['pt-PT', 'pt'],
    ['fr-CA', 'fr'],
    ['fr-FR', 'fr'],
    ['it-IT', 'en'],
    [{}, 'en'],
    [undefined, 'en'],
    ['', 'en'],
    ['es-!', 'en'],
  ] as const)
    assert.equal(resolveLanguage(code), expected)
})

test('LANG-01 unsupported and malformed Discord replies restore English after a supported locale', () => {
  try {
    for (const locale of ['de-DE', 'ja', 'fr-!', 'constructor', null, { locale: 'pt-BR' }]) {
      setLanguage('es-ES')
      assert.equal(currentLanguage(), 'es')
      setLanguage(locale)
      assert.equal(currentLanguage(), 'en')
      assert.equal(t('Select multiple'), 'Select multiple')
      assert.equal(uiMessage('You cannot control this piece.'), 'You cannot control this piece.')
    }
  } finally {
    setLanguage()
  }
})

test('LANG-02 every catalog has the same messages and named interpolation fields', () => {
  const keys = Object.keys(es).sort()
  const tokens = (value: string) => value.match(/\{\w+\}/g)?.sort() ?? []
  for (const [locale, catalog] of Object.entries({ es, fr, pt })) {
    assert.deepEqual(Object.keys(catalog).sort(), keys)
    for (const [message, value] of Object.entries(catalog)) {
      assert.ok(value.trim(), locale + ' ' + message)
      assert.deepEqual(tokens(message), tokens(value), locale + ' ' + message)
    }
  }
})

test('LANG-02 translates UI and service errors without changing names or protocol messages', () => {
  setLanguage('es-ES')
  try {
    assert.equal(currentLanguage(), 'es')
    assert.equal(t('Select multiple'), 'Selección múltiple')
    assert.equal(
      t('Appoint {name} as GM', { name: 'Player {name} $& <Admin>' }),
      'Nombrar DJ a Player {name} $& <Admin>',
    )
    assert.equal(t('{count} selected', { count: 3 }), 'Selección · 3')
    assert.equal(uiMessage('You cannot control this piece.'), 'No puedes controlar esta pieza.')
    assert.equal(
      uiMessage('Loading the board… Timed out. Please try again.'),
      'Cargando el tablero… Se agotó el tiempo de espera. Vuelve a intentarlo.',
    )
    assert.equal(uiMessage('Invalid map origin.'), 'El campo «origen del mapa» no es válido.')
    assert.equal(
      uiMessage('This image exceeds the 5 MiB file limit.'),
      'Esta imagen supera el límite de 5 MiB por archivo.',
    )
    assert.equal(uiMessage('Unknown diagnostic from browser.'), 'Unknown diagnostic from browser.')
    setLanguage('pt-BR')
    assert.equal(t('Player'), pt.Player)
    setLanguage('fr-FR')
    assert.notEqual(t('Player'), 'Player')
  } finally {
    setLanguage()
  }
  assert.equal(t('Select multiple'), 'Select multiple')
  assert.equal(t('Appoint {name} as GM', { name: 'Player' }), 'Appoint Player as GM')
})
