# Waystone 1.0.0 tasks

Track each change against the [specification](spec.md) and [implementation plan](plan.md). Check a task only after collecting its evidence. External checks remain separate.

- [x] TABLE-01, BOARD-01, DATA-01 · Preserve the original table, board and storage contracts. The engine, authentication, vision, storage and guard tests and the local Chrome suite passed.
- [x] LANG-01, LANG-02 · Detect the Discord locale and localize the interface and feedback. Verify four catalogs, locale fallback and an embedded launch.
- [x] MOVE-01, MOVE-02 · Add grouped selection and atomic movement. Verify permissions, collision, grids, locks and touch.
- [x] LICENSE-01 · Ship the GPL, notices and matching source with every build. Inspect the built archive and validate a clean rebuild.
- [x] LICENSE-02 · Audit runtime dependencies and media. Add automated drift checks.
- [x] POLICY-01 · Publish terms and privacy pages, support address and in-app links. Check static routes and address validation in `tests/policies-browser.mjs` and `tests/guard.test.ts`.
- [x] HOST-01 · Compare dashboard settings, code and setup instructions. Record observed and recommended settings separately.
- [x] SDD-01 · Update specification, acceptance matrix, development workflow and repository skill.
- [x] RELEASE-01 · Align version metadata, README and changelog, run both local verification suites and review tracked changes.

### Quality review

- [x] SDD-01, LANG-01 · Reviewed the English documentation and dashboard labels. A French browser using the embedded SDK stayed in English after a German response or a rejected locale lookup. Malformed input also falls back to English.
- [x] SECURITY-01 · The installed and locked npm dependency checks reported zero known advisories on 21 December 2026. The build checked the actual validator imports. Local tests included Discord authorization with an unknown scope and early rejection of oversized collections.
- [x] QUALITY-01 · Reproduced 29 findings and 87.5% coverage on `0b95ec4`. Split complex functions, attached native SVG load and error listeners, and preserved the 32-bitmap decoding limit. Added direct tests for table permissions, storage, commands, visibility, image formats and legacy maps.
- [x] QUALITY-01 · [Waystone Strict](quality.md#quality-01) **passed** on `63ed446` against `0b95ec4` using Sonar way comprehensive. Overall and new code had zero issues and 0% duplication. Sonar reported no bugs, vulnerabilities or security hotspots. With no hotspots to review the percentage was absent. No rule suppressions, custom scope exclusions or small-change exemptions were used.
- [x] QUALITY-01 · Coverage reached 92.2% overall and 96.3% on new code. Only the two 100% coverage checks failed. The same code and coverage passed with the approved 80% floor. Unmeasured lines include type-only declarations, deployment scripts, browser interaction branches and code running in the separate Wrangler process. The local report and gate responses are in `test-results/sonar-report.md` and `test-results/sonar-gate.json`.
- [x] QUALITY-01 · Node 24 passed all 146 tests, both type checks, the production build and Wrangler dry run. The Chrome suite passed, including map load recovery and eight concurrent sessions. The 115-file release inventory matched Git and the archive. The npm lockfile audit reported zero known advisories.

### Original 1.0.0 release evidence

- `npm run check` passed both TypeScript projects, 114 automated tests, the production build, notices and the Wrangler deployment dry run. `tests/docs.test.ts` checks the requirement IDs, links and deployment examples.
- `npm run test:browser` passed in Chrome using loopback identities, SQLite and the simulated Discord launcher. Coverage includes delayed Spanish locale delivery, French GM controls, a Portuguese touch player, four-language policies, group movement, locks and the eight-client exercise.
- The 108-file source archive matched `scripts/source-files.txt`. A separate extraction with `npm ci` from the offline cache and `npm run check` produced a byte-identical source archive. The repository skill passed validation.
- The setup guide records the read-only portal and dashboard review on 21 December 2026. The review covered setting names and public configuration. Deployment credentials remain private.

## Operator verification after deployment

- [x] Review the terms and privacy pages for this operator. Set the full `/terms.html` address in Discord General Information once the page is live.
- [x] Recheck Discord login, permissions, localized controls and the image picker with the patched SDK in an actual Activity.
- [ ] Use independent accounts to deploy a fork, confirm its own host and check its Discord URL mapping, support address and legal links.
- [x] Verify OAuth, locale, group movement, image uploads and GM continuity in desktop Discord and with a real phone. Record any platform-specific limitations before widening access.
