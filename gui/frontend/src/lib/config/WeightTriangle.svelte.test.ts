import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { minReferenceForceUnlock } from "../color.svelte";
import { preferences } from "../preferences.svelte";
import { pointer, stubPointerCapture, stubSvgScreen } from "../testing/dom";
import WeightTriangle from "./WeightTriangle.svelte";

// The triangle is drawn at 4 screen pixels per viewBox unit.
const SCALE = 4;

function readout(): Record<string, string> {
  const terms = [...document.querySelectorAll(".readout dt")];
  return Object.fromEntries(
    terms.map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent ?? "",
    ]),
  );
}

function svg(): Element {
  return screen.getByRole("application", { name: "Color weight triangle" });
}

// A drag from viewBox point a to b.
async function drag(
  a: { x: number; y: number },
  b: { x: number; y: number },
): Promise<void> {
  await fireEvent(svg(), pointer("pointerdown", a.x * SCALE, a.y * SCALE));
  await fireEvent(svg(), pointer("pointermove", b.x * SCALE, b.y * SCALE));
  await fireEvent(svg(), pointer("pointerup", b.x * SCALE, b.y * SCALE));
}

function minForce(): HTMLInputElement {
  return screen.getByLabelText("Minimum reference weight");
}

beforeEach(() => {
  stubSvgScreen(SCALE);
  stubPointerCapture();
  minReferenceForceUnlock.unlocked = false;
  preferences.expertUser = false;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WeightTriangle", () => {
  it("shows the weights it's given", () => {
    render(WeightTriangle, {
      referenceForce: 0.2,
      historyForce: 0.5,
      minReferenceForce: 0.05,
    });

    expect(readout()).toEqual({
      Reference: "20.0%",
      History: "50.0%",
      "Current frame": "30.0%",
    });
  });

  it("puts all the weight on the vertex it's dragged to", async () => {
    render(WeightTriangle, {});
    await drag({ x: 50, y: 50 }, { x: 50, y: 6 });

    expect(readout()).toEqual({
      Reference: "100.0%",
      History: "0.0%",
      "Current frame": "0.0%",
    });
  });

  it("keeps the reference weight at the floor", async () => {
    render(WeightTriangle, { minReferenceForce: 0.05 });
    await drag({ x: 50, y: 50 }, { x: 6, y: 94 });

    expect(readout()).toMatchObject({ Reference: "5.0%", History: "95.0%" });
  });

  it("pulls a drag past an edge back onto it", async () => {
    render(WeightTriangle, { minReferenceForce: 0 });
    await drag({ x: 50, y: 50 }, { x: 50, y: 200 });

    expect(readout()).toEqual({
      Reference: "0.0%",
      History: "50.0%",
      "Current frame": "50.0%",
    });
  });

  it("restores ssl-vision-processor's default weights", async () => {
    render(WeightTriangle, {});
    await drag({ x: 50, y: 50 }, { x: 50, y: 6 });
    await fireEvent.click(
      screen.getByRole("button", { name: "Restore default weights" }),
    );

    expect(readout()).toEqual({
      Reference: "10.0%",
      History: "70.0%",
      "Current frame": "20.0%",
    });
  });

  it("locks the floor until unlocked", async () => {
    render(WeightTriangle, {});
    expect(minForce().disabled).toBe(true);

    await fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    const confirm = screen
      .getAllByRole("button", { hidden: true })
      .find((b) => b.textContent.includes("I understand"));
    if (!confirm) throw new Error("no confirm button");
    await fireEvent.click(confirm);

    expect(minForce().disabled).toBe(false);
  });

  it("starts unlocked for an expert", () => {
    preferences.expertUser = true;
    render(WeightTriangle, {});

    expect(minForce().disabled).toBe(false);
  });

  it("reads a typed floor as a percent, and moves the marker above it", async () => {
    preferences.expertUser = true;
    render(WeightTriangle, {
      referenceForce: 0.1,
      historyForce: 0.7,
      minReferenceForce: 0.05,
    });

    await fireEvent.focus(minForce());
    await fireEvent.input(minForce(), { target: { value: "20" } });
    await fireEvent.keyDown(minForce(), { key: "Enter" });

    expect(minForce().value).toBe("0.2");
    // History and current frame keep their 70:20 ratio.
    expect(readout()).toEqual({
      Reference: "20.0%",
      History: "62.2%",
      "Current frame": "17.8%",
    });
  });

  it.each([
    ["isn't a number", "abc"],
    ["is cleared", ""],
  ])("puts back the last floor when what's typed %s", async (_, typed) => {
    preferences.expertUser = true;
    render(WeightTriangle, {
      referenceForce: 0.1,
      historyForce: 0.7,
      minReferenceForce: 0.05,
    });

    await fireEvent.focus(minForce());
    await fireEvent.input(minForce(), { target: { value: typed } });
    await fireEvent.blur(minForce());

    expect(minForce().value).toBe("0.05");
    expect(screen.getByText("min 5.0%")).toBeTruthy();
  });
});
