import { beforeEach, describe, expect, it } from "vitest";
import {
  config,
  type ConfigDocument,
  type ConfigState,
} from "../config.svelte";
import { blankField, type FieldPreset } from "../geometry.svelte";
import { checklist, isTicked } from "../checklist/checklist.svelte";
import { fileDialogs } from "../layout/fileDialogs.svelte";
import {
  applyPresetToDraft,
  finishWizard,
  nextStep,
  openWizard,
  previousStep,
  WIZARD_STEPS,
  wizard,
  wizardCameraCount,
} from "./wizard.svelte";

const ALL_LINES = {
  goal2Goal: true,
  halfway: true,
  centerCircle: true,
  penalty: true,
};

function doc(over: Partial<ConfigDocument> = {}): ConfigDocument {
  return {
    version: 2,
    field: { ...blankField(), fieldLength: 9000, fieldWidth: 6000 },
    optionalFieldLines: ALL_LINES,
    cameras: [{ cameraId: 0 }, { cameraId: 1 }],
    ...over,
  };
}

function current(): ConfigDocument {
  if (!config.doc) throw new Error("no document");
  return config.doc;
}

beforeEach(() => {
  config.doc = doc();
  config.state = null;
  checklist.ticks = {};
  fileDialogs.save = false;
  wizard.open = false;
  wizard.step = "finish";
});

describe("openWizard", () => {
  it("starts at the first step, from the current field and layout", () => {
    openWizard();

    expect(wizard.open).toBe(true);
    expect(wizard.step).toBe("start");
    expect(wizard.fieldLayout).toBe("full");
    expect(wizard.cameraCount).toBe(2);
    expect(wizard.draft.field.fieldLength).toBe(9000);
    expect(wizard.draft.optionalFieldLines).toEqual(ALL_LINES);
  });

  it("counts physical cameras on a half field", () => {
    config.doc = doc({ layout: { cameraCount: 4, halfField: true } });
    openWizard();

    expect(wizard.fieldLayout).toBe("half");
    expect(wizard.cameraCount).toBe(2);
  });

  it("edits a copy: the document only changes on finish", () => {
    openWizard();
    wizard.draft.field.fieldLength = 12000;
    wizard.open = false;

    expect(current().field.fieldLength).toBe(9000);
  });
});

describe("steps", () => {
  it("go forward and back, and stop at either end", () => {
    wizard.step = "start";
    previousStep();
    expect(wizard.step).toBe("start");

    for (const step of WIZARD_STEPS.slice(1)) {
      nextStep();
      expect(wizard.step).toBe(step);
    }
    nextStep();
    expect(wizard.step).toBe("finish");

    previousStep();
    expect(wizard.step).toBe("dimensions");
  });
});

describe("applyPresetToDraft", () => {
  it("fills the draft from the preset, not the document", () => {
    openWizard();
    const preset: FieldPreset = {
      name: "Division A",
      field: { ...blankField(), fieldLength: 12000, fieldWidth: 9000 },
      optionalFieldLines: { ...ALL_LINES, penalty: false },
    };
    applyPresetToDraft(preset);
    preset.field.fieldLength = 1;

    expect(wizard.draft.field.fieldLength).toBe(12000);
    expect(wizard.draft.optionalFieldLines.penalty).toBe(false);
    expect(current().field.fieldLength).toBe(9000);
  });
});

describe("wizardCameraCount", () => {
  it("doubles the regions on a half field", () => {
    wizard.fieldLayout = "full";
    wizard.cameraCount = 2;
    expect(wizardCameraCount()).toBe(2);

    wizard.fieldLayout = "half";
    expect(wizardCameraCount()).toBe(4);
  });
});

describe("finishWizard", () => {
  it("applies the draft, the layout and ticks the field", () => {
    openWizard();
    wizard.draft.field.fieldLength = 12000;
    wizard.fieldLayout = "half";
    wizard.cameraCount = 2;
    finishWizard();

    expect(wizard.open).toBe(false);
    expect(current().field.fieldLength).toBe(12000);
    expect(current().layout).toEqual({ cameraCount: 4, halfField: true });
    expect(isTicked("field")).toBe(true);
  });

  it("leaves no link between the draft and the document", () => {
    openWizard();
    finishWizard();
    wizard.draft.field.fieldLength = 1;

    expect(current().field.fieldLength).toBe(9000);
  });

  it("opens Save on a first run, since saving starts publishing", () => {
    config.state = { firstRun: true } as ConfigState;
    openWizard();
    finishWizard();
    expect(fileDialogs.save).toBe(true);
  });

  it("doesn't open Save otherwise", () => {
    config.state = { firstRun: false } as ConfigState;
    openWizard();
    finishWizard();
    expect(fileDialogs.save).toBe(false);
  });
});
