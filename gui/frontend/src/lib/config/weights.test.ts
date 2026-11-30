import { describe, expect, it } from "vitest";
import {
  barycentricToPoint,
  clampToValidWeights,
  DEFAULT_HISTORY_FORCE,
  DEFAULT_MIN_REFERENCE_FORCE,
  DEFAULT_REFERENCE_FORCE,
  normalizeForceInput,
  pointToBarycentric,
  V_HIST,
  V_REF,
  V_UPDATE,
} from "./weights";

describe("barycentric coordinates", () => {
  it("put each force's whole weight on its own vertex", () => {
    expect(barycentricToPoint(1, 0, 0)).toEqual(V_REF);
    expect(barycentricToPoint(0, 1, 0)).toEqual(V_HIST);
    expect(barycentricToPoint(0, 0, 1)).toEqual(V_UPDATE);
  });

  it("round-trip a point inside the triangle", () => {
    for (const [r, h] of [
      [0.1, 0.7],
      [1 / 3, 1 / 3],
      [0.5, 0],
      [0.05, 0.9],
    ] as const) {
      const w = pointToBarycentric(barycentricToPoint(r, h, 1 - r - h));
      expect(w.r).toBeCloseTo(r, 12);
      expect(w.h).toBeCloseTo(h, 12);
      expect(w.u).toBeCloseTo(1 - r - h, 12);
    }
  });

  it("give a point outside the triangle a negative weight", () => {
    const below = pointToBarycentric({ x: 50, y: 100 });
    expect(below.r).toBeLessThan(0);
    expect(below.r + below.h + below.u).toBeCloseTo(1, 12);
  });
});

describe("clampToValidWeights", () => {
  it("leaves a valid weighting as it is", () => {
    expect(clampToValidWeights({ r: 0.2, h: 0.5, u: 0.3 }, 0.05)).toEqual({
      r: 0.2,
      h: 0.5,
      u: 0.3,
    });
  });

  it("pulls a point outside the triangle back onto its edge", () => {
    const w = clampToValidWeights({ r: -0.2, h: 0.8, u: 0.4 }, 0);
    expect(w).toEqual({ r: 0, h: 0.667, u: 0.333 });
  });

  it("raises the reference weight to the floor, keeping history:update", () => {
    const w = clampToValidWeights({ r: 0, h: 0.75, u: 0.25 }, 0.2);
    expect(w).toEqual({ r: 0.2, h: 0.6, u: 0.2 });
  });

  it("splits the rest evenly when the point is on the reference vertex's far side", () => {
    expect(clampToValidWeights({ r: 0, h: 0, u: 0 }, 0)).toEqual({
      r: 1,
      h: 0,
      u: 0,
    });
    expect(clampToValidWeights({ r: 0.01, h: -1, u: -1 }, 0)).toEqual({
      r: 1,
      h: 0,
      u: 0,
    });
  });

  it("always sums to 1, to rounding", () => {
    for (let x = -10; x <= 110; x += 7) {
      for (let y = -10; y <= 110; y += 7) {
        const w = clampToValidWeights(pointToBarycentric({ x, y }), 0.05);
        expect(w.r).toBeGreaterThanOrEqual(0.05);
        expect(w.h).toBeGreaterThanOrEqual(0);
        expect(w.u).toBeGreaterThanOrEqual(0);
        expect(Math.abs(w.r + w.h + w.u - 1)).toBeLessThanOrEqual(0.002);
      }
    }
  });

  it("puts restore defaults on ssl-vision-processor's fallback", () => {
    const w = clampToValidWeights(
      {
        r: DEFAULT_REFERENCE_FORCE,
        h: DEFAULT_HISTORY_FORCE,
        u: 1 - DEFAULT_REFERENCE_FORCE - DEFAULT_HISTORY_FORCE,
      },
      DEFAULT_MIN_REFERENCE_FORCE,
    );
    expect(w).toEqual({ r: 0.1, h: 0.7, u: 0.2 });
  });
});

describe("normalizeForceInput", () => {
  it.each([
    [0.05, 0.05],
    [0.5, 0.5],
    // 1 to 100 is a percentage.
    [1, 0.01],
    [5, 0.05],
    [100, 1],
    // Out of range is clamped.
    [150, 1],
    [-3, 0],
    [0.12345, 0.123],
  ])("reads %s as %s", (typed, stored) => {
    expect(normalizeForceInput(typed)).toBe(stored);
  });
});
