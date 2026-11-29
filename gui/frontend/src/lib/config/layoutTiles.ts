// Where the Camera Layout map (LayoutMap.svelte) draws each camera's tile,
// and which way its video turns, for how this browser views the field
// (layoutView.svelte.ts).
import type { FieldSlice } from "../fieldSplit";

export interface Flips {
  x: boolean;
  y: boolean;
}

// The sketch's extent from the centre, in mm: half the field plus its
// margin.
export interface Extent {
  halfLength: number;
  halfWidth: number;
}

// Inset per side, in percent, so neighbouring tiles' borders don't touch.
export const GAP = 0.4;

// A slice's box in percent of the sketch: +x right and +y up, unless the
// view is turned around or mirrored.
export function placement(
  slice: FieldSlice,
  extent: Extent,
  flip: Flips,
): { left: number; top: number; width: number; height: number } {
  const { minX, maxX, minY, maxY } = slice;
  const { halfLength, halfWidth } = extent;
  const fromLeft = flip.x ? halfLength - maxX : minX + halfLength;
  const fromTop = flip.y ? minY + halfWidth : halfWidth - maxY;

  return {
    left: (fromLeft / (2 * halfLength)) * 100 + GAP,
    top: (fromTop / (2 * halfWidth)) * 100 + GAP,
    width: ((maxX - minX) / (2 * halfLength)) * 100 - 2 * GAP,
    height: ((maxY - minY) / (2 * halfWidth)) * 100 - 2 * GAP,
  };
}

// The tile corner the details go in: the outer one on screen, preferring
// the top and the left. A tile spanning the whole field length or width
// counts as left or top, so one camera is top-left, two are top-left and
// top-right, and four take all four corners.
export function detailsCorner(
  slice: FieldSlice,
  field: { length: number; width: number },
  flip: Flips,
): { top: boolean; left: boolean } {
  const { minX, maxX, minY, maxY } = slice;
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const fullWidth = maxX - minX >= field.length;
  const fullHeight = maxY - minY >= field.width;

  return {
    left: fullWidth || (flip.x ? centerX > 0 : centerX < 0),
    top: fullHeight || (flip.y ? centerY < 0 : centerY > 0),
  };
}

// How a tile's video turns: the camera's own mounting (a rotation, then an
// optional mirror), then the view's. A mirror before a rotation equals the
// opposite rotation after it, so the result is still one rotation and an
// optional mirror.
export function videoOrientation(
  camera: { rotate?: number; mirror?: boolean } | undefined,
  view: { rotate180: boolean; mirror: boolean },
): { rotate: number; mirror: boolean } {
  const turn = (camera?.rotate ?? 0) + (view.rotate180 ? 180 : 0);
  const mirror = camera?.mirror ?? false;

  return view.mirror
    ? { rotate: -turn, mirror: !mirror }
    : { rotate: turn, mirror };
}
