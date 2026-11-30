// e2e/environment.teardown.ts
import { test, expect } from "@playwright/test";
import { localAPI } from "../config/endpoints";
import { withTestAccount } from "../fixtures/accounts";
import { getAccountToken } from "../helpers/auth";
import { reconcileRunStorage } from "../helpers/storage";

// This project runs after all test fixtures have released their resources.
// The backend's R2 prefix is unique to this run, so it cannot sweep other runs.
test("should remove this run's orphaned images", async ({ request }) => {
  const marker = await request.get(`${localAPI}/payments/payhere/notify`, {
    maxRedirects: 0
  });
  expect(marker.ok()).toBe(true);
  expect(await marker.json()).toEqual({ runId: process.env.E2E_RUN_ID });
  await withTestAccount(request, "admin", async (account) => {
    const token = await getAccountToken(request, account);
    const preview = await reconcileRunStorage(request, token, true);
    if (preview.orphanedCount > 0) {
      await reconcileRunStorage(request, token, false);
      expect(
        (await reconcileRunStorage(request, token, true)).orphanedCount
      ).toBe(0);
    }
  });
});
