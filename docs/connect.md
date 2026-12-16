# Connect a copy you deploy yourself

This page is for a copy you host on your own Cloudflare, with your own
SourceMedium app keys. If you would rather not run hosting or handle keys,
[SourceMedium can host the app](managed.md). Sample data needs neither.

The app has three states:

| State                   | When                                                     | What you see                                     |
| ----------------------- | -------------------------------------------------------- | ------------------------------------------------ |
| **Sample data**         | No live values are set                                   | Synthetic stores and numbers, labeled as such    |
| **Live data**           | A valid connection and one viewer guard are set          | Your warehouse, behind a password or Access      |
| **Configuration error** | Some values are missing or malformed, or no viewer guard | A list of what to fix (HTTP 503); no data at all |

There is no partial mode and no fallback: a broken live configuration never
quietly shows sample numbers. Before you connect production, also
[record live intent](setup.md#record-live-intent), so losing every setting
cannot bring sample data back.

## Get your keys

A workspace admin or editor creates them in SourceMedium:

1. Open **Dashboards** and, on the **Reporting App**, choose **Host it
   yourself**. If SourceMedium already hosts your app, choose **Customize the
   code** (**Previews** once a repository is connected), then **You**.
2. Name the key **Production**, press **Create key** and save the block the page
   shows. It is shown **once**.
3. Do the same for **Development**, used for previews and local work.

Each block holds two secrets:

```text
SM_CONNECTION=…
APP_BASIC_AUTH=…
```

`SM_CONNECTION` is the app's data connection and `APP_BASIC_AUTH` is the shared
viewer password. Keep each block in a password manager, out of chat, email,
tickets and git. **Dashboards** appears once your data has been delivered. If it
says warehouse keys are not available yet, stay on sample data and ask
[SourceMedium support](../SUPPORT.md).

## Run it locally with your data

Paste the Development block into `.env.local` at the repository root, which git
ignores, then run:

```sh
pnpm install --frozen-lockfile
pnpm diagnose   # checks the key, datasets, locations, and a bounded example query
pnpm dev
```

Open http://127.0.0.1:3000. Your browser asks for the username and password from
`APP_BASIC_AUTH` (`username:password`), even on localhost, because Cloudflare
Access protects only hosted addresses. This does not change how your deployed
app signs viewers in.

The credential can read everything its grants allow, and every viewer of a
deployment sees the same data. For separate store audiences, see
[one deployment per store](auth.md#one-deployment-per-store). Store names,
[currency labels](data.md#money-and-currency) and [dates](data.md#dates) come
from your warehouse with no setup; [store scope](data.md#store-scope) covers the
store switcher.

## Deploy to Cloudflare

[Push to deploy](cloud.md#3-connect-cloudflare-once) is the normal path: task
pushes create previews, and approved pushes to `main` check and deploy. To
deploy by hand from the repository you have been editing:

1. Use a Cloudflare account on **Workers Paid**. Give the Worker a unique `name`
   in `worker-settings.json` (it starts as `sm-app`) and keep it for later
   deploys.
2. Sign in and deploy:

   ```sh
   pnpm exec cf auth login
   pnpm run deploy
   ```

   `pnpm run deploy` runs the full release gate before uploading; failed checks
   stop publication. Install the test browser once with
   `pnpm exec playwright install --with-deps chromium`. Use `pnpm run deploy`,
   not `pnpm deploy`, which is a pnpm built-in. `.env.local` is not uploaded:
   the deployed app has its own runtime settings.

A manual deploy does not set up push to deploy.

### Keep runtime settings

Set ordinary runtime values in `worker-settings.json`: `vars` for production and
`preview.vars` for previews. Commit the change to your app repository. Enter
credentials such as `SM_CONNECTION` and `APP_BASIC_AUTH` as encrypted Worker
secrets in the matching Cloudflare environment, never as build settings.

A deploy replaces the Worker's plaintext settings with the ones the build
declares and keeps its encrypted secrets. Before `pnpm run deploy` (or
`pnpm run deploy:preview-base`) uploads, it reads the Worker's active deployment
with the same Cloudflare credentials it deploys with. It stops before upload and
names the settings when the build would remove a plaintext setting entered in
Cloudflare, such as an `APP_STORE_ID` added in the dashboard, or when a
plaintext declaration would replace an encrypted secret. Declare the settings
you want to keep, convert credentials to secrets, or delete obsolete settings in
Cloudflare, then run `pnpm run deploy` again. A new Worker has no active
deployment, so its first deploy has nothing to check.

A copy that configures its Worker in `wrangler.jsonc` follows
[Upgrading from wrangler.jsonc](managed.md#upgrading-from-wranglerjsonc).

### Connect a deployed app

1. Open the production Worker, **not** the `<app>-preview` Worker, and go to
   **Settings > Variables and Secrets**. Select **Production** if an environment
   selector is shown. For a single-store app, set `vars.APP_STORE_ID` in
   `worker-settings.json` to the exact `sm_store_id`.
2. [Configure sign-in](auth.md#configure-the-chosen-sign-in) with the
   connection secret, [record live intent](setup.md#record-live-intent), and
   deploy. Enter the values privately yourself. Do not put the block in agent
   chat, the agent's environment, build variables or Previews Base.
3. [Connect preview data](cloud.md#connect-preview-data).
4. Open the production URL and sign in. Click **Live data** in the top bar, then
   **Check connection**, and fix any failed check using its remedy. The mode
   label alone means configuration is present, not that queries succeeded.
   Confirm **Live data** on each view with no error state, and the intended
   store. A restricted app must return HTTP 403 when `?store=` names another
   store. An anonymous browser must be challenged before seeing data.

No local `.env` file is needed for this. When troubleshooting, use **Copy safe
report** on Connection. A live report that renders is a connection check, not an
independent [reconciliation](reconciliation.md) of the metrics.

## Test the Worker locally

`pnpm preview` runs the app in workerd through the Cloudflare dev server
(`cf dev`), the runtime the deployed Worker uses. It reads runtime
values from `.dev.vars` (also git-ignored), not `.env.local`, exactly as the
deployed Worker reads only its runtime variables. It first prints the mode
`.dev.vars` produces and stops on a broken block, so a live `.env.local` with
no `.dev.vars` shows **Sample data** here on purpose. Paste the block into
`.dev.vars` to preview live data.

## Replace or revoke a key

See [replacing secrets](operations.md#replacing-secrets). It covers a lost or
exposed configuration block and removing a viewer.

## Existing deployments

The seven separate data settings remain supported: `SM_APPLICATION_ID`,
`SM_APP_KEY`, `BIGQUERY_JOB_PROJECT_ID`, `BIGQUERY_LOCATION`,
`SM_DATA_PROJECT_ID`, `SM_TRANSFORMED_DATASET_ID` and `SM_METADATA_DATASET_ID`.
Keep them if your deployment uses them; updating the template needs no new key.
When you replace a key, **Dashboards** offers **Using an older starter? → Copy
separate settings**.

To switch formats, first deploy a template version that supports
`SM_CONNECTION`. Then save the connection secret and remove the seven separate
settings in the same settings update. Keep sign-in, `APP_STORE_ID` and query
limits as they are. Mixing the two formats is a configuration error. To roll
back, use separate settings for the current key; a retired key cannot restore
access.

`SM_CONNECTION` is a versioned base64 JSON bundle of those same data settings,
not encryption. Keep it in the host's Secret field. The app reads it locally and
calls no SourceMedium API.
