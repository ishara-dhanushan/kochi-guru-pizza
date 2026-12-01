// config/environment.ts
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config as loadEnv, parse } from "dotenv";
import {
  E2E_REQUIRED_VARIABLES,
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

  // PayHere sandbox accepts localhost as the integrating domain. Only the
  // payment notification needs a public HTTPS endpoint.
  const frontendURL = localFrontendURL;
  const apiURL = localAPI;
  const notifyURL = selected.PAYHERE_NOTIFY_URL!;
  const ngrokOrigin = new URL(notifyURL).origin;
  if (!/^https:\/\/[a-z0-9-]+\.ngrok-free\.(dev|app)$/.test(ngrokOrigin)) {
    throw new Error(
      "PAYHERE_NOTIFY_URL_E2E must use the assigned ngrok domain"
    );
  }

  const ngrokAuthtoken = process.env.NGROK_AUTHTOKEN?.trim();
  if (!ngrokAuthtoken) {
    throw new Error("NGROK_AUTHTOKEN is required for the E2E callback tunnel");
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
    ngrokOrigin,
    ngrokAuthtoken,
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
