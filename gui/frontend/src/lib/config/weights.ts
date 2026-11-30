// The color-update weights triangle's math (WeightTriangle.svelte):
// reference_force, history_force and the implied "current frame" weight
// (1 - both) as barycentric coordinates of a point in the triangle.

export interface Weights {
  r: number;
  h: number;
  u: number;
}

export interface Point {
  x: number;
  y: number;
}

// ssl-vision-processor's own fallback (Resources.cpp:202-203, colorconfig.go's
// ReadColorConfig) -- what a color update uses when config.yml has neither
// force set at all. "Restore defaults" puts the marker back here, not at
// some arbitrary triangle centroid.
export const DEFAULT_REFERENCE_FORCE = 0.1;
export const DEFAULT_HISTORY_FORCE = 0.7;

// colorconfig.go's defaultMinReferenceForce -- this one's a Go-host-only
// safety rail, not a C++ fallback, but "restore defaults" should still put
// it back rather than leaving behind whatever floor was last typed in.
export const DEFAULT_MIN_REFERENCE_FORCE = 0.05;

// Triangle vertices in a 0-100 viewBox. Order matters: it fixes which
// barycentric weight is which force everywhere below.
export const V_REF: Point = { x: 50, y: 6 };
export const V_HIST: Point = { x: 6, y: 94 };
export const V_UPDATE: Point = { x: 94, y: 94 };

export function barycentricToPoint(r: number, h: number, u: number): Point {
  return {
    x: r * V_REF.x + h * V_HIST.x + u * V_UPDATE.x,
    y: r * V_REF.y + h * V_HIST.y + u * V_UPDATE.y,
  };
}

// Standard point-in-triangle barycentric inversion (A=V_REF, B=V_HIST,
// C=V_UPDATE). Returns unclamped weights -- the caller is responsible for
// pulling a point dragged outside the triangle back to something valid.
export function pointToBarycentric(p: Point): Weights {
  const v0 = { x: V_HIST.x - V_REF.x, y: V_HIST.y - V_REF.y };
  const v1 = { x: V_UPDATE.x - V_REF.x, y: V_UPDATE.y - V_REF.y };
  const v2 = { x: p.x - V_REF.x, y: p.y - V_REF.y };

  const d00 = v0.x * v0.x + v0.y * v0.y;
  const d01 = v0.x * v1.x + v0.y * v1.y;
  const d11 = v1.x * v1.x + v1.y * v1.y;
  const d20 = v2.x * v0.x + v2.y * v0.y;
  const d21 = v2.x * v1.x + v2.y * v1.y;

  const denom = d00 * d11 - d01 * d01;
  const h = (d11 * d20 - d01 * d21) / denom;
  const u = (d00 * d21 - d01 * d20) / denom;

  return { r: 1 - h - u, h, u };
}

// Rounds to keep the saved/displayed values from carrying float noise
// picked up by the drag math (e.g. 0.30000000000000004) -- config.yml's own
// rounding (colorconfig.go's formatForce) is coarser and independent of
// this; this is purely for a clean live readout while dragging.
export function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

// Clamps a raw drag point to a valid, in-triangle, floor-respecting
// weighting: negative-component clip + renormalize handles the point
// having been dragged outside the triangle at all; the floor step then
// pushes the reference weight up to minReference while preserving the
// history:update *ratio* the drag direction implied, rather than just
// clamping it and letting the sum drift off 1.
export function clampToValidWeights(
  raw: Weights,
  minReference: number,
): Weights {
  let r = Math.max(0, raw.r);
  let h = Math.max(0, raw.h);
  let u = Math.max(0, raw.u);

  const sum = r + h + u;
  if (sum <= 0) {
    r = 1;
    h = 0;
    u = 0;
  } else {
    r /= sum;
    h /= sum;
    u /= sum;
  }

  if (r < minReference) {
    r = minReference;
    const remaining = 1 - r;
    const hu = h + u;

    if (hu <= 0) {
      h = remaining / 2;
      u = remaining / 2;
    } else {
      h = (h / hu) * remaining;
      u = (u / hu) * remaining;
    }
  }

  return { r: round(r), h: round(h), u: round(u) };
}

// The minimum reference weight as typed: anything from 1-100 is read as a
// percentage, not a fraction, since that's the more natural way to think of
// a weight and 0-1 fractions invite an off-by-100 mistake. Clamped to 0-1.
export function normalizeForceInput(raw: number): number {
  const asFraction = raw >= 1 && raw <= 100 ? raw / 100 : raw;

  return round(Math.min(1, Math.max(0, asFraction)));
}
