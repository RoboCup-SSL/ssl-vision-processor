import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CornerPicker from "./CornerPicker.svelte";
import { cameraDoc, config, type CameraDoc } from "./config.svelte";
import { blankField } from "./geometry.svelte";
import { geometry } from "./text/geometry";
import { pointer, stubPointerCapture, stubSvgScreen } from "./testing/dom";

const text = geometry.cornerPicker;

// The calibration frame: 1424 x 1224, shown at half size.
const WIDTH = 1424;
const HEIGHT = 1224;
const SCALE = 0.5;

function load(seed?: CameraDoc["seed"]): void {
  config.doc = {
    version: 2,
    field: { ...blankField(), fieldLength: 9000, fieldWidth: 6000 },
    optionalFieldLines: {
      goal2Goal: true,
      halfway: true,
      centerCircle: true,
      penalty: true,
    },
    cameras: [{ cameraId: 0, ...(seed ? { seed } : {}) }],
  };
}

function snapshots(list: { cameraId: number; view: string }[]): void {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = url.endsWith("/api/snapshots")
      ? JSON.stringify(list)
      : JSON.stringify({ error: "internal", message: "not in this test" });

    return Promise.resolve(
      new Response(body, {
        status: url.endsWith("/api/snapshots") ? 200 : 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
}

// Shows the picker with its frame loaded.
async function shown(): Promise<void> {
  render(CornerPicker, { cameraId: 0 });
  const img = await screen.findByAltText("cam 0 calibration input");
  Object.defineProperty(img, "naturalWidth", { value: WIDTH });
  Object.defineProperty(img, "naturalHeight", { value: HEIGHT });
  await fireEvent.load(img);
}

function handles(): { x: number; y: number }[] {
  return [...document.querySelectorAll("circle.handle")].map((c) => ({
    x: Number(c.getAttribute("cx")),
    y: Number(c.getAttribute("cy")),
  }));
}

function seed(): NonNullable<CameraDoc["seed"]> {
  const s = cameraDoc(0)?.seed;
  if (!s) throw new Error("no seed written");
  return s;
}

// Drags handle index to image point (x, y).
async function drag(index: number, x: number, y: number): Promise<void> {
  const circle = document.querySelectorAll("circle.handle")[index];
  const container = screen.getByRole("application", {
    name: "Calibration corner picker",
  });
  if (!circle) throw new Error(`no handle ${String(index)}`);

  await fireEvent(circle, pointer("pointerdown", 0, 0));
  await fireEvent(container, pointer("pointermove", x * SCALE, y * SCALE));
  await fireEvent(container, pointer("pointerup", x * SCALE, y * SCALE));
}

beforeEach(() => {
  stubSvgScreen(SCALE);
  stubPointerCapture();
  config.state = null;
  load();
  snapshots([{ cameraId: 0, view: "geomcalib_input" }]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CornerPicker", () => {
  it("says so when the camera has saved no frame", async () => {
    snapshots([{ cameraId: 1, view: "geomcalib_input" }]);
    render(CornerPicker, { cameraId: 0 });

    expect(await screen.findByText(text.noFrame(0))).toBeTruthy();
    expect(screen.queryByAltText("cam 0 calibration input")).toBeNull();
  });

  it("starts with an inset rectangle on whole pixels", async () => {
    await shown();

    expect(handles()).toEqual([
      { x: 214, y: 184 },
      { x: 1210, y: 184 },
      { x: 1210, y: 1040 },
      { x: 214, y: 1040 },
    ]);
  });

  it("writes the corners on release, at the image's resolution", async () => {
    await shown();
    await drag(1, 1100.4, 250.6);

    expect(handles()[1]).toEqual({ x: 1100, y: 251 });
    expect(seed()).toMatchObject({
      resolution: [WIDTH, HEIGHT],
      lineCorners: [
        [214, 184],
        [1100, 251],
        [1210, 1040],
        [214, 1040],
      ],
      goalSideMarker: 1,
      slot: { cameraId: 0, cameraCount: 1 },
    });
  });

  it("keeps a dragged corner on the image", async () => {
    await shown();
    await drag(0, -50, 99999);

    expect(handles()[0]).toEqual({ x: 0, y: HEIGHT });
  });

  it("puts the chosen origin first, the rest following around", async () => {
    await shown();
    const labels = screen.getAllByRole("button", { name: /^[1-4]$/ });
    await fireEvent.click(labels[2] as Element);

    expect(seed()).toMatchObject({
      lineCorners: [
        [1210, 1040],
        [214, 1040],
        [214, 184],
        [1210, 184],
      ],
      goalSideMarker: 3,
    });
    expect(document.querySelector("circle.origin")?.getAttribute("cx")).toBe(
      "1210",
    );
  });

  it("shows saved corners that fit the image", async () => {
    load({
      resolution: [WIDTH, HEIGHT],
      lineCorners: [
        [100, 100],
        [1300, 120],
        [1310, 1100],
        [90, 1110],
      ],
      goalSideMarker: 1,
    });
    await shown();

    expect(handles()[1]).toEqual({ x: 1300, y: 120 });
    expect(screen.getByText(/line_corners:/).textContent).toContain(
      "- [100, 100]",
    );
  });

  it("offers to rescale corners picked at the same aspect", async () => {
    load({
      resolution: [WIDTH * 2, HEIGHT * 2],
      lineCorners: [
        [200, 200],
        [2600, 240],
        [2620, 2200],
        [180, 2220],
      ],
      goalSideMarker: 1,
    });
    await shown();
    const size = `${String(WIDTH)}x${String(HEIGHT)}`;

    await fireEvent.click(
      screen.getByRole("button", { name: text.rescale(size) }),
    );

    expect(seed().resolution).toEqual([WIDTH, HEIGHT]);
    expect(seed().lineCorners[1]).toEqual([1300, 120]);
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: text.rescale(size) }),
      ).toBeNull();
    });
  });

  it("explains corners picked at another aspect", async () => {
    load({
      resolution: [1920, 1080],
      lineCorners: [
        [10, 10],
        [20, 10],
        [20, 20],
        [10, 20],
      ],
      goalSideMarker: 1,
    });
    await shown();

    expect(
      screen.getByText(
        text.otherAspect("1920x1080", `${String(WIDTH)}x${String(HEIGHT)}`),
      ),
    ).toBeTruthy();
  });
});
