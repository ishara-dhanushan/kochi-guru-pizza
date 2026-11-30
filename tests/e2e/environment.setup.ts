// e2e/environment.setup.ts
import { test, expect } from "@playwright/test";
import { localAPI, payhereNotifyPath } from "../config/endpoints";
import { withTestAccount } from "../fixtures/accounts";
import { getAccountToken } from "../helpers/auth";
import { reconcileRunStorage } from "../helpers/storage";

// The setup project must pass before any real accounts or transactions exist.
test("should reach this E2E frontend and callback backend", async ({
  request,
  baseURL
}) => {
  const runId = process.env.E2E_RUN_ID;
  const notifyURL = process.env.PAYHERE_NOTIFY_URL_E2E;
  if (!runId || !notifyURL || !baseURL)
    throw new Error("E2E routing configuration is incomplete");

  const frontend = await request.get(baseURL, { maxRedirects: 0 });
  expect(frontend.ok()).toBe(true);
  expect(frontend.headers()["x-e2e-run-id"]).toBe(runId);

  const local = await request.get(new URL(payhereNotifyPath, localAPI).href);
  expect(local.ok()).toBe(true);
  expect(await local.json()).toEqual({ runId });

  // A tunnel may need a moment to become reachable, but do not accept a
  // successful HTTP status from the wrong deployment or a redirect.
  await expect
    .poll(
      async () => {
        try {
          const response = await request.get(notifyURL, {
            maxRedirects: 0,
            headers: { "ngrok-skip-browser-warning": "1" },
            timeout: 5000
          });
          if (!response.ok()) return null;
          const body = (await response.json()) as { runId?: string };
          return body.runId;
        } catch {
          return null;
        }
      },
      {
        timeout: 30_000,
        message: "Public PayHere callback must route to this E2E backend"
      }
    )
    .toBe(runId);

  // Confirm that unrelated public API routes are blocked by the callback proxy.
  const blocked = await request.get(new URL("/v1/menu", notifyURL).href, {
    maxRedirects: 0,
    headers: { "ngrok-skip-browser-warning": "1" }
  });
  expect(blocked.status()).toBe(404);
  expect(await blocked.text()).toBe("Not found");

  const availability = await request.get(`${localAPI}/payments/availability`);
  expect(availability.ok()).toBe(true);
  expect(await availability.json()).toEqual({ enabled: true });

  // A real read-only R2 list also verifies the token and bucket before workflows.
  await withTestAccount(request, "admin", async (account) => {
    const token = await getAccountToken(request, account);
    await reconcileRunStorage(request, token, true);
  });
});
