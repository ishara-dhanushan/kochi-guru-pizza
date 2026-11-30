// config/environment.ts
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config as loadEnv, parse } from "dotenv";
import {
  E2E_REQUIRED_VARIABLES,
  parsePublicOrigin,
  resolveRuntimeEnvironment
} from "../../backend/src/config/environment";
import { localFrontendURL, localAPI } from "./endpoints";

export function loadE2eEnvironment(repositoryRoot: string) {
  // CI environment variables take precedence over the local ignored file.
  loadEnv({ path: resolve(repositoryRoot, "tests/.env") });
  const backendEnvFile = resolve(repositoryRoot, "backend/.env");
  const ordinary = existsSync(backendEnvFile)
    ? parse(readFileSync(backendEnvFile))
    : {};

  // Read ordinary values for shared OAuth settings and collision checks only.
  // Critical E2E settings must come explicitly from tests/.env or CI.
  const e2eVariables = Object.fromEntries(
    E2E_REQUIRED_VARIABLES.map((key) => [key, process.env[key]])
  );
  const selected = resolveRuntimeEnvironment({
    ...ordinary,
    ...process.env,
    ...e2eVariables,
    NODE_ENV: "e2e"
  });

  const frontendURL = process.env.E2E_FRONTEND_URL?.trim()
    ? parsePublicOrigin(process.env.E2E_FRONTEND_URL, "E2E_FRONTEND_URL")
    : localFrontendURL;
  const notifyURL = selected.PAYHERE_NOTIFY_URL!;
  const apiURL =
    frontendURL === localFrontendURL
      ? localAPI
      : `${new URL(notifyURL).origin}/v1`;

  // Never connect a test browser to the normal application's public origin.
  if (
    frontendURL !== localFrontendURL &&
    frontendURL === ordinary.FRONTEND_URL?.replace(/\/$/, "")
  ) {
    throw new Error(
      "E2E_FRONTEND_URL must not be the normal application origin"
    );
  }

  const tunnelToken = process.env.E2E_TUNNEL_TOKEN?.trim() || "";
  if (process.env.CI && !tunnelToken) {
    throw new Error(
      "E2E_TUNNEL_TOKEN is required in CI to start the isolated callback tunnel"
    );
  }

  // Workers inherit the run marker. It is not an authentication secret.
  process.env.E2E_RUN_ID ??= randomUUID();
  const runId = process.env.E2E_RUN_ID;
  if (!/^[a-f0-9-]{36}$/.test(runId)) {
    throw new Error("Invalid E2E run marker");
  }

  const providerEnv = Object.fromEntries(
    E2E_REQUIRED_VARIABLES.map((key) => [key, process.env[key]!.trim()])
  );
  const shared = (key: string, fallback: string) =>
    process.env[key]?.trim() || ordinary[key]?.trim() || fallback;

  return {
    frontendURL,
    apiURL,
    notifyURL,
    tunnelToken,
    runId,
    backendEnv: {
      ...providerEnv,
      // One run can safely reconcile its own orphaned uploads after all tests.
      R2_UPLOAD_PREFIX_E2E: `${selected.R2_UPLOAD_PREFIX}${runId}/`,
      NODE_ENV: "e2e",
      PORT: "5005",
      FRONTEND_URL: frontendURL,
      E2E_RUN_ID: runId,

      // No additional JWT secrets to maintain, and no production signing key
      // is exposed to an externally reachable E2E server.
      JWT_SECRET: randomBytes(32).toString("hex"),
      REFRESH_TOKEN_SECRET: randomBytes(32).toString("hex"),
      JWT_EXPIRES_IN: "1h",
      REFRESH_TOKEN_EXPIRES_IN: "1d",

      GOOGLE_CLIENT_ID: shared(
        "GOOGLE_CLIENT_ID",
        "e2e-placeholder.apps.googleusercontent.com"
      ),
      GOOGLE_CLIENT_SECRET: shared("GOOGLE_CLIENT_SECRET", "e2e-placeholder"),
      GOOGLE_CALLBACK_URL: `${apiURL}/auth/google/callback`
    }
  };
}
