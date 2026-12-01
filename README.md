# Momentum

Momentum is a private, single-user dashboard for tracking weekly goals from a phone and computer. The dashboard starts with seven targeted job applications, one informational interview, three workouts, seven hours of Chinese study, and one date with Joann each week.

## Local development

Install Node.js 22 or later, npm, and Git. VS Code can open this repository directly. Wrangler is installed as a project dependency.

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev
```

Open the loopback URL printed by Wrangler, normally `http://127.0.0.1:8787`. The placeholder D1 ID works with the local emulator. Local data is persisted in `.wrangler/state` and the migration seeds only goal definitions. `.dev.vars` and the local database are ignored by Git. `MOMENTUM_LOCAL=1` permits requests only for loopback URLs. The development command also binds the listener to loopback. Keep this variable in the local file.

```sh
npm test
npm run build:check
```

The test suite exercises business logic, the Worker request handler, the migration and actual SQL queries using in-memory SQLite, and signed and rejected JWTs using temporary test keys. The build check bundles the Worker and assets without uploading them.

## Architecture and weekly behavior

- `public/` is the HTML, CSS, vanilla JavaScript, and PWA files. Dashboard, History, and Settings share the same Worker origin.
- `src/worker.js` protects assets and routes API requests. `src/auth.js` checks the Cloudflare Access assertion. `src/store.js` and `src/calendar.js` handle D1 reads, writes, and weekly aggregation.
- `migrations/` contains the versioned SQLite schema. D1 stores goal definitions, effective weekly targets, and individual entries. Submissions use a unique request ID. Corrections change the recorded amount, and deletions keep a tombstone so retries cannot resurrect an entry.
- Logging uses the server’s current Asia/Taipei date. Recorded and updated timestamps are UTC. Weeks start Monday at 00:00 Taipei time. The app queries a new date range when the week changes and leaves past entries intact.
- The app refreshes on load, on focus or return to a visible tab, after confirmed writes, and when changing the selected week. D1 is the common source for both devices. Pending drafts are held in the current tab. If a response is uncertain, use **Retry save** to send the same request ID. The service worker provides a generic offline page on failed navigation and keeps private responses out of Cache Storage.

### Scoring

For each active goal, divide the recorded total by the target and cap the result at 100%. Average those shares and round to the nearest whole percent for display. With five active goals, each contributes at most 20 points. Amounts above a target are still recorded and displayed. A week with zero active goals displays 0%.

### Heatmap

The dashboard shows the current week and the preceding 11 weeks. For each date and each active goal, divide that day’s activity by the target in effect during that week, capping that goal’s share at 1. Add those capped shares for the day. The five intensity levels correspond to zero, more than zero through 1/7, through 1/3, through 2/3, and above 2/3. Future dates have a dashed outline. Select a day to see its entries.

### Goals and migrations

Settings target changes apply from the next Monday in Asia/Taipei. You can revise a scheduled target until it takes effect. A target of zero pauses a goal for scoring and logging. Set a positive target to resume it the following Monday. Chinese study uses integer minutes with 30-minute increments internally and displays hours.

To add a goal, create a new migration and add one row to each of `goals` and `goal_targets`. Choose a new stable ID, a name, a unit label, an increment in storage units, a display scale (1 for counts, 60 for hours stored as minutes), an icon key, and a position. Give it a positive target effective on a future Monday. You can use an icon key from `public/js/ui.js`. Keep an existing goal’s ID, unit, increment, and scale stable. For a goal whose meaning or unit changes, pause the old goal and create a new one.

```sh
npx wrangler d1 migrations create DB add_new_goal
npm run db:local
npm test
```

Commit the new migration with the code that needs it. Apply pending migrations to production before deploying that code. Use a new migration for each change so previously applied versions remain reproducible. [Cloudflare D1 migrations and commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

## Production setup

You need a Cloudflare account, a DNS zone in that account, and a hostname for Momentum, such as `momentum.example.com`. Use a hostname dedicated to this app.

### 1. Create the production database

```sh
npx wrangler login
npx wrangler d1 create momentum
```

Copy the returned database ID into the `DB` binding in `wrangler.jsonc`. Keep the binding name `DB`. If Wrangler offers to configure the binding automatically, check that it updates the existing entry. Apply the migration to the cloud database. [D1 CLI reference](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler d1 migrations list DB --remote
```

### 2. Create a single-user Access application

In Cloudflare Zero Trust, go to **Access controls → Applications → Add an application → Self-hosted**. Add the exact Momentum hostname with the path field empty to cover the whole host. Add an **Allow** policy whose **Include → Emails** value is your exact email address. Select an identity provider you control or enable Cloudflare’s One-time PIN login for that email address. Save the application and copy its **Application Audience (AUD) Tag** from its settings. Record your team domain, for example `your-team.cloudflareaccess.com`. [Self-hosted Access applications](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) · [One-time PIN setup](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)

Fill the following Worker variables in `wrangler.jsonc`. They are server-side configuration. The audience and database ID are identifiers. Keep the configuration in a private repository if it contains your real email. Use Wrangler secrets for any credentials introduced later. [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)

| Variable | Value |
| --- | --- |
| `APP_HOST` | Exact production hostname, without a protocol or path |
| `ACCESS_TEAM_DOMAIN` | Access team domain, without a protocol or path |
| `ACCESS_AUD` | Access application audience tag |
| `ACCESS_EMAIL` | Your exact authorized email |
| `MOMENTUM_LOCAL` | Local-loopback switch, set only in `.dev.vars` |

Add this top-level property with your real hostname. Keep `workers_dev` and `preview_urls` set to `false` and `assets.run_worker_first` set to `true`. Wrangler will provision the DNS record and TLS certificate for the custom domain. Cloudflare must already manage that hostname’s DNS zone. [Worker Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Worker-first Static Assets](https://developers.cloudflare.com/workers/static-assets/binding/)

```json
"routes": [{ "pattern": "momentum.example.com", "custom_domain": true }]
```

### 3. Deploy and verify access

```sh
npm ci
npm test
npm run build:check
npx wrangler deploy
```

Use a private browser window to open the hostname and `/api/progress`. Signed-out requests should reach the Access prompt or be rejected. Sign in with the authorized email, verify that the dashboard loads, and log a real entry. Sign in on a second device and check that the entry appears. Check **Workers & Pages → momentum → Settings → Domains & Routes** for the configured custom domain and disabled development and preview URLs.

The Worker checks the exact HTTPS hostname and verifies the Access token signature, issuer, audience, expiration, and email before serving either assets or data. Writes also require a same-origin browser request. Access configuration and this live smoke test require your Cloudflare account.

### 4. Use GitHub

The checkout already points to a GitHub remote. Use `git remote -v` to confirm the destination, then commit the app files and push your branch when ready. Keep `.dev.vars`, local database files, and exports out of Git. For deploys on push, connect the existing `momentum` Worker under **Settings → Builds → Connect**, select this repository and your production branch, and set the project root to the repository root. Use `npm test` as the build step and `npx wrangler deploy` as the deploy command. Keep preview URLs and non-production branch deploys disabled. Apply D1 migrations explicitly before pushing a change that depends on them. [Cloudflare Workers Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/)

## Install on iPhone or desktop

On iPhone, sign in to Momentum in Safari, open the Share menu, and choose **Add to Home Screen**. Turn on **Open as Web App** if Safari shows that option, then tap **Add**. Open the icon and sign in again if prompted. On a supported desktop browser, use its install command for the authenticated site. Both installations use the same production D1 database. [Apple’s iPhone installation guide](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)

## Backup and export

Choose **Settings → Export CSV** for live, corrected activity entries. The CSV includes the effective local date, amount in display units, UTC timestamps, and entry ID. Save a private SQL export for a full copy of the schema, goal target versions, and activity, including deletion tombstones. [D1 export commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

```sh
mkdir -p backups
npx wrangler d1 export DB --remote --output=backups/momentum.sql
```

Use `--local` instead of `--remote` for a local export. To recover data from an SQL backup, import into a separate empty D1 database using `wrangler d1 execute <backup-database> --remote --file=backups/momentum.sql`. Verify the restored data before changing the production binding. Cloudflare also provides point-in-time recovery. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Local “Access denied” | Copy `.dev.vars.example` to `.dev.vars`, restart Wrangler, and open its loopback URL. |
| Local database error | Run `npm run db:local` from the project directory before starting Wrangler. |
| Production Access loop or “Access denied” | Confirm the hostname, email policy, team domain, and audience tag match the app. Sign out and reauthenticate after changing an Access policy. |
| Production database error | Confirm the configured D1 ID and run `npx wrangler d1 migrations list DB --remote`. Use `npx wrangler tail` for Worker logs. |
| Save times out | Select **Retry save** on the same card. If you already closed the tab, check History before logging the same progress again. |
| Cross-device data looks stale | Return focus to the app or reload. Confirm both devices opened the same production hostname and have working sessions. |
