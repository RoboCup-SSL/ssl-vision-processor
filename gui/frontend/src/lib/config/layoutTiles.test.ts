import { describe, expect, it } from "vitest";
import { detailsCorner, GAP, placement, videoOrientation } from "./layoutTiles";

const EXTENT = { halfLength: 5000, halfWidth: 3000 };
const FIELD = { length: 9000, width: 6000 };
const NONE = { x: false, y: false };

function slice(minX: number, maxX: number, minY: number, maxY: number) {
  return { minX, maxX, minY, maxY };
}

describe("placement", () => {
  const leftHalf = slice(-5000, 0, -3000, 3000);
  const topRight = slice(0, 5000, 0, 3000);

  it("puts +x right and +y up", () => {
    expect(placement(leftHalf, EXTENT, NONE)).toEqual({
      left: GAP,
      top: GAP,
      width: 50 - 2 * GAP,
      height: 100 - 2 * GAP,
    });
    expect(placement(topRight, EXTENT, NONE)).toMatchObject({
      left: 50 + GAP,
      top: GAP,
    });
  });

  it("swaps sides when x or y runs backwards", () => {
    expect(placement(leftHalf, EXTENT, { x: true, y: false }).left).toBe(
      50 + GAP,
    );
    expect(placement(topRight, EXTENT, { x: true, y: true })).toMatchObject({
      left: GAP,
      top: 50 + GAP,
    });
  });

  it("keeps the size whichever way the view turns", () => {
    for (const flip of [NONE, { x: true, y: false }, { x: true, y: true }]) {
      expect(placement(topRight, EXTENT, flip)).toMatchObject({
        width: 50 - 2 * GAP,
        height: 50 - 2 * GAP,
      });
    }
  });
});

describe("detailsCorner", () => {
  const corner = (s: ReturnType<typeof slice>, flip = NONE) =>
    detailsCorner(s, FIELD, flip);

  it("is top-left for one camera over the whole field", () => {
    expect(corner(slice(-4500, 4500, -3000, 3000))).toEqual({
      top: true,
      left: true,
    });
  });

  it("is the outer top corner for two cameras", () => {
    expect(corner(slice(-4500, 0, -3000, 3000))).toEqual({
      top: true,
      left: true,
    });
    expect(corner(slice(0, 4500, -3000, 3000))).toEqual({
      top: true,
      left: false,
    });
  });

  it("is each tile's outer corner for four, following the view", () => {
    const bottomRight = slice(0, 4500, -3000, 0);
    expect(corner(bottomRight)).toEqual({ top: false, left: false });
    expect(corner(bottomRight, { x: true, y: true })).toEqual({
      top: true,
      left: true,
    });
    expect(corner(bottomRight, { x: true, y: false })).toEqual({
      top: false,
      left: true,
    });
  });
});

// 2x2 matrices for CSS's rotate(deg) and scaleX(-1), y down.
type M = [number, number, number, number];

function mul(a: M, b: M): M {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
  ];
}

function rot(deg: number): M {
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), -Math.sin(r), Math.sin(r), Math.cos(r)];
}

const MIRROR: M = [-1, 0, 0, 1];
const ID: M = [1, 0, 0, 1];

// VideoPlayer's transform: rotate(rotate) then, if mirror, scaleX(-1), which
// CSS applies right to left.
function css(o: { rotate: number; mirror: boolean }): M {
  return mul(rot(o.rotate), o.mirror ? MIRROR : ID);
}

describe("videoOrientation", () => {
  it("is the camera's own orientation in the default view", () => {
    expect(
      videoOrientation(undefined, { rotate180: false, mirror: false }),
    ).toEqual({
      rotate: 0,
      mirror: false,
    });
    expect(
      videoOrientation(
        { rotate: 90, mirror: true },
        { rotate180: false, mirror: false },
      ),
    ).toEqual({ rotate: 90, mirror: true });
  });

  it("is the same transform as the view applied after the camera's", () => {
    for (const rotate of [0, 90, 180, 270] as const) {
      for (const mirror of [false, true]) {
        for (const rotate180 of [false, true]) {
          for (const viewMirror of [false, true]) {
            const camera = { rotate, mirror };
            const view = { rotate180, mirror: viewMirror };
            // The field sketch's scale(x, y) for this view (flips()).
            const flipX = rotate180 !== viewMirror ? -1 : 1;
            const flipY = rotate180 ? -1 : 1;
            const viewM: M = [flipX, 0, 0, flipY];
            const expected = mul(viewM, css({ rotate, mirror }));
            const got = css(videoOrientation(camera, view));

            got.forEach((value, i) => {
              expect(value).toBeCloseTo(expected[i] ?? NaN, 10);
            });
          }
        }
      }
    }
  });
});
