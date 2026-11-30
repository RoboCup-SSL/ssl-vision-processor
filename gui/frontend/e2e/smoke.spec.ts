// Smoke tests against the real host: every page renders without a script
// error, and the main paths through the API (edit, reject, unlock) work from
// the UI. The host runs on testdata/vision.yml: two cameras, camera 0 with a
// locked calibration.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

// Every page, as #<camera>/<page>. advanced is shown only to expert users.
const PAGES = [
  "0/live_field",
  "0/team_assignment",
  "0/network",
  "0/field_dimensions",
  "0/layout",
  "0/advanced",
  "0/alerts",
  "0/camera",
  "0/geometry",
  "0/color",
  "0/stream",
  "1/camera",
  "1/geometry",
  "1/color",
];

// Script errors on page, collected for the test to assert there are none.
function pageErrors(page: Page): string[] {
  const errors: string[] = [];

  page.on("pageerror", (err) => errors.push(err.message));

  return errors;
}

test.beforeEach(async ({ page, request }) => {
  // Back to the file on disk, so each test starts from the fixture. Nothing
  // here saves, so the file itself never changes.
  expect((await request.post("/api/config/reload")).ok()).toBe(true);

  await page.addInitScript(() => {
    localStorage.setItem(
      "vision-processor-gui:preferences",
      JSON.stringify({ tooltipsEnabled: true, expertUser: true }),
    );
  });
});

test("loads with the host's alerts", async ({ page }) => {
  const errors = pageErrors(page);

  await page.goto("/#0/field_dimensions");

  await expect(page.getByText("User Interface - OPEN")).toBeVisible();
  // The fixture's locked calibration predates its field: a field_changed
  // warning, counted from the host's alerts.state.
  await expect(
    page.getByRole("link", { name: /^Warnings [1-9]/ }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("every page renders", async ({ page }) => {
  const errors = pageErrors(page);

  // Wait for the config to arrive first: nav's URL sync reruns when it does,
  // and would undo a hash change whose hashchange event hasn't fired yet.
  await page.goto("/#0/team_assignment");
  await expect(page.locator("main").getByRole("heading").first()).toBeVisible();

  for (const hash of PAGES) {
    // Same-document navigation: only the hash changes, as when clicking
    // through the tabs.
    await page.goto(`/#${hash}`);
    await expect(page).toHaveURL(new RegExp(`#${hash}$`));
    await expect(
      page.locator("main").getByRole("heading").first(),
    ).toBeVisible();
  }

  expect(errors).toEqual([]);
});

test("an edit applies live and shows as unsaved", async ({ page }) => {
  await page.goto("/#0/field_dimensions");

  const put = page.waitForResponse(
    (r) => r.url().endsWith("/api/config") && r.request().method() === "PUT",
  );
  await page.getByRole("spinbutton", { name: "Field width" }).fill("6100");
  expect((await put).status()).toBe(200);

  await expect(
    page.getByRole("tab", { name: "Dimensions*" }).first(),
  ).toBeVisible();

  const geometry = (await (await page.request.get("/api/geometry")).json()) as {
    geometry: { field: { fieldWidth: number } };
  };
  expect(geometry.geometry.field.fieldWidth).toBe(6100);
});

test("a rejected edit shows the host's reason", async ({ page }) => {
  await page.goto("/#0/field_dimensions");

  const width = page.getByRole("spinbutton", { name: "Field width" });
  const before = await width.inputValue();
  await width.fill("0");

  await expect(page.getByRole("alert")).toContainText(
    "field_width: must be greater than 0",
  );

  // Kept while it's being typed in, then back to what the host has.
  await expect(width).toHaveValue("0");
  await width.blur();
  await expect(width).toHaveValue(before);
});

test("unlocking a calibration goes through the API", async ({ page }) => {
  await page.goto("/#0/geometry");

  await page
    .getByRole("button", { name: "Unlock (recalibrates on processor restart)" })
    .click();

  const unlock = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/config/cameras/0/calibration") &&
      r.request().method() === "DELETE",
  );
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  expect((await unlock).status()).toBe(200);

  const state = (await (await page.request.get("/api/config")).json()) as {
    document: { cameras: { calibration?: unknown }[] };
  };
  expect(state.document.cameras[0]?.calibration).toBeUndefined();
});

test("a dragged corner stays where it's dropped", async ({ page }) => {
  // Guards a fixed bug: the starting corners were fractional on images whose
  // size isn't a multiple of 20 (the fixture's is 1424 wide), the host
  // refused the whole edit, and the corner jumped back on release.
  await page.goto("/#0/geometry");
  const handle = page.locator("circle.handle").nth(1);
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  if (!box) throw new Error("no corner handle");

  const put = page.waitForResponse(
    (r) => r.url().endsWith("/api/config") && r.request().method() === "PUT",
  );
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 40, box.y + 30, { steps: 5 });
  await page.mouse.up();
  expect((await put).status()).toBe(200);

  const state = (await (await page.request.get("/api/config")).json()) as {
    document: { cameras: { seed?: { lineCorners: number[][] } }[] };
  };
  const seed = state.document.cameras[0]?.seed;
  expect(seed?.lineCorners).toHaveLength(4);
  await expect(handle).toHaveAttribute("cx", String(seed?.lineCorners[1]?.[0]));
});

test("leaving a page right after an edit", async ({ page }) => {
  // Guards a fixed bug: unmounting a focused flowbite-svelte Input called its
  // onblur through torn-down state ("L(...) is not a function"). Gone with
  // svelte 5.58.0 (flowbite-svelte 1.33.1 unchanged).
  const errors = pageErrors(page);

  await page.goto("/#0/field_dimensions");

  const put = page.waitForResponse(
    (r) => r.url().endsWith("/api/config") && r.request().method() === "PUT",
  );
  await page.getByRole("spinbutton", { name: "Field width" }).fill("6100");
  await put;

  await page.goto("/#0/team_assignment");
  await expect(page.locator("main").getByRole("heading").first()).toBeVisible();

  expect(errors).toEqual([]);
});

// The config file the host edits, and its contents, restored after fn so
// later tests start from the fixture again.
async function withConfigFile(
  request: APIRequestContext,
  fn: (path: string, original: string) => Promise<void>,
): Promise<void> {
  const state = (await (await request.get("/api/config")).json()) as {
    state: { path: string };
  };
  const path = state.state.path;
  const original = readFileSync(path, "utf8");

  try {
    await fn(path, original);
  } finally {
    writeFileSync(path, original);
    await request.post("/api/config/reload");
  }
}

test("an edit from a stale page is refused, not clobbering the other", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const fresh = await context.newPage();
  const stale = await context.newPage();

  // The stale page never hears the host's updates, so it edits from the
  // revision it loaded at.
  await stale.routeWebSocket("**/ws", () => {
    // Accepted, never connected to the host.
  });

  await fresh.goto("/#0/field_dimensions");
  await stale.goto("/#0/field_dimensions");

  const freshPut = fresh.waitForResponse(
    (r) => r.url().endsWith("/api/config") && r.request().method() === "PUT",
  );
  await fresh.getByRole("spinbutton", { name: "Field width" }).fill("6100");
  expect((await freshPut).status()).toBe(200);

  const stalePut = stale.waitForResponse(
    (r) => r.url().endsWith("/api/config") && r.request().method() === "PUT",
  );
  await stale.getByRole("spinbutton", { name: "Goal width" }).fill("1100");
  expect((await stalePut).status()).toBe(409);

  await expect(stale.getByRole("alert")).toContainText("Edited elsewhere");
  await expect(
    stale.getByRole("spinbutton", { name: "Field width" }),
  ).toHaveValue("6100");

  const doc = (await (await fresh.request.get("/api/config")).json()) as {
    document: { field: { fieldWidth: number; goalWidth: number } };
  };
  expect(doc.document.field).toMatchObject({
    fieldWidth: 6100,
    goalWidth: 1000,
  });

  await context.close();
});

test("saving writes the file and clears the unsaved marker", async ({
  page,
  request,
}) => {
  await withConfigFile(request, async (path) => {
    await page.goto("/#0/field_dimensions");

    const put = page.waitForResponse(
      (r) => r.url().endsWith("/api/config") && r.request().method() === "PUT",
    );
    await page.getByRole("spinbutton", { name: "Field width" }).fill("6100");
    await put;

    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "Save 1 change" }).click();

    await expect(
      page.getByRole("tab", { name: "Dimensions", exact: true }).first(),
    ).toBeVisible();
    expect(readFileSync(path, "utf8")).toContain("field_width: 6100");
  });
});

test("a configuration can be saved under another name, and loaded again", async ({
  page,
  request,
}) => {
  await withConfigFile(request, async (path, original) => {
    const copy = join(dirname(path), "copy.yml");
    const width = page.getByRole("spinbutton", { name: "Field width" });
    const choose = async (item: string): Promise<void> => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: item }).click();
    };

    try {
      await page.goto("/#0/field_dimensions");
      const put = page.waitForResponse((r) => r.request().method() === "PUT");
      await width.fill("6100");
      await put;

      await choose("Save as…");
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("File name").fill("copy.yml");
      // Outlasts the state the host publishes every second.
      await page.waitForTimeout(1500);
      await expect(dialog.getByLabel("File name")).toHaveValue("copy.yml");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(readFileSync(copy, "utf8")).toContain("field_width: 6100");
      expect(readFileSync(path, "utf8")).toBe(original);

      // A name outside the folder is refused, and the dialog stays.
      await choose("Load…");
      await dialog.getByLabel("File name").fill("../vision.yml");
      await dialog.getByRole("button", { name: "Load", exact: true }).click();
      await expect(page.getByRole("alert").last()).toContainText("vision.yml");
      await expect(dialog).toBeVisible();

      await dialog.getByLabel("File name").fill("vision.yml");
      await dialog.getByRole("button", { name: "Load", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(width).toHaveValue("6000");
    } finally {
      await request.post("/api/config/load", {
        data: { name: basename(path) },
      });
      rmSync(copy, { force: true });
    }
  });
});

test("a file changed on disk can be loaded", async ({ page, request }) => {
  await withConfigFile(request, async (path, original) => {
    await page.goto("/#0/field_dimensions");
    await expect(
      page.getByRole("spinbutton", { name: "Field width" }),
    ).toHaveValue("6000");

    writeFileSync(
      path,
      original.replace("field_width: 6000", "field_width: 6200"),
    );

    // The host checks the file once a second.
    await expect(page.getByText("Configuration changed on disk")).toBeVisible({
      timeout: 5000,
    });
    await page.getByRole("button", { name: "Load from disk" }).click();

    await expect(
      page.getByRole("spinbutton", { name: "Field width" }),
    ).toHaveValue("6200");
  });
});

test("debug snapshots reach the page", async ({ page }) => {
  await page.goto("/#0/geometry");

  // The corner picker's calibration input.
  const picker = page
    .locator('img[src*="/api/snapshots/0/geomcalib_input"]')
    .first();
  await expect(picker).toBeVisible();
  expect(
    await picker.evaluate(
      (img) => (img as unknown as { naturalWidth: number }).naturalWidth,
    ),
  ).toBeGreaterThan(0);

  // The calibration and detection views, each on its own page.
  await expect(page.getByAltText("cam 0 Line pixels")).toBeVisible();
  await expect(page.getByAltText("cam 0 Line segments")).toHaveCount(0);

  await page.goto("/#0/color");
  await expect(page.getByAltText("cam 0 Flat")).toBeVisible();
});

// A half field with one camera: the wizard stores it as 2 regions of the full
// field, and the other pages must still show it as the half field it is.
test("the wizard's half field is remembered", async ({ page }) => {
  await page.goto("/#0/field_dimensions");
  await page.getByRole("button", { name: "Run setup wizard" }).click();

  await page.getByRole("button", { name: /custom/i }).click();
  await page.locator('input[name="wizard-layout"][value="half"]').check();
  await page.locator("#wizard-cameras").selectOption("1");
  await page.getByRole("button", { name: "Next" }).click(); // markings
  await page.getByRole("button", { name: "Next" }).click(); // dimensions
  await page.locator("#wizard-half-length").fill("1080");
  await page.locator("#wizard-fieldWidth").fill("1680");
  await page.getByRole("button", { name: "Next" }).click(); // finish
  await page.getByRole("button", { name: /apply/i }).click();

  // Edits reach the host a moment after they're made.
  await expect
    .poll(async () => {
      const res = await page.request.get("/api/config");
      const body = (await res.json()) as {
        document: {
          field: { fieldLength: number; fieldWidth: number };
          layout?: { cameraCount: number; halfField?: boolean };
        };
      };

      return {
        length: body.document.field.fieldLength,
        width: body.document.field.fieldWidth,
        layout: body.document.layout,
      };
    })
    .toEqual({
      length: 2160,
      width: 1680,
      layout: { cameraCount: 2, halfField: true },
    });

  await page.goto("/#0/field_dimensions");
  await page.reload();
  await expect(
    page.locator('input[name="fieldLayout"][value="half"]'),
  ).toBeChecked();

  await page.goto("/#0/layout");
  await expect(
    page.getByRole("button", { name: "Half field", exact: true }),
  ).toHaveClass(/primary/);
  await expect(
    page.getByText("1 camera on a half field: 2 regions"),
  ).toBeVisible();
});

test("the settings menu opens the API reference", async ({ page, context }) => {
  await page.goto("/#0/field_dimensions");

  await page.getByRole("button", { name: "Settings" }).click();
  const link = page.getByRole("link", { name: /API Reference/ });
  await expect(link).toHaveAttribute("href", "/api/docs");

  const [docs] = await Promise.all([
    context.waitForEvent("page"),
    link.click(),
  ]);

  await docs.waitForLoadState();
  expect(docs.url()).toMatch(/\/api\/docs$/);
  await expect(
    docs.getByText("SSL Vision Processor GUI").first(),
  ).toBeVisible();
  await docs.close();
});
