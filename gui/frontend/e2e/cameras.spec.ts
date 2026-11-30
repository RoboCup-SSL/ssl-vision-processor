// -runCameras: the host runs each camera's ssl-vision-processor itself, here a
// stand-in that can be told to crash.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Host } from "./host";

const host = new Host(8098, ["--run-cameras"]);

test.beforeAll(() => host.start());
test.afterAll(() => host.remove());

// Camera 0's row in the sidebar, whose status dot is named for screen readers.
function row(page: Page): Locator {
  return page.getByRole("complementary").getByRole("link", { name: /cam 0/ });
}

test("a camera starts once its driver is chosen, and stops without one", async ({
  page,
}) => {
  await page.goto(`${host.url}/#0/camera`);

  const driver = page.getByLabel("Driver", { exact: true });
  const state = page.getByText("Running", { exact: true });

  await expect(driver).toHaveValue("DUMMY");
  await expect(
    page.getByText(/Choose the driver for this camera/),
  ).toBeVisible();
  await expect(page.getByText(/^No camera selected\. Choose/)).toBeVisible();
  await expect(row(page)).toContainText("no camera selected");
  await expect(
    page.getByRole("button", { name: "Restart now" }),
  ).toBeDisabled();
  await expect(page.getByText("Exposure", { exact: true })).toHaveCount(0);

  // Really not started, rather than only said to be.
  await expect(page.getByText(/stand-in running/)).toHaveCount(0);

  await driver.selectOption("OPENCV");
  await expect(state).toBeVisible();
  await expect(page.getByText(/stand-in running .*cam0\.yml/)).toBeVisible();
  await expect(row(page)).toContainText("ssl-vision-processor running");
  await expect(page.getByText("Exposure", { exact: true })).toBeVisible();

  await page.goto(`${host.url}/#0/alerts`);
  await expect(page.getByText("Camera 1 has no driver selected")).toBeVisible();
  await expect(page.getByText("Camera 0 has no driver selected")).toHaveCount(
    0,
  );

  await page.goto(`${host.url}/#0/camera`);
  await driver.selectOption("DUMMY");
  await expect(state).toHaveCount(0);
  await expect(row(page)).toContainText("no camera selected");
});

test("a crash loop shows, with its cause, until it recovers", async ({
  page,
}) => {
  const crash = join(host.dir, "crash");
  writeFileSync(crash, "");

  await page.goto(`${host.url}/#0/camera`);
  await page.getByLabel("Driver", { exact: true }).selectOption("OPENCV");

  await expect(
    page.getByText("ssl-vision-processor keeps exiting: VIDIOC_REQBUFS"),
  ).toBeVisible({ timeout: 15_000 });
  await expect(row(page)).toContainText("ssl-vision-processor keeps exiting");

  await page.goto(`${host.url}/#0/alerts`);
  await expect(
    page.getByText(/Camera 0's ssl-vision-processor keeps exiting/),
  ).toBeVisible();
  await expect(
    page.getByText("Last output: VIDIOC_REQBUFS: Device or resource busy"),
  ).toBeVisible();

  // The cause is fixed: Restart now doesn't wait for the next retry.
  rmSync(crash);
  await page.goto(`${host.url}/#0/camera`);
  await page.getByRole("button", { name: "Restart now" }).click();
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
});
