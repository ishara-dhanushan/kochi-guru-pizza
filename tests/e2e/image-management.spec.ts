// e2e/image-management.spec.ts
import { ObjectId } from "mongodb";
import { test, expect } from "../fixtures/menu";
import { localAPI } from "../config/endpoints";
import { getAccountToken, loginThroughBrowser } from "../helpers/auth";
import { withE2eDatabase } from "../helpers/database";
import { assertRunImageURL, reconcileRunStorage } from "../helpers/storage";

// A real PNG fixture; the file travels through the browser's upload control.
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGP8XyzGgA0wYRUdtBIANzABmHJDRDMAAAAASUVORK5CYII=",
  "base64"
);

test("should upload, persist and delete an image in real R2 storage", async ({
  page,
  request,
  admin,
  menuItem
}) => {
  test.setTimeout(90_000);
  const token = await getAccountToken(request, admin);
  const headers = { Authorization: `Bearer ${token}` };
  const itemId = new ObjectId(menuItem.id);
  let imageURL: string | undefined;
  try {
    await loginThroughBrowser(page, admin);
    await page.goto(`/dashboard/menu/${menuItem.id}`);
    await expect(
      page.getByRole("button", { name: "Save Changes" })
    ).toBeVisible();

    const uploaded = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/v1/images" &&
        response.request().method() === "POST"
    );
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: "e2e.png", mimeType: "image/png", buffer: image });
    const uploadResponse = await uploaded;
    expect(uploadResponse.ok()).toBe(true);
    const result = (await uploadResponse.json()) as { url: string };
    imageURL = result.url;
    const key = assertRunImageURL(imageURL);
    await expect(page.getByAltText("Upload preview")).toBeVisible();

    // Fetch from the real public bucket URL; no route interception or fake image.
    const downloaded = await request.get(imageURL);
    expect(downloaded.ok()).toBe(true);
    expect(await downloaded.body()).toEqual(image);

    // An uploaded but unsaved image is visible to the scoped dry-run only.
    expect(
      (await reconcileRunStorage(request, token, true)).orphanedFiles
    ).toContain(key);
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page).toHaveURL(/\/dashboard\/menu$/);
    const persisted = await withE2eDatabase(async (database) =>
      database.collection("menuitems").findOne({ _id: itemId })
    );
    expect(persisted?.images).toContain(imageURL);
    expect(
      (await reconcileRunStorage(request, token, true)).orphanedFiles
    ).not.toContain(key);

    await page.goto(`/dashboard/menu/${menuItem.id}`);
    await expect(page.getByAltText("Upload preview")).toBeVisible();
    await page.getByTitle("Remove image").click();
    const deleted = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/v1/images" &&
        response.request().method() === "DELETE"
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Delete Permanently" })
      .click();
    expect((await deleted).ok()).toBe(true);
    await expect(page.getByAltText("Upload preview")).toHaveCount(0);
    const updated = await withE2eDatabase(async (database) =>
      database.collection("menuitems").findOne({ _id: itemId })
    );
    expect(updated?.images).toEqual([]);
    // R2 list, rather than a potentially cached public URL, proves removal.
    expect(
      (await reconcileRunStorage(request, token, true)).orphanedFiles
    ).not.toContain(key);
    imageURL = undefined;
  } finally {
    // If an assertion fails, remove only the exact object returned by this test.
    // The run teardown also covers a lost upload response.
    if (imageURL) {
      assertRunImageURL(imageURL);
      const response = await request.delete(`${localAPI}/images`, {
        headers,
        data: { url: imageURL }
      });
      expect(response.ok()).toBe(true);
    }
  }
});

test("should forbid customers and staff from writing to R2", async ({
  request,
  customer,
  staff
}) => {
  for (const account of [customer, staff]) {
    const token = await getAccountToken(request, account);
    const headers = { Authorization: `Bearer ${token}` };
    const upload = await request.post(`${localAPI}/images`, {
      headers,
      multipart: {
        file: { name: "forbidden.png", mimeType: "image/png", buffer: image }
      }
    });
    expect(upload.status()).toBe(403);
    const cleanup = await request.post(`${localAPI}/images/cleanup`, {
      headers,
      data: { dryRun: true }
    });
    expect(cleanup.status()).toBe(403);
  }
});
