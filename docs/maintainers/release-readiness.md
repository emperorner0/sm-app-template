# Release readiness

Maintainer checklist for this template, not setup instructions. To set up an app,
start with the [README](../../README.md).

Status: 0.1.0 preview, suitable for public source distribution. No stable tag or
GitHub release has been published. Publication, tags, deployments, IAM and
account changes need the maintainer's explicit authorization.

## Open gates

| Gate                     | Evidence required before closing                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-hosting, end to end | Not yet rehearsed from new accounts. With an authorized demo organization and a fresh GitHub and Cloudflare account: create a key in the product, deploy by [cloud.md](../cloud.md), check the commit at `/healthz`, anonymous denial, **Check connection**, every report and a CSV export; replace the key and password, then revoke and confirm access stops. |
| Real Cloudflare Access   | Cover every hostname, verify allowed and denied identities and origin requests, then remove a test viewer and revoke sessions. Record actual offboarding. Local JWT tests do not prove this.                                                                                                                                                                    |
| Publication metadata     | Verify private vulnerability reporting is usable; create the version tag and release only after the checklist passes. Keep "Template version" headers aligned with the actual release.                                                                                                                                                                          |

## Release checklist

Run these sequentially in a clean checkout with the Node in `.node-version` and
the pnpm version in `package.json`:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check:deploy
# For shared interaction or test-runner changes, repeat the affected browser tests:
pnpm test:browser --grep "<affected interaction>" --repeat-each=8
```

If another checkout owns the default test ports, leave its servers running and
choose an unused offset, for example
`SM_TEST_PORT_OFFSET=20000 pnpm check:deploy`. This moves every local test server
together: the browser servers to ports 23105, 23106, 23108 and 23109, and secret
isolation to 23107. The Worker smoke test lets workerd pick its ports. Hosted
checks use no local ports.

- Record the commit, dependency versions, commands and results in the release
  notes. Check Linux and Windows CI on the final commit.
- After changes to the shared shell or test infrastructure, test removal of each
  example and of all examples.
- Scan tracked files and history for credentials, customer identifiers and
  private URLs. Keep the MIT license and working support and security links.
- After deployment-config changes, redeploy a sample Worker with
  `pnpm run deploy`. Verify the encrypted password and the store declared in
  `worker-settings.json` by using allowed-store pages and exports and checking
  that other stores are denied.
- Recheck the agents' secret-file rules when patterns or supported clients change.
- For live checks use only SourceMedium's demo tenant, and never copy a secret
  into another checkout to make a test convenient. `pnpm diagnose` and
  `pnpm test:live` prove connectivity and rendering, not numbers; compare numbers
  as [reconciliation.md](../reconciliation.md) describes, and keep tenant data
  out of fixtures.

## Current limits

- Vercel is unverified and outside the support claim. Before claiming it, deploy
  with Basic auth and test configuration failures, public assets, RSC, headers
  and secret isolation.
- Cloudflare can keep serving an old immutable preview URL, with its old secrets,
  after its branch is deleted. See [replacing
  secrets](../operations.md#replacing-secrets).
- Agent secret-file rules are not an operating system sandbox.
- Ad image requests expose viewer network information to the image host; see
  [creative media](../data.md#creative-media). Ad platform URL lifetime is not
  guaranteed.
- Worker CPU measurements are observations from the demo, not a capacity
  guarantee. Re-measure after major runtime or view changes. Workers Paid is
  required. Do not load test the public demo.
- Auth coverage is a development check. Runtime authorization stays mandatory,
  and new external consumers or per-person actions need a design and review
  beyond the shared viewer guards.
