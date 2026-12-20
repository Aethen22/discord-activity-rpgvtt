# Group movement

## Requirements

**MOVE-01 · Select several pieces.** In Select mode, Shift-click, Ctrl-click or Command-click a piece to add or remove it. On touch or desktop, turn on **Select multiple** and tap pieces instead. Show selected outlines and a count. Keep the selection local to the current scene. Players select their own tokens for movement. A desktop or web GM can group tokens and artwork from any owner. Tap empty ground, choose **Clear selection** or press Escape to clear. Keep single-piece actions separate.

**MOVE-02 · Move together.** Drag any selected piece. Preserve the formation, including offsets between artwork and tokens. A visible square or hex grid snaps the translation to a valid token displacement. Respect rotated artwork and token bounds. A blocked path or overlapping barrier invalidates the entire drop. GMs can cross walls under the usual movement rules. Show sight and carried lights locally while dragging. Send one command on release. Other participants receive the resulting positions together, filtered by their scene and vision.

## Implementation plan

1. Share the translation calculation between the board and authoritative table. Intersect all allowable displacements and snap the group once.
2. Validate every selected ID, membership, ownership, revision and drag conflict before committing. A desktop GM may take over a player's active drag. Respect other GMs' drag locks. Process a valid group as one saved edit and one exploration update.
3. Use a scene-local selection, accessible toggle and cancel controls. Discard local previews when the scene, revision or permissions change. Never send a group's uncommitted coordinates or IDs to other clients.

## Acceptance

- **MOVE-01** · In the browser, group two player tokens, toggle a member, clear the selection and repeat with touch. Confirm a player cannot add a GM piece. Check GM selection of mixed artwork and tokens.
- **MOVE-02** · Verify rigid motion with the grid off, square and both hex layouts, including offsets, bounds and rotated art. Reject invalid IDs, duplicates, mixed permissions, obstructions, stale state and competing leases with no partial changes. Confirm every participant receives the same committed move and that single-piece controls still work.
