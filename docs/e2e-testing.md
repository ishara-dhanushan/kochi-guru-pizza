# End-to-end testing

This guide describes the real application E2E environment. It complements [testing-guidelines.md](testing-guidelines.md), which defines the project's general testing conventions. Unit and integration tests retain deterministic provider mocks where appropriate. Browser E2E tests use actual Next.js, Express, MongoDB, Cloudflare R2 and PayHere sandbox services. No gateway responses, notifications or authentication tokens are fabricated.

## Environment selection

Playwright loads `tests/.env` (CI environment values take precedence). `tests/config/environment.ts` validates the critical provider settings using the same pure helper as the Express backend, `backend/src/config/environment.ts`. Express loads its ordinary configuration and resolves the E2E overrides before initializing the database or providers when `NODE_ENV=e2e`. Missing or empty required E2E values abort initialization, even if an ordinary value exists. The helper does not mutate the source environment.

```mermaid
flowchart TB
  NORMAL["Ordinary backend configuration"]
  INPUT["Explicit E2E variables"]
  SELECT{"NODE_ENV is e2e?"}
  VALID{"All required overrides valid?"}
  ABORT["Abort startup"]
  APP["Normal application settings"]
  E2E["E2E runtime settings"]
  DB["MongoDB E2E database"]
  R2["R2 E2E namespace"]
  PAY["PayHere sandbox only"]
  NORMAL --> SELECT
  SELECT -->|No| APP
  SELECT -->|Yes| VALID
  INPUT --> VALID
  VALID -->|No| ABORT
  VALID -->|Yes| E2E
  E2E --> DB
  E2E --> R2
  E2E --> PAY
  classDef common fill:#42454c,stroke:#a0a7b2,color:#ffffff;
  classDef backend fill:#344538,stroke:#8dcc92,color:#ffffff;
  classDef browser fill:#48385c,stroke:#c5a5ed,color:#ffffff;
  classDef storage fill:#594323,stroke:#e5b66a,color:#ffffff;
  classDef error fill:#713636,stroke:#f0a0a0,color:#ffffff;
  class NORMAL,INPUT,SELECT,VALID common;
  class APP,E2E backend;
  class DB,R2 storage;
  class PAY browser;
  class ABORT error;
```

| E2E variable | Purpose | GitHub configuration |
| --- | --- | --- |
| `MONGO_DB_URI_E2E` | URI for exactly `kochi_guru_pizza_e2e` | Secret |
| `CLOUDFLARE_ACCOUNT_ID_E2E` | Cloudflare account owning the test bucket | Secret |
| `R2_ACCESS_KEY_ID_E2E` | Explicit test R2 access key | Secret |
| `R2_SECRET_ACCESS_KEY_E2E` | Explicit test R2 secret key | Secret |
| `R2_PUBLIC_DOMAIN_E2E` | HTTPS origin serving the selected bucket | Variable |
| `R2_BUCKET_NAME_E2E` | Selected test bucket | Variable |
| `R2_UPLOAD_PREFIX_E2E` | Base test object directory, e.g. `e2e/uploads/` | Variable |
| `PAYHERE_MERCHANT_ID_E2E` | Genuine sandbox merchant ID | Secret |
| `PAYHERE_MERCHANT_SECRET_E2E` | Sandbox secret for the approved integrating domain | Secret |
| `PAYHERE_NOTIFY_URL_E2E` | Public HTTPS notification URL | Variable |
| `PAYHERE_APP_ID_E2E` | Sandbox Retrieval API app ID | Secret |
| `PAYHERE_APP_SECRET_E2E` | Sandbox Retrieval API app secret | Secret |
| `E2E_FRONTEND_URL` | Approved public E2E frontend origin, when required by PayHere | Variable (optional locally) |
| `E2E_TUNNEL_TOKEN` | Dedicated named Cloudflare Tunnel token | Secret (required in CI) |

All of the provider variables above are required except the two explicitly marked optional for local use. There is no `PAYHERE_SANDBOX_E2E` override: the backend forces `PAYHERE_SANDBOX=true` and `PAYHERE_ENABLED=true` for E2E. A known live merchant configuration cannot be reused. The sandbox endpoints themselves are the final authority on whether supplied credentials are genuine sandbox credentials. A successful configuration parse is not evidence of provider authentication.

JWT keys are generated automatically for the Playwright backend process, rather than requiring separate secrets or sharing production signing keys. Ordinary Google OAuth client credentials may be reused; the callback URL is selected for the E2E backend. If absent, local password-authentication tests use nonfunctional OAuth placeholders. An interactive Google OAuth account workflow is not part of this suite; testing it requires an approved E2E redirect URI and a suitable test Google account.

## Storage isolation

`R2_BUCKET_NAME=kochi-guru-pizza-uploads` identifies the bucket, not an object directory. `R2_UPLOAD_PREFIX=uploads/` identifies the application's managed object directory. E2E explicitly configures `R2_BUCKET_NAME_E2E` and `R2_UPLOAD_PREFIX_E2E=e2e/uploads/`. Playwright appends a random run ID to the E2E prefix, so a run owns only `e2e/uploads/<run-id>/`.

```mermaid
flowchart TB
  ACCOUNT["Cloudflare account"]
  BUCKET["kochi-guru-pizza-uploads bucket"]
  APP["uploads/ - application images"]
  ROOT["e2e/uploads/ - test base prefix"]
  RUN1["Run A directory"]
  RUN2["Run B directory"]
  ACCOUNT --> BUCKET
  BUCKET --> APP
  BUCKET --> ROOT
  ROOT --> RUN1
  ROOT --> RUN2
  classDef common fill:#42454c,stroke:#a0a7b2,color:#ffffff;
  classDef app fill:#17405c,stroke:#63b3ed,color:#ffffff;
  classDef test fill:#344538,stroke:#8dcc92,color:#ffffff;
  class ACCOUNT,BUCKET common;
  class APP app;
  class ROOT,RUN1,RUN2 test;
```

Uploads use `menu_image_YYYYMMDD_HHmmss.ext` object keys in Sri Lankan time. The timestamp has second-level precision, so simultaneous uploads of the same extension may overwrite one another. Deletion checks the exact configured public origin and managed prefix, rejects invalid or noncanonical object URLs, and only sends the validated key to R2. Reconciliation uses `ListObjectsV2Command.Prefix` for every page and filters returned keys again before considering deletion. Active DB references remain protected, including cache-busting query parameters. This preserves existing `uploads/menu_image_...` URLs. Destructive cleanup still operates on unreferenced objects; do not run it concurrently with unsaved uploads in the same namespace.

The diagram shows the shared-bucket option. Prefer a separate E2E bucket and bucket-scoped Object Read & Write token when practical, for a provider-level permission boundary. With a shared bucket, a conventional bucket-scoped token can still access the entire bucket outside the application; the code enforces namespace isolation, not a Cloudflare permission boundary. Deploy the prefix-scoped cleanup fix to any application deployment that shares the bucket before enabling E2E uploads there. Older reconciliation implementations list the whole bucket.

If a process is terminated before teardown runs, an isolated run directory may remain. Inspect only that abandoned test directory, or configure an R2 lifecycle policy limited to the test base prefix. Never apply such a rule to `uploads/` or the whole bucket.

## Local and CI infrastructure

The runner owns the local frontend (`127.0.0.1:3005`), backend (`127.0.0.1:5005`) and optional named Cloudflare Tunnel connector. It does not reuse normal development servers. The frontend keeps `.next-e2e` isolated from `.next`. The backend binds to loopback in E2E mode. The fixture API always talks directly to the local backend, and browser requests use the selected E2E frontend/API origins.

PayHere needs a publicly reachable HTTPS notification URL and a merchant secret associated with the integrating domain. Configure a dedicated named Cloudflare Tunnel (or an equivalent trusted forwarding setup for local tests):

1. Create a tunnel reserved for E2E, not the normal application tunnel. Route a dedicated callback hostname to `http://127.0.0.1:5005`; both GET and POST on `/v1/payments/payhere/notify` must reach that process. Do not send it to the production API.
2. If the sandbox merchant requires an approved public frontend domain, route a dedicated frontend hostname to `http://127.0.0.1:3005`. Set `E2E_FRONTEND_URL` to that origin and expose the matching E2E API origin to the browser; the runner derives it from the notification URL. Register the integrating domain with the sandbox merchant and use its associated sandbox secret. Otherwise the local frontend may be used if the merchant accepts it. Do not reuse production hostnames.
3. Disable edge caching for the E2E frontend/API hosts and callback path. Keep any public test hosts reachable only as needed during tests, with no production data or secrets. For callback-only routing, limit the public route to the notification path. A protected public frontend/API may require additional access integration; this runner does not implement Cloudflare Access service-token authentication.
4. Start only one connector for the dedicated E2E tunnel at a time. CI serializes its jobs, but do not run a local connector against the same tunnel while CI is running. Supply `E2E_TUNNEL_TOKEN` to let Playwright own the connector, or leave it empty locally when your dedicated connector is already running. Install `cloudflared` on the local machine if Playwright will start it. CI installs it from Cloudflare's signed package repository.
5. Use the dedicated MongoDB user restricted to the E2E database and ensure the runner can reach Atlas. The exact database name and known ordinary/test URI collisions are validated before any database fixture is created.

The `environment` setup project verifies the current run marker on the frontend and the exact public callback path before creating any test account or making a payment. It also checks payment availability and makes a read-only real R2 reconciliation request using a real temporary admin account. The MongoDB ping preflight still runs only once in the main Playwright process. The `cleanup` project runs after browser test fixtures have finished and reconciles only this run's R2 namespace. Missing variables, incorrect callback routing, invalid R2 credentials or external service outages are test failures, not silent skips.

The CI job requires all listed E2E secrets and variables. The existing CI concurrency group and three Playwright workers are retained. The E2E job is excluded from fork and Dependabot pull requests because external-service secrets are not available to those untrusted workflows; frontend/backend static and deterministic tests remain independent. Trusted runs must not silently skip a missing secret. Real sandbox payment cases disable automatic Playwright retries. A repeated local run should use a fresh namespace and accounts. The Merchant API cooldown is shared by the merchant, so tests wait for availability without deleting or modifying the cooldown record.

## Test fixture lifecycle

```mermaid
flowchart TB
  START["Validate environment and DB"]
  ROUTE["Prove frontend and callback routing"]
  ACCOUNT["Register a unique real account"]
  ROLE["Assign privileged role in E2E DB when needed"]
  SEED["Create menu/order preconditions through real API"]
  FLOW["Exercise actual browser workflow"]
  ASSERT["Assert UI and persisted state"]
  CLEAN["Remove scoped payment checks, payments, orders and accounts"]
  R2["Clean this run's orphaned R2 objects"]
  START --> ROUTE --> ACCOUNT --> ROLE --> SEED --> FLOW --> ASSERT --> CLEAN --> R2
  FLOW -. Failed assertion .-> CLEAN
  SEED -. Partial fixture .-> CLEAN
  classDef common fill:#42454c,stroke:#a0a7b2,color:#ffffff;
  classDef backend fill:#344538,stroke:#8dcc92,color:#ffffff;
  classDef browser fill:#48385c,stroke:#c5a5ed,color:#ffffff;
  classDef storage fill:#594323,stroke:#e5b66a,color:#ffffff;
  class START,ROUTE common;
  class ACCOUNT,ROLE,SEED,CLEAN backend;
  class FLOW,ASSERT browser;
  class R2 storage;
```

The reusable account fixture registers unique identities via the actual backend, validates persisted users and password hashes, and promotes staff/admin only within the dedicated E2E database. Browser tests authenticate through the normal login or registration UI. API fixture preparation obtains genuine access tokens from the backend. Guest scenarios stay unauthenticated. Menu preconditions are created through the authenticated API; direct DB access is reserved for role assignment, assertions and exact cleanup. Fixtures never modify provider responses, payment status or stored cart data. The browser tests use the real SDK, official sandbox test cards, actual provider notifications and the actual Retrieval API.

## Running the suite

Copy `tests/.env.example` to `tests/.env` and configure the values. Keep credentials out of Git. Install the workspace dependencies and Chromium if necessary:

```bash
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix tests ci
```

From `tests/`, run `npx playwright install chromium` once. From the repository root:

```bash
npm --prefix tests run format:check
npm --prefix tests run typecheck
npm --prefix tests run test:e2e -- --retries=0
```

To run only payment browser cases (the setup and cleanup projects still execute):

```bash
npm --prefix tests run test:e2e:headed -- online-payment.spec.ts --workers=1 --retries=0
```

The payment iframe selectors are centralized in `tests/helpers/payhere.ts`. Verify them on the first actual sandbox run because PayHere controls that external DOM. If a payment-method chooser or card field differs, update the specific provider selector; do not mock the iframe, bypass the payment callback, inject a fake payment status or weaken the MongoDB assertions. Verify that the gateway uses `https://sandbox.payhere.lk` before any test card entry. The browser guard blocks live PayHere payment submissions. Use only official sandbox cards; no actual money or personal card information is needed.

Use `npm --prefix tests run test:e2e:report` to inspect the existing local HTML report. A passing mocked Jest/Vitest suite or a passing typecheck is not proof that sandbox callbacks and retrieval work. Real sandbox acceptance requires a successful run of the actual browser tests with the configured environment.

## Provider references

- [PayHere sandbox and testing](https://support.payhere.lk/sandbox-and-testing)
- [PayHere JavaScript SDK](https://support.payhere.lk/api-%26-mobile-sdk/javascript-sdk)
- [PayHere Retrieval API](https://support.payhere.lk/api-%26-mobile-sdk/retrieval-api)
- [Cloudflare R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)
- [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/)
