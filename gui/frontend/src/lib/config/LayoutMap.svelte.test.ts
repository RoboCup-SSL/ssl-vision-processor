import { fireEvent, render, screen } from "@testing-library/svelte";
import { flushSync } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { config, type CameraDoc, type ConfigDocument } from "../config.svelte";
import { blankField } from "../geometry.svelte";
import { layoutView } from "../layoutView.svelte";
import LayoutMap from "./LayoutMap.svelte";

function doc(cameras: CameraDoc[], regions: number): ConfigDocument {
  return {
    version: 2,
    field: { ...blankField(), fieldLength: 9000, fieldWidth: 6000 },
    optionalFieldLines: {
      goal2Goal: true,
      halfway: true,
      centerCircle: true,
      penalty: true,
    },
    cameras,
    layout: { cameraCount: regions },
  };
}

const TWO = doc(
  [
    { cameraId: 0, instance: "host-a" },
    { cameraId: 1, instance: "host-b" },
  ],
  2,
);

function tiles(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>("button.tile")];
}

function left(tile: HTMLElement | undefined): number {
  return Number(
    /left:\s*([\d.]+)%/.exec(tile?.getAttribute("style") ?? "")?.[1],
  );
}

function top(tile: HTMLElement | undefined): number {
  return Number(
    /top:\s*([\d.]+)%/.exec(tile?.getAttribute("style") ?? "")?.[1],
  );
}

function corners(): (string | undefined)[] {
  return tiles().map(
    (t) => t.querySelector<HTMLElement>("[data-corner]")?.dataset["corner"],
  );
}

beforeEach(() => {
  config.state = null;
  layoutView.rotate180 = false;
  layoutView.mirror = false;
  layoutView.feeds = "off";
});

describe("LayoutMap", () => {
  it("draws a tile per region, saying which have no camera", () => {
    render(LayoutMap, {
      doc: doc([{ cameraId: 0, instance: "host-a" }], 4),
      selected: 0,
      onselect: vi.fn(),
    });

    expect(tiles()).toHaveLength(4);
    expect(screen.getAllByText("No camera")).toHaveLength(3);
    expect(screen.getByText("host-a")).toBeTruthy();
  });

  it("selects a camera from its tile", async () => {
    const onselect = vi.fn();
    render(LayoutMap, { doc: TWO, selected: 0, onselect });

    expect(tiles().map((t) => t.getAttribute("aria-pressed"))).toEqual([
      "true",
      "false",
    ]);
    await fireEvent.click(tiles()[1] as HTMLElement);
    expect(onselect).toHaveBeenCalledWith(1);
  });

  it("puts camera 0 on the -x side, details in the outer top corners", () => {
    render(LayoutMap, { doc: TWO, selected: 0, onselect: vi.fn() });

    expect(left(tiles()[0])).toBeLessThan(left(tiles()[1]));
    expect(corners()).toEqual(["top-left", "top-right"]);
  });

  it("swaps sides for a mirrored view", () => {
    layoutView.mirror = true;
    render(LayoutMap, { doc: TWO, selected: 0, onselect: vi.fn() });

    expect(left(tiles()[0])).toBeGreaterThan(left(tiles()[1]));
    expect(corners()).toEqual(["top-right", "top-left"]);
  });

  it("turns the field around for a rotated view", () => {
    layoutView.rotate180 = true;
    const four = doc(
      [0, 1, 2, 3].map((cameraId) => ({ cameraId, instance: "host-a" })),
      4,
    );
    render(LayoutMap, { doc: four, selected: 0, onselect: vi.fn() });
    const turned = tiles().map((t) => [left(t), top(t)]);
    const turnedCorners = corners();
    document.body.innerHTML = "";

    layoutView.rotate180 = false;
    render(LayoutMap, { doc: four, selected: 0, onselect: vi.fn() });
    const upright = tiles().map((t) => [left(t), top(t)]);

    // Every tile swaps both sides, and keeps its details outermost.
    for (let i = 0; i < 4; i++) {
      expect(turned[i]?.[0]).not.toBe(upright[i]?.[0]);
      expect(turned[i]?.[1]).not.toBe(upright[i]?.[1]);
    }
    expect(new Set(turnedCorners).size).toBe(4);
    expect(corners()).not.toEqual(turnedCorners);
  });

  it("is upright again when rotated and mirrored", () => {
    layoutView.rotate180 = true;
    layoutView.mirror = true;
    render(LayoutMap, { doc: TWO, selected: 0, onselect: vi.fn() });

    expect(left(tiles()[0])).toBeLessThan(left(tiles()[1]));
  });

  it("shows video only while feeds are on", () => {
    vi.stubGlobal("MediaSource", undefined);
    render(LayoutMap, { doc: TWO, selected: 0, onselect: vi.fn() });
    expect(document.querySelectorAll("video")).toHaveLength(0);

    layoutView.feeds = "keyframes";
    flushSync();
    expect(document.querySelectorAll("video")).toHaveLength(2);

    layoutView.feeds = "off";
    flushSync();
    expect(document.querySelectorAll("video")).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});
