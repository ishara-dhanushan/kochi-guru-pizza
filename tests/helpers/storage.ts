// helpers/storage.ts
import { expect, type APIRequestContext } from "@playwright/test";
import { localAPI } from "../config/endpoints";

export function runUploadPrefix(): string {
  const prefix = process.env.R2_UPLOAD_PREFIX_E2E?.trim();
  const runId = process.env.E2E_RUN_ID;
  if (!prefix || !runId) throw new Error("Missing E2E storage namespace");
  return `${prefix}${runId}/`;
}

export function assertRunImageURL(url: string): string {
  const parsed = new URL(url);
  const origin = new URL(process.env.R2_PUBLIC_DOMAIN_E2E!).origin;
  const key = parsed.pathname.slice(1);
  expect(parsed.origin).toBe(origin);
  expect(key.startsWith(runUploadPrefix())).toBe(true);
  return key;
}

export async function reconcileRunStorage(
  request: APIRequestContext,
  token: string,
  dryRun: boolean
) {
  const response = await request.post(`${localAPI}/images/cleanup`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { dryRun }
  });
  expect(response.ok()).toBe(true);
  const result = (await response.json()) as {
    orphanedFiles: string[];
    orphanedCount: number;
    deletedCount: number;
    dryRun: boolean;
  };
  expect(result.dryRun).toBe(dryRun);
  expect(Array.isArray(result.orphanedFiles)).toBe(true);
  expect(
    result.orphanedFiles.every((key) => key.startsWith(runUploadPrefix()))
  ).toBe(true);
  return result;
}
