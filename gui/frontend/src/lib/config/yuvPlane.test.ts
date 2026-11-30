import { describe, expect, it } from "vitest";
import {
  MAX_REACHABLE_Y,
  MIN_REACHABLE_Y,
  yuvGamutOverflow,
  yuvInGamut,
  yuvToRgb,
} from "../color.svelte";
import {
  fitYToGamut,
  paintPlane,
  PLANE_SIZE,
  screenFractionToV,
  uvAt,
  vToScreenFraction,
  wheelY,
} from "./yuvPlane";

const SIZE = PLANE_SIZE + 1;
const RECT = { left: 100, top: 50, width: 510, height: 510 };

function pixel(
  pixels: Uint8ClampedArray,
  u: number,
  v: number,
): [number, number, number, number] {
  const row = Math.round(vToScreenFraction(v) * PLANE_SIZE);
  const i = (row * SIZE + u) * 4;
  return [
    pixels[i] ?? -1,
    pixels[i + 1] ?? -1,
    pixels[i + 2] ?? -1,
    pixels[i + 3] ?? -1,
  ];
}

describe("screen and V", () => {
  it("draw V increasing upward", () => {
    expect(vToScreenFraction(PLANE_SIZE)).toBe(0);
    expect(vToScreenFraction(0)).toBe(1);
  });

  it("convert back and forth", () => {
    for (const v of [0, 1, 64, 128, 254, 255]) {
      expect(screenFractionToV(vToScreenFraction(v))).toBeCloseTo(v, 10);
    }
  });
});

describe("uvAt", () => {
  it("maps the plane's corners to the ends of U and V", () => {
    expect(uvAt(100, 50, RECT)).toEqual({ u: 0, v: 255 });
    expect(uvAt(610, 560, RECT)).toEqual({ u: 255, v: 0 });
    expect(uvAt(355, 305, RECT)).toEqual({ u: 128, v: 128 });
  });

  it("follows the box's displayed size", () => {
    const small = { left: 0, top: 0, width: 100, height: 100 };
    expect(uvAt(25, 75, small)).toEqual({ u: 64, v: 64 });
  });

  it("clamps a pointer dragged off the plane", () => {
    expect(uvAt(0, 0, RECT)).toEqual({ u: 0, v: 255 });
    expect(uvAt(9999, 9999, RECT)).toEqual({ u: 255, v: 0 });
  });
});

describe("fitYToGamut", () => {
  it("keeps the Y when the U/V is reachable there", () => {
    expect(fitYToGamut(128, 128, 100)).toBe(100);
  });

  it("moves to the nearest Y that reaches the U/V", () => {
    // Strong blue: reachable only at some Ys.
    const u = 200;
    const v = 120;
    const reachable = [];
    for (let y = MIN_REACHABLE_Y; y <= MAX_REACHABLE_Y; y++) {
      if (yuvGamutOverflow({ y, u, v }) === 0) reachable.push(y);
    }
    expect(reachable.length).toBeGreaterThan(0);
    const top = reachable.at(-1) ?? 0;

    expect(fitYToGamut(u, v, 250)).toBe(top);
    // From inside the reachable band, nothing moves.
    expect(fitYToGamut(u, v, top)).toBe(top);
  });

  it("settles for the least-clipped Y at a U/V no Y reaches", () => {
    const y = fitYToGamut(0, 0, 128);
    const best = yuvGamutOverflow({ y, u: 0, v: 0 });
    expect(best).toBeGreaterThan(0);
    for (let other = MIN_REACHABLE_Y; other <= MAX_REACHABLE_Y; other++) {
      expect(yuvGamutOverflow({ y: other, u: 0, v: 0 })).toBeGreaterThanOrEqual(
        best,
      );
    }
  });
});

describe("wheelY", () => {
  it("steps one Y per tick, down darkens, within the reachable Ys", () => {
    expect(wheelY(100, 120)).toBe(99);
    expect(wheelY(100, -0.5)).toBe(101);
    expect(wheelY(MIN_REACHABLE_Y, 1)).toBe(MIN_REACHABLE_Y);
    expect(wheelY(MAX_REACHABLE_Y, -1)).toBe(MAX_REACHABLE_Y);
  });
});

describe("paintPlane", () => {
  const y = 128;
  const { pixels, inGamut } = paintPlane(y, false);

  it("is one opaque pixel per U/V", () => {
    expect(pixels).toHaveLength(SIZE * SIZE * 4);
    for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(255);
  });

  it("reports the fraction that's a real color", () => {
    let count = 0;
    for (let v = 0; v < SIZE; v++) {
      for (let u = 0; u < SIZE; u++) if (yuvInGamut({ y, u, v })) count++;
    }
    expect(inGamut).toBe(count / (SIZE * SIZE));
    expect(inGamut).toBeGreaterThan(0);
    expect(inGamut).toBeLessThan(1);
  });

  it("draws a reachable U/V in its own color, with V up", () => {
    const rgb = yuvToRgb({ y, u: 128, v: 128 });
    expect(pixel(pixels, 128, 128)).toEqual([rgb.r, rgb.g, rgb.b, 255]);

    // A reachable, interior point off the middle: drawn in the row for its
    // V, which is not the row for 255 - V.
    const at = yuvToRgb({ y, u: 128, v: 160 });
    expect(pixel(pixels, 128, 160)).toEqual([at.r, at.g, at.b, 255]);
  });

  it("hatches what isn't a real color, by theme", () => {
    expect(yuvInGamut({ y, u: 0, v: 0 })).toBe(false);
    const light = pixel(pixels, 0, 0)[0];
    const dark = pixel(paintPlane(y, true).pixels, 0, 0)[0];

    expect([212, 226]).toContain(light);
    expect([48, 58]).toContain(dark);
  });

  it("outlines the edge of the gamut, on every side", () => {
    // Walk from the middle in each direction until the gamut ends; the last
    // in-gamut pixel is the outline.
    for (const [du, dv] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      let u = 128;
      let v = 128;
      while (yuvInGamut({ y, u: u + du, v: v + dv })) {
        u += du;
        v += dv;
      }
      expect(pixel(pixels, u, v)).toEqual([34, 34, 34, 255]);
    }
  });
});
