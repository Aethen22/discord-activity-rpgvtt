# Quality checks

Run the local checks in the [README](../README.md#verification) with Node.js 24. Keep test results and scanner credentials outside the public source archive.

## SECURITY-01

Run `npm run audit:dependencies` with access to the npm registry. Include production, development, optional and peer dependencies in the locked tree. Block on any reported advisory or an unavailable registry. Verify both the lockfile and the production browser bundle after SDK upgrades.

[npm audit](https://docs.npmjs.com/cli/commands/npm-audit/) compares package versions with known advisories. It sends dependency metadata to the registry. It does not determine call reachability or detect every embedded library, unknown vulnerability or application logic flaw. Use it alongside review and Sonar analysis. Run again before publishing because advisories change independently of the lockfile.

The [Zod collection advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) was reported for both Zod and its parent Discord SDK. SDK 2.5.0 also ships a private copy of the old validator. The package override and direct dependency install Zod 4.6.7. [Vite](../vite.config.ts) redirects the SDK's private imports and adapts two v3-specific property accesses. [The adapter](../src/client/discordZod.ts) bounds SDK arrays at 4,096 entries so Zod can reject an oversized collection before parsing items. The build rejects the old module in the graph. The launch test exercises an unrecognized Discord scope alongside `identify`.

When updating the SDK, check its actual imports before removing the adapter. Run both verification suites and test a real Discord launch, including authorization and the image picker. The coverage tool's `test-exclude` overrides keep `glob` and `minimatch` on patched versions. Review those pins when upgrading c8.

## QUALITY-01

Use a private, loopback SonarQube Community Build instance. Check overall code and new code, including security reviews, issues, duplication and coverage. Keep the results separate from the release dry run. A passing test run alone cannot establish that a Sonar gate passed.

### Reproduce the local scan

1. Install Node.js 24 and run `npm ci`. Start an isolated [SonarQube Community Build](https://docs.sonarsource.com/sonarqube-community-build/) locally and keep it bound to loopback. Change the initial administrator password. Create a private project with key `waystone-rpgvtt`. This review used Community Build 26.12.0.136340, Java 21 and `@sonar/scan` 5.1.0.
2. Select **Sonar way comprehensive** for each detected language where available, including TypeScript, JavaScript, CSS and HTML. Quality profiles select rules. The [quality gate](https://docs.sonarsource.com/sonarqube-community-build/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates) selects the conditions that fail a scan.
3. In **Quality Gates**, create and assign **Waystone Strict**. Set each condition below for **both** overall code and new code. Update the inherited new-code conditions too. Disable the project option to ignore duplication and coverage on small changes. Use **Previous version** as the new-code definition.

| Metric | Fail when |
| --- | --- |
| Issues | Above 0 |
| Coverage | Below 100% on the initial check. Below 80% if the documented fallback applies. |
| Duplicated lines | Above 0% |
| Security hotspots reviewed | Below 100% |

4. Generate a short-lived project analysis token. Supply it privately in `SONAR_TOKEN`. Keep it out of command history, configuration files and reports. The following example assumes a local server listening on port 9000. Change the port to match the instance. Use the [browser prerequisites](../README.md#verification) for Chromium or Chrome. In a fresh project, run this sequence on the previous committed release first, then on the candidate. Give the two scans different `sonar.projectVersion` labels and keep the candidate label stable on retries. The labels below are local comparisons and do not publish a release.

```sh
npm run audit:dependencies
npm run check
npm run coverage:browser
# Use -Dsonar.projectVersion=1.0.0 on the baseline checkout.
npx --yes @sonar/scan@5.1.0 "-Dsonar.host.url=http://127.0.0.1:9000" "-Dsonar.projectVersion=1.0.1-local" "-Dsonar.typescript.tsconfigPaths=tsconfig.json,tsconfig.worker.json"
```

5. Read the dashboard for the **assigned gate**, profiles, measured conditions and any missing metrics. The [scanner configuration](../sonar-project.properties) waits for the server's decision and returns a failing exit status on a failed gate. Review any hotspots individually. With zero hotspots the review percentage can be absent. Check the hotspot count directly. The first analysis alone cannot verify new code.
6. If 100% coverage cannot be reached, record the remaining gaps in the task ledger. For example, the coverage collector includes TypeScript declarations with no executable statements. The local harness also leaves live deployment and some browser and Worker paths unmeasured. Use the approved 80% minimum for both coverage conditions, keep all other conditions and the full source scope, and rerun the analysis against the same baseline. Require an explicit passing gate. Revoke the token when finished. Keep the scanner workspace local. Run `npm run build` to restore the normal production assets after measuring coverage.

The browser coverage task merges Node and Chromium V8 counters into `coverage/lcov.info`. Its measurement build retains unused application functions to measure missed paths. It checks that all distributed JavaScript and TypeScript source files have records. The Node-only `npm run coverage` omits browser execution. The coverage build includes source maps and should stay local. The normal deployment script always rebuilds production assets. Neither the network audit nor the Sonar service is part of the Workers Free runtime.
