# Docker environments

One Dockerfile defines three final targets. Production runs the bundled application
on non-root distroless Debian 13. Official Debian slim supplies the build,
development, and capture targets, including Chromium and FFmpeg for recording.
The root `.dockerignore` allows only build inputs and recursively excludes local state, dependencies, and secrets.

| Target        | Compose file          | Purpose                                                               |
| ------------- | --------------------- | --------------------------------------------------------------------- |
| `production`  | `compose.yml`         | Build and run the distributable application locally                   |
| `development` | `compose.dev.yml`     | Live source editing and optional seeded media servers                 |
| `capture`     | `compose.capture.yml` | Disposable marketing capture with a separate capture-enabled frontend |

## Build and run

From the repository root:

```sh
docker build -f docker/Dockerfile --target production -t cliparr:local .
APP_KEY="$(openssl rand -base64 32)" docker compose -f docker/compose.yml up --build
```

Keep the same private `APP_KEY` for every subsequent start, backed up with `/data`.
The example generates a key for the initial start only. The published-image
installation in the website documentation requires no source checkout; this
Compose file deliberately builds the current source instead.

Self-built production images report version `local` in `/api/health` and the UI
unless you pass `--build-arg CLIPARR_VERSION=<value>` to `docker build`, or set
`CLIPARR_VERSION` in the environment for Compose. These are build-time overrides;
rebuild the image after changing them, for example with `docker compose -f
docker/compose.yml up --build`. CI and release builds always pass an explicit
version. Development and capture targets do not set this default: without an
explicit version, their UI displays `dev` and `/api/health` omits the version field.

Ports bind to `127.0.0.1`. For an intentional LAN/VPN deployment, set
`CLIPARR_BIND_ADDRESS` to the appropriate host interface address. Cliparr has no
app-level access control; use an authenticated reverse proxy or trusted VPN for
remote access. Production runs read-only, drops capabilities, blocks privilege
escalation, and writes only to its data volume and temporary filesystem.

```sh
# On macOS/Linux, match the checkout owner's identity before the first build:
export CLIPARR_DEV_UID="$(id -u)"
export CLIPARR_DEV_GID="$(id -g)"
pnpm docker:dev:build
pnpm docker:dev:up
# Include either provider, or both:
COMPOSE_PROFILES=plex,jellyfin pnpm docker:dev:up
```

The provider profiles run their own initialization jobs; Cliparr can start before
those jobs finish. Wait for bootstrap completion before connecting a provider.
Plex bootstrap shares Plex's network namespace and only loopback is trusted.
Development credentials are public fixtures and all published development ports
are loopback-only. Browser provider login still requires the provider's normal
account/claim setup where applicable.

Custom seed downloads require both `SINTEL_URL` (HTTPS) and `SINTEL_SHA256`.
Existing movies are checked before reuse; a mismatch fails without overwriting
cached data. Downloads and bootstrap HTTP requests have bounded timeouts.

For capture, use `pnpm assets:capture` and the repository's
[marketing asset workflow](../.agents/skills/cliparr-www-assets/SKILL.md).
Capture keeps its own Compose project, volumes, generated credentials, and
loopback browser context, and publishes no host ports. Its browser and application
run as non-root users; the recorder uses the invoking user's UID/GID for output
permissions. Chromium uses Playwright's default sandbox setting and must only
load this trusted local application. Running as non-root alone does not enable
the Chromium sandbox.

## Production runtime

Production runs the bundled server with `/nodejs/bin/node` in the non-root
Google Distroless Node.js Debian 13 image. It runs as UID/GID 65532 on port 7171
with a read-only root filesystem and writable `/data`.

**Container maintenance:** production no longer includes a shell
or package manager. The Node executable moves from `/usr/local/bin/node` to
`/nodejs/bin/node`. Update custom maintenance commands and entrypoint overrides;
for example, use `docker exec <container> /nodejs/bin/node --version` to inspect
the runtime. Application data and the normal container start command are preserved.

Production must receive security fixes through its pinned upstream distroless
image. Keep the migration blocked until production scans pass on both amd64 and
arm64; do not repair the distroless image or suppress its findings.

As a temporary release exception, the shared Debian slim toolchain installs
Debian's released zlib, zstd, OpenSSL, glibc, and shadow security updates through APT
using `docker/upgrade-toolchain-packages.sh`. Development and capture inherit the
updated toolchain.
The toolchain requires `zlib1g` version `1:1.3.dfsg+really1.3.1-1+deb13u1` or
newer to fix `CVE-2026-76844` and `CVE-2026-85091`, `libzstd1` version
`1.5.7+dfsg-1+deb13u1` or newer to fix `CVE-2026-124851`, plus `libssl3t64` and
`openssl-provider-legacy` version `3.5.10-1~deb13u1` or newer to fix
`CVE-2026-107494` and `CVE-2026-124709`. It requires `libc6` and `libc-bin`
version `2.41-12+deb13u6` or newer to fix `CVE-2026-136270`. It also requires
`login.defs` and `passwd` version `1:4.17.5-0+deb13u1` or newer to fix
`CVE-2026-150246`. The build fails if any available package is too old.
APT verifies packages through Debian's signed repositories.
Package resolution depends on the current repository contents, so the image
digest alone does not fully determine the build. Remove the script and its
toolchain invocation when the pinned upstream Node image includes these fixes.
Manual library replacements remain prohibited, and all image and dependency
security scans must pass before merging.

## Development setup changes

The published image is unchanged for an existing install. It still listens on
port 7171, runs as UID 65532, and uses `/data`. Pulling a new image does not
change an existing `docker run` or Compose port binding.

Checkouts that build the Docker files in this repository need these updates:

- Replace direct `prod.Dockerfile`, `dev.Dockerfile`, and `capture.Dockerfile`
  builds with `docker/Dockerfile --target production|development|capture`.
- Providers no longer start by default; select their Compose profiles.
- This repository's Compose file publishes loopback unless `CLIPARR_BIND_ADDRESS`
  is set.
- `SINTEL_MD5` is removed. Custom fixtures require `SINTEL_SHA256`.
- Development processes now run as a non-root user (UID/GID 1000 by default,
  configurable with `CLIPARR_DEV_UID` and `CLIPARR_DEV_GID`). Existing root-owned
  development volumes must be migrated before startup. Production's UID 65532
  and data format stay the same; preserve existing volumes and keys.

To migrate development volumes, stop the development stack, rebuild its image,
and run this one-time ownership change. It targets only named-volume mountpoints,
not the source checkout:

```sh
docker compose -f docker/compose.dev.yml down
pnpm docker:dev:build
docker compose -f docker/compose.dev.yml run --rm --no-deps --user root cliparr \
  sh -c 'chown -R "$(id -u node):$(id -g node)" /data /pnpm/store /workspace/node_modules /workspace/apps/*/node_modules /workspace/packages/*/node_modules /workspace/tools/www-assets/node_modules'
docker compose -f docker/compose.dev.yml run --rm --no-deps --user root media-seed \
  sh -c 'chown -R "$(id -u node):$(id -g node)" /media'
```

The source checkout must permit the configured development UID to write build
outputs. Set the identity variables before both the build and startup; do not recursively
change unrelated files or discard persistent provider volumes.

## Caching and updates

The root `.nvmrc` pins the exact Node 26 version for CI and Docker and recommends
it for local development. Source installations must use a stable Node 26 version
satisfying `engines.node`; Node 24 is no longer supported. The Debian slim toolchain
tag contains the exact Node version. The distroless repository selects Node 26
and its `nonroot` variant. Both bases use pinned multi-platform digests. CI runs
Node in each final image to verify its version. The shared toolchain installs the
pnpm version from root `packageManager` once.
Application dependencies are installed before sources; server and frontend builds
copy their own inputs independently. Capture installs only recorder production dependencies and its browser before
recorder sources, and runs TypeScript with Node 26's native support. It does not
retain the application build dependencies. Unused npm is removed
from the shared toolchain after installing pnpm. Capture also removes pnpm
after browser installation; the recorder starts directly with Node. Version metadata exists only in the final
production stage, so changing it reuses dependency and compilation layers.
BuildKit cache mounts retain local package downloads. CI exports ordinary layers
to explicit `cliparr-production`, `cliparr-development`, and `cliparr-capture`
GitHub Actions cache scopes; ephemeral runners do not rely on cache-mount contents.
Compile stages run on the build platform because the server bundle and the
frontend output are architecture-independent; only the final production stage
resolves to the target platform, so multi-arch builds need no QEMU emulation
of Node, pnpm, or Vite. Docker CI builds and smoke-tests both amd64 and arm64
on pull requests, main pushes, and manual runs. QEMU is used only for arm64
runtime smoke tests in Docker CI and the release workflow. The smoke helper
checks the running Node architecture, non-root/read-only operation, health,
frontend serving, and restart with persistent data.

Breaking change: development and capture targets use the build platform as well.
Build and run those targets on the same architecture; cross-building them for a
foreign target architecture is no longer supported.

External image references use multi-platform index digests. Renovate tracks these
and the Dockerfile frontend, ignores locally built image names, and raises
release-worthy `fix(cliparr)` updates for the application Dockerfile. Provider
fixture updates remain `build(cliparr)` changes. Node and Debian majors are explicit
choices; changing them requires a reviewed migration. Renovate groups Node
image digests, `.nvmrc`, the source engine requirement, and catalog typings into
one Node.js LTS update within the selected major. `pnpm node:check` rejects
configuration drift; image validation checks actual runtime versions. Routine
updates follow the configured Saturday maintenance window.
A merged update still needs the normal manual Release workflow to reach users.

Docker CI scans both production architectures and the development and capture
images for fixable HIGH/CRITICAL vulnerabilities. All four image scans share one
lockfile scan and retained inventory in the production job. Release validation
also scans and retains its matching lockfile. Successfully built images
are scanned even if another validation step fails.
The lockfile inventory is retained as an artifact because bundled JavaScript
cannot reliably be discovered by scanning the runtime filesystem alone. This
conservatively includes production dependencies of other workspaces, too; the
lockfile scan excludes development dependencies by Trivy's default policy.
Release publication adds an SBOM and explicit provenance, tests the published
digest on both architectures, then promotes its tags. The weekly security
workflow resolves `latest` to a digest and retrieves the matching source
revision's lockfile, so newly disclosed vulnerabilities in released images can
fail the scheduled check. Unfixed findings remain outside the blocking policy;
these checks are not a claim that the images have no vulnerabilities.

## Validation

```sh
pnpm test:docker
pnpm preflight
docker compose -f docker/compose.dev.yml --profile '*' config --quiet
```

Measure cold builds, unchanged rebuilds, source-only changes, lockfile changes,
and version-only changes separately. Keep `--progress plain` logs to verify which
steps were cached; do not infer cache reuse from elapsed time alone. Run the
production smoke test with `tools/ci/smoke-image.sh IMAGE VERSION PLATFORM`; it
checks non-root/read-only operation, health, frontend serving, and restart against
the same persistent volume.
