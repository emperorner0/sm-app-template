# Security

## Reporting a vulnerability

Report security issues privately through GitHub: on this repository's
**Security** tab, choose **Report a vulnerability**. Please do not open a
public issue.

If your report involves a live credential, do not include it. If you believe
an app key or password was exposed, follow
[replacing secrets](docs/operations.md#replacing-secrets) and contact
SourceMedium immediately. For an exposed developer token, an admin or editor
revokes it under **Manage developer tokens** in the app's settings.

## Supported versions

Until the first release, security fixes go to `main`; afterward they go to the
latest release of this template. An app SourceMedium hosts takes them on its own
while it runs the standard template. Your copy is your code: to take a fix,
commit your work and run `pnpm template:update`
([how](docs/managed.md#update-from-the-template)). The files that carry a
"Template version" header are where fixes usually land.

## Scope and design limits

The app is built for trusted internal viewers who may all see the app's whole
warehouse scope. On a copy you deploy yourself, the shared password is one
identity for everyone. These are design limits, documented in
[docs/auth.md](docs/auth.md), not vulnerabilities. Changes you make to your copy
are outside SourceMedium's support.

## Dependency review (2026-12-10)

The app builds with vinext, Vite 8, `@vitejs/plugin-rsc` and the `cf` CLI
(OpenNext and Wrangler are gone), and `pnpm-workspace.yaml` has no overrides.
`pnpm audit` reports advisories only in build, test and development tools; none
reaches the Worker bundle `cf` uploads:

- [fflate infinite loop on a malformed ZIP](https://github.com/advisories/GHSA-px8p-9vwx-vf98)
  (moderate), through vinext's optional `@vercel/og` image renderer. The app
  renders no Open Graph images, and the built Worker contains neither package.
- [cross-spawn command and argument injection on Windows](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
  (critical, with two related high advisories), through ESLint. Exploiting them
  needs an attacker-chosen command or argument on Windows; the lint step passes
  neither.
- [ws pong memory exhaustion](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
  (high), through jsdom in the component tests, which open no sockets to
  untrusted peers.
- [minimatch pattern amplification and escaping](https://github.com/advisories/GHSA-g3hv-75wg-m249)
  (moderate and low), through ESLint and the TypeScript lint parser.

Each runs only while building, testing or linting, on inputs from this
repository's configuration. The app does not accept glob
patterns or ZIP files from viewers, and none of these packages runs in its
request handlers. Do not build or lint configuration from untrusted
repositories. Recheck the advisories before each release; the current audit is
not a claim of zero dependency advisories.
