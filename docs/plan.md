# Waystone 1.0.0 implementation plan

The [product specification](spec.md) defines behavior. The [task ledger](tasks.md) records implementation and verification. Each change uses a requirement ID from the spec and a matching test or operator check.

## Design and sequencing

For **QUALITY-01** and **SECURITY-01**, inventory English guides, record a full dependency audit, check the installed and browser-bundled SDK independently, and run a local SonarQube scan with imported coverage. Preserve security checks, include existing code and record any unmet gate conditions. Verify the SDK through **LANG-01** launch cases. Keep network-dependent checks separate from the guarded Worker deployment.

For **QUALITY-01**, compare the refactor with the previous local commit. Separate board gestures, scene lighting, table authorization, command handling and geometry into testable functions. Preserve SVG image recovery and bounded tile decoding. Run the comprehensive gate with small changes included, without suppressions or scope exclusions. Measure against 100% coverage first. Allow 80% overall and on changes if full coverage cannot be measured, recording the gaps.

The [quality procedure](quality.md) uses the comprehensive built-in profiles. Keep translations as data, share the English policy layout at build time and preserve public URLs. Recheck accessibility, scene editing and server permissions after refactoring flagged functions. Keep follow-up work for the strict gate visible in the task ledger.

Preserve the existing tabletop throughout the release. **TABLE-01** covers authentication, channel isolation, roles and saved games. **BOARD-01** covers rendering, editing and shared play. **DATA-01** covers storage, expiry and free-plan controls. Exercise all three with the engine, authentication, browser, vision, storage and release guard tests listed in the [requirements matrix](spec.md#release-requirements-and-evidence).

1. **LANG-01, LANG-02** · Resolve the user's Discord language without delaying the board. Localize controls, prompts and errors in English, Spanish, French and Portuguese. Preserve user names, scene names and uploads. Exercise the embedded SDK and fallback paths. See [localization](localization.md).
2. **MOVE-01, MOVE-02** · Keep selection local to the current scene. Show the complete selection and preview the move locally. Submit one command, authorize the complete set and persist only a valid result. Reuse snapping, wall rules, GM privileges and private-scene filtering. Check desktop, touch and concurrent operations. See [group movement](group-movement.md).
3. **LICENSE-01, LICENSE-02** · Apply GPL-3.0-or-later to original project work. Audit distributed code, fonts, icons and images. Ship the license, third-party notices and corresponding source beside the application. Keep uploaded artwork and credentials out of release artifacts. See [asset audit](asset-audit.md).
4. **POLICY-01, HOST-01** · Publish per-instance terms and privacy pages with the operator's contact. Compare the working Discord and Cloudflare settings with release guards and vendor documentation. Use neutral examples for independent forks and distinguish operator actions from defaults.
5. **SDD-01, RELEASE-01** · Keep a single specification, traceable tests and an accurate changelog. Make the workflow discoverable in AGENTS.md and the repository skill. Run both verification suites before local handoff.

## Data flow and compatibility

The Worker authenticates Discord and routes each channel to its SQLite Durable Object. The server validates edits, controls visibility of pieces and serializes writes. Clients draw sight and lights from the full active map. Reuse the current WebSocket, save layout, storage ceilings, cleanup and free-plan guard. Language, selection and local previews are transient. Group commands add a protocol variant without rewriting saves. Deploy client and Worker together. Reopen older Activity frames when updating.

## Failure and rollback

Reject an entire invalid group. Keep English available if locale lookup fails. Fail packaging on missing notices or source files. Keep the previous deployment if checks fail. For a live regression, operators can roll back to the last known working Worker with its matching static assets, then revert the offending change on their own production branch before the next build. Do not remove either Durable Object binding, the migration, or stored game state during a rollback. A local build, a dashboard inspection and a live playtest provide different evidence.
