# Payment configuration

This guide covers manual development, automated E2E testing and production for the PayHere JavaScript SDK integration. It complements [End-to-end testing](e2e-testing.md) and [Testing guidelines](testing-guidelines.md). No browser or application API is exposed through the tunnel; only the PayHere notification route is forwarded.

## Environment layout

| Setting | Local development | Local/CI E2E | Production |
| --- | --- | --- | --- |
| Backend | `localhost:5000` | `localhost:5005` | Deployed API |
| Frontend | `localhost:3000` | `localhost:3005` | Deployed website |
| Callback proxy | `127.0.0.1:8090` | `127.0.0.1:8085` | Not required |
| PayHere | Sandbox | Sandbox (forced) | Live when configured |
| MongoDB | Separate development DB (recommended) | `kochi_guru_pizza_e2e` | Separate application DB |
| ngrok endpoint | Dedicated development hostname | Existing E2E hostname | Not required |
| Configuration | `backend/.env` | `tests/.env` or CI | Vercel backend environment |

```mermaid
flowchart TB
  PAY["PayHere Sandbox"]
  DEV["Development ngrok domain"]
  E2E["E2E ngrok domain"]
  DP["Callback proxy :8090"]
  EP["Callback proxy :8085"]
  DBE["Express :5000"]
  EBE["Express :5005"]
  DF["Next.js :3000"]
  EF["Next.js :3005"]
  DD["Development MongoDB"]
  ED["E2E MongoDB"]
  PAY --> DEV --> DP --> DBE --> DD
  PAY --> E2E --> EP --> EBE --> ED
  DF --> DBE
  EF --> EBE
  classDef frontend fill:#17405c,stroke:#63b3ed,color:#ffffff;
  classDef backend fill:#344538,stroke:#8dcc92,color:#ffffff;
  classDef provider fill:#48385c,stroke:#c5a5ed,color:#ffffff;
  classDef storage fill:#594323,stroke:#e5b66a,color:#ffffff;
  class DF,EF frontend;
  class DP,EP,DBE,EBE backend;
  class PAY,DEV,E2E provider;
  class DD,ED storage;
```

Blue: frontend; green: local callback and backend; purple: payment/tunnel providers; amber: separate databases. The same callback path is used on both public hostnames: `/v1/payments/payhere/notify`.

## 1. Provider setup

1. Install Node.js 24 and the ngrok v3 CLI. Check `ngrok version` in the terminal. Install the existing dependencies using `npm --prefix backend ci` and `npm --prefix frontend ci` if needed.
2. In [PayHere Sandbox](https://sandbox.payhere.lk/), register `localhost` as a Domain integration. Use the merchant ID and merchant secret issued for that integration. Both local frontends use the `localhost` hostname; their port numbers differ. The public notification host is supplied in the payment initialization request and is not the integrating frontend domain.
3. For staff reconciliation, generate a sandbox Merchant API key with Payment Retrieval API access. Store the App ID and App Secret together. Retrieval is optional for manual checkout; E2E requires both values.
4. Obtain a separate assigned ngrok HTTPS hostname and corresponding authtoken for development. It must not be the E2E hostname or token. Use only accounts/domains that your provider authorizes. ngrok may restrict additional free accounts (see [error 4013](https://ngrok.com/docs/errors/err_ngrok_4013)); if necessary, obtain another authorized hostname from ngrok rather than bypassing account restrictions.
5. Do not use `ngrok config add-authtoken` for this project: each launcher receives its own token from the appropriate environment file. The shared `backend/callbackProxy.ts` creates a temporary, credential-free agent configuration with `web_addr: false` in the OS temporary directory. This disables the development agent’s local web inspector so it does not compete with the E2E agent on port 4040. The file is removed on normal agent shutdown; no YAML configuration is committed. The agent also runs with request inspection disabled.

## 2. Local development configuration

Edit the existing `backend/.env` without overwriting unrelated configuration. Use a dedicated development database and storage namespace to avoid sandbox orders or development image cleanup affecting production. The launcher does not impose a database name or R2 prefix. The example below is a recommendation; keep the existing development-specific resources if they are already isolated.
```dotenv
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://localhost:3000
MONGO_DB_URI=mongodb+srv://<username>:<password>@<cluster>/kochi_guru_pizza_dev?retryWrites=true&w=majority
R2_UPLOAD_PREFIX=dev/uploads/

# PayHere sandbox configuration
PAYHERE_ENABLED=true
PAYHERE_SANDBOX=true
PAYHERE_MERCHANT_ID=<sandbox-merchant-id>
PAYHERE_MERCHANT_SECRET=<localhost-merchant-secret>
PAYHERE_NOTIFY_URL=https://<development-domain>.ngrok-free.dev/v1/payments/payhere/notify

# Optional: enable staff reconciliation using sandbox Retrieval API credentials.
PAYHERE_APP_ID=<sandbox-app-id>
PAYHERE_APP_SECRET=<sandbox-app-secret>

# Dedicated development ngrok agent token. Never commit it.
NGROK_AUTHTOKEN=<development-agent-token>
```

Replace all placeholders with your actual values. Leave both Retrieval API fields empty if you do not need reconciliation. The assigned ngrok hostname may end in `.ngrok-free.dev` or `.ngrok-free.app`. The existing E2E hostname must not be used here. Do not store a separate token in the frontend or in GitHub Actions for development. The shared launcher reads its development token explicitly from `backend/.env`; ordinary PayHere settings follow the backend’s environment precedence (shell values override the file). Keep the E2E credentials separate in `tests/.env` and GitHub Actions; do not export either token globally in the shell.

Ensure that the normal `frontend/.env` uses the local backend, with no production or E2E API URL overriding it:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:5000/v1
```

If `INTERNAL_API_URL` is configured, set it to `http://localhost:5000/v1` too. Keep existing auth, JWT, OAuth, MongoDB and R2 settings appropriate to development; never copy production secrets into the sandbox configuration. Restart the backend after changing its `.env` file.

## 3. Run manual payment development

Run from the repository root in three terminals (same commands in PowerShell and Bash):

```bash
# Terminal 1: normal Express hot reload
npm --prefix backend run dev
```

```bash
# Terminal 2: development-only callback proxy and ngrok
npm --prefix backend run dev:payments
```

```bash
# Terminal 3: normal Next.js development server
npm --prefix frontend run dev
```

The launcher does not start or supervise Express or Next.js. It reads `backend/.env`, requires `NODE_ENV=development`, sandbox payments enabled and port 5000, and starts the restricted proxy on 8090. It then runs one ngrok agent using the development token and assigned static hostname. Wait for the ngrok log to report that the tunnel has started. The existing backend and frontend dev commands are unchanged.

### Verify the tunnel

Open the configured `PAYHERE_NOTIFY_URL` in a browser (continue through the ngrok interstitial if shown). It should display `Development callback proxy ready`. Request an unrelated path such as `/v1/menu` on the same public origin; it must return 404. This GET response proves the proxy is reachable, not that the Express server or its database is healthy. Verify the normal backend at `http://localhost:5000/` separately. No GET readiness route is added to Express.

Open `http://localhost:3000`, sign in with a development customer account, place an online order and use an official PayHere sandbox card. Confirm the sandbox authorization and that the development order becomes paid. A successful backend callback returns HTTP 200. The proxy forwards that status without logging the notification body or signature. Test staff reconciliation using the sandbox Retrieval API if configured.

Keep the tunnel running until outstanding notifications finish. Ctrl+C in terminal 2 closes the proxy and stops its ngrok child; Express and Next.js continue running in their own terminals. The public hostname remains unchanged after restart. Never use real cards in sandbox tests.

For cash-only development, set `PAYHERE_ENABLED=false` and leave the tunnel stopped. Ordinary `npm run dev` does not start ngrok automatically.

## 4. Automated E2E and GitHub Actions

Do not change the existing `tests/.env` or GitHub Actions secrets to use the development account. E2E uses the existing `PAYHERE_NOTIFY_URL_E2E` and `NGROK_AUTHTOKEN` from `tests/.env` (or CI), not the values in `backend/.env`. Its proxy remains on port 8085 and forwards to port 5005. Both modes use the same `backend/callbackProxy.ts`; Playwright starts it with the explicit `e2e` argument and `NODE_ENV=e2e`. Playwright starts and stops its own agent and backend. No development token is required by the workflow.

Use the existing E2E guide for the complete 13-variable setup, including the dedicated MongoDB and R2 resources. Relevant payment variables:

| `tests/.env` key | GitHub Actions | Value |
| --- | --- | --- |
| `PAYHERE_MERCHANT_ID_E2E` | Secret | Sandbox merchant ID |
| `PAYHERE_MERCHANT_SECRET_E2E` | Secret | Sandbox localhost integration secret |
| `PAYHERE_NOTIFY_URL_E2E` | Variable | Existing E2E hostname plus callback path |
| `PAYHERE_APP_ID_E2E` | Secret | Sandbox Retrieval API App ID |
| `PAYHERE_APP_SECRET_E2E` | Secret | Sandbox Retrieval API App Secret |
| `NGROK_AUTHTOKEN` | Secret | Existing E2E agent token |

From the root:

```bash
npm --prefix tests run test:e2e
```

The separate development and E2E endpoints permit concurrent operation, subject to provider limits. Do not run local E2E and CI E2E at the same time because they share the E2E hostname. If both environments reuse the same sandbox merchant, the provider's merchant-level Retrieval API limits are shared even though the databases and local cooldown records are separate; avoid simultaneous reconciliation requests or use authorized independent sandbox merchants.

## 5. Production configuration

Production remains a deployed backend and frontend, not a tunnel. Configure live credentials only in the production backend environment. Set `PAYHERE_SANDBOX=false` and `PAYHERE_ENABLED=true` only after the live merchant integration is approved and verified. Use the deployed API's public HTTPS callback URL, not either ngrok URL. Configure the live merchant secret for the approved production integrating domain and live Retrieval API credentials only if needed. The development launcher requires `NODE_ENV=development` in `backend/.env`, rejects a non-development `NODE_ENV` supplied by the parent process, refuses hosted (Vercel) execution and non-sandbox settings, and does not change Express routes. Ordinary production build/start and Vercel execution do not start ngrok, load the callback proxy launcher or require `NGROK_AUTHTOKEN`. E2E retains its own explicit Playwright-managed tunnel under `NODE_ENV=e2e`. Never deploy a development or E2E `.env` file.

Example production backend environment (configure in the hosting dashboard, not in a committed file):

```dotenv
NODE_ENV=production
PAYHERE_ENABLED=true
PAYHERE_SANDBOX=false
PAYHERE_MERCHANT_ID=<live-merchant-id>
PAYHERE_MERCHANT_SECRET=<live-domain-merchant-secret>
PAYHERE_NOTIFY_URL=https://api.kochigurupizza.com/v1/payments/payhere/notify
PAYHERE_APP_ID=<live-app-id>
PAYHERE_APP_SECRET=<live-app-secret>
```

Use the actual deployed API URL if it differs. Leave both Retrieval API fields empty if reconciliation is disabled. Do not add `NGROK_AUTHTOKEN` to production. Keep live payments disabled until the live configuration is ready.

## 6. Troubleshooting

| Symptom | Check |
| --- | --- |
| `ngrok` cannot start | CLI installed and on PATH; correct dedicated token and authorized hostname; account limits |
| Port already in use | Stop only the old development process on 5000/8090; do not stop the separate E2E proxy on 8085 |
| Callback proxy unavailable | Verify the public hostname, exact callback path, ngrok startup log and local proxy port 8090 |
| POST returns 502 | Verify Express is running on port 5000 |
| Payment authorized but order unpaid | Verify callback delivery and backend validation; do not mark the order paid manually |
| Reconciliation throttled | Wait for the merchant-level cooldown; don't clear stored cooldowns |
| E2E fails when local E2E and CI overlap | Stop one E2E run; both still share the existing E2E hostname |
| Credentials or hostname changed | Update the correct environment file and restart the appropriate launcher |

The proxy accepts only GET and POST on the exact notification path. In development, GET returns a local proxy readiness response; in E2E, GET is forwarded to the existing backend run marker. POST is forwarded to Express in both modes for real signature and payment validation. No request bodies, signatures or credentials are logged by the proxy. The ngrok service still terminates public TLS; use only sandbox data and keep provider full-capture settings disabled.

## References

- [PayHere sandbox and testing](https://support.payhere.lk/sandbox-and-testing)
- [PayHere JavaScript SDK](https://support.payhere.lk/api-%26-mobile-sdk/javascript-sdk)
- [PayHere Retrieval API](https://support.payhere.lk/api-%26-mobile-sdk/retrieval-api)
- [ngrok download](https://ngrok.com/download)
- [ngrok domains](https://ngrok.com/docs/gateway/domains/)
- [ngrok agent configuration](https://ngrok.com/docs/gateway/agent/config/)
