// src/config/environment.ts
export type RuntimeEnvironment = Readonly<Record<string, string | undefined>>;

export const E2E_REQUIRED_VARIABLES = [
  "MONGO_DB_URI_E2E",
  "CLOUDFLARE_ACCOUNT_ID_E2E",
  "R2_ACCESS_KEY_ID_E2E",
  "R2_SECRET_ACCESS_KEY_E2E",
  "R2_PUBLIC_DOMAIN_E2E",
  "R2_BUCKET_NAME_E2E",
  "R2_UPLOAD_PREFIX_E2E",
  "PAYHERE_MERCHANT_ID_E2E",
  "PAYHERE_MERCHANT_SECRET_E2E",
  "PAYHERE_NOTIFY_URL_E2E",
  "PAYHERE_APP_ID_E2E",
  "PAYHERE_APP_SECRET_E2E"
] as const;

export function parseUploadPrefix(value: string, e2e = false): string {
  const prefix = value.trim();
  const segments = prefix.slice(0, -1).split("/");
  if (
    !prefix.endsWith("/") ||
    segments.some((segment) => !/^[a-zA-Z0-9_-]+$/.test(segment)) ||
    (e2e
      ? segments[0] !== "e2e" || segments.length < 2
      : segments[0].toLowerCase() === "e2e")
  ) {
    throw new Error(
      e2e
        ? "R2_UPLOAD_PREFIX_E2E must be a directory below e2e/"
        : "R2_UPLOAD_PREFIX must be a non-empty directory outside e2e/"
    );
  }
  return prefix;
}

export function parsePublicOrigin(value: string, name: string): string {
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error();
    }
    return url.origin;
  } catch {
    throw new Error(`${name} must be an HTTPS origin without a path`);
  }
}

function parseMongoUri(value: string, name: string): URL {
  try {
    const uri = new URL(value);
    if (!["mongodb:", "mongodb+srv:"].includes(uri.protocol)) throw new Error();
    return uri;
  } catch {
    // Never include the connection string or embedded password in an error.
    throw new Error(`${name} must be a valid MongoDB URI`);
  }
}

function validateNotifyUrl(value: string): void {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !url.hostname.includes(".") ||
      /^[\d.]+$/.test(url.hostname) ||
      /(?:^|\.)(localhost|local|test|invalid)$/.test(url.hostname) ||
      url.pathname !== "/v1/payments/payhere/notify"
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(
      "PAYHERE_NOTIFY_URL_E2E must be a public HTTPS payment notification endpoint"
    );
  }
}

// Resolve once, before initializing providers. Never mutate process.env or
// allow an E2E provider to fall back to ordinary application credentials.
export function resolveRuntimeEnvironment(
  source: RuntimeEnvironment
): RuntimeEnvironment {
  if (source.NODE_ENV !== "e2e") {
    return {
      ...source,
      R2_UPLOAD_PREFIX: parseUploadPrefix(source.R2_UPLOAD_PREFIX ?? "uploads/")
    };
  }

  const missing = E2E_REQUIRED_VARIABLES.filter((key) => !source[key]?.trim());
  if (missing.length) {
    throw new Error(
      `Missing required E2E environment variables: ${missing.join(", ")}`
    );
  }

  const uri = parseMongoUri(source.MONGO_DB_URI_E2E!, "MONGO_DB_URI_E2E");
  if (uri.pathname !== "/kochi_guru_pizza_e2e") {
    throw new Error(
      "MONGO_DB_URI_E2E must target the kochi_guru_pizza_e2e database"
    );
  }
  for (const name of ["MONGO_DB_URI", "MONGO_DB_URI_TEST"] as const) {
    if (!source[name]) continue;
    const other = parseMongoUri(source[name], name);
    if (uri.hostname === other.hostname && uri.pathname === other.pathname) {
      throw new Error(
        "E2E tests cannot share the application or Jest test database"
      );
    }
  }

  const prefix = parseUploadPrefix(source.R2_UPLOAD_PREFIX_E2E!, true);
  // Keep the E2E namespace disjoint from the application's managed prefix,
  // including when both environments deliberately use the same R2 bucket.
  parseUploadPrefix(source.R2_UPLOAD_PREFIX ?? "uploads/");
  const publicOrigin = parsePublicOrigin(
    source.R2_PUBLIC_DOMAIN_E2E!,
    "R2_PUBLIC_DOMAIN_E2E"
  );
  validateNotifyUrl(source.PAYHERE_NOTIFY_URL_E2E!);

  // Detect accidental reuse of known live credentials. Sandbox mode is still
  // enforced even when no normal configuration is available for comparison.
  if (source.PAYHERE_SANDBOX === "false") {
    for (const key of [
      "PAYHERE_MERCHANT_ID",
      "PAYHERE_MERCHANT_SECRET",
      "PAYHERE_APP_ID",
      "PAYHERE_APP_SECRET",
      "PAYHERE_NOTIFY_URL"
    ] as const) {
      if (
        source[key]?.trim() &&
        source[key]?.trim() === source[`${key}_E2E`]?.trim()
      ) {
        throw new Error(
          `${key}_E2E must not reuse the live PayHere configuration`
        );
      }
    }
  }

  const overrides = Object.fromEntries(
    E2E_REQUIRED_VARIABLES.map((key) => [key.slice(0, -4), source[key]!.trim()])
  );
  return {
    ...source,
    ...overrides,
    R2_PUBLIC_DOMAIN: publicOrigin,
    R2_UPLOAD_PREFIX: prefix,
    PAYHERE_ENABLED: "true",
    PAYHERE_SANDBOX: "true"
  };
}
