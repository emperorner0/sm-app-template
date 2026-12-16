# Apps SourceMedium hosts

This is the default way to run the app. SourceMedium hosts it for your
workspace, so there is no key, hosting account or warehouse setting to manage.
Every query goes through SourceMedium's data API, which holds the credential,
runs your SQL read-only, and checks on every request that the person or token
behind it still has access. The
[hosted app guide](https://sourcemedium.com/docs/onboarding/analytics-tools/reporting-app-hosted-by-sourcemedium)
shows the same steps from SourceMedium's side.

To host a copy on your own Cloudflare with your own app keys instead, see
[connect.md](connect.md). The two setups never mix.

## Open the app

SourceMedium creates the app for each active workspace once it has an admin or
editor and its warehouse has delivered data. In **Dashboards**, find
**Reporting App** and choose **Open app**. If it is not set up yet, an admin or
editor chooses **Set up**. SourceMedium checks the app and its warehouse
connection before it offers **Open app**, and a setup that stops can be retried.

The app opens at `<workspace>-app.sourcemedium.app`, such as
`democo-app.sourcemedium.app`. Hosted Metabase in the same workspace uses
`<workspace>-metabase.sourcemedium.app`. Admins, editors and viewers with
workspace-wide access open it with their own SourceMedium sign-in. Admins and
editors can remove it, or resume it if it is paused.

Until you connect your own repository, the app updates itself: each new
template release is checked with your data and published.

SourceMedium's public demo is DemoCo's app opened without sign-in, and no other
workspace's app can be public. Visitors can only read, and the two actions that
skip the shared cache, Refresh and the connection check, are off.

## Change a hosted app

SourceMedium keeps hosting the app at the same address, with the same sign-in
and data, while you change its code in your own copy. An admin or editor does
this:

1. On the app's row in **Dashboards**, choose **Customize the code**, then
   **Create repository**. GitHub makes a private copy of this template in your
   account or organization.
2. Choose **Connect GitHub** and install SourceMedium's GitHub App on that
   account, for that repository. Back in SourceMedium, pick the repository if
   it asks. SourceMedium then builds its default branch.
3. Push to any branch. SourceMedium builds a private preview, lists it under
   **Previews** and puts it on the commit as the **SourceMedium preview**
   status, with the preview's address or why the build failed.
4. Open the preview signed in to SourceMedium and choose **Publish**.
   **Restore previous version** brings back the version before it.

A preview goes live only when someone publishes it, unless an admin or editor
chooses **Publish main automatically** (the label names your default branch).
Then each new push to that branch goes live once its preview passes the check
with your data. Publishing another version by hand, restoring included, pauses
this until you resume it.

A newer push to a branch replaces that branch's build if it is still waiting.
The GitHub App reads only the repositories you give it and writes commit
statuses; it cannot change your code. A renamed repository keeps working; one
moved to another owner, or removed from the App, must be connected again. Each
app builds at most 40 times a day.

SourceMedium builds with `pnpm install --frozen-lockfile` and
`pnpm build:cloudflare` on the Node and pnpm versions this template pins, with
only the npm registry reachable. Keep `pnpm-lock.yaml` committed, and keep
`scripts/lib/build-id.ts` and `compatibilityFlags` in `cloudflare.config.ts` as the
template has them; a build that changes them is refused with the reason.

Every hosted app shares the `sourcemedium.app` domain with other workspaces'
apps, so SourceMedium adds rules of its own in the browser:

- Pages call only their own address. A `fetch`, beacon or websocket to any
  other site is blocked (`connect-src 'self'`), so client-side analytics or
  third-party APIs called from the page don't work. Images, scripts, styles
  and links to other sites work as usual.
- Forms and other writes reach the app only from its own pages.
- No other site can show the app in a frame, and the app can't install a
  service worker.

A blocked request shows in the browser console of the preview.

## Update from the template

`pnpm template:update` brings the template's newer changes into your copy
and keeps yours. It works for any copy, hosted or not. Commit or stash your own
work first, then run it:

```sh
pnpm template:update
```

It fetches the template's `main` from GitHub, finds the template version your
copy last matched, and applies only what the template changed since then.
Files you never changed take the template's new version, your changes stay,
and a file you renamed still gets the template's changes. It never pushes or
changes your git settings.

- **No conflicts:** it makes one commit, `chore: update from the template (…)`,
  and lists the files it changed. Run `pnpm install` if `package.json` or
  `pnpm-lock.yaml` changed, then `pnpm check`.
- **Conflicts:** where you and the template changed the same lines, or you
  deleted a file the template changed, it commits nothing and lists the files.
  Edit each one to keep what you want and remove the `<<<<<<<`, `=======` and
  `>>>>>>>` markers (or `git rm` a file you want gone), `git add` it, then run
  the `git commit` command it prints. Keep a conflicted `wrangler.jsonc`; see
  [Upgrading from wrangler.jsonc](#upgrading-from-wranglerjsonc). For `pnpm-lock.yaml`, take the
  template's copy with `git checkout --theirs pnpm-lock.yaml`, settle
  `package.json`, then run `pnpm install`. `git reset --hard` cancels the
  update instead.

Review the commit and push it like any other change.

The commit records the template version it reached in a `Template-Commit:`
line, so the next update starts from there; keep that line when you finish a
conflicted update yourself. If the command can't tell which template version
your copy started from, it says so; name that template commit with
`SM_TEMPLATE_BASE=<commit> pnpm template:update`. A copy without the command
first needs `scripts/template-update.ts`, `scripts/lib/template-update.ts` and
the `template:update` line in `package.json` from the template.

### Upgrading from wrangler.jsonc

This applies to a copy you deploy yourself whose Worker is configured in
`wrangler.jsonc`. The Cloudflare CLI reads `cloudflare.config.ts` and
`worker-settings.json` instead, and the update deletes `wrangler.jsonc`. If you
changed that file, the update reports a conflict on it. Keep your copy with
`git add wrangler.jsonc`, finish the update, then run `pnpm check`. It moves the
settings below into `worker-settings.json`, deletes `wrangler.jsonc` once
nothing in it is left to move, and stops so you can review and commit the change:

| In `wrangler.jsonc`                   | Now                                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `name`                                | `name` in `worker-settings.json` (moved for you)                                                                       |
| `vars`                                | `vars` in `worker-settings.json` (moved for you)                                                                       |
| `env.preview.vars`                    | `preview.vars` in `worker-settings.json` (moved for you)                                                               |
| `kv_namespaces` for `APP_QUERY_CACHE` | `APP_QUERY_CACHE: bindings.kv({ id })` in `worker.env` of `cloudflare.config.ts` ([query cache](cloud.md#query-cache)) |
| `"workers_dev": false`                | `workersDev: false` in `cloudflare.config.ts`                                                                          |
| Any other setting you changed         | The matching camelCase property in `cloudflare.config.ts`                                                              |

When `pnpm check` names settings it could not move, move them by hand, delete
`wrangler.jsonc` and run `pnpm check` again. Settings entered in the Cloudflare
dashboard are in neither file. `keep_vars` no longer exists, so the next
production deploy names any plaintext one the build would remove
([keep runtime settings](connect.md#keep-runtime-settings)). If you already
resolved the conflict with `git rm` and committed the update, restore the file
from the commit before it with `git checkout HEAD~1 -- wrangler.jsonc`, then run
`pnpm check`.

## What your app can read

Every store in your organization, from SourceMedium's published and
documented datasets: the report (`transformed`) and metadata datasets, plus
any dataset your data dictionary documents. Your own datasets in a dedicated
project are not included. `pnpm diagnose` and `pnpm schema <relation>` show
what is reachable.

The data API only reads. A query runs for at most 30 seconds, scans at most
10 GiB, and returns up to 1,000 rows by default and 10,000 at most
(`maxRows`); more rows than that fail unless the query passes
`partial: true`. Values are bound as named parameters, never pasted into SQL.

## Local development

An admin or editor of the workspace runs, in the app's folder:

```sh
pnpm signin
```

It opens SourceMedium in your browser. Sign in if asked and choose **Allow**;
if you manage more than one workspace with an app, pick the one to develop.
`pnpm signin` then saves your access in `.env.local` (git-ignored) and you
run `pnpm diagnose`, then `pnpm dev`, and open http://127.0.0.1:3000.

What it saves is a developer token that reads your app's data as you for 30
days: `SM_HOSTING=managed-dev`, `SM_DATA_API_URL` and `SM_DEVELOPER_TOKEN`.
Running `pnpm signin` again replaces this computer's token. Every token,
including `pnpm signin`'s "Local sign-in" ones, is listed under **Manage
developer tokens** in the app's settings, where any admin or editor can
revoke it. `pnpm signin` also comments
out any self-hosted settings in `.env.local`, which managed development refuses.

Managed development never falls back to sample data. A missing setting, a
refused token or an unreachable API is an error that says what to fix. It also
refuses every self-hosted setting (`SM_CONNECTION`, the seven separate data
settings, `APP_BASIC_AUTH`, Cloudflare Access, `APP_STORE_ID`,
`BIGQUERY_MAX_BYTES_BILLED`) rather than guessing which one you meant, and
`pnpm schema` will not print its offline snapshot over invalid managed
settings. `SM_HOSTING=managed` is set only by SourceMedium's deploy;
`pnpm dev`, `pnpm diagnose` and `pnpm schema` refuse it on your computer.

The development server answers only this computer. `pnpm dev` listens on
127.0.0.1, and managed development refuses to start Next on any other
address. A request whose Host or Origin is not `127.0.0.1`, `localhost` or
`[::1]` also gets a 403. Do not expose the dev server through a tunnel or
port forward: the token authorizes your development session, not a public
app, and a tunnel that rewrites the Host header would pass that check.

## Cloud agents

Both Codex cloud and Claude Code on the web get the same two plain variables,
`SM_HOSTING=managed-dev` and `SM_DATA_API_URL`, and network access to your
SourceMedium host. For Node, dependencies and test browsers, see
[setup help](cloud.md#setup-help).

A cloud environment has no browser to sign in with. Give it a token of its
own: in SourceMedium, open the app's settings, choose **Manage developer
tokens**, name one (for example "Codex") and choose **Create token**. Then
put it in the environment's secret:

- **Codex cloud** (new Cloud environments only; Legacy environments give
  secrets to setup scripts alone): add the token as a network secret named
  `SM_DEVELOPER_TOKEN` for your SourceMedium host.
- **Claude Code on the web**: add a network secret that sends
  `Authorization: Bearer <token>` to your SourceMedium host. Do not set
  `SM_DEVELOPER_TOKEN`; the proxy adds the header, so the agent never sees the
  token.

The app sends `Authorization: Bearer $SM_DEVELOPER_TOKEN` when that variable
is set and nothing otherwise, which covers a real value, a placeholder the
Codex proxy swaps, and a header the Claude proxy adds.

Cloud environments send HTTPS through a proxy named in `HTTPS_PROXY`. In
managed development, `pnpm dev`, `pnpm diagnose` and `pnpm schema` start Node
with `NODE_USE_ENV_PROXY=1` when a proxy is set, and keep loopback off the
proxy (`scripts/managed-node.mjs`). TLS verification is never turned off: if
the environment uses its own certificate authority, it must be in
`NODE_EXTRA_CA_CERTS`.

Network secrets are attached during agent sessions, not setup scripts. Keep
the setup script to `pnpm install --frozen-lockfile`; the first task below is
what checks live data.

## The first task

Ask your agent to change one report query, run it against your data, and show
the rendered result before committing or pushing. Finding tables through the
SourceMedium MCP connector helps write the query, but only the app's own query
through its own adapter proves the change works.

`pnpm test:live` (or `pnpm test:live --grep Overview` for one view) builds the
app and opens every view in a browser against your data, failing on any error
state. In managed development it needs no `APP_BASIC_AUTH`: the server listens
only on 127.0.0.1, behind the same local-only check as `pnpm dev`.
`pnpm test:hosted` is only for copies you deploy yourself behind a shared
password, and refuses managed mode.

When a change alters what a total means, also check the number against an
independent reference with `pnpm reconcile`
([reconciliation.md](reconciliation.md)).

## Token expired

A token lasts 30 days. Expired, revoked and mistyped tokens all read as
"SourceMedium did not accept the developer token". Run `pnpm signin` again
(for a cloud environment, create a new token under **Manage developer
tokens** and replace its network secret), then run `pnpm diagnose`. A token also stops working when the
person who created it no longer has direct, workspace-wide admin or editor
access, or when the app is paused or removed or its workspace is no longer
active; ask a workspace admin.

## Troubleshooting

- `pnpm diagnose` checks the token, the store roster, the data dictionary and
  the metric catalog, all through the data API.
- `pnpm schema <relation>` prints a relation's columns from the dataset's
  `INFORMATION_SCHEMA`, and its descriptions from the data dictionary.
- A missing table reads as "Table or dataset not found" with no job, so views
  that fall back to another table keep working.
- Failures with a SourceMedium request ID show a **Support code**. Include it
  with the failing page and time when contacting support. CSV and dictionary
  errors include the same ID as `request_id`. A transport failure without a
  server response has no support code.
- Report headers say when warehouse freshness or reporting currency is
  unknown. A successful query or connection check does not establish either.
  Reports label money with each store's `dim_stores.store_currency_code`
  ([money and currency](data.md#money-and-currency)).
