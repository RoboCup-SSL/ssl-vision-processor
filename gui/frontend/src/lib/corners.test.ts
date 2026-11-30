import { describe, expect, it } from "vitest";
import {
  aroundFirst,
  clampToImage,
  clockwiseFromFirst,
  fitsImage,
  goalMarkings,
  homography,
  initialCorners,
  rescaleCorners,
  resolutionStatus,
  rotateTo,
  type Segment,
} from "./corners";
import { computeFieldSlice } from "./fieldSplit";
import { blankField } from "./geometry.svelte";

// Clockwise on screen (y down): top left, top right, bottom right, bottom left.
const tl = { x: 10, y: 10 };
const tr = { x: 90, y: 12 };
const br = { x: 88, y: 80 };
const bl = { x: 12, y: 78 };

describe("rotateTo", () => {
  it("puts index first, keeping the order around the polygon", () => {
    expect(rotateTo([tl, tr, br, bl], 2)).toEqual([br, bl, tl, tr]);
    expect(rotateTo([tl, tr, br, bl], 0)).toEqual([tl, tr, br, bl]);
  });
});

describe("aroundFirst", () => {
  it("uncrosses a seed saved with the origin moved to the front", () => {
    // What the picker used to save for origin br: [br, tl, tr, bl].
    expect(aroundFirst([br, tl, tr, bl])).toEqual([br, bl, tl, tr]);
  });

  it("leaves an ordered seed alone", () => {
    expect(aroundFirst([tr, br, bl, tl])).toEqual([tr, br, bl, tl]);
  });
});

describe("clockwiseFromFirst", () => {
  it("keeps the first and runs the rest clockwise on screen", () => {
    expect(clockwiseFromFirst([bl, tl, tr, br])).toEqual([bl, tl, tr, br]);
    expect(clockwiseFromFirst([bl, br, tr, tl])).toEqual([bl, tl, tr, br]);
  });
});

describe("homography", () => {
  it("maps the four corners onto the four points, and lines to lines", () => {
    const field = [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 0 },
    ];
    const image = [bl, tl, tr, br];
    const map = homography(field, image);
    if (!map) throw new Error("no homography");

    field.forEach((p, i) => {
      const q = map(p);
      expect(q?.x).toBeCloseTo(image[i]?.x ?? NaN, 6);
      expect(q?.y).toBeCloseTo(image[i]?.y ?? NaN, 6);
    });
  });

  it("is undefined for points in a line", () => {
    const line = [0, 1, 2, 3].map((i) => ({ x: i, y: i }));
    expect(homography(line, [tl, tr, br, bl])).toBeUndefined();
  });
});

describe("goalMarkings", () => {
  const field = {
    ...blankField(),
    fieldLength: 9000,
    fieldWidth: 6000,
    goalWidth: 1000,
    goalDepth: 180,
    penaltyAreaDepth: 1000,
    penaltyAreaWidth: 2000,
  };

  // The x extents of what's drawn, and whether it reaches past y = 0.
  function extent(segments: Segment[]): {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } {
    const points = segments.flat();

    return {
      minX: Math.min(...points.map((p) => p.x)),
      maxX: Math.max(...points.map((p) => p.x)),
      minY: Math.min(...points.map((p) => p.y)),
      maxY: Math.max(...points.map((p) => p.y)),
    };
  }

  it("draws both goals for one camera", () => {
    const all = goalMarkings(field, computeFieldSlice(0, 1, 9000, 6000));
    expect(all).toHaveLength(12);
    expect(extent(all)).toEqual({
      minX: -4680,
      maxX: 4680,
      minY: -1000,
      maxY: 1000,
    });
  });

  it("draws one whole goal for each half of two", () => {
    const left = goalMarkings(field, computeFieldSlice(0, 2, 9000, 6000));
    expect(extent(left)).toEqual({
      minX: -4680,
      maxX: -3500,
      minY: -1000,
      maxY: 1000,
    });
  });

  it("draws half a goal at the corner for each quarter of four", () => {
    const quarter = goalMarkings(field, computeFieldSlice(0, 4, 9000, 6000));
    expect(extent(quarter)).toEqual({
      minX: -4680,
      maxX: -3500,
      minY: -1000,
      maxY: 0,
    });
  });
});

describe("initialCorners", () => {
  it("is an inset rectangle without a saved seed", () => {
    expect(initialCorners(undefined, 1000, 600)).toEqual([
      { x: 150, y: 90 },
      { x: 850, y: 90 },
      { x: 850, y: 510 },
      { x: 150, y: 510 },
    ]);
  });

  it("starts on whole pixels, which is all the host accepts", () => {
    for (const [w, h] of [
      [1280, 1024],
      [2048, 1536],
      [1424, 1224],
    ]) {
      for (const p of initialCorners(undefined, w ?? 0, h ?? 0)) {
        expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
      }
    }
  });

  it("takes four saved corners that fit, first kept first, uncrossed", () => {
    const crossed: [number, number][] = [
      [10, 10],
      [90, 90],
      [90, 10],
      [10, 90],
    ];
    const corners = initialCorners(crossed, 100, 100);

    expect(corners[0]).toEqual({ x: 10, y: 10 });
    expect(corners).toHaveLength(4);
    // Neighbours around the quadrilateral share an x or a y.
    for (let i = 0; i < 4; i++) {
      const p = corners[i];
      const q = corners[(i + 1) % 4];
      expect(p && q && (p.x === q.x || p.y === q.y)).toBe(true);
    }
  });

  it("falls back to the rectangle when a saved corner is off the image", () => {
    const saved: [number, number][] = [
      [10, 10],
      [1900, 10],
      [1900, 1000],
      [10, 1000],
    ];
    expect(initialCorners(saved, 640, 480)[1]).toEqual({ x: 544, y: 72 });
  });

  it("falls back to the rectangle for fewer than four", () => {
    expect(initialCorners([[1, 1]], 100, 100)[0]).toEqual({ x: 15, y: 15 });
  });
});

describe("fitsImage and clampToImage", () => {
  it("count the image's own edges as on it", () => {
    expect(
      fitsImage(
        [
          { x: 0, y: 0 },
          { x: 640, y: 480 },
        ],
        640,
        480,
      ),
    ).toBe(true);
    expect(fitsImage([{ x: 641, y: 0 }], 640, 480)).toBe(false);
    expect(fitsImage([{ x: 0, y: -1 }], 640, 480)).toBe(false);
  });

  it("keep a dragged marker on the image, in whole pixels", () => {
    expect(clampToImage({ x: 12.4, y: 7.6 }, 640, 480)).toEqual({
      x: 12,
      y: 8,
    });
    expect(clampToImage({ x: -5, y: 999 }, 640, 480)).toEqual({ x: 0, y: 480 });
  });
});

describe("resolutionStatus", () => {
  it.each([
    [[640, 480], "ok"],
    [[1280, 960], "rescalable"],
    [[1920, 1080], "aspect"],
    [[0, 0], "unknown"],
    [[640, 0], "unknown"],
  ] as const)("calls corners picked at %j %s on 640x480", (res, status) => {
    expect(resolutionStatus([res[0], res[1]], 640, 480)).toBe(status);
  });
});

describe("rescaleCorners", () => {
  it("maps corners onto an image of the same aspect", () => {
    expect(
      rescaleCorners(
        [
          [100, 50],
          [1279, 959],
        ],
        [1280, 960],
        640,
      ),
    ).toEqual([
      { x: 50, y: 25 },
      { x: 640, y: 480 },
    ]);
  });
});
