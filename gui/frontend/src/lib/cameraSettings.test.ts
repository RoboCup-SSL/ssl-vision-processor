import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cameraSettings,
  drivers,
  loadVideoDevices,
  setCameraKey,
} from "./cameraSettings.svelte";
import { cameraDoc, config } from "./config.svelte";
import { blankField } from "./geometry.svelte";
import { schema, type Schema } from "./schema.svelte";

// The camera: keys as gui/internal/config's schema.go has them.
const SCHEMA = {
  settings: {
    "camera.driver": { type: "string", default: "SPINNAKER", apply: "restart" },
    "camera.id": { type: "integer", default: 0, apply: "restart" },
    "camera.device": { type: "string", apply: "restart" },
    "camera.path": { type: "string", apply: "restart" },
    "camera.width": { type: "integer", default: 0, apply: "restart" },
    "camera.height": { type: "integer", default: 0, apply: "restart" },
    "camera.exposure": { type: "number", default: 0, apply: "restart" },
    "camera.gain": { type: "number", default: 0, apply: "restart" },
    "camera.gamma": { type: "number", default: 1, apply: "restart" },
    "camera.white_balance": {
      type: "white_balance",
      default: "OUTDOOR",
      apply: "restart",
    },
  },
  drivers: [
    {
      id: "OPENCV",
      selectsBy: "path",
      serial: false,
      gamma: false,
      whiteBalanceProfiles: false,
    },
    {
      id: "SPINNAKER",
      selectsBy: "id",
      serial: true,
      gamma: true,
      whiteBalanceProfiles: true,
    },
  ],
} as unknown as Schema;

function load(
  defaults: Record<string, unknown> | undefined,
  own: Record<string, unknown> | undefined,
): void {
  config.doc = {
    version: 2,
    field: blankField(),
    optionalFieldLines: {
      goal2Goal: true,
      halfway: true,
      centerCircle: true,
      penalty: true,
    },
    ...(defaults ? { defaults: { camera: defaults } } : {}),
    cameras: [
      { cameraId: 0, ...(own ? { config: { camera: own } } : {}) },
      { cameraId: 1 },
    ],
  };
}

function ownBlock(id = 0): unknown {
  return cameraDoc(id)?.config?.["camera"];
}

beforeEach(() => {
  schema.value = SCHEMA;
  load(undefined, undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("drivers", () => {
  it("labels each driver the schema lists, with what it does", () => {
    expect(drivers()).toEqual({
      OPENCV: {
        label: "OpenCV (V4L2 cameras, files)",
        selectsBy: "path",
        serial: false,
        gamma: false,
        wbProfiles: false,
      },
      SPINNAKER: {
        label: "Spinnaker (FLIR)",
        selectsBy: "id",
        serial: true,
        gamma: true,
        wbProfiles: true,
      },
    });
  });

  it("is empty before the schema loads", () => {
    schema.value = null;
    expect(drivers()).toEqual({});
  });
});

describe("cameraSettings", () => {
  it("falls back to ssl-vision-processor's defaults", () => {
    expect(cameraSettings(0)).toEqual({
      driver: "SPINNAKER",
      id: 0,
      width: 0,
      height: 0,
      exposure: 0,
      gain: 0,
      gamma: 1,
      white_balance: "OUTDOOR",
    });
  });

  it("takes vision.yml's defaults over the fallbacks, and the camera's own over both", () => {
    load({ driver: "OPENCV", exposure: 100 }, { exposure: 250, device: "/x" });

    expect(cameraSettings(0)).toMatchObject({
      driver: "OPENCV",
      exposure: 250,
      device: "/x",
    });
    expect(cameraSettings(1)).toMatchObject({
      driver: "OPENCV",
      exposure: 100,
    });
  });

  it("ignores a camera: block that isn't a mapping", () => {
    load(undefined, undefined);
    const doc = config.doc;
    if (!doc) throw new Error("no doc");
    doc.defaults = { camera: [1, 2] };
    expect(cameraSettings(0).driver).toBe("SPINNAKER");
  });
});

describe("setCameraKey", () => {
  it("writes a value that differs from what the camera inherits", () => {
    setCameraKey(0, "gain", 3);
    expect(ownBlock()).toEqual({ gain: 3 });
  });

  it("drops the override when set back to the inherited value", () => {
    load({ gain: 2 }, { gain: 3, exposure: 9 });
    setCameraKey(0, "gain", 2);
    expect(ownBlock()).toEqual({ exposure: 9 });
  });

  it("removes the block once its last key goes", () => {
    load(undefined, { gain: 3 });
    setCameraKey(0, "gain", undefined);
    expect(ownBlock()).toBeUndefined();
    expect(cameraDoc(0)?.config).toEqual({});
  });

  it("compares white balance by value, gains and all", () => {
    load({ white_balance: { red: 1, blue: 2 } }, { white_balance: "INDOOR" });
    setCameraKey(0, "white_balance", { red: 1, blue: 2 });
    expect(ownBlock()).toBeUndefined();

    setCameraKey(0, "white_balance", { red: 1, blue: 3 });
    expect(ownBlock()).toEqual({ white_balance: { red: 1, blue: 3 } });
  });

  it("writes a device even though it has no fallback", () => {
    setCameraKey(0, "device", "/dev/video2");
    expect(ownBlock()).toEqual({ device: "/dev/video2" });

    setCameraKey(0, "device", undefined);
    expect(ownBlock()).toBeUndefined();
  });

  it("leaves the document alone when nothing changes", () => {
    load(undefined, { gain: 3 });
    const before = ownBlock();
    setCameraKey(0, "gain", 3);
    setCameraKey(0, "exposure", 0);
    expect(ownBlock()).toBe(before);
  });

  it("does nothing for a camera that isn't in the document", () => {
    setCameraKey(7, "gain", 3);
    expect(config.doc?.cameras).toHaveLength(2);
  });
});

describe("loadVideoDevices", () => {
  it("returns the host's capture devices", async () => {
    const devices = [{ path: "/dev/video0", name: "Webcam" }];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(devices), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(loadVideoDevices()).resolves.toEqual(devices);
  });

  it("returns none when the host can't say", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await expect(loadVideoDevices()).resolves.toEqual([]);
  });
});
