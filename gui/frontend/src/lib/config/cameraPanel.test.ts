import { describe, expect, it } from "vitest";
import type { ProcessStatus } from "../processes.svelte";
import type { VideoDevice } from "../cameraSettings.svelte";
import { camera as text } from "../text/camera";
import {
  effectivePath,
  pathNotes,
  pathWarnings,
  processMessage,
  sizeProblem,
  whiteBalanceFor,
  whiteBalanceMode,
} from "./cameraPanel";

function proc(over: Partial<ProcessStatus> = {}): ProcessStatus {
  return {
    cameraId: 0,
    configPath: "/x/cam0.yml",
    crashes: 0,
    output: [],
    pendingKeys: [],
    restarts: 0,
    since: "2026-11-29T00:00:00Z",
    state: "running",
    ...over,
  };
}

function device(path: string, kind: VideoDevice["kind"]): VideoDevice {
  return { path, kind, name: "Webcam" } as VideoDevice;
}

describe("processMessage", () => {
  it("says nothing without a process, or when all is well", () => {
    expect(processMessage(undefined, "boom")).toEqual({
      text: "",
      error: false,
    });
    expect(processMessage(proc(), null)).toEqual({ text: "", error: false });
  });

  it("puts the most pressing first", () => {
    const everything = proc({
      state: "no_camera",
      conflict: "another host",
      pendingKeys: ["camera.exposure"],
      crashes: 3,
      lastExit: "exit status 1",
    });

    expect(processMessage(everything, "refused")).toEqual({
      text: "refused",
      error: true,
    });
    expect(processMessage(everything, null)).toEqual({
      text: text.process.noCamera,
      error: false,
    });
    expect(processMessage({ ...everything, state: "running" }, null)).toEqual({
      text: text.process.conflict("another host"),
      error: true,
    });
    expect(
      processMessage(
        { ...everything, state: "running", conflict: undefined },
        null,
      ),
    ).toEqual({
      text: text.process.pending(["camera.exposure"]),
      error: false,
    });
    expect(processMessage(proc({ crashes: 3, lastExit: "x" }), null)).toEqual({
      text: text.process.crashes(3),
      error: true,
    });
    expect(processMessage(proc({ lastExit: "exit status 1" }), null)).toEqual({
      text: text.process.lastExit("exit status 1"),
      error: false,
    });
  });
});

describe("device path", () => {
  it("is the device set, else /dev/video{id}", () => {
    expect(effectivePath("/dev/v4l/by-id/cam", 2)).toBe("/dev/v4l/by-id/cam");
    expect(effectivePath(undefined, 2)).toBe("/dev/video2");
  });

  it("notes a stable name the host lists", () => {
    const devices = [
      device("/dev/v4l/by-id/usb-cam", "by-id"),
      device("/dev/v4l/by-path/usb-1", "by-path"),
    ];
    expect(pathNotes("/dev/v4l/by-id/usb-cam", devices)).toContain(
      text.path.byId,
    );
    expect(pathNotes("/dev/v4l/by-path/usb-1", devices)).toContain(
      text.path.byPath,
    );
  });

  it("notes a /dev path the host doesn't list, once it lists any", () => {
    const devices = [device("/dev/video0", "node")];
    expect(pathNotes("/dev/video9", devices)).toContain(text.path.notOnHost);
    expect(pathNotes("/dev/video9", [])).not.toContain(text.path.notOnHost);
    // A file, not a device.
    expect(pathNotes("/data/match.mp4", devices)).not.toContain(
      text.path.notOnHost,
    );
  });

  it("always starts with the general notes", () => {
    expect(
      pathNotes("/dev/video0", []).slice(0, text.path.notes.length),
    ).toEqual([...text.path.notes]);
  });

  it("warns only for a /dev/videoN name", () => {
    expect(pathWarnings("/dev/video0")).toEqual([text.path.unstable]);
    expect(pathWarnings("/dev/video12")).toEqual([text.path.unstable]);
    expect(pathWarnings("/dev/v4l/by-id/usb-cam")).toEqual([]);
    expect(pathWarnings("/dev/video0-index1")).toEqual([]);
  });
});

describe("sizeProblem", () => {
  it.each([
    [640, 480, null],
    [0, 0, null],
    [640, 0, text.resolution.setBoth],
    [0, 480, text.resolution.setBoth],
    [640.5, 480, text.resolution.notWhole],
    [-1, 480, text.resolution.notWhole],
    [NaN, 480, text.resolution.notWhole],
  ])("%s x %s: %s", (w, h, problem) => {
    expect(sizeProblem(w, h)).toBe(problem);
  });
});

describe("white balance", () => {
  it("shows manual gains as manual, whatever the driver", () => {
    expect(whiteBalanceMode({ red: 1, blue: 2 }, true)).toBe("manual");
    expect(whiteBalanceMode({ red: 1, blue: 2 }, false)).toBe("manual");
  });

  it("shows a profile only on a driver that has them", () => {
    expect(whiteBalanceMode("INDOOR", true)).toBe("INDOOR");
    expect(whiteBalanceMode("INDOOR", false)).toBe("auto");
    expect(whiteBalanceMode("OUTDOOR", false)).toBe("auto");
  });

  it("writes auto as OUTDOOR, and manual as a copy of the gains", () => {
    const gains = { red: 1.5, blue: 2 };
    const written = whiteBalanceFor("manual", gains);

    expect(written).toEqual(gains);
    expect(written).not.toBe(gains);
    expect(whiteBalanceFor("auto", gains)).toBe("OUTDOOR");
    expect(whiteBalanceFor("INDOOR", gains)).toBe("INDOOR");
  });

  it("round-trips every mode a driver can show", () => {
    const gains = { red: 1, blue: 1 };
    for (const profiles of [true, false]) {
      const modes = profiles
        ? (["OUTDOOR", "INDOOR", "manual"] as const)
        : (["auto", "manual"] as const);
      for (const mode of modes) {
        expect(whiteBalanceMode(whiteBalanceFor(mode, gains), profiles)).toBe(
          mode,
        );
      }
    }
  });
});
