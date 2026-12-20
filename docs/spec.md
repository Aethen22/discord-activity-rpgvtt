# Waystone product specification

**Version 1.0.0 · Discord virtual tabletop · 21 December 2026**

A shared, system-neutral tabletop inside Discord. The group opens the Activity in a channel and resumes the last scene. Players move their own portraits and ping the map. One or more gamemasters (GMs) manage the board, draw and privately prepare the next encounter.

## Scope at a glance

| Decision | First release |
| --- | --- |
| Table | One autosaved table per Discord channel, with multiple named scenes and one active scene for all players |
| Roles | Player and GM. Appointments persist across sessions. Anyone can claim a vacant GM role. Existing GMs can appoint others or step down. |
| Devices | Player controls on Discord desktop, web, iOS and Android. GM tools on desktop and web. |
| Movement | Free with the grid hidden. Mandatory snapping to square or hex cells with the grid visible. Only a GM resizes pieces. |
| Encounters | A GM can import a private Universal VTT scene, edit barriers and lights, and choose shared or individual vision and exploration. |
| Hosting | Cloudflare Workers Free serves the frontend and backend. Keep paid services disabled, including R2. Stop operations at free limits. |
| Storage | 4 GB across all uploads, with 250 MiB per channel, within the 5 GB free account allowance for Durable Objects. |
| Cleanup | Delete unused uploads after three months and whole tables after three months without play. Preserve every image used in any saved scene of a table still in use. |
| Rollout | Private test server first. Check capacity before wider release. |

### Shipped defaults

- Save tables in Discord server channels, where a server owner can recover the table. Anyone authorized to join the Activity in that channel can see the active scene, even while every GM is offline. A GM with a valid continuation session or signed launch can use that same table in a private call. Standalone DMs have no server table.
- Restrict GM tools to desktop and web. Keep each GM's appointment when they connect by phone.
- Begin with a white 2400 × 1600 board and 80-pixel cells. Preserve pieces and drawings when replacing a background. Preview changes before applying them.
- The local concurrency test uses eight connections, 100 pieces and 200 strokes. Its size is a regression target, independent of Discord participant settings. The free-only hosting requirement and three-month retention policy apply throughout.

**Deferred features.** Dice, character sheets and automated combat can wait for a later version. The group uses Discord for voice and chat.

## Release requirements and evidence

[Plan](plan.md) · [Task ledger](tasks.md) · [Changelog](../CHANGELOG.md). The feature notes below are part of this contract. The acceptance scenarios at the end also cover manual checks on real Discord clients.

| ID | Observable requirement | Evidence |
| --- | --- | --- |
| TABLE-01 | Isolate channels, private scenes, role changes and images. Restore the last accepted saves. | `tests/engine.test.ts`, `tests/auth.test.ts`, `tests/discord-call.mjs`, `tests/secure-map.mjs` |
| BOARD-01 | Support placement, transforms, grids, walls, lighting, fog, drawing, pings and map-only full screen. | `tests/browser.mjs`, `tests/editing.mjs`, `tests/editor-browser.mjs`, `tests/vision.test.ts`, `tests/uvtt-browser.mjs` |
| DATA-01 | Enforce image quotas, cleanup and expiry across channels. | `tests/storage.test.ts`, `tests/guard.test.ts` |
| LANG-01 | Resolve each frame's language without blocking play. | `tests/launch.mjs`, `tests/localization.test.ts` |
| LANG-02 | Translate interface, known messages, dates and accessible labels while preserving authored content. | [Localization](localization.md), catalog and multi-client tests |
| MOVE-01 | Select several controlled pieces, inspect the selection and clear it by touch or keyboard. | `tests/group-browser.mjs` |
| MOVE-02 | Apply one validated translation to the group with no partial updates or premature disclosure. | [Group movement](group-movement.md), `tests/group.test.ts`, `tests/multiplayer.mjs` |
| POLICY-01 | Serve localizable terms, privacy and operator contact without Discord authentication. Link from Help. | `tests/policies-browser.mjs` |
| LICENSE-01 | Ship GPL-3.0-or-later, matching buildable project source and visible links. | `tests/release-assets.test.ts`, archive rebuild |
| LICENSE-02 | Inventory shipped assets and dependencies, preserve upstream terms and gate changes. | [Asset audit](asset-audit.md), `tests/notices.test.ts` |
| HOST-01 | An independent operator can deploy using their own app, account, secrets and quotas. | [Deployment procedure](discord-setup.md), `tests/guard.test.ts`, operator smoke test |
| SDD-01 | Trace requirements through implementation, evidence and pending checks. Keep repository documentation and portal labels in English. Preserve the translated interface and original third-party notices. | [Agent workflow](../AGENTS.md), `tests/docs.test.ts` |
| QUALITY-01 | Pass the comprehensive SonarQube gate on overall and new code. Require zero issues and duplicated lines, review every hotspot and target 100% coverage with an 80% floor where full measurement is infeasible. | [Quality checks](quality.md), local scanner report |
| SECURITY-01 | Check all locked npm dependencies at every severity and verify the actual validator bundled into the Discord client. | [Quality checks](quality.md), `npm run audit:dependencies`, browser launch and build verification |
| RELEASE-01 | Align package and lock versions, changelog, docs and verified artifacts. | `npm run check`, `npm run test:browser` |

### Language and policy

Use Discord's [userSettingsGetLocale](https://docs.discord.com/developers/developer-tools/embedded-app-sdk#usersettingsgetlocale) after authentication. Start in English. Apply a supported reply immediately to the current frame. No additional Worker request is needed. Regional variants use English, Spanish, French or Portuguese, with Brazilian Portuguese wording. Unsupported or unavailable locales stay in English. Local tests use the browser language. Keep commands, actor names, filenames and saved scene names unchanged between viewers.

Help links to `/terms.html`, `/privacy.html`, the source archive and third-party notices. Policy pages use the selected language from the Activity or the standalone browser locale and offer a language switch. Show the deployment's own public support address when available. Operators review these pages before inviting users. Source and component licenses cover the relevant software and assets. Uploaders retain rights to their own content.

The release guard must reject a support address the policy pages would hide. If the public configuration is unavailable, the pages direct users to their server administrator.

### Quality acceptance

Use Sonar way comprehensive with strict gate conditions on overall code and changes, including small changes. Require zero issues, no duplicated lines and review of every security hotspot. Measure against 100% coverage first. If full coverage is infeasible, document the gaps and enforce at least 80% on both scopes. Preserve analysis scope and report missing metrics and pending reviews explicitly. A first scan cannot prove new-code compliance. Scan local source without publishing it to a third party.

Run the dependency check separately from offline tests. A registry error or an advisory at any severity must fail that check. Reject a production bundle containing Discord's affected private validator. Exercise authentication with forward-compatible scopes and confirm English fallback for unsupported Discord locales even in a French browser.

## Roles and permissions

Ordinary joins start as players on a new table. When the saved GM list is empty, the first valid **Claim GM** request wins. The server handles simultaneous claims as a single decision. Claiming and appointment are available on desktop and web.

**Optional direct GM launch.** With the interaction handler and Discord public key configured, a signed server entry point or `/join-as-gm` can link the launching account to the original channel’s table. Claim GM automatically on a vacant table. Otherwise admit only an appointed GM. Stepping down or an owner reset closes the GM-only view immediately. Retrying the same launch cannot reclaim a vacancy. Other call participants must join independently through the server.

**Prepare after leaving voice.** A desktop or web GM who opened the server table can leave voice and keep working online. Use the same signed session for edits, uploads and reconnects. If Discord opens a private Activity, verify its user and match the original session. Never extend the original expiry. An automatic claim during this transition requires a verified server join in the last five minutes, an existing table membership and a vacancy that predates the join. Existing GMs can continue for the whole session. No interaction handler or portal changes are needed.

- A desktop or web GM can appoint another currently connected participant. An appointment adds a GM and keeps the existing ones. Each GM can step down individually. A GM cannot demote another GM.
- Offline GMs retain their appointments for the lifetime of the table. Players can keep playing in the active scene while GMs are away. The last GM to step down sees a warning that the next claimant will gain access to all saved scenes, including hidden ones.
- Role changes take effect immediately across open clients. A promoted player's original pieces keep their ownership and player color. After stepping down, they control those same pieces again. All uploads made as GM, and pieces based on them, stay under collective GM control.
- On a phone, an appointed GM keeps the appointment and red identity. Offer navigation, pinging and control of their earlier player pieces. Direct them to desktop or web for GM uploads, administration and private scenes.

| Action | Player | GM on desktop or web |
| --- | --- | --- |
| Pan, zoom, point and ping | Active scene | Scene being viewed |
| Upload and place a portrait | Own color | Red, green or orange |
| Reuse, duplicate, move, rotate or delete pieces | Own player uploads only | Any piece |
| Resize a piece or place unframed art | No | Yes |
| Edit the map, board size, grid or drawings | No | Yes |
| Import UVTT, configure scene rules and fog, edit geometry and assign senses or lights | No | Yes |
| Open or close a door | Visible and unlocked, with an owned token in reach | Any enabled door or window |
| Switch an assigned light | Own token only | Any token |
| Prepare, reveal, rename or delete scenes | No | Yes |
| Remove an uploaded image and its placements | Own player uploads | Any table upload |
| Appoint another GM or step down | No | Yes |

**Recovery by the Discord server owner.** If the group loses access to its GMs, the server owner can reset the GM list for this channel. On desktop or web, open the original server channel directly and show the current GMs and consequences before confirmation. Verify current ownership on the server at the time of confirmation. Clear only the appointments, revoke old rights immediately, refresh connected participants and reopen claims. The owner gains no automatic GM privileges. Server administrators cannot reset the list unless they own the server. If verification fails, make no change.

**GM deletion** covers all tabletop content, including other GMs' work. Removing an upload, deleting a scene and clearing drawings require confirmation. Clearing content preserves appointments.

## Saved tables and private scenes

**Example.** The party plays in *The Inn*. One GM opens *The Crypt* and places enemies while a second GM remains at the inn. The players see neither the crypt nor the first GM's pointer. **Show to players** moves everyone playing to the crypt. Returning to the inn restores its previous state.

1. **Open.** Resolve the channel from the authenticated Discord session. Load its saved table, roles, assigned colors, image library and active scene. A new channel gets a white scene named *Scene 1*. Opening a different channel in the same server never shares its contents.
2. **Prepare.** GMs can create, name, rename, open and delete scenes. Clicking the scene name at the top opens a list with the current scene checked and each scene marked **Live** or **Private**. A GM can switch views or choose **Rename scene** there without opening the sidebar. Each scene saves its map, dimensions, grid, placements, drawings and layer order. Opening an inactive scene changes only that GM's view. GMs viewing the same scene collaborate live. Show a clear **Private preview** or **Live** indicator.
3. **Protect.** Players receive only the active scene and the images needed for play, plus their own reusable portraits. Reject direct access to hidden scene names, exclusive images and edits. Scope cursors, drag previews and pings to the scene being viewed. Hiding a previously revealed scene cannot erase what players have already seen.
4. **Reveal.** Choose **Show to players** to switch the active scene. Confirm with its name. Cancel old selections and drags and load the new scene for players and GMs following live play. A GM in private preview stays there and sees which scene is now live. If two GMs reveal at once, accept one change and ask the other to review the current scene.
5. **Reuse.** Each placement belongs to one scene. Players can place their saved portraits in any active scene. Moving between scenes never copies, transfers or removes a token automatically.
6. **Delete.** Confirm destruction by scene name. Before deleting the active scene, explicitly reveal its replacement. Deleting the final scene creates a fresh white one. Deleting a scene starts the three-month timer for any uploads that lose their final reference.
7. **Save.** Persist accepted edits automatically. A visible saving or error state distinguishes pending changes from saved ones. Reopening the channel after everyone leaves or the service restarts restores the last confirmed state, unless the table has expired.

## Images and tokens

An **upload** is reusable artwork. A **piece** is one placement on the board. A **token** is a piece with a circular portrait and colored border. A GM can also place artwork without a border, for example a transparent campfire or a room furnishing.

1. **Player upload.** Choose an image. Show a circular preview with the player's assigned rim color. Start with a centered crop. The player can pan and zoom the portrait inside the circle, confirm or cancel. All player uploads become tokens.
2. **GM upload.** For every ordinary image, ask **Make a token** or **Place as artwork**. A token gets the same crop controls and a choice of red (default), green (ally) or orange (neutral). Artwork starts at its original aspect ratio and preserves transparency, with no crop or rim. **Set background** is a separate GM command that skips the token prompt.
3. **Placement.** Show a preview under the pointer. Clicking the board places the piece. Escape cancels. Selecting a saved image makes another placement without reuploading. A token upload saves one crop of up to 768 × 768 pixels with 1–6× framing zoom. Upload again for another crop. Each placement keeps its own dimensions and rotation.
4. **Duplication.** A copy keeps the original appearance and ownership, even when a GM duplicates a player's token. Duplicating a resized token preserves its size. Only a GM can copy special senses and assigned lights. It gets a new identity so moving or deleting one copy leaves the others alone.
5. **Removal.** Delete removes the selected piece. The upload stays reusable until its own removal or expiry. Removing an upload from the table library is a separate action. Warn that this removes every placement across scenes and require confirmation. Players see a generic warning about other scenes. Only GMs see the full list. Canceling leaves every copy intact. The GM can remove any table upload.

### Colors and identification

- Assign distinct player colors automatically. Reserve red, green and orange for the GM. Keep a player's color across scenes, sessions and reconnects. A player's cursor, pings and token rims match.
- All GM cursors and pings are red and labeled by name, even when moving a green or orange token. The GM's choice of rim affects only that token. Colors convey information without granting control.
- The roster pairs color swatches with names and roles. Hovering or selecting a token reveals its controller and any GM category in text. Use contrasting outlines so labels and rings remain readable on both white and dark maps.

## Board and movement

A new scene is white, 2400 × 1600 board pixels, with its grid off. Board pixels are map coordinates independent of screen resolution. From back to front, render the background, unframed artwork, grid, GM drawings, lighting and fog, tokens, then temporary cursors and pings. A selection list lets the GM reach overlapping objects.

### Background and manual sizing

- **Set background** sizes the board to the new image's pixel dimensions after correcting its orientation. A 3000 × 2000 map creates a 3000 × 2000 board. Removing the background restores white at the current size.
- **Resize board** changes the canvas width and height from 1 to 16,384 whole board pixels per axis, subject to the feature limits below. Keep the top left fixed and the image at its original scale. Extra space is white. Smaller bounds clip the map while retaining the source. **Fit to image** restores the map dimensions.
- Preview a resize or replacement. Keep pieces, sizes, grid settings and drawing coordinates where possible. If something would go out of bounds, show a count and preview the result. Move affected pieces to the nearest legal position. If a piece cannot fit, ask the GM to resize it or revise the board dimensions first. Retain the full drawing paths and clip them at the edge. Expanding the board reveals them again.
- Commit a change in one operation. Cancel old drags. Failed or canceled changes leave the previous scene intact. Starting a new encounter uses **New scene**, so no replacement needs to wipe a map.

### Grid and token sizes

- The GM selects **Off**, **Square**, **Hex (flat top)** or **Hex (pointy top)**. Controls include cell size (8–1,024 pixels), horizontal and vertical offset (±16,384 pixels), line color and opacity for aligning printed maps. Start at 80 board pixels per cell. For hexes, one cell measures the distance between opposite parallel sides.
- **Grid visible means snapping is mandatory for everyone**, including GMs. Preview the destination and center a token on the nearest legal cell when placed, duplicated or moved. Use true hex centers. With the grid off, movement is free. Artwork, drawings and pings are always free.
- New tokens default to one cell in diameter. Use the scene's remembered cell size when the grid is hidden. Only a GM can change a size. Available sizes are ½, 1, 2, 3 or 4 cells. Keep tokens circular and centered on a single cell, including larger tokens, with no rules about occupied cells or turn order.
- Preview changes in grid geometry before applying them. Enabling or realigning a grid snaps existing tokens to their nearest legal centers and preserves their size in cell units. Hiding the grid keeps current positions and visible sizes. Pieces can overlap. If a token cannot fit, the GM must adjust the token or grid first.

### Group selection and movement

In Select mode, use Shift, Ctrl or Command while clicking to toggle membership. Alternatively use **Select multiple** and tap pieces. Show outlines and a count. Only owned player pieces are eligible for a player. A GM can combine any tokens and artwork. Clear on empty ground, **Clear selection**, Escape or a scene change. Rotation, sizing and deletion remain single-piece controls.

Drag any selected member to preview the entire formation locally, including sight and carried lights. Bound the common displacement by all rotated footprints. Snap the translation once if a token is included on a visible grid. Submit one `moveGroup` command with unique IDs, delta and current scene revision. Reject the entire drop on stale state, permission, lock, collision or bounds failure. Other participants see authorized positions together on successful commit.

### Editing a placement

- Owners can rotate their pieces. A desktop or web GM can rotate any piece. Drag the round arrow around the center or enter degrees. Hold Shift while dragging for 15° steps. Existing pieces start at 0°.
- A GM can drag an artwork edge to change one dimension or a corner to change both. The opposite edge or corner stays fixed. The **W** and **H** fields set independent dimensions in board pixels. A 100 × 100 image can stretch to 200 × 100 with the full image visible.
- A GM can drag a token rim or use the size menu to choose a circular diameter in cell units. Rotation leaves the snap point and diameter unchanged.
- Save rotation and dimensions on each placement. Duplicates inherit both and remain independently editable. Library images and other placements stay unchanged. Account for the rotated footprint when moving, duplicating, resizing or changing the board. Keep the piece inside the board and reject changes that cannot fit.

## Universal VTT scenes

### Import and alignment

**Scenes → Import UVTT** accepts Universal VTT 0.2 and 0.3 in `.uvtt`, `.dd2vtt` and `.df2vtt` files. A GM can pick a file, drop it on the board or paste the complete JSON. Read the export locally. Use its embedded image, map size, origin and pixels per grid cell to align a square grid, including fractional offsets. Scale coordinates with the image and clip geometry to its bounds. Show the resulting dimensions, walls, portals, lights and warnings before saving a new private scene. Leave the live scene unchanged on failure or cancellation.

Use the [Universal VTT field reference](https://arkenforge.com/universal-vtt-files/) for the source properties. Use portal bounds as endpoints. A closed portal starts as a door. Let the GM interpret the other openings as windows (default) or open doors. Treat object outlines as solid obstacles by default, with choices for sight only, movement only or ignore. Respect ambient light, baked lighting, colors, intensity, range and shadow flags.

### Scene rules

New UVTT imports start with shared vision and all ten switches on. Ordinary and previously saved scenes start with the features off. Each switch can change independently. Keep the associated geometry and settings when a switch is off.

| Switch | Behavior when enabled |
| --- | --- |
| Walls | Each segment can block sight, movement or both. GMs see noninteractive wall guides in normal and full-screen play. The guides are hidden from players and GM player previews. Drag endpoints to edit. Hold Shift to draw horizontally or vertically. |
| Object outlines | Apply the selected sight and movement rules to object segments independently of structural walls. GMs can edit each outline or change its type. |
| Doors | Cut openings along matching walls. GMs can open, lock, hide or change the blocking properties of each opening. An open door lets sight and movement through. |
| Windows | Closed windows initially allow sight and stop movement. GMs can open them or change these properties. |
| Dynamic lighting | A direct light can reveal terrain and pieces beyond normal vision range to a sighted token with clear line of sight. Ambient light alone cannot. Each light can cast shadows independently. Baked lighting suppresses extra glow while retaining direct light reach. |
| Token vision | Trace sight from player-owned tokens through active barriers. Default range is eight cells. GM pieces do not reveal terrain. |
| Fog of war | Remember explored terrain and dim it outside current sight. The GM can reveal, conceal or clear manual changes with a brush. Reset exploration clears all histories and overrides before recomputing current vision. |
| Movement collision | Check the straight path of the token center to its snapped destination. GMs can cross walls. Token rims may touch active movement barriers, and overlapping placements are rejected for everyone. Suppress blocked previews while keeping the drag alive. Release control after a refused drop so the player can retry immediately. |
| Darkvision | Allow sight in darkness up to the assigned range, initially zero cells. Walls still block sight. |
| Token lights | A GM can assign a light to a token. It follows movement and the owner can switch it on or off. Only GM duplication copies special senses and lights. |

Use **Scene tools → Vision sharing** to choose shared party vision or individual sight. Keep separate party and per-player exploration histories. Persist changes with the scene. The **Reveal** and **Conceal** brushes affect all viewers. Concealing also removes the affected area from both sets of history, including absent players. **Clear brush** removes the manual override. Replacing the background or changing board dimensions resets exploration. Use **Preview as** to inspect a player's view without editing it.

With only vision enabled, show current sight without memory. With only fog enabled, use manual reveals and saved terrain. With both off, the whole map is public to players in the active scene. Players can place or duplicate portraits only on currently visible ground. A GM can place their portraits from the library or reveal a starting area. An owned token must be within 1½ cells of a visible, unlocked door with a clear line to its center to operate it. The server verifies each action.

**Wall alignment.** The GM can enable **Snap walls to grid** per scene. It defaults off and leaves existing geometry intact. Use the closest in-bounds grid vertex while drawing walls and dragging endpoints, including fractional offsets and both hex orientations. With the grid hidden, allow free editing. **Snap existing walls** requires confirmation and adjusts connected portal endpoints. Preserve openings that would collapse. Reject alignment, wall edits, grid changes and door closures that would put a barrier through a token. Allow a token trapped in an older save to leave the wall.

### Local sight, shared data and capacity

- Preload the full active background for every player. Include anonymous barrier segments, active lights and the viewer's sight sources. A player inspecting the client can see the unexplored map, infer secret openings and locate lights carried by hidden pieces. Warn the GM before revealing a scene with fog or vision.
- Cast rays from the exact center of each observer and light on the device. Use the configured range in cells multiplied by grid size, including on gridless boards. Clip circles against opaque geometry. When a lamp extends vision, intersect its illuminated area with the observer's unobstructed view. Recompute locally during valid drags, including carried lights. Respect sight and movement switches independently.
- Keep unrevealed scenes, other viewers' individual histories, secret door controls, unseen enemy tokens and their exclusive portraits on the server. Check separate pieces at their exact positions against sight, lighting and fog. Owners retain access to their own portraits. Filter live pointers, pings, drag and drawing previews. Previously delivered content can remain with a viewer.
- Save exploration on committed changes and restore it on reconnect. Use a compact mask with a maximum of 640 samples per axis for remembered terrain and manual brushes. Live light and sight boundaries use continuous geometry. Read older saves including partially explored areas along walls.
- Limit the source JSON to 32 MiB and embedded images to 8192 pixels per side and 32 megapixels. Downscale imports to at most 4096 pixels per side and 12 megapixels. Enforce those board limits whenever fog, vision or dynamic lighting is on. Require a scaled grid of 8–1024 pixels per cell and a prepared image of at most 20 MiB.
- Limit a scene to 450 barrier segments including openings and 32 static lights. Lit or vision-enabled scenes allow up to 64 player tokens and 32 carried lights. Ranges run from 0 to 100 cells and light intensity from 0 to 3. Scene settings and compact exploration histories count toward the channel's 1 MiB saved state.
- Encode new UVTT backgrounds as one raster on the GM device. Import the scene and image atomically into the existing SQLite store under the same quotas and cleanup policy. Reuse ordinary backgrounds when enabling vision. Decode older tiled packages in full when the scene opens.
- Reuse the loaded background across movement, lighting, fog changes and GM previews. Continue using the existing WebSocket for collaboration, permissions and saved state. A new scene, changed background, reconnect or newly visible piece may require an asset request. Keep the existing Cloudflare bindings.

## Controls and live collaboration

| Action | Desktop and web | Mobile player |
| --- | --- | --- |
| Navigate | Drag empty space to pan. Wheel to zoom. Click the zoom percentage or press 0 on the board to fit the scene. | Drag empty space, pinch to zoom, tap the zoom percentage to fit. |
| Full screen | Use the expand button beside zoom. Press Escape or click the small top-right button to return. | Tap the expand button. Tap the top-right button to return. |
| Place or move | **Add image**, **Add token** or **Library**, then click to place. Drag a permitted piece to move. | Pick or reuse a portrait, adjust framing in the crop preview, tap to place. Drag an owned token to move. |
| Piece actions | Select to see available controls. Escape cancels. | Tap a piece for actions. Provide an explicit cancel control. |
| Point or ping | Move the mouse to point. Choose **Ping**, then click. | Show the pointer during a board touch. Choose **Ping**, then tap. |

### Shared feedback

- Each person pans, zooms and fits the board independently. A large map can extend beyond the visible window. The GM's camera never drags another user's camera along.
- Full screen centers the entire map and hides the sidebar, toolbars, labels, cursors and selection controls. Only the exit button remains over the board. Request native fullscreen where permitted and otherwise fill the Discord Activity. On return, restore the normal layout and previous camera if the scene and viewport dimensions still match.
- A remote pointer shows a short Discord name in the assigned color, outlined for contrast. Only broadcast positions over the board. Hide on exit, disconnect or five seconds of inactivity. Do not send positions over dialogs, menus or Discord itself.
- A ping works even over a token. Show a labeled pulse in the sender's color for two seconds. If the point is offscreen, show the direction at the viewport edge. Pings never move pieces, change cameras or send Discord messages. Allow one ping per person per second.
- The GM can draw freehand with adjustable thickness and color. Everyone viewing that scene sees the stroke as it is drawn. Store a complete stroke as one selectable object. A GM can erase any stroke, undo their own last drawing action if unchanged or clear this scene's drawings after confirmation. Erasing never changes the map or any token.
- Pointers, pings and drawing previews use board coordinates. Two people zoomed to different levels must see the same point marked. Only completed strokes survive a reconnect.

### Shared state and conflicting edits

- Verify Discord membership at sign-in and on server-channel WebSocket connection, upload or reset, subject to the signed GM continuation path. For each edit, use the attached session, table membership, roles, ownership, scene and input bounds. Hiding a button in the UI is only a convenience. Reject unauthorized requests without leaking images or changing state.
- During a single-piece drag, relay previews to authorized participants. The server grants one user temporary control of that piece. Other people can still move different pieces. A GM can take over a player's drag or delete any piece. Between two GMs the first drag wins. Reject any late drop from the previous drag, including after a role or scene change.
- Commit a valid drop once, using board coordinates. Canceling a drag or losing connection restores the last accepted position. Release control on disconnect or after five seconds without updates.
- Reject edits from future revisions or more than 511 revisions behind. Only independent commands may use an older revision. Retain the last 512 receipts for deduplication. Accept text frames up to 131,072 characters. Drop excess previews after 60 frames per second per socket and reject other excess traffic above 120. Send each joining user a consistent scene snapshot and any newer changes in order. If a change is missed, reload the current state. Show **Reconnecting** and disable editing while disconnected. Retrying a request must never create a second piece or drawing.
- Cursors, pings and previews are temporary. Drop stale updates under load and prioritize final positions, deletions, role changes and completed strokes.

## Cloudflare hosting and cost controls

**Run the frontend and backend on Cloudflare Workers Free.** Use a dedicated Cloudflare account on Workers Free without paid subscriptions. GitHub stores source code. Route Discord to the deployed Worker over HTTPS. No always-on home computer or rented server is needed.

| Component | How it works |
| --- | --- |
| Frontend | [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) serves the public HTML, scripts, styles and icons directly. Keep private maps and portraits out of the public bundle. |
| Backend | A [Worker](https://developers.cloudflare.com/workers/platform/limits/) handles Discord sign-in, membership checks, private image routes and WebSocket upgrades. Store Discord credentials as Worker secrets. Fail closed if access checks cannot run. |
| Live play and saves | One SQLite-backed Durable Object per verified channel coordinates moves and stores the table, scenes, appointments and private image data. Use [hibernating WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) to let idle tables sleep. |
| Shared limits | A separate Durable Object tracks reserved bytes, committed usage and cleanup deadlines across all tables. It handles storage changes and maintenance. Live pointer traffic stays within each table. |

### Why the 10 GB allowance does not apply

[Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) includes 10 GB-months of Standard storage each month and separate allowances for operations. Either can generate charges. [Spending limits](https://developers.cloudflare.com/billing/manage/spend-management/) exclude R2, and alerts only notify the account owner. A cleanup timer alone cannot prevent an overage.

Keep R2, Workers Paid and other metered products disabled. Limit deployment credentials to the project and exclude billing privileges. Check the plan and service bindings before each release. Block deployment if a paid dependency is present or the Free plan cannot be confirmed in the account dashboard. Any future paid migration requires explicit owner approval.

Use [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) to deploy pushes to GitHub `main` automatically. The operator verifies the dedicated Free account at setup and pins its ID in Cloudflare. Each release checks the approved account, subscriptions and bindings automatically, then runs the type checks, tests and build. A failed or inconclusive check blocks deployment. Disable preview builds. If [free build minutes](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) run out, use the guarded manual workflow with explicit account confirmation. See the [deployment guide](discord-setup.md).

### What happens at a limit

- **Storage.** [Durable Objects Free](https://developers.cloudflare.com/durable-objects/platform/limits/) provides 5 GB shared across the account. Allow at most **4,000,000,000 bytes for images** across all tables and **250 MiB per channel**, whichever fills first. Leave room for records, indexes and maintenance. Reject reservations above a reported physical-use cutoff of 4,800,000,000 bytes. The table save itself has a 1 MiB JSON ceiling.
- **Before accepting an upload**, reserve its maximum stored bytes against both ceilings. Account for processed uploads, reservations and replacements. Thumbnails reuse existing assets. A duplicate placement reuses the same bytes. Serialize reservations across channels. On failure keep the old asset intact. Release space only after confirming deletion or canceling an unwritten reservation.
- **When full**, explain which limit was reached. Reject new uploads and allow deletion where possible. Never evict a referenced image to make space. Reconcile interrupted uploads and accounting before reopening capacity.
- **Daily usage.** [Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) each have a separate allowance of 100,000 requests per day, with additional compute and database limits. Send pointer updates only while moving, combine rapid events and save final positions. Free limits can interrupt play. Surface request failures and disable editing during reconnect. Operators monitor limits in Cloudflare. Daily quotas reset at midnight UTC. Storage must be freed separately.

### Image handling

Accept static PNG, JPEG and WebP. Start with 5 MiB per portrait or piece, 20 MiB per map, 8192 pixels per side and 32 megapixels per file. Use the [Discord image picker](https://docs.discord.com/developers/developer-tools/embedded-app-sdk#initiateimageupload). Crop, re-encode and strip metadata on the device. Independently validate the bytes, format, dimensions, access and quotas on the server. Read each upload into bounded memory. Persist image chunks of at most 1 MiB and the table state in one SQLite transaction. Follow [OWASP upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

Authorize each image request against current scene access. Serve only the visible portrait to other players. Keep the uncropped source private and disable shared caching of protected content. Use a versioned save format with stable image IDs so records and files can be restored together.

## Automatic cleanup

**Two independent timers protect ongoing campaigns.** Use server time in UTC. Add three calendar months at the same time of day, using the last day of the destination month if necessary. For example, an unused map from 30 November 2026 at 18:00 UTC expires on 28 February 2027 at 18:00 UTC.

| Resource | When the timer starts or resets | What expires |
| --- | --- | --- |
| Unused upload | On upload if never placed, or when the last reference in any scene disappears. Reusing the image cancels the timer. Dropping its last reference again starts a full new three months. | Delete the saved upload and its chunks. Library membership alone does not count as use. |
| Referenced upload | Do not run a timer while any saved scene uses the upload as a background, portrait or artwork. Count inactive scenes and private GM preparations. | No separate expiry. A years-old image stays available while referenced by a table still in use. |
| Whole table | From creation until first play, then from the last qualifying action by any participant. | Delete all scenes, images, drawings, colors, assignments, permissions, saved state and pending uploads together, regardless of image age or references. The next launch creates a new white table with no appointed GM. |

**What counts as play.** A server-accepted move, placement, ping, drawing, image upload or other saved tabletop edit counts, including GM preparation and scene reveals. Merely opening the Activity, loading a file, moving a pointer, reconnecting, checking permissions, changing GM appointments and running maintenance leave the date unchanged. Show the table deadline to GMs and the retention policy to everyone. Avoid revealing whether a player's image appears in a private scene.

**Example.** A GM prepares a dungeon in January. The party plays in the town every week until June. The dungeon and its map survive because the table is active. If the GM removes the map's last use on 12 June, the unused image expires on 12 September unless reused. If the entire table expires first, that deletion takes precedence.

### Enforcement and recovery

1. Save each deadline with the change that creates it. Schedule the next due event with a [Durable Object alarm](https://developers.cloudflare.com/durable-objects/api/alarms/). A daily [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) checks for missed jobs, including tables nobody has reopened. At 00:12 UTC the coordinator checks due records in batches of up to 20 with alarm retries. The server stores no partial upload between requests.
2. Recheck the latest activity and all scene references before deletion. Serialize cleanup with edits. A valid action just before the deadline cancels the old job. At or after expiry, deny access to expired content even if cleanup is delayed. A new session cannot revive an expired table.
3. Delete in retryable batches. Invalidate old connections, links and pending writes by table generation so a late request cannot modify a fresh table. Remove obsolete index entries and release each storage reservation exactly once. Retry after outages or quota resets. Never count space as free while the bytes remain.
4. Apply this policy to live storage and app-managed copies. Cloudflare's [point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) can retain historical state for up to 30 days. Keep recovery data inaccessible to players. The application has no automated deletion replay across a point-in-time restore. An operator must isolate restored data, review removals and deadlines and reconcile storage before reopening access. Disclose this distinction in the privacy policy.

## What it takes to run inside Discord

| What | Requirement or recommendation |
| --- | --- |
| Discord application | Register a test application, enable Activities and its launch command, configure installation, the OAuth redirect and URL mappings. Enable desktop/web, iOS and Android and check the UI inside Discord's mobile safe areas. [Setup guide](https://docs.discord.com/developers/activities/building-an-activity) · [Mobile settings](https://docs.discord.com/developers/activities/development-guides/mobile) |
| Sign-in and channel | Use the Embedded App SDK and OAuth `identify`. Exchange the code on the server. Verify identity and active membership using Discord's API and derive the channel from the verified instance. Keep the application secret and bot token on the server. [Activity lifecycle](https://docs.discord.com/developers/activities/how-activities-work) · [Instance API](https://docs.discord.com/developers/resources/application#get-application-activity-instance) |
| Optional GM command | Verify the [signed Discord interaction](https://docs.discord.com/developers/interactions/overview) and bind the source guild and channel to the invoking user and [returned Activity instance](https://docs.discord.com/developers/interactions/receiving-and-responding#interaction-callback-response-object) for five minutes. This explicit source takes precedence over an existing session. |
| Owner recovery | For a reset, request `guilds` only when needed and verify the current user's `owner` flag for the exact server via [Get Current User Guilds](https://docs.discord.com/developers/resources/user#get-current-user-guilds). Discard unrelated server information. |
| Live service | Use the Cloudflare deployment's HTTPS address for group play. Map the client, API, images and secure WebSocket connection through Discord's proxy. The service validates actions and keeps participants in sync. [Networking guide](https://docs.discord.com/developers/activities/development-guides/networking) |
| Saved games | Discord retires the instance ID when everyone leaves. Use it for live membership. Key each table by the verified Discord channel ID within the operator’s Durable Object namespace. Store images and table data in the channel's Durable Object. [Multiplayer guide](https://docs.discord.com/developers/activities/development-guides/multiplayer-experience) |
| Private testing | Use a server with **fewer than 25 total members**. Give friends app tester access, have them accept their invitations and follow Discord's test mode instructions. The limit concerns server membership, regardless of how many people play. [Testing access](https://support-dev.discord.com/hc/en-us/articles/21204493235991-How-Can-Users-Discover-and-Play-My-Activity) |
| Data and support | Provide a privacy policy in the app and Developer Portal, a way to request correction or deletion, and a way to report abuse. Review reports. Minimize stored Discord data, protect it with encryption at rest and remove it when no longer needed. [Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service) · [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) |
| Wider release | Plan for [Activity verification](https://support-dev.discord.com/hc/en-us/articles/26576097154199-What-are-Verified-and-Unverified-Activities), including the [Developer Portal checklist and owner identity check](https://support-dev.discord.com/hc/en-us/articles/23926564536471-How-Do-I-Get-My-App-Verified). Public listing is optional and has [additional requirements](https://support-dev.discord.com/hc/en-us/articles/9489299950487-App-Discovery-Content-Requirements-Policy), including public terms and privacy pages. |

## Acceptance checks

Use at least two GMs, two players, a verified server owner and two channels. Repeat player flows in desktop, web, iOS and Android clients. Exercise GM tools in desktop and web.

| Test | Expected outcome |
| --- | --- |
| Join an existing game | A late arrival sees the current map, grid, strokes and pieces in the same positions. A user in another channel cannot fetch that state or its images. |
| Launch into a private call | A desktop GM and a player in the source channel see the same saved scene. The GM can edit it. Another caller, a stale launch and an unappointed user on an occupied table cannot use this route. Stepping down or resetting the GM list closes the GM view. |
| Leave voice as GM | With the default Discord entry point, open the server table, leave voice, edit and upload a map, then reconnect. Confirm the same scene is saved. Players cannot reconnect outside the Activity through the GM session. |
| Claim together | Two players claim the vacant role at once. Exactly one succeeds. That GM can appoint the other. Further claims fail. |
| Change roles | Promote a player, create a GM token, then step down. The former GM controls their earlier player tokens and loses control of the GM token. One remaining GM still blocks a new claim. |
| Leave and return | All GMs disconnect. Appointments remain and new claims fail. Close every client and restart the service. Relaunch in the same channel and verify scenes, roles, colors, uploads and positions. |
| Recover a table | A non-owner, a canceled reset or a failed check changes nothing. A confirmed owner reset affects only this channel, preserves content and allows a new claim. |
| Prepare privately | One GM prepares a hidden encounter while the other stays live. Players cannot retrieve its name, art, pointers or pings. Reveal it during a drag. The old drop is rejected. |
| Reuse portraits | On the new scene Alice can place her existing portrait. Moving it leaves her old scene unchanged. Returning restores the old placements. |
| Upload a rectangular portrait | The player can frame a face off center. The resulting token is round with the player's color. Canceling the preview creates nothing. A mobile player can complete the flow by touch. |
| Check ownership | Alice places two copies. Bob cannot move, rotate, resize, duplicate or delete either, even by sending the request directly. Alice and the GM can rotate either independently. A reconnect keeps both angles. |
| Switch and rename | With the sidebar hidden, open a private scene and rename it from the top menu. Players stay on the live scene and cannot see the private name. |
| Import an encounter | Check a cropped UVTT export and ambiguous portals. Verify alignment, private creation and defaults. Reject malformed, oversized or incomplete imports without a partial scene. |
| Verify local sight | Confirm a single active background download and immediate sight updates during a drag with no HTTP requests. Check closed walls, private scenes, hidden portraits, legacy maps, GM step-down, concealed memories, mode changes, reset and failed download recovery. |
| Run a dungeon | Try a locked, hidden and distant door. Check windows, movement, darkness, shadows, token lights, preview and every independent toggle. Confirm old scenes keep working. |
| Stretch artwork | Drag a 100 × 100 image to 200 × 100 and rotate it 90°. The next edge drag follows the rotated axis. Verify the opposite edge stays fixed and the original upload still has its original proportions. |
| Full screen | Start with the map zoomed in. Verify the whole board fits in the available view with only the exit button visible. Test Escape and the button. Confirm the previous view returns. Repeat in an embedded frame with native fullscreen disabled. |
| Delete at both levels | Deleting one copy preserves the other. Removal of the upload requires confirmation, clears its copies and discloses no private scene names. |
| Exercise GM uploads | Place red, green and orange tokens plus an unframed transparent image. The GM pointer stays red. Players cannot choose a reserved rim or manipulate the GM's pieces. |
| Replace and shrink the map | Test a wide map, a smaller replacement, manual resizing and removal. Verify dimensions, preview, edge behavior and white fallback. Canceling and failed uploads preserve the current board. |
| Align and move | Test square and both hex orientations with a nonzero offset at different zoom levels. Players and GMs snap to identical centers. Only GMs can resize tokens. Switching off the grid immediately restores free movement. |
| Collaborate | At different pan and zoom settings, point, ping and draw on the same landmark. Observers in the same scene see the mark at that landmark. Erasing a stroke leaves pieces intact. |
| Resolve a conflict | The GM deletes a piece during a player's drag. A delayed drop and a reconnect cannot recreate it. Disconnecting during another drag releases the piece. |
| Reject bad input | A corrupt, oversized or unsupported image shows an actionable error. It creates no placement or saved file and the next valid upload works. |
| Verify the free deployment | Static files load without a dynamic invocation. Private images require authorization. A paid plan, R2 binding or unverifiable plan blocks release. |
| Race two uploads | With room for one file, two channels upload at once. Only one reservation succeeds. Repeat at the channel cap. A failed replacement leaves the old map intact. |
| Exhaust a daily quota | Simulate refusal of a database write or Worker request. No fallback calls a paid product. The UI never reports an unconfirmed save. Recovery loads the last committed version. |
| Preserve active scenes | Advance the clock by four months while playing weekly. Active, inactive and hidden scenes retain every referenced upload. Remove one of two copies and verify no timer starts. |
| Expire an unused upload | Remove the final reference, reuse it just before expiry, then remove it again. The first job does nothing. Only the second deadline removes the upload and all stored chunks. Test never-used uploads too. |
| Expire an entire table | Simulate three months with only idle connections. Check the last second before expiry and the deadline itself. All content and GM assignments expire, including private and referenced assets. Other channels are unaffected. |
| Recover delayed cleanup | Simulate a missed alarm, exhausted quota and repeated job. Confirm expired files cannot load, retries release bytes once, and an operator reviews deletions before exposing any restored snapshot. Test both 28 and 29 February. |

### Operator checks for a deployed release

1. Launch a test Activity with two accounts, validate channel membership and exercise the owner check. Confirm the same channel reopens after Discord generates a new instance ID.
2. Upload, crop and reload an image in the desktop app, web, iOS and Android. Test the largest intended background on a phone. Adjust limits based on the actual results.
3. Exercise eight connected clients on a map with 100 pieces and 200 strokes. Check that moves remain responsive, completed edits converge and reconnecting produces no duplicate pieces. Measure request, CPU, storage and row usage against the Free plan. Test cleanup and restoration in an isolated test table.

The existing operator’s working Discord and Cloudflare configuration was inspected for the [setup guide](discord-setup.md). The local simulation exercises the SDK, Worker and SQLite storage. It does not certify a new deployment, a specific phone or a Discord verification outcome.
