import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Both modules read localStorage once, when imported, so each test loads a
// fresh copy. A new query is a copy of the module alone; vi.resetModules
// would give it a Svelte of its own, whose effects flushSync here can't run.
type Preferences = typeof import("./preferences.svelte");
type LayoutView = typeof import("./layoutView.svelte");

const PREFS_KEY = "vision-processor-gui:preferences";
const VIEW_KEY = "vision-processor-gui:layout-view";

let copies = 0;

function loadPreferences(): Promise<Preferences> {
  return vi.importActual<Preferences>(
    `./preferences.svelte.ts?copy=${String(++copies)}`,
  );
}

function loadLayoutView(): Promise<LayoutView> {
  return vi.importActual<LayoutView>(
    `./layoutView.svelte.ts?copy=${String(++copies)}`,
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("preferences", () => {
  it("starts from the defaults", async () => {
    const { preferences } = await loadPreferences();

    expect({ ...preferences }).toEqual({
      tooltipsEnabled: true,
      expertUser: false,
      showChecklist: true,
      logPanel: false,
      logExpanded: true,
      logLevel: "info",
      logHeight: 256,
    });
  });

  it("keeps what was stored, and defaults the rest", async () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ expertUser: true, logLevel: "debug", stale: 1 }),
    );
    const { preferences } = await loadPreferences();

    expect(preferences.expertUser).toBe(true);
    expect(preferences.logLevel).toBe("debug");
    expect(preferences.tooltipsEnabled).toBe(true);
    expect("stale" in preferences).toBe(false);
  });

  it("stores every change", async () => {
    const { preferences } = await loadPreferences();
    preferences.logHeight = 400;
    flushSync();

    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}")).toMatchObject({
      logHeight: 400,
    });
  });

  it.each([
    ["isn't JSON", "{"],
    ["is null", "null"],
  ])("uses the defaults when what's stored %s", async (_, raw) => {
    localStorage.setItem(PREFS_KEY, raw);
    const { preferences } = await loadPreferences();

    expect(preferences.tooltipsEnabled).toBe(true);
    expect(preferences.logHeight).toBe(256);
  });

  it("works without storage at all", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    const { preferences } = await loadPreferences();
    preferences.expertUser = true;
    flushSync();

    expect(setItem).toHaveBeenCalled();
    expect(preferences.expertUser).toBe(true);
  });
});

describe("layoutView", () => {
  it("starts unturned, with keyframe feeds", async () => {
    const { layoutView, flips } = await loadLayoutView();

    expect({ ...layoutView }).toEqual({
      rotate180: false,
      mirror: false,
      feeds: "keyframes",
    });
    expect(flips()).toEqual({ x: false, y: false });
  });

  it("keeps what was stored, and stores changes", async () => {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ mirror: true }));
    const { layoutView } = await loadLayoutView();

    expect(layoutView.mirror).toBe(true);
    expect(layoutView.feeds).toBe("keyframes");

    layoutView.feeds = "live";
    flushSync();
    expect(JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}")).toEqual({
      rotate180: false,
      mirror: true,
      feeds: "live",
    });
  });

  it("uses the defaults when what's stored isn't JSON", async () => {
    localStorage.setItem(VIEW_KEY, "{");
    const { layoutView } = await loadLayoutView();
    expect(layoutView.feeds).toBe("keyframes");
  });

  it("works without storage at all", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const { layoutView } = await loadLayoutView();
    layoutView.rotate180 = true;
    flushSync();
    expect(layoutView.rotate180).toBe(true);
  });

  it.each([
    [false, false, { x: false, y: false }],
    [false, true, { x: true, y: false }],
    [true, false, { x: true, y: true }],
    [true, true, { x: false, y: true }],
  ])(
    "flips for rotate180 %s, mirror %s",
    async (rotate180, mirror, expected) => {
      const { layoutView, flips } = await loadLayoutView();
      layoutView.rotate180 = rotate180;
      layoutView.mirror = mirror;
      expect(flips()).toEqual(expected);
    },
  );
});
