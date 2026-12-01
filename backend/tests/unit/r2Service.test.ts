// tests/unit/r2Service.test.ts
import { beforeEach, describe, expect, it } from "@jest/globals";
import { S3Client } from "@aws-sdk/client-s3";
import MenuItem from "@models/MenuItem";
import config from "@config/index";
import {
  deleteFromR2,
  reconcileStorage,
  uploadToR2
} from "@services/r2Service";

// Use the global Jest object so SWC hoists these mocks before service imports.
// Mock the external SDK boundary, not the production scope checks.
jest.mock("@aws-sdk/client-s3", () => {
  const send = jest.fn();
  return {
    send,
    S3Client: jest.fn(() => ({ send })),
    PutObjectCommand: jest.fn((input: Record<string, unknown>) => ({
      operation: "put",
      input
    })),
    DeleteObjectCommand: jest.fn((input: Record<string, unknown>) => ({
      operation: "delete",
      input
    })),
    ListObjectsV2Command: jest.fn((input: Record<string, unknown>) => ({
      operation: "list",
      input
    }))
  };
});

jest.mock("@config/index", () => ({
  __esModule: true,
  default: {
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    R2_ACCESS_KEY_ID: "test-key",
    R2_SECRET_ACCESS_KEY: "test-secret",
    R2_BUCKET_NAME: "kochi-guru-pizza-uploads",
    R2_PUBLIC_DOMAIN: "https://assets.example.com",
    R2_UPLOAD_PREFIX: "e2e/uploads/run-id/"
  }
}));

jest.mock("@models/MenuItem", () => ({
  __esModule: true,
  default: { find: jest.fn() }
}));

type Command = { operation: string; input: Record<string, unknown> };
const { send } = jest.requireMock<{
  send: jest.Mock<Promise<unknown>, [Command]>;
}>("@aws-sdk/client-s3");
const { default: menu } = jest.requireMock<{
  default: { find: jest.Mock<Promise<{ images: string[] }[]>, []> };
}>("@models/MenuItem");
const prefix = "e2e/uploads/run-id/";
const origin = "https://assets.example.com";

beforeEach(() => {
  // Fail before any service call if the external dependencies are not mocked.
  expect(jest.isMockFunction(S3Client)).toBe(true);
  expect(MenuItem.find).toBe(menu.find);
  expect(config.R2_PUBLIC_DOMAIN).toBe(origin);
  expect(config.R2_UPLOAD_PREFIX).toBe(prefix);
  send.mockReset();
  menu.find.mockReset();
  menu.find.mockResolvedValue([
    { images: [`${origin}/${prefix}active.png?v=2`] }
  ]);
});

describe("R2 service namespace safety", () => {
  it("should list only the configured prefix and never delete unrelated or active objects", async () => {
    send.mockResolvedValueOnce({
      Contents: [
        { Key: `${prefix}active.png` },
        { Key: `${prefix}orphan.png` },
        { Key: "uploads/production.png" },
        { Key: "e2e/uploads/another-run/test.png" }
      ],
      IsTruncated: true,
      NextContinuationToken: "next-page"
    });
    send.mockResolvedValueOnce({
      Contents: [{ Key: `${prefix}second.png` }],
      IsTruncated: false
    });
    send.mockResolvedValue({});
    const result = await reconcileStorage(false);
    expect(result.deletedCount).toBe(2);
    const commands = send.mock.calls.map(([command]) => command);
    expect(
      commands
        .filter(({ operation }) => operation === "list")
        .map(({ input }) => input)
    ).toEqual([
      {
        Bucket: "kochi-guru-pizza-uploads",
        Prefix: prefix,
        ContinuationToken: undefined
      },
      {
        Bucket: "kochi-guru-pizza-uploads",
        Prefix: prefix,
        ContinuationToken: "next-page"
      }
    ]);
    expect(
      commands
        .filter(({ operation }) => operation === "delete")
        .map(({ input }) => input.Key)
    ).toEqual([`${prefix}orphan.png`, `${prefix}second.png`]);
  });

  it("should keep dry-run reconciliation read-only", async () => {
    send.mockResolvedValue({
      Contents: [{ Key: `${prefix}orphan.png` }],
      IsTruncated: false
    });
    expect(await reconcileStorage(true)).toMatchObject({
      orphanedCount: 1,
      deletedCount: 0
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("should reject cross-namespace deletion before contacting R2", async () => {
    await expect(
      deleteFromR2(`${origin}/uploads/production.png`)
    ).rejects.toThrow("Access denied");
    await expect(
      deleteFromR2(`${origin}/e2e/uploads/other/test.png`)
    ).rejects.toThrow("Access denied");
    expect(send).not.toHaveBeenCalled();
  });

  it("should upload timestamp-based object keys inside the configured directory", async () => {
    send.mockResolvedValue({});
    const file = {
      mimetype: "image/png",
      buffer: Buffer.from("test")
    } as Express.Multer.File;
    jest.useFakeTimers();
    try {
      // Filenames use Sri Lankan time with second-level precision.
      jest.setSystemTime(new Date("2026-11-30T04:15:00Z"));
      const first = await uploadToR2(file);
      jest.setSystemTime(new Date("2026-11-30T04:15:01Z"));
      const second = await uploadToR2(file);

      const firstKey = `${prefix}menu_image_20261130_094500.png`;
      const secondKey = `${prefix}menu_image_20261130_094501.png`;
      expect(first).toBe(`${origin}/${firstKey}`);
      expect(second).toBe(`${origin}/${secondKey}`);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenNthCalledWith(1, {
        operation: "put",
        input: {
          Bucket: "kochi-guru-pizza-uploads",
          Key: firstKey,
          Body: file.buffer,
          ContentType: file.mimetype
        }
      });
      expect(send).toHaveBeenNthCalledWith(2, {
        operation: "put",
        input: {
          Bucket: "kochi-guru-pizza-uploads",
          Key: secondKey,
          Body: file.buffer,
          ContentType: file.mimetype
        }
      });
    } finally {
      jest.useRealTimers();
    }
  });
});
