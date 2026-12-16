# Resume a setup you host yourself

This page is for a copy you host yourself. For an app SourceMedium hosts, see
[managed.md](managed.md). Sample data needs no setup:
`node scripts/setup-agent.mjs`, then `pnpm dev`.

`pnpm app:setup` records what you chose and shows where things stand, so you or
your agent can stop and pick up later.

## Record what you chose

```sh
pnpm app:setup plan --auth access --data live --workspace your-workspace --viewers owner@example.com,reviewer@example.com
pnpm app:setup plan --production https://your-app.example.com --preview https://actual-branch-preview.example.com
pnpm app:setup plan --production-build https://dash.cloudflare.com/your-account/workers/services/view/your-worker/production/builds
```

Use URLs copied from Cloudflare; do not guess a branch URL. `setup.json` holds
your intent and is safe to commit to your repository: it has no credentials and
no completion flags. The workspace and viewer list record decisions; they do not
enforce anything, so verify the actual Access policy. Worker names stay in
`worker-settings.json`, and branding and currency overrides in `app.config.ts`.

## Record live intent

`--data live` (with `--auth access` or `--auth basic`) writes
`vars.APP_REQUIRE_LIVE=true` into `worker-settings.json`. Deploy that change
when you connect production. From then on a missing credential is a
configuration error instead of plausible sample numbers. Previews require live
data already. Going back to `--data sample` does not remove the setting; edit it
only when you mean to turn the deployment back into a demo.

## Check where you are

```sh
pnpm app:setup status
```

It reads local configuration, the current remote branch head and the recorded
URLs each time it runs, and never sends local credentials to a host. It reports
pending verification when sign-in protects the build identity. It does not find
preview URLs, watch Cloudflare builds or check Access policies, and its exit
code is not a release approval. Use `pnpm diagnose` for local connectivity and
the deployed app's Connection page for each deployment.

## Enter private values

`pnpm app:setup credentials local` (or `preview`, `production`) prints the exact
destination for your Worker name and sign-in choice. See
[which key goes where](cloud.md#connect-your-data) and
[which settings each sign-in takes](auth.md#configure-the-chosen-sign-in). The
app never needs a SourceMedium admin key.
