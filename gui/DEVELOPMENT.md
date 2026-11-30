# Developing the GUI

How to build, test, and release `gui`: the Go host and browser UI for ssl-vision-processor. It owns `vision.yml` (the
field geometry, per camera settings, and locked calibrations), absorbs camera calibrations from ssl-vision-processor
instances over multicast, and serves the frontend, a JSON API, and a WebSocket for live updates, all on one port.

- To run the GUI rather than change it, see [README.md](README.md).
- For how it fits together and why, see [ARCHITECTURE.md](ARCHITECTURE.md).
- For the frontend's layout and scripts, see [frontend/README.md](frontend/README.md).
- For running ssl-vision-processor at a venue, see the root [README.md](../README.md).

## Requirements

The root `flake.nix` provides everything needed: `go`, `buf`, `nodejs_22`, and the C++ toolchain for the rest of
the repo. Run `nix develop` from the repo root before any command below, and `git submodule update --init` once
for the protobuf definitions in `proto/`.

Without nix, you need `buf` 1.75.0 on your `PATH` (`go install github.com/bufbuild/buf/cmd/buf@v1.75.0`), a Go toolchain matching the `go` directive in `gui/go.mod`, and
Node 22 (`frontend/.nvmrc`). `protoc-gen-go` and `protoc-gen-es` do not need to be installed separately:
`go tool protoc-gen-go` is resolved from `gui/go.mod`'s `tool` directive, and `protoc-gen-es` is a
`frontend/package.json` devDependency.

The browser tests (`make e2e`, part of `make check`) drive the installed Google Chrome, which nix doesn't
provide; `make check` skips them when it isn't found. The socket and video tests need multicast on loopback
(`../scripts/lo-multicast.sh on`, root, until reboot) and skip without it.

## Commands

Run these from `gui/`; `make` alone lists them. Each builds whatever it needs first: npm packages (reinstalled
when `frontend/package-lock.json` changes), the protobuf bindings, the embedded defaults, the API docs viewer, the
OpenAPI spec and the TypeScript types generated from it, and the frontend. None of those are committed.

| Command              | Effect                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `make run`           | Build everything and run the host from the repo root on `:8080`. Flags go in `ARGS="..."`.      |
| `make test`          | `go test -race` for every package, and the frontend's type checks, lint, unit tests and format. |
| `make check`         | Everything CI checks: gofmt, vet, staticcheck, the tests, the committed generated file, e2e.    |
| `make e2e`           | Playwright browser tests: the real host in the installed Google Chrome.                         |
| `make e2e-cover`     | `make e2e` with a coverage build of the host: what the browser tests reach, `main` included.    |
| `make vet`           | `go vet` for every package.                                                                     |
| `make lint`          | staticcheck for every package, at the version `go.mod` pins.                                    |
| `make vulncheck`     | govulncheck: known vulnerabilities in code the host calls. Needs the network; CI reports it.    |
| `make build`         | `go build` for every package, without installing.                                               |
| `make install`       | `go install` the host.                                                                          |
| `make openapi`       | Write the API's OpenAPI spec to `openapi.json`.                                                 |
| `make generate`      | Regenerate the one committed generated file, `frontend/src/lib/alerts/alert-codes.json`.        |
| `make release`       | Build the static release binary, its tarball, and `SHA256SUMS` in `bin/release/`.               |
| `make release-check` | Build the release, then run it as a new user would: no arguments, an empty home.                |
| `make deb`           | Build the `.deb` packages, `amd64` and `arm64`, in `bin/deb/`. See [Packages](#packages).       |
| `make clean`         | Remove everything built, generated or fetched.                                                  |

`make proto` needs no network beyond the checked out `proto/` submodule: both of `buf.gen.yaml`'s plugins are
local, not buf.build remotes. The npm packages and the docs viewer come from npm.

For frontend only work with hot reload:

```
make frontend           # once, for the generated code
cd frontend && npm run dev
```

This proxies `/api` and `/ws` to the Go host, so `gui`'s own server still needs to be running (`make run` in a
second terminal) for the page to show anything.

## Configuration while developing

`make run` keeps everything in the repo root, rather than the installed default folders, by passing `-configDir .
-imgDir img -logFile logs/vision-processor-gui.log`. Your `ARGS` come after those, so they win. Config files there
are gitignored.

`config/vision.yml` at the repo root is a commented reference; copying it to `vision.yml` is the quickest start.
Without one, the host creates a default from the files embedded in `internal/defaults`, marked `first_run: true`.

`README.md` documents the flags and file locations that users see.

### Running ssl-vision-processor from the host

With `-runCameras`, the host starts one ssl-vision-processor per camera, using the `ssl-vision-processor` it finds on `PATH`.
There's no flag to name another binary: to use your own build, put it first on `PATH`. Every camera gets a
`config_path`, `cam<id>.yml`, if it has none. Each runs in its own folder, `run/cam<id>` in the state folder
(`~/.local/state/rcssl/vision-processor-gui`), with `img` there linking to its own folder in `-imgDir`, `cam<id>`. It gets the full path of its
config file. A camera whose capture device another camera already uses isn't started until that's fixed.

Settings ssl-vision-processor hot reloads (thresholds, tracking, color, debug) only rewrite the file. A change to any
other setting (camera, geometry, network, stream) restarts it once edits stop for a second. The Camera Settings
page shows its state and output and has a Restart button. A crash is retried, waiting longer each time; a clean
exit, such as a video file ending, is started again after a second.

For a bench test, from the repo root:

```
PATH=$PWD/build:$PATH make run ARGS="-configFile config-camtest.vision.yml -runCameras"
```

Stop any ssl-vision-processor already using the camera first. A restart recalibrates geometry unless the camera's
calibration is locked. `make run` passes `-imgDir img`, so snapshots still land in the repo's `img/`.

`make release-check` also runs the release binary with `-runCameras` and a stand-in ssl-vision-processor script.

### Network settings

The vision and game controller multicast addresses are in `vision.yml`, under `defaults.network`; the autoref
tracker address, which only the host listens to, is under `tracker`. All three are set on the Network page, which
the address badges in the header open. Changing one reopens the host's sockets at once. The same page chooses which
network interfaces the host uses, automatically or by unticking the ones to skip; that choice is stored under
`host.interfaces` and applies to this host only. There are no command line flags for any of these.

## Repository layout

```
cmd/ssl-vision-processor-gui/   entry point: flags, paths, wiring, HTTP server
internal/
  config/      vision.yml: working document, save and load, locked calibrations, disk watcher,
               generated config.yml files
  defaults/    files embedded in the binary: rulebook fields, robot heights. Copied in by make
  geometry/    live field template, published calibrations, the 1Hz publish loop
  multicast/   vision, game controller and tracker sockets, interface selection
  hub/         topic pub/sub and the /ws handler
  livefield/   latest detections and autoref tracker frames, for the Live Field page
  snapshot/    debug image listing and serving
  video/       live video, relayed to the browser
  supervisor/  runs and restarts every camera's ssl-vision-processor (-runCameras)
  v4l/         this host's capture devices
  logging/     slog setup
  vision/      generated protobuf bindings, not committed
  gamecontroller/  generated protobuf bindings, not committed
frontend/      Svelte 5, TypeScript, and Vite, embedded via //go:embed
packaging/     the .deb: nfpm config, systemd units, debconf, maintainer scripts
scripts/       release support: the release and package checks, third-party notices, the package version
buf.gen.yaml   buf configuration for the two packages above
```

## Testing

`go test -race` runs on every package. This code is concurrent by construction: a mutex guarded `Geometry` and a
multi goroutine WebSocket hub. Tests that exercise a file write (`internal/config`, `cmd/.../server_test.go`)
copy their fixture into `t.TempDir()` first and never operate on the checked in `testdata/` files directly.

`go test ./...` from `gui/` will try to compile stray Go source inside `frontend/node_modules`. Use
`go test ./cmd/... ./internal/... ./frontend`, which is what `Makefile` and CI both do.

`make e2e` starts two hosts: one on a fixture for the smoke tests, and one on a first-run config for
`first-run.spec.ts`. Both use a private multicast group, since the fixture's calibration must never reach a real
network.

`make release-check` exercises the release binary from outside, with and without `-runCameras`. A first run publishes
nothing, so it's safe on any network.

Tests prefer the real thing to a mock wherever it's cheap: the hub's tests dial a real `httptest.Server` with a real
WebSocket client, and the config and server tests load real `testdata/*.yml` fixtures. Real multicast is tested over
loopback (`internal/multicast/mctest` has the helpers). Ubuntu ships loopback with multicast off, so those tests skip
until `../scripts/lo-multicast.sh on`; under `CI` they fail instead.

**Never run a host on the e2e fixture without moving it to a private multicast group,** as `frontend/e2e/serve.mjs`
does. On the league defaults it would publish the fixture's calibration (a camera under the field) to every real host
on the network; that once wedged a live camera for days.

In the frontend, logic lives in `.ts` modules with plain Vitest tests next to them. Components are tested through
`@testing-library/svelte`, in `<Component>.svelte.test.ts` files (the extra `.svelte` keeps the name apart from a
same-named module's test on case-insensitive filesystems). jsdom has no layout, SVG screen transforms, pointer
capture or canvas: `src/lib/testing/dom.ts` stubs them per test, and `src/test-setup.ts` fills in what every component
needs. A component whose props its parent binds is tested through a harness that binds them the same way
(`src/lib/testing/YuvHarness.svelte`). A `test.fail()` in the browser tests marks a known bug: when it starts passing,
the bug is fixed and the marker comes out.

### Adding to the API

- **A route** goes through `api.Route` (typed input and output) or `api.Raw`, never `mux.Handle`, so the spec stays
  complete. The handler's doc comment is its API summary (first sentence) and description. List every error code it
  can return in its `api.Doc`; the `cmd` tests fail otherwise.
- **A response** never sends `null` for a slice, array or map, or for an `omitempty` field, and fixed-value strings
  carry an `enum:` tag, so the generated TypeScript types are exact. `responses_test.go` checks real responses
  against the spec.
- **A WebSocket topic** is added once, in `cmd/ssl-vision-processor-gui/topics.go`, with `newTopic`, and published
  through it. `TestEveryTopicMatchesItsSchema` has to see it published.
- **An alert code** is worded by the frontend: after adding one, regenerate the code list with `make generate`, and
  `alerts.test.ts` checks the GUI words it.

## Live video

The Camera Settings tab shows the selected camera's live video beside its `camera:` settings (driver, device,
resolution, exposure, gain, gamma, white balance). Those settings apply when the camera's ssl-vision-processor
restarts. The Stream page also shows the selected camera's live video. The host relays the ssl-vision-processor's H.264
stream to the browser without re-encoding, and only while someone watches. The stream cycles through the
ssl-vision-processor's views unless its `stream.raw_feed` is set.

## Releasing

Pushing a `v*` tag runs `.github/workflows/release.yml`: it runs `make check` and `make release-check` on
that commit, checks the packages, and drafts a GitHub Release with the binary, tarball, packages, and `SHA256SUMS`.
Install the draft, then publish it by hand on GitHub. A tag with a suffix (`-alpha.1`, `-rc.1`) is a pre-release. To try the same build locally, run `make release-check`.

The release must be built with `CGO_ENABLED=0`, which `make release` sets. A default build under nix links glibc
through a `/nix/store` interpreter that doesn't exist on other machines. `make release-check` fails on a dynamic binary.

The version comes from `git describe`, and `-version` and `/api/health` report it. Other builds say `dev`.

One tag releases both programs: the GUI's files above, and ssl-vision-processor's `.deb` for each Ubuntu LTS
(`packaging/README.md` at the repository root). Both packages take their version from the same tag.

### Making a release

1. **Pick the commit.** Normally the head of the integration branch (`v2.0-alpha` until it merges to master), with
   CI green on it. The tag runs every check again on that commit, so a red CI only costs a wasted run.

2. **Optionally, check it locally first.** From `gui/`, in `nix develop`: `make check` and `make release-check`.
   For ssl-vision-processor's packages, from the repository root: `packaging/build-deb.sh`, then
   `packaging/deb-check-container.sh` (needs Docker).

3. **Pick the version.** `v<major>.<minor>.<patch>`, with `-alpha.<n>`, `-beta.<n>` or `-rc.<n>` for a pre-release:
   `v2.0.0-alpha.1`. The packages' version is the same with `~` for the `-` (`2.0.0~alpha.1`), so it sorts before
   `2.0.0`. Any tag starting with `v` starts a release. The release's file names use `-` instead (GitHub would turn a
   `~` into a dot): `ssl-vision-processor-gui_2.0.0-alpha.1_amd64.deb`.

4. **Tag and push the tag alone.** Never `git push --tags`, which pushes every local tag:

   ```sh
   git tag -a v2.0.0-alpha.1 -m "v2.0.0-alpha.1" <commit>
   git push origin v2.0.0-alpha.1
   ```

5. **Wait for the Release workflow.** It can take a few minutes to appear. `gh run list --event push --limit 3`
   shows it, then `gh run watch <id>` follows it; or the repository's Actions tab. (`gh run watch` alone lists only
   runs already in progress, and `gh run list --workflow release.yml` answers 404 until the workflow's first run.)
   ssl-vision-processor's two
   packages build and are checked first, each under systemd in a container. Then one job runs `make check`,
   `make release-check` and the GUI's package checks on the tagged commit, and drafts the GitHub Release. If any
   step fails, nothing is drafted.

6. **Check the draft.** Only maintainers see a draft. `gh release view v2.0.0-alpha.1` lists its files:

   - the GUI's `amd64` `.tar.gz` and `-bin` (the bare binary), and its `.deb` for `amd64` and `arm64`;
   - `ssl-vision-processor_*-ubuntu24.04_amd64.deb` and `-ubuntu26.04`;
   - `SHA256SUMS`.

   Download them (`gh release download v2.0.0-alpha.1 -D <empty folder>`), then run
   `sha256sum --check SHA256SUMS` there. Install the GUI from the tarball as the README's quick start says, and a
   package on a machine or VM of its release. In the notes, the links should open the tag's files, not master's.
   From the second release on, the notes end with the PRs merged since the last one.

7. **Publish it.** On GitHub, edit the draft and publish it, or `gh release edit v2.0.0-alpha.1 --draft=false`. A
   pre-release tag publishes as a pre-release, and isn't shown as the latest release.

**If something's wrong before publishing,** delete the draft (if there is one) and the tag, fix it, and tag again.
The same version can be reused until it's published:

```sh
gh release delete v2.0.0-alpha.1 --yes
git push origin :refs/tags/v2.0.0-alpha.1
git tag -d v2.0.0-alpha.1
```

After publishing, don't move or reuse a tag: people may already have its files. Release the fix as the next
version.

**A dry run** is the same steps with a throwaway pre-release tag, such as `v0.0.0-dryrun.1`, deleted afterwards as
above. Delete it even if it worked: a leftover tag would become the "last release" for the next one's notes and
versions.

### Packages

`make deb` wraps the same static binary in a `.deb` for each architecture, with
[nfpm](https://nfpm.goreleaser.com/), from `packaging/nfpm.yaml`. nfpm is a Go tool pinned in `packaging/go.mod`, a
module of its own so it adds nothing to the GUI's dependencies, and it needs no Debian tools, so the build works the
same with nix and without. make fills the `@...@` values in staged copies of the config and changelog; the maintainer is `DEB_MAINTAINER` in
the Makefile. Files are dated to the last
commit, so building a commit again gives an identical package.

The version comes from `scripts/deb-version.sh`: tag `v1.2.3` is `1.2.3`, `v1.2.3-rc1` is `1.2.3~rc1`, which sorts
before it, and later commits add `+git<n>.g<sha>`. With no tag yet it's `0.0.0+git<commits>.g<sha>`.

What the package installs, all under `packaging/`:

| File                                    | Installed as                                                                |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `ssl-vision-processor-gui.service`      | The system service, as `rcssl-vp-gui` in group `rcssl`, hardened            |
| `ssl-vision-processor-gui.user.service` | The same as a user service, with the usual file locations                   |
| `sysusers.conf`                         | The `rcssl` group and the `rcssl-vp-gui` user, via `systemd-sysusers`       |
| `sysctl.conf`                           | `/usr/lib/sysctl.d/60-rcssl-multicast.conf`: `net.core.rmem_max` for video  |
| `configure-service`                     | Applies the setup answers: enables or starts the service, sets `ADDRESS`    |
| `debian/templates`, `debian/config`     | The two debconf questions: service, and who can reach it                    |
| `debian/postinst`, `prerm`, `postrm`    | Users, sysctl, then the answers or an upgrade; stop on remove; purge        |
| `ssl-vision-processor-gui.1`            | The man page. `TestManPageListsEveryFlag` fails if an option is missing     |
| `changelog`                             | The Debian changelog: one entry for the version built, pointing at releases |
| `copyright`                             | Licenses: Apache-2.0, the MIT protocol definitions, and the bundled notices |
| `lintian-overrides`                     | The findings that are intended, each with its reason                        |

`configure-service` holds the logic and debconf only asks, so more tools' packages can follow the same shape. A new
install and `dpkg-reconfigure` run it to apply the answers. It changes only the `ADDRESS` line of
`/etc/default/ssl-vision-processor-gui`, so `ARGS` and anything else added there by hand survive. An upgrade
doesn't run it: the postinst leaves the service enabled or not, and the address, as the admin last had them, and
restarts the service only if it's running. Purge keeps `/var/lib/rcssl/vision-processor-gui`, which holds locked
calibrations.

The unit file in `/usr/lib` is replaced on every upgrade. Admins customize with `ARGS` or a drop-in, as the README
explains, so a change to the unit here reaches them without overwriting theirs.

The service never uses `-runCameras`: on a machine set up with packages, each ssl-vision-processor runs as its own
service.

CI builds the packages, runs lintian, and runs `scripts/deb-check.sh` as root on the runner. That script installs
the `amd64` package and checks it through a reconfigure, an upgrade, removal and purge, including the running
service. It changes the machine it runs on, so don't run it on yours. To try it locally, use a throwaway Ubuntu
24.04 container; without systemd running it checks everything but the service. Docker's Ubuntu image forbids
starting services with `/usr/sbin/policy-rc.d`, which the package respects, so remove that file in a container that
runs systemd.

### With the packages installed

If the GUI's service runs on your development machine, `make run` can't take port 8080 (`can't open the GUI on :8080`).
On another port, both publish geometry on the same multicast group, and the Network page shows a sender conflict.
Stop the service while developing: `sudo systemctl stop ssl-vision-processor-gui`. The same goes for
ssl-vision-processor's camera services (`ssl-vision-processor@<camera>`) and a source-built ssl-vision-processor for the
same camera: `sudo systemctl stop 'ssl-vision-processor@*'`.
