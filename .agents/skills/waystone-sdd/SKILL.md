---
name: waystone-sdd
description: Plan, implement or review Waystone Activity changes across the product specification, Discord client, Worker, SQLite-backed Durable Objects and release evidence. Use for feature work, bug fixes or deployment documentation in this repository.
---

# Waystone change workflow

Use the repository root as the working directory. Follow [AGENTS.md](../../../AGENTS.md) for recovery, verification and the local action log.

## Locate the contract

- Read the applicable section in [docs/spec.md](../../../docs/spec.md). Reproduce the current behavior before revising a requirement. Treat the requested change as the target and describe any migration from the current save or protocol.
- Reuse the requirement ID in [docs/plan.md](../../../docs/plan.md) and [docs/tasks.md](../../../docs/tasks.md). When a new behavior needs a new ID, describe whose actions are allowed, what changes, who sees it, and the observable rejection or recovery path. Write an acceptance test for each new boundary.
- Keep a permanent contract in the main spec. Use a short linked feature note for details that would otherwise crowd the overview. Mark pending verification explicitly.

## Check the layers that can disagree

| Change | Inspect together |
| --- | --- |
| Table edits | Client gesture, shared geometry and command type, server ownership and scene revision, drag locks, WebSocket receipt, filtered snapshot, persisted result and reconnect. Verify direct invalid commands as well as UI behavior. |
| Visibility | Test observer sight, active background preload, movement barriers, hidden piece metadata and direct portrait requests independently. Keep private scenes private. |
| Language | Check all translation catalogs, variable names, accessible labels, long strings and a mobile viewport. Exercise a late Discord locale response. Preserve user content. |
| Hosting | Compare the release guard and build scripts with Wrangler and the setup guide. Check build time and production runtime separately. Record only non-sensitive observations. Include a way to confirm a new host uses its own app and quotas. |
| Distribution | Check the asset inventory, license and scripts/source-files.txt. Inspect the built archive and public links. A file added to the archive will be downloadable by anyone. |

Record the test names or manual procedure alongside the requirement. Mark work complete only for evidence actually obtained. A local Discord simulator and a Worker dry run cannot demonstrate a successful live install.
