# GUI Architecture

This page describes how the SSL Vision Processor GUI is built: the Go host, the browser interface it serves, and how
both fit around the camera processing done by ssl-vision-processor. It's written for anyone about to change the GUI.
If you just want to run it, see the [README](README.md). If you want to build and test it, see
[DEVELOPMENT.md](DEVELOPMENT.md).

The page starts with where the GUI sits on a field, then walks through the host process, its state, the network,
and the browser. It ends with the rules that hold the code together and what isn't built yet. The C++
ssl-vision-processor and the Python scripts in `python/` are covered by the [root README](../README.md), not here.

## Where the GUI Fits

A field runs one ssl-vision-processor per camera. Each one reads its camera, finds the robots and the ball, and
publishes detections to the league's vision [multicast](https://en.wikipedia.org/wiki/Multicast) group, where teams,
autorefs and the game controller read them. Before it can do that, each ssl-vision-processor needs the field
geometry, so it can calibrate its camera against the real field lines.

The GUI is the piece that owns that geometry. It's one program, `ssl-vision-processor-gui`, that:

- holds the field dimensions and every camera's settings in one file, `vision.yml`
- publishes the field geometry to the vision group once a second
- hears each camera's calibration and republishes it, or a locked one in its place
- serves a browser interface to set all of this up, with live video and a live view of the field

```mermaid
graph LR
    VP1["ssl-vision-processor cam 1"]

    subgraph Host machine
        VP0["ssl-vision-processor cam 0"]
        FS[("shared filesystem\nimg/, config.yml")]
    end

    GUI["gui host\nssl-vision-processor-gui"]
    MC(("multicast\n224.5.23.2:10006"))
    Browser["Browser UI"]

    VP0 -->|"detections, calibration,\nannounce"| MC
    VP1 -->|"detections, calibration,\nannounce"| MC
    MC --> GUI
    GUI -->|"field template,\nmerged wrapper packet"| MC
    MC -->|"field template"| VP0
    MC -->|"field template"| VP1
    VP0 -.-> FS
    GUI -.-> FS
    Browser --> GUI
    GUI --> Browser
```

**The GUI never talks to an ssl-vision-processor directly.** Both only speak to the multicast group, the same way
any other league program would. From a camera's point of view, the GUI is just another sender of geometry, which is
why it could replace the older `python/geom_publisher.py` without any change to the camera side. (That script still
exists: `setup.sh` and a few Python tools use it, so it stays.) The browser talks to the GUI over HTTP and a
[WebSocket](https://en.wikipedia.org/wiki/WebSocket).

There are two exceptions, both for cameras on the GUI's own machine. The GUI writes each local camera's `config.yml`,
and reads the debug images it saves. With `-runCameras` it also starts and restarts those cameras' processes itself.

All the calibration math lives in C++, in ssl-vision-processor. The GUI only does bookkeeping: merging calibrations,
laying out the field lines from the dimensions, and publishing the result. An earlier design split this across a Go
host and a Python service; once it was clear the Python side did no math, it was folded into the one Go program.

## The Host Process

`ssl-vision-processor-gui` is one process. `cmd/ssl-vision-processor-gui/main.go` wires it together and runs these
loops side by side:

```mermaid
graph TD
    main["main() / run()"]
    http["HTTP server\ngoroutine"]
    vision["vision multicast\ngoroutine"]
    gc["game controller multicast\ngoroutine"]
    tracker["autoref tracker multicast\ngoroutine"]
    publish["geometry publish loop\ngoroutine, 1Hz"]
    watch["vision.yml watcher\ngoroutine, 1Hz"]
    house["housekeeping loop\ngoroutine, 1Hz"]
    procs["supervisor, -runCameras only\ngoroutine"]
    live["live field publish loop\ngoroutine, 60Hz while watched"]

    main --> http
    main --> vision
    main --> gc
    main --> tracker
    main --> publish
    main --> watch
    main --> live
    main --> house
    main --> procs
    vision -- "Absorb(calib)" --> Geometry
    publish -- "Encoded()" --> Geometry
    http -- "reads/writes" --> Store
    watch -- "checkDisk()" --> Store
    Store -- "ApplyConfig / SetLocked" --> Geometry
    house -- "addresses, interfaces" --> vision
    house -- "addresses, interfaces" --> gc
    house -- "addresses, interfaces" --> tracker
    Store -- "Sync" --> procs
```

The host claims its HTTP port first, and starts nothing else if it can't. Two pieces of state are shared by
everything: the config store (`*config.Store`) and the live geometry (`*geometry.Geometry`), each guarded by its own
mutex. **The store pushes into the geometry, never the other way around.**

The housekeeping loop follows the machine and the network: interfaces coming and going, a suspend, a changed height
table. It also publishes status to the browsers. It has its own clock, so a slow step there can never delay the
geometry going out. An edited address applies at once; housekeeping catches everything else within a second.

Shutdown is graceful. `SIGINT` or `SIGTERM` cancels a shared context, the HTTP server drains the requests in flight,
and `main` waits for every loop to finish.

### Packages

| Package                                      | What it does                                                                                                                |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `cmd/ssl-vision-processor-gui`               | Flags, wiring, HTTP handlers and routes, and the WebSocket topic list.                                                      |
| `internal/config`                            | `vision.yml`: the working document, save and load, locked calibrations, the disk watcher, and generated `config.yml` files. |
| `internal/defaults`                          | Files built into the binary, so it needs nothing beside it: the rulebook fields and the robot height table.                 |
| `internal/geometry`                          | The live field template, the published calibrations, and the 1Hz publish loop. Holds no file state.                         |
| `internal/multicast`                         | The vision, game controller, autoref tracker and video sockets: interfaces, reopening, retrying, suspend detection.         |
| `internal/api`                               | Route registration, and the OpenAPI spec built from the handlers' own types and doc comments.                               |
| `internal/hub`                               | Topic publish/subscribe inside the process, and the `/ws` WebSocket handler.                                                |
| `internal/httpjson`                          | The JSON error body and its codes.                                                                                          |
| `internal/origins`                           | Which browser pages and host names may use the API.                                                                         |
| `internal/alerts`                            | Every problem the host can see: which, how serious, and the facts behind each.                                              |
| `internal/discovery`                         | The ssl-vision-processors heard announcing themselves.                                                                      |
| `internal/livefield`                         | The latest detection frame per camera and tracked frame per autoref, for the Live Field page.                               |
| `internal/detections`                        | Which camera IDs the vision group carries, from which sender, at what rate.                                                 |
| `internal/referee`                           | The current match's teams, from the game controller, and their robot heights.                                               |
| `internal/peers`                             | Names each sender, and notices when two of them claim the same thing.                                                       |
| `internal/snapshot`                          | Lists and serves the debug images a local camera saves.                                                                     |
| `internal/video`                             | Live video: each camera's H.264 stream relayed to browsers.                                                                 |
| `internal/supervisor`                        | `-runCameras`: runs every camera's ssl-vision-processor, and restarts it when it has to.                                    |
| `internal/v4l`                               | Lists this machine's capture devices, for the camera device picker.                                                         |
| `internal/logging`                           | Logging to the console and a rotating file, with recent records kept in memory for the log panel and system report.         |
| `internal/buildinfo`                         | What the binary was built from: the git state of this repository and of `proto/`.                                           |
| `internal/vision`, `internal/gamecontroller` | Generated protobuf code, not committed. See [Generated Code](#generated-code).                                              |
| `frontend`                                   | The browser interface: Svelte 5 and TypeScript, built into the binary.                                                      |

### Libraries

The host leans on the standard library and a short list of dependencies:

- **HTTP:** Go's own `net/http`, with no router library. Routes are patterns like `"GET /api/health"`, and
  `r.PathValue(...)` reads their `{wildcard}` parts.
- **WebSocket:** [gorilla/websocket](https://github.com/gorilla/websocket).
- **Multicast:** plain sockets, through `go-reuseport` and `golang.org/x/net/ipv4`. Most league Go tools use
  ssl-go-tools' `sslnet` instead, but it couldn't do what the host needs: it crashed when no interface was usable,
  listened on one interface at a time, mixed groups that share a port, and leaked sockets. It's also GPL-3.0, and
  this repository is Apache-2.0, so **don't import or copy code from ssl-go-tools.**
- **Protobuf:** `google.golang.org/protobuf`, with `protojson` for anything that goes to a browser (see
  [Protobuf and JSON](#protobuf-and-json)).

## Field Geometry and Calibrations

`internal/geometry` holds one `SSL_WrapperPacket`: the field template, plus one calibration per camera. This is
exactly what the host multicasts once a second. A camera's published calibration is its **locked** one if it has
one, and otherwise the latest one heard from that camera.

```mermaid
graph LR
    Absorb["Absorb(calib)\nfrom multicast"] -->|"validated"| State[("Geometry\n(wrapper + encoded)")]
    Store["config.Store\n(working document)"] -->|"ApplyConfig, SetLocked, Unlock"| State
    State -->|"Encoded()"| Multicast["vision multicast"]
    State -->|"Snapshot() -> protojson"| API["GET /api/geometry"]
```

The geometry keeps a cached encoding next to the message, behind its mutex. Encoding a protobuf message writes to the
message's internal size cache, so even reading it out is a write. `Absorb` re-encodes after each change; the publish
loop and the WebSocket only ever send the cached bytes. Anyone who needs the message itself gets a copy from
`Snapshot()`.

### Locking

Why lock a calibration at all? An ssl-vision-processor only skips calibrating at startup if the geometry packet it
hears already holds a calibration for its camera. Publishing a locked calibration is what lets either side restart
without the camera recalibrating. **Calibrations are locked explicitly, never saved automatically.** Unlocking stops
publishing that camera's calibration. A camera that's already running keeps the model it has, since the protocol has
no way to ask for a live recalibration, so it recalibrates on its next restart.

### Validation

Every calibration heard is checked before it touches the stored state:

- **Complete:** the SSL messages are proto2, with about a dozen required fields. A calibration missing one is logged
  and dropped (`proto.CheckInitialized`). Merging it first would leave a message the host can no longer encode.
- **Plausible:** every number finite, a positive focal length, a unit rotation, a non-empty image, and a camera that's
  above the field (`geometry.CheckCalibration`). Because the host republishes what it hears, and a camera that hears a
  calibration for itself uses it, one bad packet would otherwise stop that camera until someone unlocked it by hand.

### Field Coordinates

Positions are in millimeters. The origin is the center of the field, `+x` points toward the right goal, and `+y`
toward the top touchline, the same as the SSL vision protocol. Field markings are generated from the dimensions
(`internal/geometry/field.go`), and lines the physical field doesn't have are left out, since publishing a line the
camera can't see disturbs its calibration.

`field_length` always means the full field. `layout.camera_count` (1, 2 or 4) splits the field into regions, halving
it along its length for each doubling, and a camera's ID picks its region, as in
[`camera_ids.png`](../camera_ids.png). A physical half field is entered as the full field it's half of, with its
cameras covering half the regions (one camera is region 0 of 2). `layout.half_field` records that, and only the GUI
reads it, to show the field as the user set it up.

## Configuration

`vision.yml` is the one file the host owns. It holds:

- the field template
- `defaults`, settings every camera shares, in ssl-vision-processor's own `config.yml` layout
- `cameras`, keyed by camera ID: each camera's own overrides, the corner picker's `seed`, an optional locked
  `calibration`, and a GUI-only video `display` orientation
- `layout`, `teams`, `tracker`, `host` and `competitionField`, which only the host reads

The file is machine-written, so comments in it aren't kept on save. `config/vision.yml` at the repository root is a
commented reference.

### Working Copy and Disk Copy

`config.Store` keeps two copies of the document: the working copy, and the copy last loaded from or saved to disk.
**Edits from the browser replace the working copy and apply live, right away.** Save writes the working copy to disk.
The difference between the two is what the browser shows as unsaved changes, and which page each belongs to puts the
asterisks on the tabs.

```mermaid
sequenceDiagram
    participant Browser
    participant Store as config.Store
    participant Geometry
    participant Disk as vision.yml
    participant VP as ssl-vision-processor

    Browser->>Store: PUT /api/config (working document)
    Store->>Geometry: ApplyConfig, SetLocked
    Store->>VP: regenerate config.yml (local cameras)
    Geometry-->>VP: SSL_WrapperPacket (multicast)
    Browser->>Store: POST /api/config/save
    Store->>Disk: atomic write
    Note over Store,Disk: the watcher polls once a second and records<br/>any change it did not write itself
    Store-->>Browser: config.state (WebSocket)
```

A watcher checks the file once a second. If something else changed it, the browser offers to load the new file or
keep the working copy.

Every write carries a revision, and a write from a page that's behind is refused, so two open pages can't silently
overwrite each other. The working copy lives in the host, so a host restart loses what wasn't saved. Each start has
its own `run` ID, and revisions start at random, so a page always notices the restart. A page that had unsaved changes
then shows the host's document and asks whether to put its own back. Once one page has, the others stop asking.

Every number in the free-form blocks is normalized to an integer or a float. The browser sends every number as a JSON
float and YAML reads integers as integers, so without this every edit would show changes like `1920 -> 1920`.

### First Run

A host with no config creates one, from the fields and robot heights built into the binary (`internal/defaults`). The
new file has `first_run: true`, and **while it's set, the host publishes nothing on the vision group.** That makes it
safe to try the GUI on a live network: nobody hears about a field nobody has confirmed. The first successful save
removes the flag. The host owns it: edits can't change it, and a save that fails to reach the disk leaves it set.

### One Flat Folder

Every config file lives in one folder, `-configDir`. The API has no authentication, so it must not be able to write
anywhere the host can. Every file name it takes goes through `config.ValidName`: one path component, not hidden,
ending in `.yml` or `.yaml`. That covers load, Save As, a camera's `config_path`, and `bot_heights_file`. Load
counts as a write too, since it changes where the next save goes. Command line flags can name any path, since whoever
starts the host already has that access.

### Each Camera's config.yml

ssl-vision-processor doesn't take its configuration over the network yet. Until it does, each local camera with a
`config_path` gets its `config.yml` **generated** from `vision.yml`: `defaults` merged with the camera's own settings,
plus `cam_id`, `camera_amount` and `line_corners`, which the host works out. The file is rewritten on every change
that alters it, and says at the top that it's generated.

ssl-vision-processor reloads `thresholds`, `tracking`, `color` and `debug` from the file within a second. It reads
`geometry`, `camera`, `network` and `stream` only at startup.

The Camera page edits a camera's `camera:` block, with ssl-vision-processor's own fallbacks shown. A new config's
driver is `DUMMY`, the protocol's "no camera". Controls follow the driver, and validation refuses what
ssl-vision-processor would misread, such as an unknown driver. `camera.exposure` is microseconds in `vision.yml` for
every driver; the host converts it to each driver's own unit when it writes `config.yml`
(`internal/config/exposure.go`).

## Running Cameras Locally

Events run each ssl-vision-processor as its own service. A student lab with one webcam doesn't want to, so
`-runCameras` has the host run every camera itself (`internal/supervisor`). It's all or nothing: in this mode every
camera is local, and gets a `config_path` (`cam<id>.yml`) if it has none.

The host looks for `ssl-vision-processor` on `PATH` once, at startup, and exits if it isn't there. There's no flag to
name another binary: to run your own build, put it first on `PATH`. Each process runs in its own folder,
`run/cam<id>` in the host's state folder, with an `img` link to its own folder of debug images. That keeps the files
each camera writes apart, since not all of them carry the camera ID.

The supervisor follows the store like any other subscriber. On each change it renders every camera's config and
compares it with what that process started with:

- a setting ssl-vision-processor reloads, or one only the host reads: nothing more to do
- anything else, including settings it doesn't know: restart that camera, once edits have been quiet for a second
- a change to the field: restart every camera, unlocking each one's calibration while it's stopped, so it calibrates
  against the new field

A camera isn't started while it has no driver chosen (state `no_camera`), or while a camera with a lower ID uses the
same capture device (state `conflict`). Both raise an alert, and the camera starts on its own once it's fixed. A
process that exits is started again, waiting longer after each crash in a row, up to 30 seconds.

Each process gets its own process group, so Ctrl-C in a terminal reaches only the host, and dies with the host.
Stopping one is `SIGTERM`, then `SIGKILL` after 3 seconds, since ssl-vision-processor only checks for `SIGTERM`
between frames.

## The Network

### Sockets

The host has a socket for each league group it uses: vision, game controller, and the autoref tracker, plus one per
camera for live video while someone watches. Each is a `multicast.Endpoint`.

- **Vision and game controller** use `defaults.network`, the same addresses every ssl-vision-processor reads.
- **The autoref tracker** uses `tracker`, which only the host reads.
- **Interfaces** come from `host.interfaces`: `auto` uses every interface that's up, has an IPv4 address and supports
  multicast, skipping loopback and virtual ones like Docker bridges and VPNs. With nothing else, it falls back to
  loopback if multicast is on there.

A multicast address joins the group. Any other IPv4 address, normally a
[broadcast](https://en.wikipedia.org/wiki/Broadcast_address) address for switches that drop multicast, listens on the
port instead. Each socket hears only the group it joined, on every interface in use at once, and sends from each
interface.

**Endpoints heal themselves.** An address change reopens the sockets at once. If a socket can't be fully set up (no
usable interface, a failed join, an interface that went away), the endpoint reports why in its status, which the
Network page shows, and retries every 5 seconds. The host also notices a suspend, by comparing a clock that keeps
counting while suspended with one that doesn't, and reopens everything.

### Senders and Conflicts

The host ignores its own packets when they loop back, by the address each socket sends from. Everything else is told
apart by IP and port, so two programs on one machine count as two senders.

`internal/peers` watches who sends each camera's calibration, detections and video, each instance name, the game
controller's referee messages, and the field geometry, which only one host should publish. When a second sender
claims the same thing, the host logs it, with each sender's address and hostname, and raises a `sender_conflict`
alert. How serious it is depends on what's claimed, and every kind is an error on a competition field. The teams come
from the first game controller heard, until it's been silent for 3 seconds.

### Discovery

Each ssl-vision-processor announces itself on the vision group about once a second: an `SSL_WrapperPacket` with its
`config` set. `internal/discovery` keeps the latest announce for each instance name, live while heard within 3
seconds, and forgotten after 30. **Discovery keys on `config` being present, never on `source`:** the host's own
geometry packets carry the same `source`.

## The Browser Interface

The host serves everything the browser needs on one port: the frontend itself, a JSON API, the `/ws` WebSocket for
live state, `/ws/video/{id}` for each camera's video, and the debug images.

### HTTP API

Every route is registered in `cmd/ssl-vision-processor-gui/routes.go` through `internal/api`, which builds an
[OpenAPI](https://www.openapis.org/) 3.1 spec from each handler's input and output types and its doc comment. The
host serves the spec at `/api/openapi.json`, and a reference page for it at `/api/docs`, linked from the GUI's
settings menu. The frontend's API types are generated from that same spec, so the browser and the host can't drift
apart.

A handler takes one input struct and returns one output. Input fields tagged `path:`, `query:` or `header:` are
parameters, and the rest is the JSON body. Each route lists the error codes it can return, and the tests fail if a
route answers one it doesn't list.

Every error is JSON: `{"error": code, "message": text, "issues": [...]}`. Clients branch on `error`. Request bodies
are refused if they hold a key the host doesn't know, so a misspelled key fails loudly instead of resetting the value
it meant.

The config routes use the document's revision as their [ETag](https://en.wikipedia.org/wiki/HTTP_ETag). `PUT
/api/config` replaces the whole working document; `PATCH` merges into it
([RFC 7396](https://www.rfc-editor.org/rfc/rfc7396)), which is safer for a client that doesn't model every key.

An unrouted `/api/...` path returns 404, rather than falling through to the frontend and answering with a page of
HTML. Every other path serves the frontend, falling back to `index.html` for the browser's own routes.

### Who Can Use It

**There is no authentication.** Anyone who can reach the port can administer the host, including another team on a
venue network. What the host does check:

- **Origins** (`internal/origins`): a page from another site can't change anything or open a WebSocket. In a lab,
  pages from the local network are allowed (`localhost`, private addresses, `.local` names). On a competition field,
  only the host's own pages and the `-allowOrigin` list.
- **Host names:** every request must name the host by something it is, such as an IP address, its hostname, or an
  `-allowHost` alias. This stops [DNS rebinding](https://en.wikipedia.org/wiki/DNS_rebinding).

### WebSocket Topics

`/ws` is one connection carrying a publish/subscribe protocol (`internal/hub`):

```json
// client -> server
{ "action": "subscribe",   "topic": "geometry.state" }
{ "action": "unsubscribe", "topic": "geometry.state" }
// server -> client
{ "topic": "geometry.state", "data": { /* protojson */ } }
{ "error": "unknown_topic", "message": "...", "topic": "geomtry.state" }
```

A new subscriber gets the topic's latest value at once, then every later one. The topics are listed once, in
`cmd/ssl-vision-processor-gui/topics.go`, which also feeds `GET /api/topics`, the API reference, and the frontend's
types.

| Topic              | What it carries                                                                           | When                                                  |
| ------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `geometry.state`   | The published `SSL_WrapperPacket`                                                         | Every second                                          |
| `config.state`     | The revision, the unsaved changes, a change on disk, and each camera's calibration status | On every change, and every second                     |
| `network.state`    | Each socket's address and status, and what it has heard                                   | Every second, and on config changes                   |
| `processes.state`  | The cameras the host runs itself (`-runCameras`); empty otherwise                         | On every change, and every second                     |
| `live-field.state` | The latest detection frame per camera and tracked frame per autoref                       | Up to 60 Hz while someone watches, with something new |
| `instances.state`  | Every ssl-vision-processor heard announcing itself                                        | Every second, and on config changes                   |
| `alerts.state`     | Every problem the host sees, with a code, a severity and the facts behind it              | Every second, and on config changes                   |

**A slow client only ever sees the latest value.** Every channel on the way out, from a topic's subscriber channel
to a connection's outbound queue, holds one value and drops the older one for the newer. Nobody builds up a backlog
of stale state. Unsubscribing closes that topic's channel, which is what ends its forwarding goroutine.

The hub pings each connection about once a minute and sets read and write deadlines, so a client that vanishes
without closing (a laptop lid, dead wifi) is noticed and cleaned up.

The host decides which alerts exist and how serious they are; the browser words them by `code`, falling back to the
host's `message` for a code it doesn't know.

### Live Video

Each ssl-vision-processor streams H.264 over [RTP](https://en.wikipedia.org/wiki/Real-time_Transport_Protocol) to its
own multicast group, `224.5.23.100 + camera ID` on port 10100 by default. `internal/video` relays it to the browser
without re-encoding: packets are put back together into frames, packed as fragmented MP4, and sent over
`/ws/video/{id}` for the browser's [Media Source Extensions](https://en.wikipedia.org/wiki/Media_Source_Extensions) to
play. A camera's socket opens on its first viewer and closes 5 seconds after its last.

After a lost packet, frames are skipped until the next keyframe, since the ones between can't be decoded. A viewer
that falls behind skips ahead to the next keyframe too. A grid of cameras can ask for keyframes only, about one a
second. The host's cost is about 1% of a core per watched stream; the browser's decoding is the real cost.

This was chosen over WebRTC because latency doesn't matter for setup, and it avoids Firefox's limits on WebRTC H.264.

### Debug Images

The corner picker needs full-resolution stills from the camera, which the video stream isn't. Those come from the
debug images ssl-vision-processor saves to its `img/` folder, which `internal/snapshot` lists and serves. **This only
works for a camera on the host's own machine,** since the two share a filesystem. Path segments are checked against a
strict set of characters before they reach the filesystem, so a request can't list or read anything else.

## The Frontend

The frontend is [Svelte 5](https://svelte.dev/) and TypeScript, built with Vite and compiled into the host binary.

- **State uses Svelte's runes, not stores.** Shared state is a module-level `$state` object, such as `config` in
  `config.svelte.ts`. Components bind straight into `config.doc`, and one effect notices any change and sends it to
  the host, so no component has to remember to save.
- **Live state comes from the WebSocket** through `bus.svelte.ts` (`topicState`, `onTopic`), typed by the host's
  topic list.
- **The API is called through `lib/api.ts`,** a client typed by the generated spec, with the types imported by name
  from `lib/apiTypes.ts`. There are no hand-written copies of the host's types or hand-written URLs.
- **The interface is built from [Flowbite Svelte](https://flowbite-svelte.com/) components,** laid out with Tailwind,
  with colors from the theme tokens in `src/app.css` (matched to the SSL Game Controller), never hex values in
  components. Settings forms are
  `FormRow` rows inside a `SettingsCard`. Drawing is the exception, written by hand: the YUV plane, the weight
  triangle, the corner overlay and the field sketches.
- **The words live apart from the components,** one file per page in `lib/text/`, so they can be edited (and later
  translated) without touching the components. See its [README](frontend/src/lib/text/README.md).
- **Logic lives in plain `.ts` modules,** tested on their own, and components keep only the wiring.

The frontend's own layout and scripts are in its [README](frontend/README.md).

## Rules That Hold It Together

A few rules aren't obvious from any one file, but the design depends on them.

### Protobuf and JSON

The SSL messages are **proto2**. Every field is a pointer, and most are required. Read them through the generated
`Get...()` methods, which are safe on nil, and write them with `proto.String(...)`, `proto.Float32(...)` and the like.
A required field left unset makes encoding fail, and the host relies on that.

Anything sent to a browser is JSON from **`protojson`, never `encoding/json`** on a generated message.
`encoding/json` compiles and seems to work, then writes enums as numbers and mishandles `oneof` fields. The multicast
wire is the one place raw protobuf goes out, because that's the SSL protocol.

The API spells protobuf fields two ways. `/api/geometry` and `geometry.state` use protojson's names
(`pixelImageWidth`), while the config document keeps proto field names (`pixel_image_width`), as `vision.yml` stores
them.

### HTTP Server

- **`ReadHeaderTimeout` is set, and `WriteTimeout` must not be.** A write timeout is a deadline on the whole response,
  and would cut every WebSocket and video stream after that many seconds.
- **Routes match by how specific they are, not the order they were added.** `/api/` is registered as a catch-all 404
  for exactly that reason.
- **Every route goes through `internal/api`,** so the spec stays complete.

### Generated Code

The protobuf code (`internal/vision`, `internal/gamecontroller`, `frontend/src/proto`), the OpenAPI spec, the
frontend's API types, and the API reference page are all generated by `make`, and none of them are committed. `buf`
reads the `proto/` submodule directly, so there's no copy of the definitions to drift, and both of its plugins run
locally, so generating needs no network.

`frontend/dist/.gitkeep` is the one exception that stays committed: the host is compiled before the frontend's first
build (to write the spec the frontend is typed from), and Go's `embed` fails without a file in `dist/`.

**Anything shipped is built with `CGO_ENABLED=0`** (`make release`). A normal build under nix links against a
`/nix/store` path that doesn't exist on anyone else's machine.

## Not Yet Built

These are planned or open, and the code is shaped around them:

- **A discovery page.** The host hears every ssl-vision-processor's announce, but no page shows them yet, and nothing
  compares an announced config with the one it should have.
- **Sending configuration over the network.** Today a local camera's configuration is a generated `config.yml`. The
  plan is for the host to push each camera the difference between what it announces and what it should run, which
  needs an endpoint in ssl-vision-processor, and a way to ask a running camera to recalibrate.
- **A first name for a new camera.** Each announce names its instance, but once configuration comes over the
  network there's no local file to name a camera that has never been set up.
- **What an announce carries.** It's built once at startup, and sent between frames, so a camera whose capture blocks
  never announces, and a reloaded config isn't reflected. Whether it should carry a camera's full current config,
  which pushing a difference needs, is still open.
- **Debug images from other machines.** Live video already works across the network; the full-resolution stills the
  corner picker needs don't.
- **Translation (i18n), planned for v2.1.** Every user-facing string moves to a catalog per language, looked up by
  key. Until then the GUI is English, with its text kept together in `lib/text/`.
