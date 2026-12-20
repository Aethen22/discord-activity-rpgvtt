# Changelog

## 1.0.0 · 2026-12-21

First numbered release of Waystone. This entry covers the complete tabletop through 1.0.0. It does not imply publication in Discord Discovery.

### Play and collaborate

- Resume one saved table per Discord server channel. Prepare, rename and switch private scenes, preview a player’s view and reveal a scene to the group.
- Claim an unoccupied GM role, appoint multiple GMs, step down or recover the GM list as the verified server owner. Appointments survive disconnects. A desktop or web GM can continue online after leaving voice. An optional signed Discord command supports direct GM launches.
- Play on desktop, web or mobile. Use the Discord language for English, Spanish, French or Portuguese controls, with English fallback. Pan, zoom, fit the board and use the map-only full-screen view.
- Follow labeled cursors, send color-coded pings and draw, undo, erase or clear GM markings. Reconnect to confirmed state. Server validation enforces channel, scene and piece access.

### Maps and pieces

- Use a white canvas or upload a background. Preview board resizing and align square, flat-top hex or pointy-top hex grids. Visible grids snap tokens to cell centers.
- Crop and frame reusable portraits by owner color. GMs can place red, green or orange tokens and unframed art. Duplicate, rotate and remove placements. GMs can size tokens and stretch or flatten artwork independently.
- Select multiple controlled pieces with keyboard modifiers or the touch toggle. Drag the selection together, preview locally and save a valid group as one edit. GMs can combine artwork with tokens.
- Import Universal VTT 0.2 and 0.3 files by picker, drag and drop or JSON paste. Preview walls, objects, portals, ambient light and lamps before creating a private scene.
- Edit wall endpoints, snap to grid vertices, align existing walls and configure movement separately from sight. Set doors, windows, locks, secrets, darkvision and carried lights. Players can use nearby unlocked visible doors and switch assigned lights.
- Cast continuous sight and lighting locally with shadows, visible distant light and shared or individual exploration. Reveal, conceal, clear or reset fog. Load older maps and partially explored wall edges. The full active background and light geometry are inspectable. Hidden enemy records and private scenes stay server-filtered.

### Run your own instance

- Deploy the frontend, Worker and two SQLite Durable Object classes to a dedicated Cloudflare Workers Free account. Use guarded GitHub deployments from main or the manual release path. Run local loopback playtests without Discord credentials.
- Enforce per-channel and shared image budgets, expire unused uploads and inactive tables after three calendar months and preserve references in every saved scene.
- Publish per-instance terms, privacy, support, GPL-3.0-or-later license text, corresponding source and third-party notices. Include the asset audit, deployment guide, requirement traceability, automated tests and agent workflow.
