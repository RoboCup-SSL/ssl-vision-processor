// The YUV reference plane's math (YuvPositionPane.svelte): one U/V slice at
// a fixed Y, what of it is a real color, and pointer positions on it.
import {
  MAX_REACHABLE_Y,
  MIN_REACHABLE_Y,
  yuvGamutOverflow,
  yuvInGamut,
  yuvToRgb,
} from "../color.svelte";

// U and V both range 0-255 in this codebase's own YUV (see
// color.svelte.ts's rgbToYuv) -- the field is drawn one canvas pixel per
// U/V value, so PLANE_SIZE doubles as both the value range and the
// canvas's pixel dimensions.
export const PLANE_SIZE = 255;

// Screen space (CSS "top", canvas rows) increases downward; canonical YUV
// diagrams -- Wikipedia's UV plane included -- draw V increasing upward.
// Every place that converts between "V, the data value" and "on-screen
// vertical position" goes through one of these two, so the flip is applied
// exactly once and can't drift out of sync between the canvas draw, the
// marker position, and the pointer-drag math.
export function vToScreenFraction(v: number): number {
  return 1 - v / PLANE_SIZE;
}

export function screenFractionToV(fraction: number): number {
  return (1 - fraction) * PLANE_SIZE;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// The U/V under a pointer at (clientX, clientY) over a plane drawn in rect,
// rounded and clamped to the plane. Uses the rendered (CSS) box, not the
// canvas's own pixel buffer, so the math holds at any display size.
export function uvAt(
  clientX: number,
  clientY: number,
  rect: Rect,
): { u: number; v: number } {
  const u = ((clientX - rect.left) / rect.width) * PLANE_SIZE;
  const v = screenFractionToV((clientY - rect.top) / rect.height);

  return {
    u: Math.round(Math.min(PLANE_SIZE, Math.max(0, u))),
    v: Math.round(Math.min(PLANE_SIZE, Math.max(0, v))),
  };
}

// The Y closest to `anchor` at which (u, v) is a real color. Dragging into
// the hatched region at the current slice would otherwise commit a clamped
// RGB whose actual U/V differs from the cursor's -- the marker (drawn at
// the stored color's real U/V) visibly detaches from the cursor. Moving to
// a brightness where the cursor's U/V is reachable keeps them together.
// For each channel the reachable Ys form an interval, so the nearest one
// is an interval endpoint; a plain scan over the ~220 valid Ys is cheap
// and also covers the U/V corners that no Y reaches, where it settles for
// the least-clipped Y instead.
export function fitYToGamut(u: number, v: number, anchor: number): number {
  let bestY = anchor;
  let bestErr = yuvGamutOverflow({ y: anchor, u, v });
  if (bestErr === 0) return anchor;

  for (let y = MIN_REACHABLE_Y; y <= MAX_REACHABLE_Y; y++) {
    const err = yuvGamutOverflow({ y, u, v });
    if (
      err < bestErr ||
      (err === bestErr && Math.abs(y - anchor) < Math.abs(bestY - anchor))
    ) {
      bestErr = err;
      bestY = y;
    }
  }

  return bestY;
}

// One notch of Y per wheel tick, whatever deltaY's magnitude (trackpads and
// mice report wildly different scales): scrolling down darkens. Kept within
// the reachable Ys.
export function wheelY(y: number, deltaY: number): number {
  const step = deltaY > 0 ? -1 : 1;

  return Math.min(MAX_REACHABLE_Y, Math.max(MIN_REACHABLE_Y, y + step));
}

// Colors for what isn't a real color and for the gamut's outline.
const EDGE = 34;
const HATCH_LIGHT: [number, number] = [212, 226];
const HATCH_DARK: [number, number] = [48, 58];

// The slice at y as RGBA pixels, (PLANE_SIZE + 1) square with V up, and the
// fraction of it that's a real color. Out-of-gamut pixels are a muted
// checkerboard rather than their (clamped, misleading) color -- same
// convention as a transparency checker, and the same idea as a CIE
// chromaticity diagram graying out everything outside the reachable
// triangle. In-gamut pixels with an out-of-gamut neighbour are drawn as a
// solid outline: near the brightness extremes the reachable area shrinks to
// a small, sharply-angled shape, and without a deliberate-looking edge that
// reads as a rendering bug.
export function paintPlane(
  y: number,
  dark: boolean,
): { pixels: Uint8ClampedArray; inGamut: number } {
  const size = PLANE_SIZE + 1;
  const inGamut = new Uint8Array(size * size);
  let inGamutCount = 0;

  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      if (yuvInGamut({ y, u, v })) {
        inGamut[v * size + u] = 1;
        inGamutCount++;
      }
    }
  }

  const pixels = new Uint8ClampedArray(size * size * 4);
  const hatch = dark ? HATCH_DARK : HATCH_LIGHT;
  const isInGamut = (u: number, v: number): boolean =>
    u >= 0 && u < size && v >= 0 && v < size && inGamut[v * size + u] === 1;

  for (let v = 0; v < size; v++) {
    // Data stays keyed by v; only the row it's written to is flipped, so V
    // increases upward on screen.
    const row = Math.round(vToScreenFraction(v) * PLANE_SIZE);

    for (let u = 0; u < size; u++) {
      const i = (row * size + u) * 4;

      if (isInGamut(u, v)) {
        const isEdge =
          !isInGamut(u - 1, v) ||
          !isInGamut(u + 1, v) ||
          !isInGamut(u, v - 1) ||
          !isInGamut(u, v + 1);

        if (isEdge) {
          pixels[i] = EDGE;
          pixels[i + 1] = EDGE;
          pixels[i + 2] = EDGE;
        } else {
          const rgb = yuvToRgb({ y, u, v });
          pixels[i] = rgb.r;
          pixels[i + 1] = rgb.g;
          pixels[i + 2] = rgb.b;
        }
      } else {
        const shade = (u + v) % 16 < 8 ? hatch[0] : hatch[1];
        pixels[i] = shade;
        pixels[i + 1] = shade;
        pixels[i + 2] = shade;
      }

      pixels[i + 3] = 255;
    }
  }

  return { pixels, inGamut: inGamutCount / (size * size) };
}
