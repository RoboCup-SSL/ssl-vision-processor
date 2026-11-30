import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLASS_LABELS,
  COLOR_CLASSES,
  rgbToYuv,
  type ColorClass,
  type RGB,
} from "../color.svelte";
import { preferences } from "../preferences.svelte";
import { schema, type Schema } from "../schema.svelte";
import {
  pointer,
  stubCanvas,
  stubLayout,
  stubPointerCapture,
} from "../testing/dom";
import YuvHarness from "../testing/YuvHarness.svelte";

// ssl-vision-processor's fallback colors, as /api/schema has them.
const FALLBACK: Record<ColorClass, [number, number, number]> = {
  yellow: [255, 128, 0],
  blue: [0, 128, 255],
  green: [0, 255, 128],
  pink: [255, 0, 128],
  orange: [200, 120, 60],
  field: [0, 90, 0],
};

const GRAY: RGB = { r: 128, g: 128, b: 128 };

function colors(): Record<ColorClass, RGB> {
  return Object.fromEntries(
    COLOR_CLASSES.map((cls) => [cls, { ...GRAY }]),
  ) as Record<ColorClass, RGB>;
}

function readout(): { y: number; u: number; v: number } {
  const dd = [...document.querySelectorAll(".readout dd")].map((d) =>
    Number(d.textContent),
  );
  return { y: dd[0] ?? NaN, u: dd[1] ?? NaN, v: dd[2] ?? NaN };
}

function plane(): Element {
  return screen.getByRole("application", { name: "YUV reference plane" });
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole("button", { name });
}

// A click on the plane at (u, v): it's laid out 255 pixels square, V up.
async function clickAt(u: number, v: number): Promise<void> {
  await fireEvent(plane(), pointer("pointerdown", u, 255 - v));
  await fireEvent(plane(), pointer("pointerup", u, 255 - v));
}

// The colors as the harness holds them.
function held(): Record<ColorClass, RGB> {
  return JSON.parse(screen.getByTestId("colors").textContent) as Record<
    ColorClass,
    RGB
  >;
}

function selected(): string | null {
  return (
    document.querySelector(".current-swatch")?.getAttribute("title") ?? null
  );
}

beforeEach(() => {
  stubLayout({ left: 0, top: 0, width: 255, height: 255 });
  stubCanvas();
  stubPointerCapture();
  preferences.expertUser = false;
  preferences.tooltipsEnabled = false;
  schema.value = {
    settings: {
      ...Object.fromEntries(
        COLOR_CLASSES.map((cls) => [
          `color.${cls}`,
          { type: "color", default: FALLBACK[cls], apply: "live" },
        ]),
      ),
      "color.reference_force": { type: "number", default: 0.1, apply: "live" },
      "color.history_force": { type: "number", default: 0.7, apply: "live" },
      "color.min_reference_force": {
        type: "number",
        default: 0.05,
        apply: "live",
      },
    },
    drivers: [],
  } as unknown as Schema;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("YuvPositionPane", () => {
  it("shows the color's own Y, U and V", () => {
    render(YuvHarness, { colors: colors() });

    expect(readout()).toEqual(rgbToYuv(GRAY));
  });

  it("sets the color's U and V where the plane is clicked", async () => {
    render(YuvHarness, { colors: colors() });
    await clickAt(150, 110);

    const { u, v } = readout();
    expect(Math.abs(u - 150)).toBeLessThanOrEqual(1);
    expect(Math.abs(v - 110)).toBeLessThanOrEqual(1);
  });

  it("undoes and redoes a click, from the buttons or the keyboard", async () => {
    render(YuvHarness, { colors: colors() });
    expect(button("↶ Undo").disabled).toBe(true);

    await clickAt(150, 110);
    const moved = readout();
    await fireEvent.click(button("↶ Undo"));
    expect(readout()).toEqual(rgbToYuv(GRAY));

    await fireEvent.click(button("↷ Redo"));
    expect(readout()).toEqual(moved);

    await fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(readout()).toEqual(rgbToYuv(GRAY));
    await fireEvent.keyDown(window, {
      key: "z",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(readout()).toEqual(moved);
    await fireEvent.keyDown(window, { key: "z", metaKey: true });
    await fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(readout()).toEqual(moved);
  });

  it("undoes a move of another class, selecting it again", async () => {
    render(YuvHarness, { colors: colors(), selectedClass: "orange" });
    await clickAt(150, 110);
    const moved = held().orange;
    await fireEvent.click(button("Pink (shell, side)"));

    await fireEvent.click(button("↶ Undo"));
    expect(selected()).toBe("Orange (ball) reference");
    expect(held().orange).toEqual(GRAY);
    expect(held().pink).toEqual(GRAY);

    await fireEvent.click(button("↷ Redo"));
    expect(held().orange).toEqual(moved);
  });

  it("leaves Ctrl+Z to a text field that has focus", async () => {
    render(YuvHarness, { colors: colors() });
    await clickAt(150, 110);
    const moved = readout();

    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    await fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    field.remove();

    expect(readout()).toEqual(moved);
  });

  it("previews another brightness on the wheel without changing the color", async () => {
    render(YuvHarness, { colors: colors() });
    const y = rgbToYuv(GRAY).y;

    await fireEvent.wheel(plane(), { deltaY: 100 });
    await fireEvent.wheel(plane(), { deltaY: 100 });

    expect(screen.getByText(`Y=${String(y - 2)}`)).toBeTruthy();
    expect(readout().y).toBe(y);
  });

  it("restores the selected color to ssl-vision-processor's, as an undoable step", async () => {
    render(YuvHarness, { colors: colors(), selectedClass: "orange" });
    await fireEvent.click(button("Restore selected color"));

    const [r, g, b] = FALLBACK.orange;
    expect(readout()).toEqual(rgbToYuv({ r, g, b }));

    await fireEvent.click(button("↶ Undo"));
    expect(readout()).toEqual(rgbToYuv(GRAY));
  });

  it("asks before restoring every color, unless the user is an expert", async () => {
    render(YuvHarness, { colors: colors() });

    await fireEvent.click(button("Restore all colors"));
    expect(screen.getByText("Restore all colors?")).toBeTruthy();
    expect(held().blue).toEqual(GRAY);

    await fireEvent.click(screen.getByRole("button", { name: "Restore all" }));
    for (const cls of COLOR_CLASSES) {
      const [r, g, b] = FALLBACK[cls];
      expect(held()[cls]).toEqual({ r, g, b });
    }

    // One undo per class puts them all back, last first, selecting each.
    for (const cls of [...COLOR_CLASSES].reverse()) {
      await fireEvent.click(button("↶ Undo"));
      expect(selected()).toBe(`${CLASS_LABELS[cls]} reference`);
    }
    for (const cls of COLOR_CLASSES) expect(held()[cls]).toEqual(GRAY);
  });

  it("restores every color at once for an expert", async () => {
    preferences.expertUser = true;
    render(YuvHarness, { colors: colors() });

    await fireEvent.click(button("Restore all colors"));
    const [r, g, b] = FALLBACK.pink;
    expect(held().pink).toEqual({ r, g, b });
    expect(screen.queryByText("Restore all colors?")).toBeNull();
  });

  it("selects another class from its marker, without moving the selected one", async () => {
    const all = colors();
    all.blue = { r: 0, g: 128, b: 255 };
    render(YuvHarness, { colors: all, selectedClass: "orange" });

    const marker = screen.getByTitle("Blue (shell, center) reference");
    await fireEvent(marker, pointer("pointerdown", 0, 0));

    expect(selected()).toBe("Blue (shell, center) reference");
    expect(button("↶ Undo").disabled).toBe(true);
  });

  it("selects a class from its button", async () => {
    render(YuvHarness, { colors: colors() });
    await fireEvent.click(button("Pink (shell, side)"));

    expect(selected()).toBe("Pink (shell, side) reference");
  });
});
