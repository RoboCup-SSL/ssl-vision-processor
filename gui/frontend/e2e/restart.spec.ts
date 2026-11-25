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
  await expect(page.getByText("User Interface - OPEN")).toBeVisible({
    timeout: 15_000,
  });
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

test("a page that edited before a restart takes the host's config", async ({
  page,
}) => {
  await page.goto(`${host.url}/#0/field_dimensions`);
  const width = page.getByRole("spinbutton", { name: "Field width" });
  await expect(width).toHaveValue("6000");

  for (const value of ["6100", "6200"]) {
    const put = page.waitForResponse((r) => r.request().method() === "PUT");
    await width.fill(value);
    await put;
  }

  await host.stop();
  await expect(page.getByText("User Interface - CLOSED")).toBeVisible();
  await host.start();

  // Unsaved edits live in the host, so they went with it.
  await expect(width).toHaveValue("6000", { timeout: 15_000 });
});
