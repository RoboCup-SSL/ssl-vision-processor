import { beforeEach, describe, expect, it } from "vitest";
import { cameraDoc, config } from "./config.svelte";
import { blankField } from "./geometry.svelte";
import {
  geometryValue,
  lineSpec,
  overridden,
  setGeometryKey,
} from "./lineDetection.svelte";
import { schema, type Schema } from "./schema.svelte";

const SCHEMA = {
  settings: {
    "geometry.refinement": { type: "boolean", default: true, apply: "restart" },
    "geometry.field_line_threshold": {
      type: "integer",
      default: 5,
      apply: "restart",
      range: { min: 0, max: 50, step: 1 },
    },
    "geometry.max_line_segment_angle": {
      type: "number",
      default: 3,
      apply: "restart",
      unit: "°",
      range: { min: 0, max: 15, step: 0.5 },
    },
    "geometry.min_line_segment_length": {
      type: "number",
      default: 10,
      apply: "restart",
    },
  },
  drivers: [],
} as unknown as Schema;

function load(
  defaults: Record<string, unknown> | undefined,
  own: Record<string, unknown> | undefined,
): void {
  config.doc = {
    version: 2,
    field: blankField(),
    optionalFieldLines: {
      goal2Goal: true,
      halfway: true,
      centerCircle: true,
      penalty: true,
    },
    ...(defaults ? { defaults: { geometry: defaults } } : {}),
    cameras: [
      { cameraId: 0, ...(own ? { config: { geometry: own } } : {}) },
      { cameraId: 1 },
    ],
  };
}

function ownBlock(): unknown {
  return cameraDoc(0)?.config?.["geometry"];
}

beforeEach(() => {
  schema.value = SCHEMA;
  load(undefined, undefined);
});

describe("lineSpec", () => {
  it("takes the slider's range, unit and fallback from the schema", () => {
    expect(lineSpec("max_line_segment_angle")).toEqual({
      min: 0,
      max: 15,
      step: 0.5,
      unit: "°",
      fallback: 3,
    });
  });

  it("gives a setting without a range a 0 - 100 slider", () => {
    expect(lineSpec("min_line_segment_length")).toMatchObject({
      min: 0,
      max: 100,
      step: 1,
    });
  });
});

describe("geometryValue", () => {
  it("is the camera's own value, else vision.yml's default, else the fallback", () => {
    expect(geometryValue(0, "field_line_threshold")).toBe(5);

    load({ field_line_threshold: 8 }, undefined);
    expect(geometryValue(0, "field_line_threshold")).toBe(8);

    load({ field_line_threshold: 8 }, { field_line_threshold: 12 });
    expect(geometryValue(0, "field_line_threshold")).toBe(12);
    expect(geometryValue(1, "field_line_threshold")).toBe(8);
    expect(overridden(0, "field_line_threshold")).toBe(true);
    expect(overridden(1, "field_line_threshold")).toBe(false);
  });

  it("keeps a camera's false refinement, not the true it would inherit", () => {
    load(undefined, { refinement: false });
    expect(geometryValue(0, "refinement")).toBe(false);
  });
});

describe("setGeometryKey", () => {
  it("writes an override and drops it when set back", () => {
    setGeometryKey(0, "field_line_threshold", 9);
    expect(ownBlock()).toEqual({ field_line_threshold: 9 });

    setGeometryKey(0, "field_line_threshold", 5);
    expect(ownBlock()).toBeUndefined();
  });

  it("keeps the camera's other keys when one goes", () => {
    load(undefined, { field_line_threshold: 9, refinement: false });
    setGeometryKey(0, "field_line_threshold", undefined);
    expect(ownBlock()).toEqual({ refinement: false });
  });

  it("leaves the document alone when nothing changes", () => {
    load(undefined, { field_line_threshold: 9 });
    const before = ownBlock();
    setGeometryKey(0, "field_line_threshold", 9);
    setGeometryKey(0, "refinement", true);
    expect(ownBlock()).toBe(before);
  });

  it("does nothing for a camera that isn't in the document", () => {
    setGeometryKey(7, "field_line_threshold", 9);
    expect(config.doc?.cameras).toHaveLength(2);
  });
});
