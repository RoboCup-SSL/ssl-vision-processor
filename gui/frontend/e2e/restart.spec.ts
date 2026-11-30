// The host going away and coming back under an open page.
import { expect, test } from "@playwright/test";
import { Host } from "./host";

const host = new Host(8099);

test.beforeEach(() => host.start());
test.afterEach(() => host.stop());
test.afterAll(() => host.remove());

test("an edit made while the host is down is kept, and sent once it's back", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto(`${host.url}/#0/field_dimensions`);
  const width = page.getByRole("spinbutton", { name: "Field width" });
  await expect(width).toHaveValue("6000");
  await expect(page.getByText("User Interface - OPEN")).toBeVisible();

  await host.stop();
  await expect(page.getByText("User Interface - CLOSED")).toBeVisible();

  await width.fill("6100");
  await expect(page.getByRole("alert")).toContainText("Not sent");
  await expect(width).toHaveValue("6100");

  await host.start();
  const dialog = page
    .getByRole("dialog")
    .filter({ hasText: "The host restarted" });
  await expect(dialog).toContainText("made while the host was away", {
    timeout: 15_000,
  });
  await expect(page.getByText("Edited elsewhere")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Use my version" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(width).toHaveValue("6100");

  await expect
    .poll(async () => {
      const config = (await (
        await page.request.get(`${host.url}/api/config`)
      ).json()) as { document: { field: { fieldWidth: number } } };

      return config.document.field.fieldWidth;
    })
    .toBe(6100);
  expect(errors).toEqual([]);
});

test("edits from before a restart are offered back, once for every page", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  const width = page.getByRole("spinbutton", { name: "Field width" });
  const goal = page.getByRole("spinbutton", { name: "Goal width" });

  for (const p of [page, other]) {
    await p.goto(`${host.url}/#0/field_dimensions`);
    await expect(
      p.getByRole("spinbutton", { name: "Field width" }),
    ).toHaveValue("6000");
  }

  // Well ahead of where a new run starts, then one the host never gets.
  for (const value of ["6100", "6200"]) {
    const put = page.waitForResponse((r) => r.request().method() === "PUT");
    await width.fill(value);
    await put;
  }
  await expect(
    other.getByRole("spinbutton", { name: "Field width" }),
  ).toHaveValue("6200");

  await host.stop();
  await expect(page.getByText("User Interface - CLOSED")).toBeVisible();
  await goal.fill("1100");
  await expect(page.getByRole("alert")).toContainText("Not sent");
  await goal.fill("1000");
  await expect(page.getByText("User Interface - CLOSED")).toBeVisible();
  await host.start();

  const asked = (p: typeof page) =>
    p.getByRole("dialog").filter({ hasText: "The host restarted" });
  for (const p of [page, other]) {
    await expect(asked(p)).toContainText("field.field_width", {
      timeout: 15_000,
    });
  }

  // One page putting them back answers for the other, which had the same.
  await asked(page).getByRole("button", { name: "Use my version" }).click();
  await expect(width).toHaveValue("6200");
  await expect(asked(other)).toHaveCount(0);
  await expect(
    other.getByRole("spinbutton", { name: "Field width" }),
  ).toHaveValue("6200");
});

test("keeping the host's version drops the page's edits", async ({ page }) => {
  await page.goto(`${host.url}/#0/field_dimensions`);
  const width = page.getByRole("spinbutton", { name: "Field width" });
  const put = page.waitForResponse((r) => r.request().method() === "PUT");
  await width.fill("6100");
  await put;

  await host.stop();
  await host.start();

  // It needs an answer: Escape and a click outside don't close it.
  const dialog = page
    .getByRole("dialog")
    .filter({ hasText: "The host restarted" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await page.waitForTimeout(500);
  await expect(dialog).toBeVisible();

  await page
    .getByRole("button", { name: "Keep the host's" })
    .click({ timeout: 15_000 });
  await expect(width).toHaveValue("6000");
});

test("a restart with nothing unsaved asks nothing", async ({ page }) => {
  await page.goto(`${host.url}/#0/field_dimensions`);
  await expect(page.getByText("User Interface - OPEN")).toBeVisible();

  await host.stop();
  await expect(page.getByText("User Interface - CLOSED")).toBeVisible();
  await host.start();

  await expect(page.getByText("User Interface - OPEN")).toBeVisible({
    timeout: 15_000,
  });
  await page.waitForTimeout(1500);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
