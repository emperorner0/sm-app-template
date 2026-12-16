---
name: sm-cloud
description: Preview or publish a change to this app, or set up and maintain a copy you host yourself on Cloudflare, from a local or cloud coding agent.
---

# Preview and publish

## First, find who hosts the app

- **SourceMedium hosts it** (the default; it is under **Dashboards** in
  SourceMedium): follow `docs/managed.md#change-a-hosted-app`. Commit on a
  branch, push, and read the **SourceMedium preview** commit status. A workspace
  admin or editor publishes. A push or merge to the default branch can publish
  on its own, so do it only with approval. Never run `cf` or deploy commands.
- **The person hosts it, or wants to, on their own Cloudflare:** continue below.
- **New, and wants their own data:** ask which they want. SourceMedium hosting
  has nothing to run; self-hosting needs a Cloudflare account on Workers Paid
  and app keys (`docs/connect.md#get-your-keys`). Sample data needs only
  `node scripts/setup-agent.mjs` and `pnpm dev`.

## A copy you host yourself

Read `AGENTS.md` and `docs/cloud.md`. It covers the Cloudflare connection,
preview data, publishing, hosted verification and live debugging. Sign-in is in
`docs/auth.md`, `pnpm app:setup` in `docs/setup.md`, and secret rotation and
rollback in `docs/operations.md`.

- First setup, in order: sample data; agree sign-in once; their own repository;
  the production Worker; then the preview Worker with both keys. It is done only
  when a real task-branch push builds a passing preview.
- Reuse the person's repository, Workers and sign-in choice. Do not migrate the
  source host or create another copy without authorization.
- Make changes on a task branch. Keep platform-assigned branch names. Push only
  with authorization, and never force-push or replace the upstream remote.
- Publishing needs explicit approval of the reviewed preview. Never run a
  production deploy from the shell in place of a missing preview, and do not
  delete the production Worker.
- Share the build link while pending and the real preview URL once deployed.
  Never substitute localhost or a guessed URL. A push or a build is not
  verification; if you cannot verify, report **Deployed, awaiting verification**
  and the exact check.
- Never ask for, print or inspect secrets, or ask for a SourceMedium admin key.
  The Production key goes only to the production Worker; only trusted branches
  get preview credentials. Never pass `--secrets-file` to a preview deploy.
- Keep `APP_REQUIRE_LIVE`, production's `previewUrls: false` and the viewer
  guard on every hostname.
- When a step needs the person (sign-in, billing, secret entry, repository
  permission or browser access), name the account and target, give the link and
  the one next action, then check the result without reading the secret. Ask
  them to accept a browser prompt only after you have opened it.

Keep the handoff short: preview or live link, what changed, what was verified
and the one remaining action. For code questions or read-only checks, do not
deploy or open a PR.
