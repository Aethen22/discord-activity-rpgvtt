# Waystone

**1.0.0** · [Changelog](CHANGELOG.md) · [Deploy your own Activity](docs/discord-setup.md) · [GPL-3.0-or-later](LICENSE)

Waystone is a shared virtual tabletop for Discord server channels. A group can play on one scene while its GMs prepare others privately. The client uses React and SVG. Cloudflare Workers serves the app and SQLite-backed Durable Objects coordinate play, storage and cleanup.

Play with reusable portrait tokens, drawings, pings and group movement. Align a square or hex grid, or import a Universal VTT encounter with walls, doors, lighting and exploration. Waystone follows each person's Discord language in **English, Spanish, French and Portuguese**. Regional variants share a translation. Unsupported languages fall back to English. Names, filenames and game content stay as entered. [Language behavior](docs/localization.md)

## Host your own table

Follow the [Discord and Cloudflare setup guide](docs/discord-setup.md) to create a Discord application, fork the code, connect your own Workers Free account and map Discord to your Worker. Your players must launch **your application** to use your storage and quotas. Each deployment starts with separate tables. For a first [unverified Activity test](https://support-dev.discord.com/hc/en-us/articles/26576097154199-What-are-Verified-and-Unverified-Activities), use developers and invited testers on a server with fewer than 25 total members.

**Prepare a game without staying in voice.** Open the table in the server's voice channel as GM on desktop or web. Once the board loads, you can leave voice and keep editing while Waystone stays open. If Discord moves the Activity to a private call, the same signed-in GM resumes the original table automatically. This works with the standard deployment. You still need an internet connection.

The [optional launch command](docs/discord-setup.md#9-optional-direct-gm-launches) lets you start directly from a server channel with `/join-as-gm` without opening the table first.

## Play locally

Use Node.js 24 and npm. From the project root run

```sh
npm ci
npm run dev
```

With dependencies installed on Windows, `./scripts/play-local.ps1` also works from PowerShell. It checks the installed Node version and can use an existing Codex Node runtime. No Cloudflare login or Discord credentials are needed for local play.

1. Open [seat 1](http://127.0.0.1:8787/?seat=1) and choose **Claim GM role**. Open [seat 2](http://127.0.0.1:8787/?seat=2) in another tab to play as a player. You can also pick seats from the profile menu. Seat 1 acts as the local server owner.
2. As GM, open **Board settings** and choose a map or grid. Choose **Scenes → New scene** to prepare a private encounter. **Show to players** reveals it.
3. As a player, choose **Add token**, crop an image and click the board. Select the piece to duplicate or delete it. **Library** reuses images between scenes. Removing an upload removes all its placements.
4. To test isolation, change the room number in [another channel](http://127.0.0.1:8787/?room=2&seat=1). [Simulated mobile player](http://127.0.0.1:8787/?seat=3&mobile=1) uses the mobile permission set.

The development command builds the frontend once, then serves it and the Worker at the same origin. Run `npm run build` again after client edits. Wrangler keeps local saves under `.wrangler/state`. Stop with Ctrl+C. Local identities require both the explicit development flag and a loopback hostname. Never tunnel this local identity mode to other users.

### Controls

| Gesture | Action |
| --- | --- |
| Click the scene name at the top | As GM, switch scenes or choose **Rename scene**. Use **Show to players** when a private scene is ready. |
| V, drag a piece | Select or move an owned piece. A GM can take over a player's drag. |
| Shift, Ctrl or Command + click a piece | Add or remove a piece from the selection. On touch, turn on **Select multiple** and tap the pieces. |
| Drag any selected piece | Move the group in formation. Clear it by tapping empty ground, pressing Escape or using **Clear selection**. |
| Select a piece and drag the round arrow | Rotate your piece or any piece as GM. Hold Shift for 15° steps or enter an angle in degrees. |
| Drag an artwork edge or corner | As GM, stretch the placement horizontally, vertically or both. Enter exact board pixels in **W** and **H**. |
| Drag a token rim or choose a size | As GM, change the diameter in grid cells. Tokens stay circular. |
| H, drag empty space or middle-drag | Pan the local view. |
| Mouse wheel or pinch | Zoom. Click the zoom percentage or press 0 with the board focused to fit the whole map. |
| Click **Full screen** beside the zoom controls | Show just the map. Press Escape or use the small top-right button to return. If Discord blocks native fullscreen, the map fills the Activity. |
| P, then click or tap | Ping the location, including over a piece. |
| D or E | Draw or erase as GM. A selected stroke can also be deleted. |
| Escape, Delete | Cancel the current tool or delete the selected piece. |

[Group movement](docs/group-movement.md) works for your own tokens. GMs can combine artwork and tokens from different owners. The server checks every member and saves the group together. If a single piece is blocked, the entire group stays where it was. Rotate, resize, duplicate and delete one placement at a time.

A visible grid snaps token centers to cells. Artwork and drawings stay free. A player can control only pieces created from their uploads. A GM can manage and resize any piece. Size and rotation are saved per placement, leaving the original upload and other copies unchanged. Appointments survive logout. GMs can appoint others using the crown in the roster. Step down in the profile menu. The server owner can reset appointments in this channel after confirmation.

### Run a Universal VTT encounter

1. As GM on desktop or web, open **Scenes → Import UVTT**. Choose or drop a `.uvtt`, `.dd2vtt` or `.df2vtt` file (format 0.2 or 0.3). If Discord blocks file selection, use **Paste JSON → Read JSON** with the whole export.
2. Check grid alignment, openings and light positions in the preview. Exports vary in how they describe openings. Choose **Windows** or **Open doors** for those marked open. Set how object outlines block movement and sight, or ignore them. Keep **Lighting is baked into the image** checked if the artwork already contains shadows and glow.
3. Choose **Import scene**. The new scene is private. All ten switches start on with shared party vision. Open **Scene tools** beside the grid button to change any rule. Existing scenes keep their previous behavior until you enable features.
4. Choose **Reveal** and paint an entrance. Alternatively, place player portraits from the **Library**. In individual mode each player needs their own token or a manually revealed area. Select a token and open **Token senses** to change its ranges or assign it a light. Try **Dusk** or **Night** to check dynamic lighting.
5. Use **Preview as** to check what a player can see, then **Exit preview → Show to players**. During play, owners can switch assigned lights on their tokens and use visible, unlocked doors within 1½ cells.

**Walls and movement.** GMs see walls and object outlines during play and in full screen. Player views and **Preview as** hide those guides. In **Scene tools**, enable **Snap walls to grid** to draw or edit walls at square or hex corners. To align a map you already have, use **Snap existing walls → Apply snapping**. Attached doors and windows follow the wall ends.

With movement collision on, a token rim can touch a wall. The token must land clear of it, even when a GM moves it through the wall. If a drag brushes across a barrier, bring the pointer back to a legal space and release. A blocked drop leaves the token in place and you can immediately drag again.

**Light and sight.** Each device casts rays from tokens and lights. Their ranges form circles that follow a drag and stop at walls and closed opaque doors, even between grid lines. A sighted token can see a directly lit area beyond its usual range if the line of sight is clear. Ambient light alone does not extend sight. For a map with lighting already painted in, **Baked lighting** keeps the extra glow off while active lights still extend sight.

**Keeping encounters private.** Every player downloads the entire active background, wall geometry and light positions. Someone inspecting the app can see these even under fog, including clues to hidden doors or creatures carrying lights. Prepare secret encounters in a private scene. Use separate tokens for enemies. The server withholds unseen enemy pieces and their exclusive portraits. You cannot retract information someone has already received.

**During play.** Movement, light changes and fog brushes reuse the loaded map. The WebSocket still synchronizes players and saves exploration when changes are committed. A scene switch, reload, or newly visible portrait may need another download. Old maps open without reimporting.

**Map limits.** UVTT imports accept up to 32 MiB of JSON with a static embedded image. Large supported exports scale down with their geometry. Maps using fog, vision or dynamic lighting must fit within 4096 pixels per side and 12 megapixels. The prepared background must fit in 20 MiB. Allow up to 450 barrier segments and 32 map lights. See the [scene rules and limits](docs/spec.md#universal-vtt-scenes) for exploration, movement and storage details.

## Develop and verify

Start with the [product specification and acceptance checks](docs/spec.md), [implementation plan](docs/plan.md) and [task ledger](docs/tasks.md). Changes should update the relevant requirement and its tests together. See [AGENTS.md](AGENTS.md) and the [Waystone workflow](.agents/skills/waystone-sdd/SKILL.md) for the repository conventions.

### Verification

See the [quality and dependency checks](docs/quality.md) to reproduce the strict SonarQube gate and known-vulnerability scan. Run `npm run audit:dependencies` with registry access. Run `npm run coverage:browser` with Chrome or Chromium before a Sonar analysis. Run the normal production build again after collecting coverage.

- `npm run check` checks both TypeScript projects, runs the test suite, builds the frontend, verifies notices, packages the corresponding source and performs a local Wrangler deployment dry run.
- For browser tests, install Chromium once with `npx playwright install chromium`, or select an installed Chrome with `$env:PW_CHANNEL = "chrome"` in PowerShell. Run `npm run test:browser`. The suite starts its own disposable Wrangler environment and saves screenshots to `test-results/`.
- The browser suite tests localized launches, group moves, policy pages, real WebSockets, multi-user access, phone-sized touch controls, uploads, private scene transitions, channel isolation, GM changes and eight simultaneous connections. A simulated Discord frame runs the bundled SDK through slow approval, retry and first-board recovery. Unit tests use mocked Discord API responses and in-memory SQLite for deletion and quota cases. Run the [in-Discord checks](docs/spec.md#acceptance-checks) on actual devices before wider use.
- Browser coverage also checks private UVTT import, a single background download, local drag previews, GM editing, door and light actions, hidden portraits, map download recovery and exploration after reconnect. Test a representative export from your map editor inside Discord before using it for a live encounter.
- `npm run format` formats application source, scripts and tests. The append-only `progress.jsonl` log stays local to each checkout. A new session should read its last records if present, inspect the Git status, then check the current spec and test results.

## Release configuration

The [setup guide](docs/discord-setup.md) distinguishes production build settings from Worker runtime secrets. The reference deployment uses one Worker named `waystone-rpgvtt`. Workers Builds runs `npm run deploy:git` on pushes to your own `main`, with the build command blank and preview builds off. Protect that branch. Only trusted contributors should have access to production builds.

- **Build settings** use secrets `WAYSTONE_FREE_ACCOUNT_ID`, `DISCORD_CLIENT_ID` and `CF_BILLING_READ_TOKEN` plus the `SUPPORT_EMAIL` variable. The deploy script supplies the application ID and support address as public runtime variables.
- **Worker secrets** are `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` and `SESSION_SECRET`. Only the optional signed launch handler uses `DISCORD_PUBLIC_KEY`. Never set `LOCAL_DEV` in production.
- **Discord** uses the bare Worker hostname for the root URL mapping. In General Information, set full HTTPS links to `/privacy.html` and `/terms.html` on your own host. Review the [privacy notice](src/client/policies/privacy.html) and [terms of service](src/client/policies/terms.html), then verify the public contact information before inviting users.

Every guarded release checks the approved bindings, account and [subscriptions](https://developers.cloudflare.com/api/accounts/subscriptions/methods/get/) before running type checks, tests, Vite and Wrangler. A failed check blocks release. This cannot prevent later account changes or guarantee a billing outcome. Keep R2 and paid products disabled. A [manual release](docs/discord-setup.md#manual-fallback) uses the same safeguards.

## Storage and operations

- Each verified channel has a separate Table object. Private images use authenticated routes. The upload editor sends the processed portrait, so changing a crop after saving currently requires a new upload.
- The quota object serializes reservations for a 4,000,000,000-byte total image budget and 250 MiB per channel. The free 5 GB storage allowance also covers game records and indexes. Above the limit, uploads are rejected. Request or compute limits can temporarily interrupt play.
- Static PNG, JPEG and WebP files are accepted up to 5 MiB for pieces and 20 MiB for backgrounds, 8192 pixels per side and 32 megapixels. The server validates the processed container and stores images in 1 MiB chunks. Scene metadata for a channel has a 1 MiB save limit.
- Removing the final scene reference starts an upload's three-calendar-month timer. Private and inactive scenes count. Reusing an upload cancels that timer. Three months without a saved game action or ping expires the entire table, including appointments. Passive viewing and reconnects do not extend it.
- Durable Object alarms perform cleanup and a daily scheduled Worker checks overdue tables at 00:12 UTC. Expired content is denied on access. Accounting is reconciled after deletion. Interrupted uploads are buffered in memory until a single atomic save. There is no long-lived partial image store.
- Cloudflare [point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) can retain history for 30 days. No automated restore workflow is enabled. Keep a recovered copy isolated, honor intervening deletions and expiration dates, and reconcile storage before any return to service. Review support and deletion requests manually.

## License and distribution

Copyright © 2026 Waystone contributors. You may redistribute and modify the original Waystone software under the [GNU General Public License](LICENSE), version 3 or any later version. Waystone comes without warranty to the extent permitted by law. Preserve the license and notices, identify modifications and provide corresponding source when distributing compiled copies under the GPL.

Every production build publishes `/LICENSE.txt`, `/THIRD_PARTY_NOTICES.txt` and `/waystone-source.tar.gz` alongside the app. To rebuild, extract the archive into an empty directory, install Node.js 24 and run `npm ci` followed by `npm run check`. Review the [public source list](scripts/source-files.txt) before adding files. Keep credentials, deployment-specific settings and game data outside the archive.

Fonts, icons and libraries retain their [upstream terms](src/client/public/THIRD_PARTY_NOTICES.txt). The [asset audit](docs/asset-audit.md) records the findings and limits of the artwork review. Run `npm run check:notices` to verify the inventory. Participants retain their rights to their uploads.
