import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cameraDoc, config } from "../config.svelte";
import { blankField } from "../geometry.svelte";
import { processes, type ProcessStatus } from "../processes.svelte";
import { schema, type Schema } from "../schema.svelte";
import { camera as text } from "../text/camera";
import CameraPanel from "./CameraPanel.svelte";

// gui/internal/config's schema.go: the camera: keys and the drivers.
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
      id: "DUMMY",
      selectsBy: "none",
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
    {
      id: "MVIMPACT",
      selectsBy: "id",
      serial: true,
      gamma: true,
      whiteBalanceProfiles: false,
    },
    {
      id: "DC1394",
      selectsBy: "id",
      serial: false,
      gamma: true,
      whiteBalanceProfiles: false,
    },
    {
      id: "OPENCV",
      selectsBy: "path",
      serial: false,
      gamma: false,
      whiteBalanceProfiles: false,
    },
  ],
} as unknown as Schema;

const DEVICES = [
  { path: "/dev/v4l/by-id/usb-cam", kind: "by-id", name: "Webcam" },
  { path: "/dev/video0", kind: "node", name: "Webcam" },
];

const INSTANCE = { id: "host-a/0", host: "host-a", cameraId: 0 };

let restart: Response;

function load(block: Record<string, unknown>): void {
  config.doc = {
    version: 2,
    field: { ...blankField(), fieldLength: 9000, fieldWidth: 6000 },
    optionalFieldLines: {
      goal2Goal: true,
      halfway: true,
      centerCircle: true,
      penalty: true,
    },
    cameras: [
      {
        cameraId: 0,
        instance: "host-a",
        configPath: "/cfg/cam0.yml",
        config: { camera: block },
      },
    ],
  };
}

function block(): Record<string, unknown> | undefined {
  return cameraDoc(0)?.config?.["camera"] as
    Record<string, unknown> | undefined;
}

function proc(over: Partial<ProcessStatus> = {}): ProcessStatus {
  return {
    cameraId: 0,
    configPath: "/cfg/cam0.yml",
    crashes: 0,
    output: ["starting"],
    pendingKeys: [],
    restarts: 2,
    since: "2026-11-29T00:00:00Z",
    state: "running",
    pid: 4242,
    ...over,
  };
}

async function choose(select: HTMLElement, value: string): Promise<void> {
  await fireEvent.change(select, { target: { value } });
}

beforeEach(() => {
  vi.stubGlobal("MediaSource", undefined);
  schema.value = SCHEMA;
  config.state = null;
  processes.list = [];
  restart = new Response(
    JSON.stringify({ error: "internal", message: "restart refused" }),
    { status: 500, headers: { "Content-Type": "application/json" } },
  );
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/api/capture-devices")) {
      return Promise.resolve(
        new Response(JSON.stringify(DEVICES), {
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/restart")) return Promise.resolve(restart);
    return new Promise(() => undefined);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CameraPanel", () => {
  it("asks to pick a camera instance when none is", () => {
    render(CameraPanel, { instance: undefined });
    expect(screen.getByText(text.noInstance)).toBeTruthy();
  });

  it("asks for a driver, and hides what depends on one, until it's chosen", async () => {
    load({ driver: "DUMMY" });
    render(CameraPanel, { instance: INSTANCE });

    expect(screen.getByText(text.noDriver)).toBeTruthy();
    expect(screen.queryByText("Resolution")).toBeNull();
    expect(screen.queryByText("White balance")).toBeNull();

    await choose(screen.getByLabelText("Driver"), "OPENCV");
    expect(block()).toEqual({ driver: "OPENCV" });
    expect(screen.queryByText(text.noDriver)).toBeNull();
    expect(screen.getByText("Resolution")).toBeTruthy();
  });

  it("selects an OpenCV camera by path, from the host's list", async () => {
    load({ driver: "OPENCV" });
    render(CameraPanel, { instance: INSTANCE });

    const list = screen.getByLabelText("Cameras on this host");
    expect(
      await screen.findByText(/Webcam \(this camera, any port\)/),
    ).toBeTruthy();
    expect(screen.getByText(text.path.unstable)).toBeTruthy();

    await choose(list, "0");
    expect(block()).toEqual({ driver: "OPENCV", device: DEVICES[0]?.path });
    expect(screen.queryByText(text.path.unstable)).toBeNull();
    expect(screen.queryByLabelText("Camera index")).toBeNull();
  });

  it("retires the old path key when a device is set", async () => {
    load({ driver: "OPENCV", path: "/dev/video3" });
    render(CameraPanel, { instance: INSTANCE });

    const path = screen.getByLabelText("Path");
    await fireEvent.change(path, { target: { value: " /dev/v4l/by-id/x " } });
    expect(block()).toEqual({ driver: "OPENCV", device: "/dev/v4l/by-id/x" });
  });

  it("selects an SDK camera by index or serial", async () => {
    load({ driver: "SPINNAKER" });
    render(CameraPanel, { instance: INSTANCE });

    expect(screen.queryByLabelText("Path")).toBeNull();
    await fireEvent.change(screen.getByLabelText("Camera index"), {
      target: { value: "2" },
    });
    await fireEvent.change(screen.getByLabelText("Serial"), {
      target: { value: "21290001" },
    });
    expect(block()).toEqual({ driver: "SPINNAKER", id: 2, device: "21290001" });
  });

  it("writes a resolution from the list, and refuses half of one", async () => {
    load({ driver: "OPENCV" });
    render(CameraPanel, { instance: INSTANCE });

    await choose(screen.getByLabelText("Size"), "4");
    expect(block()).toMatchObject({ width: 1280, height: 720 });

    const height = screen.getByLabelText("Height");
    await fireEvent.input(height, { target: { value: "0" } });
    await fireEvent.change(height);
    expect(screen.getByText(text.resolution.setBoth)).toBeTruthy();
    expect(block()).toMatchObject({ width: 1280, height: 720 });
  });

  it("offers a driver's white balance profiles, or plain auto", async () => {
    load({ driver: "SPINNAKER" });
    const { unmount } = render(CameraPanel, { instance: INSTANCE });
    const options = (): string[] =>
      [...screen.getByLabelText<HTMLSelectElement>("Mode").options].map(
        (o) => o.value,
      );

    expect(options()).toEqual(["OUTDOOR", "INDOOR", "manual"]);
    await choose(screen.getByLabelText("Mode"), "INDOOR");
    expect(block()).toMatchObject({ white_balance: "INDOOR" });
    unmount();

    load({ driver: "OPENCV" });
    render(CameraPanel, { instance: INSTANCE });
    expect(options()).toEqual(["auto", "manual"]);
  });

  it("shows manual gains once manual is chosen", async () => {
    load({ driver: "SPINNAKER" });
    render(CameraPanel, { instance: INSTANCE });
    expect(screen.queryByText("Red")).toBeNull();

    await choose(screen.getByLabelText("Mode"), "manual");
    expect(typeof block()?.["white_balance"]).toBe("object");
    expect(screen.getByText("Red")).toBeTruthy();
    expect(screen.getByText("Blue")).toBeTruthy();
  });

  it("shows the supervised process, and why a restart failed", async () => {
    load({ driver: "OPENCV" });
    processes.list = [proc({ crashes: 3 })];
    render(CameraPanel, { instance: INSTANCE });

    expect(screen.getByText(text.process.pid(4242))).toBeTruthy();
    expect(screen.getByText(text.process.crashes(3))).toBeTruthy();

    await fireEvent.click(
      screen.getByRole("button", { name: text.process.restartNow }),
    );
    expect(await screen.findByText("restart refused")).toBeTruthy();
  });

  it("can't restart a process that has no camera", () => {
    load({ driver: "DUMMY" });
    processes.list = [proc({ state: "no_camera" })];
    render(CameraPanel, { instance: INSTANCE });

    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: text.process.restartNow,
    });
    expect(button.disabled).toBe(true);
    expect(screen.getByText(text.process.noCamera)).toBeTruthy();
  });
});
