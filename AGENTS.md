# Waystone agent guide

These instructions apply throughout the repository. Follow the user's current scope and preserve other contributors' changes.

## Resume and record

1. Read the latest entries of `progress.jsonl` if present. Check `git status --short --branch`, [the spec](docs/spec.md), [README](README.md), [the plan](docs/plan.md) and [tasks](docs/tasks.md). Compare the actual checkout with any earlier commit descriptions before resuming.
2. Append one compact JSON object to the Git-ignored `progress.jsonl` per action or closely related group. Include UTC time in `at`, plus `action`, `result` and the best `next` step. Record tests, errors, corrections, unresolved work and local commit IDs. Create this file on first use. Never log credentials, dashboard captures, private data or player content.
3. Keep the log local. Preserve its previous entries and verify that each line still parses. Use the tracked task ledger for durable project status.

## Spec-driven changes

- Use the repository [waystone-sdd skill](.agents/skills/waystone-sdd/SKILL.md) for product changes, fixes, reviews and deployment documentation. Read it directly if the client lacks skill discovery.
- Trace each change from an observable requirement through plan, tasks, implementation and evidence. Update the contract and acceptance criteria before implementation. Confirm ambiguous product decisions with the user when they affect rights, irreversible data changes or player access.
- For a regression, reproduce the bug or add a failing test, then fix the responsible layer. Keep a single authoritative spec. Update the relevant guides, translations, help, changelog, notices and release manifest when their behavior or files change. Record untested platform checks as pending.
- Coordinate shared files between parallel agents. Use targeted patches and review the combined diff. Do not overwrite or stage unrelated work.

## Product boundaries

- Preserve one server-verified table per Discord channel, persistent GM appointments, desktop or web GM permissions and server-checked role, ownership, revision and lock rules. Reject invalid group edits atomically. Keep private scenes, other users' individual history and unseen enemy assets out of player responses.
- Active backgrounds, barrier geometry and light positions are deliberately inspectable. Keep sight and lighting local during motion. Verify both visible rendering and authorized network responses.
- Keep the four language catalogs aligned, including named placeholders and accessible controls. Preserve player-provided names and filenames. Check touch, keyboard and desktop interactions when UI changes.
- Write repository documentation and dashboard instructions in English. Preserve localized product text, language names and upstream license notices. Check the English fallback when Discord returns an unsupported or unavailable locale.
- Use Workers Free, static assets and SQLite-backed Durable Objects. Preserve the guarded release, account isolation, quotas and three-calendar-month cleanup. Keep development identities explicitly enabled on loopback only. Never tunnel test seats.
- Treat `src/client/public` and everything listed in `scripts/source-files.txt` as public downloads. Review additions individually. Keep personal configuration, credentials, uploads, progress logs and test outputs out. Review media and licenses before changing the allowlist. Preserve GPL-3.0-or-later and third-party notices.

## Verify and hand off

Follow the [quality review](docs/quality.md) for dependency changes and Sonar analysis. Protect the local-only scanner configuration. Review installed and bundled dependencies independently. Report the gate, profile and actual conditions. Keep thresholds intact and record any unmet conditions in the task ledger.

Run relevant focused checks while editing. Run `npm run check` and `npm run test:browser` on the integrated result using Node 24. If Chromium is unavailable, use installed Chrome via `PW_CHANNEL=chrome`. Keep release checks and browser tests sequential because both rebuild `dist`. Use `npm run check:notices` for focused attribution checks and `npm run notices` after reviewing upstream changes. Check whitespace, local links, archive contents and final Git status. Explain blockers and remaining verification honestly.

The live Discord and Cloudflare setup is distinct from the harness. Keep observations sanitized and describe whether they come from the dashboard, source, vendor documentation or a test. Use example values in public guides. Never copy a deployment's identifiers or secret values into a fork. Keep work local unless the user asks for publication. A push to production `main` triggers deployment. Treat live configuration changes, publication and deployment as separate from code edits or a read-only audit.
