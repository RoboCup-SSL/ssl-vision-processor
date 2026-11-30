// The Camera Settings tab's rules (CameraPanel.svelte): what it says about
// the supervised process, the device path and the resolution, and how its
// white balance modes map onto the camera: block.
import type { ProcessStatus } from "../processes.svelte";
import type { VideoDevice, WhiteBalance } from "../cameraSettings.svelte";
import { camera as text } from "../text/camera";

// One line under the process badge: the most pressing of these.
export function processMessage(
  proc: ProcessStatus | undefined,
  restartError: string | null,
): { text: string; error: boolean } {
  if (!proc) return { text: "", error: false };
  if (restartError) return { text: restartError, error: true };
  if (proc.state === "no_camera")
    return { text: text.process.noCamera, error: false };
  if (proc.conflict)
    return { text: text.process.conflict(proc.conflict), error: true };
  if (proc.pendingKeys.length > 0)
    return { text: text.process.pending(proc.pendingKeys), error: false };
  if (proc.crashes > 0)
    return { text: text.process.crashes(proc.crashes), error: true };
  if (proc.lastExit)
    return { text: text.process.lastExit(proc.lastExit), error: false };

  return { text: "", error: false };
}

// The path OpenCV opens: the device set, else /dev/video{id}.
export function effectivePath(device: string | undefined, id: number): string {
  return device ?? `/dev/video${String(id)}`;
}

// Notes about the path, given what the host lists.
export function pathNotes(path: string, devices: VideoDevice[]): string[] {
  const notes = [...text.path.notes];
  const found = devices.find((d) => d.path === path);

  if (found?.kind === "by-id") notes.push(text.path.byId);
  if (found?.kind === "by-path") notes.push(text.path.byPath);
  if (!found && devices.length > 0 && path.startsWith("/dev/"))
    notes.push(text.path.notOnHost);

  return notes;
}

// /dev/videoN can change between boots.
export function pathWarnings(path: string): string[] {
  return /^\/dev\/video\d+$/.test(path) ? [text.path.unstable] : [];
}

// Why a typed resolution can't be used, or null. 0 x 0 is the driver's own.
export function sizeProblem(width: number, height: number): string | null {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 0 ||
    height < 0
  )
    return text.resolution.notWhole;

  if ((width === 0) !== (height === 0)) return text.resolution.setBoth;

  return null;
}

// The white balance choices: a driver's OUTDOOR and INDOOR profiles, plain
// auto on a driver without them, or manual red and blue gains.
export type WBMode = "OUTDOOR" | "INDOOR" | "auto" | "manual";

export function whiteBalanceMode(wb: WhiteBalance, profiles: boolean): WBMode {
  if (typeof wb === "object") return "manual";

  return profiles ? wb : "auto";
}

// The camera: value for a mode. Auto is OUTDOOR, which a driver without
// profiles reads as plain auto.
export function whiteBalanceFor(
  mode: WBMode,
  manual: { red: number; blue: number },
): WhiteBalance {
  if (mode === "manual") return { ...manual };

  return mode === "auto" ? "OUTDOOR" : mode;
}
