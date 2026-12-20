# Deploy your own Waystone Activity

This guide reproduces the working 1.0.0 deployment profile using **your** Discord application, repository, Workers Free account, credentials, support address and hostname. Each operator pays for and manages their own provider accounts. Installing someone else's Discord application routes traffic to that operator. A fork alone only copies code.

The reference settings were checked in the Discord Developer Portal and Cloudflare dashboard on 21 December 2026. This guide uses English dashboard labels and omits instance identifiers. The token permissions are recommendations for new operators. The credentials themselves were never inspected. Set the Terms of Service link after deploying 1.0.0.

**Before you start** · Plan a test with an [unverified Activity](https://support-dev.discord.com/hc/en-us/articles/26576097154199-What-are-Verified-and-Unverified-Activities) using developers and invited testers on a server with fewer than 25 total members. Hosting your own copy does not lift Discord's testing restrictions. Larger servers need a verified application. Keep separate production and testing credentials.

## 1. Create a dedicated Discord application

1. In the desktop app, enable **User Settings → Advanced → Developer Mode**. Open the [Developer Portal](https://discord.com/developers/applications) in a browser. Use **New Application** and choose a recognizable name for your table. Use an account or team you control.
2. Open **General Information** and copy the numeric **Application ID**. The application ID is public. Leave **Interactions Endpoint URL** empty for the standard launch. Optional step 9 describes a separate entry point.
3. Use your own artwork or the reviewed project artwork under its applicable terms. The repository audit cannot cover graphics you add to the portal.

## 2. Configure installation and OAuth

| Discord setting | Working value |
| --- | --- |
| Installation → Guild Install | On |
| Installation → User Install | Off |
| Install Link | Discord Provided Link |
| Default Install Settings → Guild Install → Scopes | Only `applications.commands` |
| OAuth2 → Redirects | `https://127.0.0.1` |

Save each section. The redirect belongs in OAuth2 even though the game will run on a Worker. Keep the Activity's default Launch handler. The server verifies participants using the bot token via HTTP. There is no Gateway connection, privileged intent requirement or bot installation scope for this flow. The SDK requests `identify` for play and adds `guilds` for owner recovery. Keep the credentials private until step 6.

## 3. Prepare your own repository

1. Fork the repository to your GitHub account or copy the 1.0.0 source to a new repository you control. The default production branch must be `main`. Confirm that `origin` points to your copy. Give write access only to trusted maintainers. Changes to a build script can access build credentials.
2. Install Node.js 24 and run the following from the repository root. See [local play and browser verification](../README.md#verification).

```sh
git remote -v
npm ci
npm run check
```

3. Review the [terms](../src/client/policies/terms.html), [privacy notice](../src/client/policies/privacy.html) and [asset audit](asset-audit.md). Choose a monitored public support address. The build publishes the files named in `scripts/source-files.txt` as `/waystone-source.tar.gz`, including your changes. Review that list before distributing a build. Keep credentials, private game data and operator settings outside those files and `src/client/public`.
4. Leave the placeholders in [wrangler.jsonc](../wrangler.jsonc) empty. A Git deployment doesn't need local values. For the optional manual workflow or local configuration check, create a Git-ignored `waystone.local.json` in the root. Substitute your own two public values.

```json
{
  "DISCORD_CLIENT_ID": "123456789012345678",
  "SUPPORT_EMAIL": "support@example.org"
}
```

`node scripts/deploy.mjs --check-config` validates that file and the binding configuration without contacting Cloudflare. On Windows, `.\scripts\deploy-free.ps1` without `-Deploy` does the same. If you have local changes to publish, push them only to your own repository. Check that the root on GitHub contains `package.json`, `scripts/deploy.mjs`, `scripts/source-files.txt` and `wrangler.jsonc`.

## 4. Prepare Cloudflare Workers Free

1. Sign in to the [Cloudflare dashboard](https://dash.cloudflare.com/) and select a dedicated account for this project. Verify **Workers Free** and check **Billing → Subscriptions**. Stop if prompted for a paid upgrade. Keep R2 disabled. The repository uses [SQLite-backed Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) with a 4 GB app-wide image budget inside the 5 GB storage allowance.
2. Go to [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages). Look for **Your subdomain**. If needed, register an available [workers.dev subdomain](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/). Reuse an existing one if present. No domain purchase or separate Pages project is needed.
3. Press **Ctrl+K** in the dashboard and search for [Copy account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/). Keep this 32-character ID for step 5.
4. Open [User API tokens](https://dash.cloudflare.com/profile/api-tokens) under **User settings → API credentials → API tokens**. Create **two separate user tokens**. For each, choose **Create token → Start from scratch → Account policy** (or **Create Custom Token**). Limit the scope to **Include → Specific account → your selected account**. Use only its listed permission. Review, create and copy the token into your password manager before leaving the page.

| Suggested name | Account permission | Where it goes |
| --- | --- | --- |
| Waystone deploy | Workers Scripts → Edit (Write) | Select as the Workers Builds API token |
| Waystone billing check | Billing → Read | Encrypted build secret `CF_BILLING_READ_TOKEN` |

Neither token needs zone access or billing write access. Keep both out of Discord, Worker runtime variables, project files and chat. See [token creation](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) and [subscription read access](https://developers.cloudflare.com/api/accounts/subscriptions/methods/get/).

**Checkpoint** — You have a verified Free account ID and two limited tokens. [Workers Builds includes 3,000 build minutes per month on Free](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/). Cloudflare lists per-minute overages on paid plans. No GitHub Actions runner is needed. The check cannot stop future account changes or guarantee a zero bill.

## 5. Connect Cloudflare to GitHub

1. In **Workers & Pages**, select **Create application** → **GitHub**. Authorize Cloudflare for **Only select repositories** and choose **your fork**. If you already created this project's Worker, use its **Settings → Build → Connect** instead. [Cloudflare Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/)
2. Select the repository and review these [build settings](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). Do this before the first deployment.

| Field | Value |
| --- | --- |
| Worker name | `waystone-rpgvtt` |
| Production branch | `main` |
| Root directory | `/` (repository root) |
| Build command | Leave blank. The deploy script runs both type checks, tests and the Vite build. |
| Deploy command | `npm run deploy:git` |
| Build API token | Select the scoped **Waystone deploy** user token. Cloudflare's generated default grants extra access, including R2. |
| Enable Preview Builds | Off under **Settings → Builds → Previews Base → Builds for Preview branches**. [Branch settings](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/) |
| Production builds | Under **Settings → Builds → Production** keep **Disable builds** off. Include path `*` watches the repository. No deploy hook is required. |
| Dependency installation | Leave automatic installation enabled, including dev and optional dependencies. [The build image reads Node 24 from .node-version](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/). |

3. Under **Settings → Builds → Production → Variables and secrets**, add the following four values. These belong to the build. The Discord credentials go in step 6.

| Name | Type | Value |
| --- | --- | --- |
| `WAYSTONE_FREE_ACCOUNT_ID` | Secret | The Cloudflare account ID you checked in step 4 |
| `DISCORD_CLIENT_ID` | Secret | Application ID from Discord |
| `SUPPORT_EMAIL` | Variable | The same public contact as in step 3. Use a standard ASCII mailbox up to 254 characters, such as `support+waystone@example.org`. |
| `CF_BILLING_READ_TOKEN` | Secret | The separate Billing Read token |

The reference deployment stores the application ID as a build secret even though Discord IDs are public. The deploy script sets `DISCORD_CLIENT_ID` and `SUPPORT_EMAIL` as public runtime variables. Keep the account pin and billing token in the production build environment only. Leave preview variables empty.

4. Save and deploy. If the import screen lacks a setting, keep the guarded deploy command and finish configuration in **Settings → Builds → Production**. Missing values stop the script before publishing. Retry the build after saving all four settings. If you cannot choose a custom deploy command, use the manual fallback below and then connect the existing Worker.
5. Check **Deployments**. Future pushes to `main` automatically run the same checks. Restrict write access and review changes to `main`, especially dependencies and release scripts. Build code has access to build credentials. Preview builds should remain disabled.

**Checkpoint** — Open the production URL from **Settings → Domains & Routes**, typically `https://waystone-rpgvtt.YOUR-SUBDOMAIN.workers.dev`. Append `/api/config`. Expect `local` to be `false`, `clientId` to match the Discord Application ID and `support` to match your public contact. The root page outside Discord should tell you to launch from a Discord server channel. This check does not verify login.

The Worker serves both the website and API. Deployment configures the `TABLES` and `QUOTA` Durable Objects and a daily cleanup check at 00:12 UTC. Leave `LOCAL_DEV` unset.

### Manual fallback

If you run out of build minutes or cannot use the Git integration, verify the same Workers Free account in the dashboard. From a current checkout with dependencies installed and `waystone.local.json` configured, run the following command only when ready to publish.

```powershell
.\scripts\deploy-free.ps1 -Deploy
```

Enter the **Account ID**, verify the displayed target and type `FREE`. Then paste the Workers Scripts Edit token and Billing Read token into the two masked prompts in that order. The fallback runs the same account and configuration checks. If either fails, resolve that problem first. A future push to the connected branch can replace a manual release.

## 6. Add three encrypted Worker secrets

In [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), open **waystone-rpgvtt → Settings → Runtime variables and secrets → Production → Add**. For each row, choose type **Secret**, enter the exact name and paste its value directly into Cloudflare. Keep all values out of chat, Git, screenshots and frontend settings.

| Name | Where to get the value |
| --- | --- |
| `DISCORD_CLIENT_SECRET` | **Waystone → OAuth2 → Client Secret** in the Discord portal. Copy it privately. |
| `DISCORD_BOT_TOKEN` | **Waystone → Bot → Token** in Discord. Paste the raw token without a `Bot ` prefix. The backend uses it to [verify live participants](https://docs.discord.com/developers/activities/development-guides/multiplayer-experience). |
| `SESSION_SECRET` | A new, unique random value. Generate 64 random alphanumeric characters in a password manager, or use the command below for 32 random bytes encoded in hex. |

Discord may only show a secret once. For a brand-new unused app, use **Reset Secret** or **Reset Token** if needed, complete verification and copy the new value immediately. A reset invalidates the previous credential. For a shared or existing app, coordinate any rotation with the other operators first.

Optional PowerShell generator for the session secret. It replaces the clipboard contents without printing the secret. Use your password manager instead if clipboard history or syncing is enabled.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')" | Set-Clipboard
```

Select **Deploy** to apply the [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/). If the dashboard saves one at a time, repeat for each row.

**Checkpoint** — Production runtime has five entries. The three above are encrypted. `DISCORD_CLIENT_ID` and `SUPPORT_EMAIL` are variables supplied at deploy time. Leave `LOCAL_DEV`, `DISCORD_PUBLIC_KEY` and both Cloudflare tokens out of this standard runtime. Confirm **Bindings** has `TABLES` → `Table` and `QUOTA` → `Quota`, runtime compatibility date `2026-06-01`, and the daily 00:12 UTC trigger. Wrangler manages these from the repository. Open `/privacy.html` and `/terms.html` on your host and verify your address. Check the license, source download and third-party notices.

## 7. Point Discord at the Worker

1. Back in the Developer Portal, go to **Waystone → Activities → URL Mappings**. Add or edit the root entry. Use the production hostname from step 5.

   | Prefix | Target example |
   | --- | --- |
   | `/` | `waystone-rpgvtt.YOUR-SUBDOMAIN.workers.dev` |

   Replace the example with your own hostname. Omit `https://`, the trailing slash and paths. One root mapping covers everything, including images and WebSockets. Save changes. Leave development URL overrides off.
2. Under **Activities → Settings**, enable Activities and keep **Proxy Authentication (Beta)** off. Enable **Web**, **iOS** and **Android**. Set both phone and tablet orientation to **Landscape**. Leave maximum participants unset. The reference field displays a gray placeholder of 5. The local eight-client test runs independently of this setting. No extra proxy path mappings are needed. Save.
3. Under **General Information** set **Privacy Policy URL** to `https://waystone-rpgvtt.YOUR-SUBDOMAIN.workers.dev/privacy.html`. Set **Terms of Service URL** to `https://waystone-rpgvtt.YOUR-SUBDOMAIN.workers.dev/terms.html` after deploying this release. The reference application already used the privacy page and had an empty terms field at review. Check both pages from outside Discord. Leave the interactions URL blank unless you choose step 9.

**Checkpoint** — Match the format to each field. The OAuth redirect is `https://127.0.0.1`, the root target is the bare Worker hostname, and the privacy URL is a complete HTTPS link. See [Discord's Activity setup guide](https://docs.discord.com/developers/activities/building-an-activity).

## 8. Test the first session

1. Use a Discord **server with fewer than 25 total members**. If an install is needed, use your own Discord-provided install link and select that server with an account allowed to manage it. In the desktop app with Developer Mode enabled, join a voice channel. Click the **App Launcher** (shapes or rocket), search **Waystone** and choose **Launch**. Approve sign-in. Expect the board and your Discord identity.
2. On desktop or web, claim GM, add a test map and place a token. Close the Activity, then relaunch from the same channel. The map, token and GM appointment should remain.
3. In the portal, open **App Testers** and invite a Discord friend by username. Have them accept the emailed invitation. They should enable **Developer Mode** and **Application Test Mode** under **User Settings → Advanced** on desktop, enter the public Application ID and click **Activate**. See [Discord's private testing instructions](https://support-dev.discord.com/hc/en-us/articles/21204493235991-How-Can-Users-Discover-and-Play-My-Activity).
4. Have them join your running game in the same channel. Check that they can upload a portrait, move it and ping, while GM pieces stay protected. Verify a private scene remains hidden until revealed. Confirm that a second language changes only that person's interface. Group two owned tokens with **Select multiple** and move them together. Try a reconnect and a mobile player before inviting a wider group.
5. Check your Worker's metrics during play. Confirm requests arrive at your hostname and no other operator receives game state. Your app's Discord ID, URL mapping, build account and Worker runtime must all belong to your deployment. Existing tables stay with their original deployment.

### Keep preparing after leaving voice

Open the table in its server voice channel as GM on desktop or web. Once the board loads, leave voice. Keep Waystone open and continue editing. If Discord moves the Activity into a private call, the same client uses the signed session to return you to the same table. No setup, commands or channel selection are needed for this flow.

Waystone requires internet access to save changes. Discord controls the Activity window. If Discord closes it, open the [voice channel's own chat](https://support.discord.com/hc/en-us/articles/4412085582359-Text-Channels-Text-Chat-In-Voice-Channels) and use the [App Launcher in the chat bar](https://support.discord.com/hc/en-us/articles/21334461140375-Using-Apps-on-Discord). The same channel keeps the same table. A different text channel has its own table.

Only a current GM can keep working once voice ends. The session keeps its original expiry of at most six hours. Opening a private call without a valid server session or a signed launch cannot select an arbitrary table. Stepping down or resetting the GM list ends GM-only access.

## 9. Optional direct GM launches

Skip this section if you open the table in the server first. Follow it only to add the `/join-as-gm` command and a Discord interaction handler that can identify the source channel without a previous server session. Keep the current OAuth redirect, URL mapping, bot token and saved tables.

1. Open [Discord Developer Portal](https://discord.com/developers/applications) → **Waystone → General Information**. Copy **Public Key**, the 64-character hexadecimal value.
2. Open [Cloudflare Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) → **waystone-rpgvtt → Settings → Runtime variables and secrets → Production**. Add a production runtime **Secret** named `DISCORD_PUBLIC_KEY`. Paste that public key and deploy the setting. The secret type keeps this value across automatic deployments. Leave the build variables unchanged.
3. Back in Discord **General Information**, set **Interactions Endpoint URL** to `https://waystone-rpgvtt.YOUR-SUBDOMAIN.workers.dev/api/interactions` using the deployed Worker host. Save. Discord sends a [signed verification request](https://docs.discord.com/developers/interactions/overview). If verification fails, check the Worker version, the runtime key and the URL. Keep the Activity root mapping unchanged.
4. From the repository root on your computer, run the command below once. Replace the example hostname. The script reads the public application ID from `waystone.local.json` or `DISCORD_CLIENT_ID`. Paste the existing bot token at the **hidden** prompt and press Enter. Keep the token out of chat and the command line.

   ```powershell
   node scripts/discord-entry.mjs --enable https://waystone-rpgvtt.YOUR-SUBDOMAIN.workers.dev
   ```

   The script checks the app and endpoint, registers the server command `/join-as-gm` and switches the existing [Activity entry point](https://docs.discord.com/developers/interactions/application-commands#entry-point-handlers) to Waystone. Its name stays the same. Discord's automatic launch announcement is no longer guaranteed. Check with `node scripts/discord-entry.mjs --status`. To switch back to Discord's default handler and remove the matching Waystone command, use `node scripts/discord-entry.mjs --restore` before removing the endpoint.

5. Fully close the old Activity. From the **original server channel** on desktop or web, open Waystone from the App Launcher. If Discord opens a private call, verify that its map matches the server table. If the launcher supplies no source channel, run `/join-as-gm` in the same channel's chat. For a voice channel, open its own chat. Using a different channel selects a different table. Discord controls where the Activity window opens.
6. Confirm the vacancy is claimed automatically on the GM route. An appointed GM should rejoin with their existing role. Other accounts should be denied while the role is occupied. Ordinary server launches still allow players. Test step-down and server-owner recovery with a disposable table.

**How it works** — The Worker pairs the signed launch with the invoking account and the exact instance returned by [Discord's launch callback](https://docs.discord.com/developers/interactions/receiving-and-responding#interaction-callback-response-object). Complete sign-in within five minutes. After that, launch again from the server to obtain a fresh link. Joining a private call alone does not grant access. The original channel's Durable Object still holds the only copy of the game.

## If a check fails

| Symptom | First thing to check |
| --- | --- |
| No **New Application** button | Open the [Applications list](https://discord.com/developers/applications) in a full desktop window with the intended Discord account. Finish login or verification first. |
| The local script stops immediately | Check the two quoted public values in `waystone.local.json`, that the file is valid JSON and that dependencies are installed. |
| `Set WAYSTONE_FREE_ACCOUNT_ID after verifying Free` | Put the 32-character ID in **Builds → Production → Variables and secrets**, then retry the build. A production runtime variable with the same name is invisible to the build. |
| Git import stopped before the tests | Verify the name `waystone-rpgvtt`, branch `main`, deploy command `npm run deploy:git`, four build settings and scoped deploy token. Check **Settings → Builds → Production**. |
| Subscription check fails or an unfamiliar plan is detected | Verify the selected account, Workers Free, billing token scope and expiration. Stop if the plan is unclear. Never bypass the guard by calling Wrangler directly. |
| Deployment fails after the tests | Check the deploy token's account scope, Workers Scripts Edit permission and the account's workers.dev registration. Check the dashboard for partial deployment before retrying. |
| Waystone is missing in Discord | Verify Developer Mode, the server member count, Activity toggle, platform, channel permission to use Activities and, for testers, invitation and test mode. Restart Discord after changes. |
| Blank page or an error before authorization | Check the deployed `/api/config` URL and root mapping. Remove any development URL override. |
| First launch is slow | Check which step is pending. Complete any Discord prompt. If Discord stops responding, close Waystone and start it again from the App Launcher. Discord sends [one READY event per frame](https://github.com/discord/embedded-app-sdk/issues/41). For a table connection issue, **Retry** restarts the connection in place. |
| Repeated requests | Embedded launches use the Discord hostname for the app ID, then call `/api/token`, `/api/session` and `/api/ws`. The public configuration URL is still used for local play, privacy and manual checks. Five consecutive short-lived connections stop automatic retries. Share only the step, path and status code if you need help. |
| Login or joining fails | Match the public Application ID, OAuth2 client secret and bot token to the same app. Check the runtime secrets in step 6 and launch inside the server channel. |
| Waystone needs the original server channel | Make sure you first opened that table in the same Discord account and client. A private call alone carries no original server channel. An expired session must start again in the server. |
| The table opens but images or live updates fail | Record the client platform, action and exact error message. Check the [Discord proxy](https://docs.discord.com/developers/activities/development-guides/networking) and Cloudflare Worker errors. Keep request headers, cookies, tokens, OAuth codes and raw network logs private. |
