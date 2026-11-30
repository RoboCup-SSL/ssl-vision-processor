// What component tests need from a browser that jsdom doesn't have: an SVG's
// screen transform and pointer capture. Each stub is undone by
// vi.restoreAllMocks().
import { vi } from "vitest";

interface Matrix {
  a: number;
  d: number;
  e: number;
  f: number;
  inverse: () => Matrix;
}

function matrix(scale: number, x: number, y: number): Matrix {
  return {
    a: scale,
    d: scale,
    e: x,
    f: y,
    inverse: () => matrix(1 / scale, -x / scale, -y / scale),
  };
}

// Every <svg> drawn at scale screen pixels per user unit, its origin at
// (left, top) on screen.
export function stubSvgScreen(scale: number, left = 0, top = 0): void {
  const proto = SVGSVGElement.prototype as unknown as Record<string, unknown>;

  proto["getScreenCTM"] ??= () => null;
  proto["createSVGPoint"] ??= () => null;

  vi.spyOn(SVGSVGElement.prototype, "getScreenCTM").mockImplementation(
    () => matrix(scale, left, top) as unknown as DOMMatrix,
  );
  vi.spyOn(SVGSVGElement.prototype, "createSVGPoint").mockImplementation(() => {
    const point = {
      x: 0,
      y: 0,
      matrixTransform: (m: Matrix) => ({
        x: m.a * point.x + m.e,
        y: m.d * point.y + m.f,
      }),
    };
    return point as unknown as DOMPoint;
  });
}

// setPointerCapture and friends, which jsdom leaves out.
export function stubPointerCapture(): void {
  const proto = Element.prototype as unknown as Record<string, unknown>;

  for (const name of [
    "setPointerCapture",
    "releasePointerCapture",
    "hasPointerCapture",
  ]) {
    proto[name] ??= () => false;
  }

  vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(
    () => undefined,
  );
}

// A pointer event at screen (x, y). jsdom's PointerEvent drops clientX/Y,
// so they're set on a MouseEvent of the pointer type instead.
export function pointer(type: string, x: number, y: number): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });

  return event;
}

// Every element laid out as the same box on screen.
export function stubLayout(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({
      ...rect,
      x: rect.left,
      y: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      toJSON: () => rect,
    }),
  );
}

// No 2D canvas, quietly: jsdom logs an error for getContext otherwise.
export function stubCanvas(): void {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => null,
  );
}
