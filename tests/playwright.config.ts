import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { loadE2eEnvironment } from "./config/environment";
import {
  localAPI,
  localBackendURL,
  localFrontendURL
} from "./config/endpoints";

const repositoryRoot = resolve(import.meta.dirname, "..");
const environment = loadE2eEnvironment(repositoryRoot);

// Run the preflight only in the main Playwright process.
// Worker processes also load this configuration, so they must skip it.
if (process.env.TEST_WORKER_INDEX === undefined) {
  execFileSync(
    process.execPath,
    ["--import=tsx", resolve(import.meta.dirname, "dbPreflight.ts")],
    {
      cwd: import.meta.dirname,
      stdio: "inherit",
      timeout: 60_000
    }
  );
}

export default defineConfig({
  testDir: "./e2e",

  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),

  // Keep initial E2E execution predictable.
  workers: 3,
  retries: process.env.CI ? 1 : 0,

  timeout: 60_000,

  expect: {
    timeout: 15_000
  },

  reporter: [
    ["list"],
    [
      "html",
      {
        open: "never",
        outputFolder: "playwright-report"
      }
    ]
  ],

  outputDir: "test-results",

  use: {
    baseURL: environment.frontendURL,

    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure"
  },

  projects: [
    {
      name: "environment",
      testMatch: /environment\.setup\.ts$/,
      retries: 0,
      teardown: "cleanup"
    },
    {
      name: "cleanup",
      testMatch: /environment\.teardown\.ts$/,
      retries: 0
    },
    {
      name: "chromium",
      testMatch: /\.spec\.ts$/,
      dependencies: ["environment"],
      use: {
        ...devices["Desktop Chrome"]
      }
    }
  ],

  // Start the actual backend and frontend for browser E2E tests.
  webServer: [
    {
      name: "Backend :5005",
      command: "npm exec -- tsx src/server.ts",
      cwd: resolve(repositoryRoot, "backend"),

      // Wait for both Express and MongoDB to become available.
      url: `${localBackendURL}/v1/menu?isAvailable=true`,
      timeout: 120_000,

      // Never connect to an unrelated server on the same port.
      reuseExistingServer: false,

      // Display Express startup messages and errors in the Playwright terminal.
      stdout: "pipe",
      stderr: "pipe",

      env: environment.backendEnv
    },

    {
      name: "Frontend :3005",
      command: "npm exec -- next dev --port 3005 --hostname 127.0.0.1",
      cwd: resolve(repositoryRoot, "frontend"),

      url: `${localFrontendURL}/`,
      timeout: 180_000,
      reuseExistingServer: false,

      // Display Next.js startup messages and errors in the Playwright terminal.
      stdout: "pipe",
      stderr: "pipe",

      env: {
        NODE_ENV: "development",
        E2E_TEST_MODE: "true",
        E2E_RUN_ID: environment.runId,
        E2E_FRONTEND_URL: environment.frontendURL,

        NEXT_PUBLIC_API_URL: environment.apiURL,
        INTERNAL_API_URL: localAPI,

        NEXT_TELEMETRY_DISABLED: "1"
      }
    },
    // Playwright owns the tunnel process and stops it with the servers.
    // For local runs, an already-running named tunnel can be used instead.
    ...(environment.tunnelToken
      ? [
          {
            name: "E2E callback tunnel",
            command: "cloudflared tunnel --no-autoupdate run",
            url: environment.notifyURL,
            timeout: 120_000,
            reuseExistingServer: false,
            env: { TUNNEL_TOKEN: environment.tunnelToken }
          }
        ]
      : [])
  ]
});
