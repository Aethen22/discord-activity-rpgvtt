# Activity language

## Requirements

**LANG-01.** Each Activity frame follows the current Discord user's language on launch. Support English, Spanish, French and Portuguese. Regional variants share the catalog for their language. Use English when the locale is absent, malformed, unavailable or unsupported, even if the browser prefers a supported language. A slow or failed language lookup must never delay sign-in or cause a second handshake. Keep language data out of sign-in requests, WebSocket messages and saved tables. Loopback development follows the browser locale.

**LANG-02.** Translate the visible Activity controls, dialogs, startup states, known errors, tooltips, accessibility labels and dates. Preserve participant names, scene names, filenames, keyboard commands and user content. Keep shared data and command identifiers independent of the interface language.

## Plan

1. Read the locale with [Discord's userSettingsGetLocale](https://docs.discord.com/developers/developer-tools/embedded-app-sdk#usersettingsgetlocale) after authentication using the existing `identify` permission. Run this independently of the Worker session request. Apply it in the current frame and update the document language.
2. Keep the message catalogs in the client. Use named interpolation for names, dimensions and counts. Keep error matching separate from presentation to preserve existing retry behavior. Help links to static policy pages pass only the selected base language in `?lang=`.
3. Check language selection and missing translations in unit tests. Verify the bundled SDK in the existing cross-origin launch fixture.

## Acceptance

- The embedded Discord fixture switches from English to Spanish after a delayed response. A French desktop GM and a Portuguese mobile player see translated controls and the same original scene name.
- Regional variants resolve to a supported language. Invalid values reset an earlier selection to English. A missing SDK response leaves usable English controls.
- In a French browser, a Discord reply of `de-DE` or a rejected locale command must leave the Activity in English. Check the document title and language, controls and Help links to both policy pages.
- Login, retries and board recovery require no extra Worker requests or OAuth scopes.
- `npm run check` and `npm run test:browser` exercise the unit and launch cases.

## Updating translations

The policy pages share [English layout and support text](../src/client/policies/layout.html) and [translated data](../src/client/policies/translations.json). The build renders both standalone pages and includes the localized strings in each document. Keep English available without JavaScript.

Use the English message as the key to `t()` and add it to `src/client/translations/{es,fr,pt}.json`. TypeScript derives the key list from `es.json`. Preserve named fields such as `{name}` in each language. Pass user content as a field or render it directly. Route service status and error text through `uiMessage()` only at display time. Run `node --import tsx --test tests/localization.test.ts` to check catalog and placeholder parity.
