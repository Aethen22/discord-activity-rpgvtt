# Asset and dependency review

## LICENSE-02

Ship Waystone with an inventory of its artwork and production dependencies and a public copy of the third-party notices that travel with the app. Preserve the upstream terms for fonts, icons, and libraries. Distinguish files distributed by Waystone from content uploaded by table participants.

### Plan and acceptance

1. Review the Git-tracked media, static asset directory, image references, and the production dependency graph from the lockfile. Record evidence and any gaps in provenance.
2. Generate a deterministic public text file from installed upstream license files. Check its exact contents and the reviewed media inventory during verification.
3. Exercise detection of changed or unreviewed components. Verify the notices are copied into the built client. Require explicit review of future asset and dependency changes.

## Waystone 1.0.0 findings

The review covered both tracked image files, source references, the built Activity, and all 16 non-development entries in `package-lock.json`. It found no bundled stock map, sample portrait, remote image feed, or component declaring a proprietary license in that scope. Several components carry open-source licenses. Keep the [third-party notices](../src/client/public/THIRD_PARTY_NOTICES.txt) with the app. Vite publishes the file at `/THIRD_PARTY_NOTICES.txt`.

| Component | Evidence and handling |
| --- | --- |
| [Waystone mark](../src/client/public/mark.svg) and [welcome illustration](../src/client/public/peaks.svg) | Both are local SVG paths and shapes, with no embedded bitmap, externally referenced image or third-party attribution. Both entered with the original project. The local development history identifies the landscape as original. The mark has no separate authorship record. Inspection cannot establish independent rights clearance. |
| Board elements | Grids, token frames, pointers, drawings, shadows and light effects use in-app geometry. The blank board is a white rectangle. User uploads and UVTT images remain subject to the uploader’s rights and the service terms. |
| Icons | `lucide-react` 0.577.0 ships SVG icons under ISC and includes MIT terms for icons derived from Feather. Retain both notices. See the [Lucide license](https://lucide.dev/license). |
| Fonts | Fontsource supplies DM Sans 5.3.1 in Latin and extended Latin and Fraunces 5.3.2 in Latin, extended Latin and Vietnamese. The five WOFF2 files are served locally. Keep both copyright notices and [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/) texts. The fonts retain that license and cannot be sold by themselves. Check reserved names before changing them. |
| App libraries and declarations | Discord Embedded App SDK, React, React DOM, Scheduler, decimal.js-light, EventEmitter3, lodash.transform, uuid, Zod and three type packages declare [MIT](https://opensource.org/license/mit). Keep the upstream copyright and permission notices. big-integer declares the Unlicense. The SDK also bundles Microsoft’s tslib helper and its notice. |
| Build output | The notices include the MIT texts for Vite, Rollup and esbuild code helpers. Development tools and platform-specific binaries stay outside the deployed client. A distribution that includes tool binaries or `node_modules` needs its own review. |

The project’s copyleft license covers the work its contributors control. It does not replace third-party terms or grant rights to participant uploads, Discord branding or artwork an operator separately adds in the Developer Portal. Keep provenance records for those assets. Automated checks cannot verify ownership, discover arbitrary dynamically generated media, or rule out every attribution issue inside a dependency.

The [dependency review](quality.md#security-01) pins Discord Embedded App SDK 2.5.0 and redirects its internal validation imports to Zod 4.6.7. Both use the MIT license. The archived Vite configuration records the compatibility changes and the public notices include the patched Zod version. Coverage tools run only during development.

## Updating the inventory

1. Use Node 24 and run `npm ci`. Run `node scripts/notices.mjs --check` to compare the installed production graph, declared licenses, SDK bundle inventory, project artwork and public notices with the reviewed inputs.
2. Before adding an image, font, icon set or dependency, record its source, permission to redistribute, license and applicable notices here. Inspect changes to upstream license texts, bundled libraries and any development package imported into the app. Update the reviewed inventory in [scripts/notices.mjs](../scripts/notices.mjs). Artwork hashes use UTF-8 with LF line endings.
3. Run `node scripts/notices.mjs --write`, inspect the generated diff, then run `npm run check`. The [notice tests](../tests/notices.test.ts) exercise drift, imports of development-only packages, new files, altered artwork and common embedded or external media references. The script runs offline after installation.
4. Run `node scripts/notices.mjs --dist` after a client build to check the published notices, SVGs and the exact bytes of all five font files. Publish the entire client directory. Check `/THIRD_PARTY_NOTICES.txt` on your own deployment.
