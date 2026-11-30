// Starts the Go host for the e2e tests on a scratch copy of the server test
// fixture, so a test can never write to a tracked file, with sample debug
// snapshots for camera 0. The binary is
// GUI_BIN, which `make e2e` builds.
//
// serve.mjs <port> [--first-run] [--run-cameras] [--dir <folder>]
//   --first-run    a config the host would have just created itself
//   --run-cameras  -runCameras, with no camera selected and a stand-in
//                  ssl-vision-processor, which crashes while <folder>/crash exists
//   --dir          the host's folder: kept, so a host restarted there goes on
//                  with its files
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [port = "8096", ...args] = process.argv.slice(2);
const firstRun = args.includes("--first-run");
const runCameras = args.includes("--run-cameras");
const givenDir = args.includes("--dir") && args[args.indexOf("--dir") + 1];
const bin = process.env["GUI_BIN"];

if (!bin) {
  console.error("GUI_BIN is not set; run `make e2e` from gui/");
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const dir = givenDir || mkdtempSync(join(tmpdir(), "vision-gui-e2e-"));
const config = join(dir, "vision.yml");
copyFileSync(join(repo, "robot-heights.yml"), join(dir, "robot-heights.yml"));

// The fixture uses the league's default vision and game controller groups,
// where this host would publish the fixture's calibrations to every real
// GUI host and ssl-vision-processor on the network. A private group and ports
// keep it to itself; the tracker and video groups too, which it only hears.
const octet = () => 1 + Math.floor(Math.random() * 254);
const prefix = `239.255.${String(octet())}.`;
const group = `${prefix}${String(octet())}`;
const base = 20000 + Math.floor(Math.random() * 20000);
const fixture = readFileSync(
  join(repo, "gui/internal/config/testdata/vision.yml"),
  "utf8",
);
const isolated = fixture.replace(
  /^defaults:\n/m,
  `defaults:\n  network:\n    vision_ip: ${group}\n    vision_port: ${String(base)}\n    gc_ip: ${group}\n    gc_port: ${String(base + 1)}\n  stream:\n    ip_base_prefix: "${prefix}"\n    port: ${String(base + 3)}\n`,
);

if (isolated === fixture) {
  console.error("serve.mjs: no defaults: block in the fixture to isolate");
  process.exit(1);
}

let text = `${isolated}\ntracker:\n  ip: ${group}\n  port: ${String(base + 2)}\n`;
if (firstRun) text += "first_run: true\n";
if (runCameras) text = text.replace("driver: OPENCV", "driver: DUMMY");

if (!existsSync(config)) writeFileSync(config, text);
console.error(
  `e2e host: vision ${group}:${String(base)}, game controller ${group}:${String(base + 1)}`,
);

// Debug snapshots for camera 0, as ssl-vision-processor writes them: the corner
// picker's calibration input, a calibration view and a detection view.
const img = join(dir, "img");
mkdirSync(img, { recursive: true });
for (const view of ["geomcalib_input", "pixels", "flat"]) {
  copyFileSync(join(repo, "line_corners.png"), join(img, `0.${view}.png`));
}

const env = { ...process.env };

if (runCameras) {
  const path = join(dir, "bin");
  mkdirSync(path, { recursive: true });
  writeFileSync(
    join(path, "ssl-vision-processor"),
    `#!/bin/sh
echo "stand-in running $1"
if [ -e "${dir}/crash" ]; then
  echo "VIDIOC_REQBUFS: Device or resource busy" >&2
  exit 1
fi
trap 'exit 0' TERM
while :; do sleep 0.1; done
`,
    { mode: 0o755 },
  );
  env["PATH"] = `${path}${delimiter}${env["PATH"] ?? ""}`;
  env["XDG_STATE_HOME"] = join(dir, "state");
}

const host = spawn(
  bin,
  [
    "-address",
    `127.0.0.1:${port}`,
    "-configDir",
    dir,
    "-configFile",
    "vision.yml",
    "-imgDir",
    img,
    "-logFile",
    "",
    "-logLevel",
    "Warn",
    ...(runCameras ? ["-runCameras"] : []),
  ],
  // Its own process group: Playwright signals this script's group, and a
  // second signal (that one plus the forwarded one) makes the host quit
  // without its clean shutdown, losing make e2e-cover's coverage.
  { cwd: repo, env, stdio: "inherit", detached: true },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    host.kill(signal);
  });
}

host.on("exit", (code) => {
  process.exit(code ?? 0);
});
