# Agent instructions: gui/

For coding agents working in `gui/`, the Go host and browser interface for ssl-vision-processor. The human docs are
the source of truth; this file is the short list of rules an agent must not miss. `CLAUDE.md` imports it.

- [ARCHITECTURE.md](ARCHITECTURE.md): how the host and frontend are built. Read it before changing design.
- [DEVELOPMENT.md](DEVELOPMENT.md): commands, testing, adding routes, topics and alerts, releasing.
- [README.md](README.md): what users see: flags, files, setup. Keep it in step with user-facing changes.
- [frontend/README.md](frontend/README.md) and [frontend/src/lib/text/README.md](frontend/src/lib/text/README.md):
  the frontend's layout, and where its words live.

## Commands

Run from `gui/`, inside `nix develop` (from the repository root) unless the machine has the tools itself.

```
make test          # go test -race, frontend type checks, lint, unit tests, format
make check         # everything CI checks, browser tests included
make run           # build and run the host on :8080 (ARGS="..." for flags)
make generate      # regenerate the alert code list after adding an alert
make release-check # build the static release and run it as a new user would
```

- Test Go with `go test ./cmd/... ./internal/... ./frontend`, never `go test ./...`: a package in
  `frontend/node_modules` ships Go source that doesn't build.
- Always `-race`. The host is concurrent by design.
- Generated code (protobuf bindings, the OpenAPI spec, the frontend's API types, the Redoc bundle) isn't committed;
  `make` builds it. Don't commit it, and don't edit it by hand.

## Safety

- **Never run a host on a test fixture with the league's multicast addresses.** It publishes the fixture's
  calibration to every real host on the network. Use `frontend/e2e/serve.mjs`'s private group and ports, or a
  config whose `first_run` is still true.
- Don't delete `python/geom_publisher.py`: `setup.sh` and other Python tools still use it.
- Every file name the API takes goes through `config.ValidName`. Don't add a file reference that skips it.
- ssl-go-tools is GPL-3.0 and this repository is Apache-2.0: don't import it or copy from it.

## Go Rules

- Protobuf to a browser is `protojson`, never `encoding/json` on a generated message. Raw protobuf goes only on the
  multicast wire.
- The SSL messages are proto2: read through `Get...()`, write through `proto.String(...)` and the like. A missing
  required field failing to encode is relied on, not worked around.
- Routes go through `api.Route` or `api.Raw`, never `mux.Handle`. A handler's doc comment is its API documentation:
  first sentence short. List every error code a route returns in its `api.Doc`.
- Responses never send `null` for a slice, array, map or `omitempty` field. Fixed-value strings carry an `enum:` tag.
- WebSocket topics are added in `cmd/ssl-vision-processor-gui/topics.go` with `newTopic`, and published through it.
- Don't set `WriteTimeout` on the HTTP server: it would cut every WebSocket and video stream.
- An `internal/hub` unsubscribe closes the topic's channel: call it exactly once.
- `GOTOOLCHAIN=local` is set by the root `flake.nix`. Don't work around it; it stops Go fetching a toolchain.
- Anything shipped is built with `CGO_ENABLED=0` (`make release`).
- Integration tests over mocks where the real thing is cheap (real `httptest.Server`, real fixtures, loopback
  multicast).

## Frontend Rules

- Svelte 5 runes only, no stores. Shared state is a module-level `$state` object.
- Live state comes from `bus.svelte.ts` (`topicState`, `onTopic`). API calls go through `lib/api.ts`, with types
  imported by name from `lib/apiTypes.ts`. Never a hand-written copy of a host type, a hand-written API URL, or a raw
  `fetch`.
- Every UI element is a flowbite-svelte component where one exists, laid out with Tailwind utilities. Settings forms
  use `FormRow.svelte` inside `SettingsCard.svelte`. Raw `<button>` and `<fieldset>` render unstyled on purpose.
- Colors come from the theme tokens in `src/app.css` (`primary-*`, `secondary-*`, Tailwind's gray, red, green and
  yellow), never hex in a component.
- Use `StatusAlert.svelte` instead of Flowbite's `Alert`, and `ConfirmModal.svelte` instead of `confirm()`.
- A Flowbite `Input` keeps its own `w-full`: size it with a wrapper `div`, not a width class.
- User-facing sentences go in `lib/text/`, one file per page, not inline in a component; short labels can stay.
  `npm run check:text` fails on a sentence outside it.
- Logic goes in `.ts` modules with Vitest tests beside them; components keep the wiring. Component tests are
  `<Component>.svelte.test.ts`.

## Docs

- Update ARCHITECTURE.md when a design changes, and README.md when anything a user sees changes.
- A new host flag goes in the man page (`packaging/ssl-vision-processor-gui.1`) and README.md;
  `TestManPageListsEveryFlag` fails otherwise.
