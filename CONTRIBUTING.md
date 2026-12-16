# Contributing

Thanks for improving the starter. Changes should keep it small: a customer
must be able to read it, change it, and delete the examples without learning a
framework.

Judge additions by the recurring setup or data-app problem they solve.
Prefer a working default and a copyable example. Configuration should express
customer-specific values; shared abstractions should serve existing views.
The release checks below are maintainer work, not customer onboarding steps.
Put release verification in maintainer docs, not extra steps in the customer's
workflow.

## SourceMedium maintainers

SourceMedium maintainer cloud-agent setup (customer copies keep their own
access): [docs/cloud-agents.md](docs/cloud-agents.md). Use the portable
`python3 scripts/agent_env.py` bootstrap and the dedicated Observer or Operator
environment; bootstrap must never invoke `doctor`.

Merging to `main` publishes the template. Urchin follows `main` for hosted
template apps (internal workspaces as canaries first, customers after their
soak); each customer-owned copy deploys itself through Cloudflare Workers Builds
([docs/cloud.md](docs/cloud.md)).

DemoCo's public demo names files in `public/sample-creatives` and
`public/sample-products` by URL (contract demo-media-v1). Changing one changes
its hash in `contracts/demo-media-v1/media.json` (the test prints it), and
SourceMedium copies that file to reporting_queries.

## Development

Follow [local setup](README.md#run-it-locally) for Node.js and pnpm prerequisites.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium # browser and Linux system libraries for tests
pnpm dev          # sample data, http://127.0.0.1:3000
pnpm test <path>  # one file or folder while iterating (AGENTS.md, Checks)
pnpm check        # must pass once per finished change; under a minute
pnpm test:e2e     # Playwright + axe against a production build
pnpm test:secrets # sentinel-credential scan of the build and rendered pages
pnpm build:cloudflare && pnpm smoke:worker   # the Worker in workerd
pnpm test:live    # opt-in: your .env.local configuration against a real warehouse
```

For live checks, put a test app's configuration block in `.env.local` and run
`pnpm diagnose` and `pnpm test:live`. They run real (small) BigQuery queries,
so they never run by default or in CI.

`pnpm check:deploy` runs the complete offline release gate without deploying.
Both deployment commands run it before uploading, so Cloudflare Builds owns
release validation even without GitHub. The GitHub workflow provides optional
maintainer feedback and Windows coverage. Live checks are opt-in and
never run in CI; use only SourceMedium's demo tenant for template validation.

## README screenshots

After a visible change, run `pnpm readme-images` and look at what it wrote to
`docs/images/` before committing. It builds the app and reads only sample data,
so never replace a shot with warehouse data. Name one or more images to retake
only those. Shots live in `scripts/readme-images.ts`; when you add or remove
one, update the README's image and alt text with it.

The tours end on a change a coding agent made. To show it running, they also
build a throwaway copy of the app with `scripts/lib/readme-tour-change.patch`
applied. If the patch no longer applies, redo that change against the current
Overview and save its `git diff` there.

## Rules for changes

- Follow [AGENTS.md](AGENTS.md); its five rules apply to template code too.
- Files with a "Template version" header (`env.server.ts`, the guards,
  `request-scope.ts`, `google-token.server.ts`, `bigquery-rest.server.ts`,
  `managed-api.server.ts`, `deadline-call.server.ts`, `warehouse.server.ts`,
  `query-cache.server.ts`, `warehouse-error.ts`, `log.ts`) are where customers
  look first when `pnpm template:update` reports a conflict.
  Headers currently identify the unreleased 0.1.0 template. When publishing a
  release, align changed headers with that release and describe the changes
  in its notes; a header alone is not evidence of a published tag.
- Every new guardrail fails with one sentence naming the file and the fix, and
  has a test showing it fails on a deliberate violation (`tests/static`).
- No real customer identifiers, values, URLs, or credentials anywhere,
  including tests and fixtures. Sample data is synthetic.
- Before each release, update dependencies with the "Update dependencies"
  prompt in [docs/prompts.md](docs/prompts.md). There is no update bot: its
  pull requests would land in every customer's copy. Pin exact versions; never
  resolve `latest` in a build.

## Releases

No stable tag or GitHub release has been published yet. Follow the open gates
in [release readiness](docs/maintainers/release-readiness.md) before claiming v1 readiness.
Releases will be GitHub releases with semantic version tags. The release notes
list every changed file that carries a "Template version" header, any change
to configuration or the deploy flow, and the tested versions of Node.js,
Next.js, vinext, cf, and the Workers compatibility date.
Before a release: `pnpm check`, `pnpm test:e2e`, `pnpm test:secrets`,
`pnpm build:cloudflare && pnpm smoke:worker`, a review of `pnpm audit` for
anything that reaches the Worker bundle, and a scan of the repository for
private URLs, customer identifiers, values, and credentials.
