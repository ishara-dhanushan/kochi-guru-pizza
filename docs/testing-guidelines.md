# Testing Guidelines

> **Project:** Kochi Guru Pizza  
> **Location:** `docs/testing-guidelines.md`  
> **Applies to:** Backend, frontend, and end-to-end (E2E) tests  
> **Purpose:** Keep tests consistent, readable, reliable, maintainable, and meaningful across future features.

## 1. Core Principles

1. **Test observable behavior and business rules.** Verify inputs, outcomes, state changes, authorization, and user-facing behavior—not incidental implementation details.
2. **Read the current code first.** Inspect the relevant source files, existing tests, fixtures, configuration, and recent changes before writing or modifying tests.
3. **Extend existing suites.** Add new cases to the relevant existing test file and `describe()` block. Do not create a separate `*EdgeCases*` file simply to isolate error or boundary cases.
4. **Preserve the current directory structure.** Unit and integration test directories remain flat. Do not create feature-specific nested directories solely to organize tests.
5. **Keep each test independent.** A test must not require another test to run first, share mutable state accidentally, or depend on a specific execution order.
6. **Use meaningful assertions.** A passing test should demonstrate that the intended behavior is correct. Do not add trivial assertions to inflate the test count.
7. **Preserve existing source and test comments.** Add brief comments when they explain an important test assumption, unusual setup, business rule, or database safety requirement.
8. **Avoid unrelated changes.** Testing work should not silently refactor production code, rewrite configurations, add dependencies, or introduce new infrastructure without a justified need.
9. **Never use production data or credentials.** Database-backed tests must be restricted to the dedicated test database.
10. **Verify results, do not assume them.** Syntax parsing, typechecking, test execution, code coverage, and GitHub Actions are different checks.

These guidelines document project preferences. They do not replace actual feature requirements or the current source-of-truth business rules.

## 2. Test Frameworks and File Locations

Use the existing frameworks and configurations; do not introduce an additional test runner for the same purpose.

### Testing architecture

```mermaid
flowchart TB
  T["Application behavior and business rules"]
  BU["Backend unit: Jest + SWC"]
  BI["Backend integration: Jest + Supertest"]
  FU["Frontend unit: Vitest"]
  FI["Frontend integration: Vitest + RTL"]
  E2E["Browser E2E: Playwright"]
  MOCK["Mock external boundaries as needed"]
  API["Real Express routes and middleware"]
  UI["Real React components and contexts in jsdom"]
  BROWSER["Chromium and real Next.js frontend"]
  TESTDB[("kochi_guru_pizza_test")]
  E2EDB[("kochi_guru_pizza_e2e")]
  EAPI["Real Express E2E backend"]

  T --> BU
  T --> BI
  T --> FU
  T --> FI
  T --> E2E
  BU --> MOCK
  FU --> MOCK
  BI --> API --> TESTDB
  FI --> UI
  E2E --> BROWSER --> EAPI --> E2EDB

  classDef scope fill:#42454c,stroke:#a0a7b2,color:#ffffff;
  classDef backend fill:#344538,stroke:#8dcc92,color:#ffffff;
  classDef frontend fill:#17405c,stroke:#63b3ed,color:#ffffff;
  classDef browser fill:#48385c,stroke:#c5a5ed,color:#ffffff;
  classDef storage fill:#594323,stroke:#e5b66a,color:#ffffff;
  class T,MOCK scope;
  class BU,BI,API backend;
  class FU,FI,UI frontend;
  class E2E,BROWSER,EAPI browser;
  class TESTDB,E2EDB storage;
```

**Color key:** Green — backend tests; blue — frontend tests; purple — browser E2E; amber — dedicated databases; gray — common requirements and mocked boundaries.

Choose the lowest test layer that can establish the behavior reliably, then add integration or browser coverage where real interactions between components, the API, persistence, or navigation are essential. jsdom tests are not a substitute for browser-level verification of layout, scroll positions or intermediate painted frames.

| Scope                | Framework                      | Existing location             | Naming                                     |
| -------------------- | ------------------------------ | ----------------------------- | ------------------------------------------ |
| Backend unit         | Jest 29 + SWC                  | `backend/tests/unit/`         | `<Subject>.test.ts` or `<subject>.test.ts` |
| Backend integration  | Jest + Supertest + MongoDB     | `backend/tests/integration/`  | `<Subject>.integration.test.ts`            |
| Frontend unit        | Vitest                         | `frontend/tests/unit/`        | `<subject>.spec.ts` or `.spec.tsx`         |
| Frontend integration | Vitest + React Testing Library | `frontend/tests/integration/` | `<Component>.spec.tsx`                     |
| Browser E2E          | Playwright                     | `tests/e2e/`                  | `<workflow>.spec.ts`                       |

Shared fixtures and setup already have dedicated locations:

- `backend/tests/integration/helpers/` and `backend/tests/setup/`
- `frontend/tests/fixtures/` and `frontend/tests/setup.ts`
- `tests/fixtures/` and `tests/helpers/`

**Do not reorganize these locations** as a side effect of adding tests. A new test file is justified when testing a genuinely new subject or browser workflow that does not already have a suitable test file. Examples: the existing `tests/e2e/checkout.spec.ts` is distinct from `tests/e2e/cart.spec.ts`; a new dashboard component may reasonably have its own first test file.

### Examples

**Preferred — extend the existing subject test:**

```text
backend/tests/unit/orderService.test.ts
  describe("OrderService business rules")
    describe("Order status transitions")
      it("should allow ...")
      it("should reject ...")
      it("should prevent ...")
```

**Avoid — fragmenting one subject into parallel files:**

```text
backend/tests/unit/orderService.test.ts
backend/tests/unit/orderServiceEdgeCases.test.ts
backend/tests/unit/orderServiceValidation.test.ts
backend/tests/unit/orderServiceMoreTests.test.ts
```

Use the existing test conventions when naming a new file. Keep names descriptive without repeating unnecessary words.

### Configuration and execution limits

| Suite                | Configuration                         | Environment                       | Configured maximum workers |
| -------------------- | ------------------------------------- | --------------------------------- | -------------------------: |
| Backend unit         | `backend/jest.config.cjs`             | Node.js                           |                          6 |
| Backend integration  | `backend/jest.integration.config.mjs` | Node.js and dedicated MongoDB     |                          3 |
| Frontend unit        | `frontend/vitest.config.mts`          | jsdom, forked workers             |    6 (npm script override) |
| Frontend integration | `frontend/vitest.config.mts`          | jsdom, forked workers             |                          3 |
| Browser E2E          | `tests/playwright.config.ts`          | Chromium, actual frontend/backend |                          3 |

Worker limits are not a guarantee that every test runs concurrently. Keep the existing isolation and scheduling behavior: Vitest parallelizes test files, and Playwright has `fullyParallel: false`. Do not increase concurrency solely to improve execution time without checking database load and test stability. Keep Jest and Vite path aliases synchronized with the relevant TypeScript configuration.

## 3. Test Names and Organization

- Name `describe()` blocks after the **component, service, endpoint, or behavior** being tested.
- Name individual tests as complete, observable expectations. Prefer **`should ...`** descriptions, matching current project practice.
- Separate behavior groups when it helps distinguish responsibilities, especially customer and administrative API endpoints.
- Keep **success, invalid input, unavailable resource, authorization, error, and retry cases** together under the appropriate subject or endpoint.
- Use `it.each()` or `test.each()` for genuinely equivalent inputs, rather than copying whole tests.
- Keep test output readable in local terminals and GitHub Actions.

**Good:**

```ts
describe("PATCH /v1/orders/:id/status", () => {
  it("should allow a valid order status transition", async () => {
    // ...
  });

  it("should reject an invalid status transition", async () => {
    // ...
  });

  it("should reject customer access to a staff-only endpoint", async () => {
    // ...
  });
});
```

**Avoid:**

```ts
it("works", () => {});
it("test 1", () => {});
it("edge case", () => {});
it("returns true", () => {});
```

Organize tests based on what they verify, **not** around a test-case ID system. A separate test-case register is not required.

## 4. Test Structure and Assertions

Use **Arrange → Act → Assert** for readability, without adding ceremonial comments to every three-line test.

```ts
it("should reject an unavailable menu item", () => {
  const unavailableItem = { ...menuItem, isAvailable: false };

  expect(() =>
    calculateOrderPricing([selectedItem], "pickup", [unavailableItem]),
  ).toThrow("A selected menu item is no longer available");
});
```

Writing preferences:

- Use realistic but synthetic values, including stable fixture IDs and prices where deterministic.
- Assert important response fields, persistence, role permissions, and error codes—not only HTTP status where deeper behavior matters.
- Avoid assertions against unrelated text, unstable generated content, timing, or implementation-specific call order unless they are part of the contract.
- For negative tests, confirm the prohibited side effect **did not occur** (for example, invalid checkout must not create an order).
- For duplicate requests, check whether exactly one order exists; do not accept two inserts merely because both HTTP calls completed.
- Prefer behavior-level checks over snapshots of entire large responses or DOM trees.
- Use bounded waits (`await`, `waitFor`, Playwright `expect`) rather than arbitrary sleeps.
- Do not weaken assertions just to make a failing test pass; determine whether the implementation, test, or environment is wrong first.

### TypeScript test typing

Keep Jest/Vitest callback inputs correctly typed. In parameterized Jest tests requiring mutable tuples, use an explicit tuple array rather than a readonly `as const` table if the latter causes a type mismatch:

```ts
it.each([
  ["pending", "confirmed"],
  ["confirmed", "preparing"],
] as Array<[IOrder["status"], IOrder["status"]]>)(
  "should allow transition from %s to %s",
  async (from, to) => {
    // ...
  },
);
```

Run the configured test typecheck rather than relying on test runtime alone.

## 5. Mocking, Fixtures, and Test Isolation

### Unit tests

- Mock external boundaries such as HTTP clients, third-party services, and persistence models when isolating a unit.
- Keep the **function under test real**.
- Do not over-mock the behavior being verified.
- Reuse existing fixture helpers and established mocks rather than creating duplicate setup in a second suite.
- Reset or restore mock behavior between tests using existing framework hooks/configuration.
- Avoid leaks from module mocks, timers, localStorage, or test data across tests.

- Restore fake timers after tests that use them. For frontend suites, `frontend/tests/setup.ts` already unmounts React trees, clears both `localStorage` and `sessionStorage`, and restores mocks after each test. Reuse this setup rather than adding redundant global cleanup.

### Frontend integration tests

- Prefer real component/context interactions where practical.
- Mock network boundaries and Next.js routing only as needed.
- Exercise rendered states and user actions through React Testing Library and `userEvent`.
- Verify cart persistence, selected/unavailable items, loading, errors, retries, and navigation where relevant.
- Do not couple tests to unstable styling classes if a role/label/accessible name can identify an element.
- Keep the user-facing wording accessible, natural, and consistent with product UI.

### Backend integration tests

- Use the real Express route chain, authentication/authorization middleware, request validation, and test MongoDB.
- Use `Supertest` for HTTP requests.
- Reuse the existing order fixtures instead of recreating an overlapping seed lifecycle in a new test suite.
- Confirm ownership, status transition rules, order snapshots, and server-authoritative monetary values at the database/API boundary.
- Avoid external R2/Google provider calls; mock external providers only at the appropriate boundary.
- Keep created records unique and ensure fixture cleanup is scoped.

### Browser E2E tests

- Test a **complete customer or staff workflow** through the real UI and test backend, not a set of API calls disguised as browser tests.
- Use Playwright's accessible locators: `getByRole`, `getByLabel`, and `getByText` when appropriate.
- Make locators unambiguous. Example: Next.js can render its own `role="alert"` element, so filter by the expected validation text when multiple alerts exist.
- Verify the important result in UI **and**, when essential, the dedicated E2E database (e.g., a new order's ownership and total).
- Register a distinct test account through the real API when the workflow requires authentication. Do not rely on a shared demo account.
- Reuse real account and menu fixtures, unique identifiers, and record-specific cleanup.
- Exercise real R2 and PayHere sandbox services for applicable workflows; see [End-to-end testing](e2e-testing.md).
- Do not rely on static fixture counts, shared state between workers, or test ordering.

### Choosing browser-level coverage

Use real browser tests for behavior that cannot be established faithfully in jsdom, including browser Back/Forward navigation, scroll restoration, anchor navigation, responsive layouts and paint-related regressions. When extending coverage to these features, use deterministic synthetic content, wait for the relevant list or page to be ready, and assert the resulting user-visible state. For flicker or intermediate-paint regressions, supplement automated assertions with a browser performance recording or filmstrip; a final DOM assertion alone cannot prove that no incorrect frame was painted.

## 6. Database Safety and Reliability

There are separate test databases:

| Test type           | Environment variable | Required database       |
| ------------------- | -------------------- | ----------------------- |
| Backend integration | `MONGO_DB_URI_TEST`  | `kochi_guru_pizza_test` |
| Playwright E2E      | `MONGO_DB_URI_E2E`   | `kochi_guru_pizza_e2e`  |

Required practices:

1. Check the complete database name before connecting, using the existing configuration safeguards.
2. Never point either test variable to the application's production database.
3. Preserve one read-only preflight before tests where already configured; do not duplicate it in each Playwright worker.
4. Scope inserted test users, orders, and menu items by their own IDs.
5. Delete **only records created by the test**; do not empty collections globally.
6. Prefer safe cleanup in `finally`/fixture teardown.
7. Distinguish network/transient environment errors from application behavior failures.
8. For the existing E2E `withE2eDatabase()` helper, retry **connection establishment only** for recognized DNS failures. Never replay a database write or assertion once the connection succeeds.
9. Do not introduce blanket retries for authentication failures, authorization problems, database operations, or failing assertions.
10. Preserve concurrency groups where CI jobs share the same dedicated test database.

Playwright runs Chromium with **three workers**, and CI permits **one Playwright retry** for ordinary browser workflows. Real sandbox payment cases and environment setup/cleanup use zero retries. A flaky test still needs investigation even when a retry eventually passes.

### Database preflight and fixture lifecycle

```mermaid
flowchart TB
  START["Start database-backed test suite"]
  VALID{"Expected URI and database name?"}
  PREFLIGHT["Read-only connectivity preflight"]
  CONNECTED{"Connection and ping successful?"}
  DNS{"Recognized DNS error and attempts left?"}
  WAIT["Close client and back off"]
  RUN["Start isolated test workers"]
  SEED["Create unique scoped fixtures"]
  CHECK["Execute workflow and assert outcomes"]
  CLEAN["Clean up records created by the test"]
  FAIL["Stop before executing tests"]

  START --> VALID
  VALID -->|Yes| PREFLIGHT
  VALID -->|No| FAIL
  PREFLIGHT --> CONNECTED
  CONNECTED -->|Yes| RUN
  CONNECTED -->|No| DNS
  DNS -->|Yes| WAIT --> PREFLIGHT
  DNS -->|No| FAIL
  RUN --> SEED --> CHECK
  SEED -. Fixture setup failure .-> CLEAN
  CHECK --> CLEAN

  classDef execution fill:#17405c,stroke:#63b3ed,color:#ffffff;
  classDef decision fill:#48385c,stroke:#c5a5ed,color:#ffffff;
  classDef database fill:#594323,stroke:#e5b66a,color:#ffffff;
  classDef cleanup fill:#344538,stroke:#8dcc92,color:#ffffff;
  classDef failure fill:#632b37,stroke:#f09aa9,color:#ffffff;
  class START,RUN,CHECK execution;
  class VALID,CONNECTED,DNS decision;
  class PREFLIGHT,WAIT,SEED database;
  class CLEAN cleanup;
  class FAIL failure;
```

**Color key:** Blue — execution; purple — safety and retry decisions; amber — database operations; green — scoped cleanup; red — fail-fast termination.

The diagram represents the required lifecycle for database-backed tests, including cleanup of partially created fixtures where applicable. The actual preflight implementations are `backend/tests/setup/integrationGlobalSetup.ts` and `tests/helpers/mongoPreflight.ts`, invoked by Jest global setup and the main Playwright process respectively. Both use a temporary client, a read-only `ping`, at most three connection attempts, and retry recognized DNS errors (`ENOTFOUND`, `EAI_AGAIN`, `ETIMEOUT`, `ESERVFAIL`) only. They close the client after every attempt. Workers do not share the preflight client.

The E2E fixture helper `tests/helpers/database.ts` also allows up to three connection attempts for recognized DNS errors, but once connected, it invokes the supplied operation only once. This connection retry policy is separate from Playwright's full-test retry policy and from application-specific MongoDB write-conflict handling. Neither should be used as justification for blindly replaying writes or assertions.

### Local E2E environment

| Setting                             | Current configuration                  |
| ----------------------------------- | -------------------------------------- |
| Local integration database variable | `MONGO_DB_URI_TEST` in `backend/.env`  |
| Local E2E database variable         | `MONGO_DB_URI_E2E` in `tests/.env`     |
| E2E external services | Required R2 and PayHere sandbox variables in `tests/.env` |
| E2E frontend | `http://127.0.0.1:3005`; approved public E2E origin if configured |
| E2E backend                         | `http://127.0.0.1:5005`                |
| API base URL | Local fixture API; dedicated callback origin for public E2E browser API |
| Backend environment                 | `NODE_ENV=e2e`                         |
| Isolated Next.js output             | `.next-e2e/` when `E2E_TEST_MODE=true` |
| Existing-server reuse               | Disabled for both applications         |
| Test timeout / assertion timeout | 60 seconds / 15 seconds; longer timeout for external payment workflows |
| Playwright retry count | 0 locally; 1 in CI except sandbox payments and environment projects |

Use the existing `.env.example` files as templates. CI-provided environment variables take precedence over local dotenv values. Never commit actual credentials or copy production connection strings into test configuration.

Playwright starts both real application servers and the configured tunnel connector. The setup project verifies routing and real R2 access; cleanup is scoped to the run. See [End-to-end testing](e2e-testing.md) for provisioning. Do not reuse normal development servers. The existing MongoDB preflight runs automatically; use `npm --prefix tests run db:preflight` for diagnosis.

## 7. Feature Coverage: What to Test

For each affected module, choose the applicable cases:

- **Normal behavior:** valid request, successful UI interaction, correct state/persistence.
- **Validation boundaries:** empty/malformed fields, minimum and maximum supported quantities, sizes, IDs, duplicate inputs.
- **Business constraints:** available/unavailable menu items, current server prices, discounts, idempotency, valid/invalid status transitions.
- **Authorization:** guest, customer, staff, and admin permissions as appropriate; cross-user access restrictions.
- **Failure handling:** network errors, rejected requests, stale data, storage failures, conflict responses, retry/recovery and no unintended side effects.
- **State lifecycle:** page reload, login continuation, cart persistence, partial cart selection, successful checkout, and unchanged cart after failure.
- **Concurrency/data integrity:** duplicate order submission, simultaneous updates, stale status changes where the implementation supports those cases.
- **Accessibility and UX:** understandable error messages, sensible loading/empty states, accessible control labels, responsive interaction when pertinent.

Do not invent features just to test them. In particular, do not introduce unsupported payment gateways, dynamic delivery fees, promotions, or new cancellation policies during test writing.

## 8. Coverage Reporting and Interpretation

- Use meaningful **statement, branch, function, and line** coverage. The number of test cases alone is not the objective.
- Review the actual uncovered lines and branches for the feature under development.
- Treat backend unit and integration coverage as **separate reports**.
- Treat frontend unit and integration coverage as **separate reports**.
- Do not combine percentages from different runs or report a fabricated overall feature percentage.
- A whole-repository coverage row may be low because the config includes many unrelated or untested source files. Focus on the affected feature files.
- Do not pursue 100% by creating trivial tests, mocking away the behavior under test, removing code from coverage, or adding irrelevant cases.
- Do not move, merge, or duplicate coverage outputs merely for convenience.

Current report locations (per configuration):

| Workspace | Unit coverage             | Integration coverage             |
| --------- | ------------------------- | -------------------------------- |
| Backend   | `backend/coverage/unit/`  | `backend/coverage/integration/`  |
| Frontend  | `frontend/coverage/unit/` | `frontend/coverage/integration/` |

For frontend, LCOV HTML is produced within each report's `lcov-report/` subdirectory. These generated directories are not part of the test source structure.

Both Jest and Vitest use V8 coverage with `text`, `json-summary` and `lcov` reporters. The coverage include patterns deliberately expose untested production source files. Preserve the existing report structure:

```text
backend/coverage/
  unit/
    coverage-summary.json
    lcov.info
    lcov-report/index.html
  integration/
    coverage-summary.json
    lcov.info
    lcov-report/index.html
frontend/coverage/
  unit/
    coverage-summary.json
    lcov.info
    lcov-report/index.html
  integration/
    coverage-summary.json
    lcov.info
    lcov-report/index.html
tests/
  playwright-report/
  test-results/
```

Playwright's HTML report, traces, screenshots and videos are browser test diagnostics, not Jest/Vitest source coverage. The configuration retains traces and videos on failure and takes screenshots only on failure. Keep these generated outputs out of source control. Apply coverage targets defined in the relevant issue to the affected production code, and state which suite or measurement supports a reported value.

When giving a coverage summary, include the suite/run context and actual source lines if further improvements are proposed.

## 9. Verification Workflow

Before committing test changes, check the affected areas and run the relevant existing npm scripts.

For a fresh checkout, install dependencies from each required workspace's lockfile (`npm --prefix backend ci`, `npm --prefix frontend ci`, `npm --prefix tests ci`). To install Chromium from the E2E workspace, enter `tests/`, run `npx playwright install chromium`, then return to the repository root. CI installs Chromium with its system dependencies. Do not regenerate lockfiles merely to run tests.

For focused local iteration, use the existing test scripts (for example, `npm --prefix frontend run test:unit -- scrollRestoration.spec.ts` once that suite exists, or `npm --prefix tests run test:e2e -- checkout.spec.ts`). Run all affected suites before review; a focused run is not equivalent to full-suite validation. Use `npm --prefix tests run test:e2e:headed`, `npm --prefix tests run test:e2e:ui` or `npm --prefix tests run test:e2e:report` for browser diagnostics as appropriate.

From the **repository root** (same syntax in PowerShell and Bash):

```bash
# Backend
npm --prefix backend run format:check
npm --prefix backend run lint
npm --prefix backend run typecheck
npm --prefix backend run test:typecheck
npm --prefix backend run test:unit:coverage
npm --prefix backend run test:integration:coverage

# Frontend
npm --prefix frontend run format:check
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend run test:unit:coverage
npm --prefix frontend run test:integration:coverage

# E2E
npm --prefix tests run format:check
npm --prefix tests run typecheck
npm --prefix tests run test:e2e

# Git quality checks
git diff --check
git status --short
```

Run frontend/backend builds as appropriate for the feature:

```bash
npm --prefix frontend run build
npm --prefix backend run build
```

If formatting needs fixing, use the existing `format` script in the affected workspace, review the resulting diff, and make sure it has not changed unrelated files.

### What counts as verified?

| Check           | What it establishes                                     |
| --------------- | ------------------------------------------------------- |
| Prettier        | Formatting only                                         |
| ESLint          | Lint rules                                              |
| TypeScript      | Type consistency (not runtime behavior)                 |
| Jest/Vitest     | Behavior in the configured test environment             |
| Playwright      | Browser workflows and configured integration boundaries |
| Coverage output | Lines/branches exercised in that _specific_ test run    |
| GitHub Actions  | Verification in CI at a specific commit                 |

Do not label a change “ready to commit” while known test failures, failed checks, or unexplained regressions remain. When an external preflight fails before tests, describe it accurately instead of calling the application tests failed.

## 10. GitHub Actions and Dependency Audits

The current CI has three jobs:

- `frontend-check`
- `backend-check`
- `Playwright E2E`

Use the existing **Node.js 24** CI environment and established lockfiles. Do not add unrelated artifact uploads, test-result uploads, or new parallel infrastructure simply for test expansion.

### CI verification workflow

```mermaid
flowchart TB
  TRIGGER["Push or pull request"]
  FE["Frontend check"]
  BE["Backend check"]
  E2E["Playwright E2E"]
  FSTATIC["Install, format, lint and typecheck"]
  FTEST["Unit and integration coverage"]
  FBUILD["Next.js production build"]
  BSTATIC["Install, format, lint and typecheck source and tests"]
  BTEST["Unit and integration coverage"]
  BBUILD["Express production build"]
  ESTATIC["Install workspaces, Chromium and tunnel; format and typecheck"]
  ETEST["Preflight, real servers, sandbox workflows and scoped cleanup"]
  FAUDIT["Frontend npm audit"]
  BAUDIT["Backend npm audit"]
  EAUDIT["E2E npm audit"]
  REVIEW["Review required checks and audit output"]

  TRIGGER --> FE --> FSTATIC --> FTEST --> FBUILD --> FAUDIT
  TRIGGER --> BE --> BSTATIC --> BTEST --> BBUILD --> BAUDIT
  TRIGGER --> E2E --> ESTATIC --> ETEST --> EAUDIT
  FAUDIT --> REVIEW
  BAUDIT --> REVIEW
  EAUDIT --> REVIEW

  classDef frontend fill:#17405c,stroke:#63b3ed,color:#ffffff;
  classDef backend fill:#344538,stroke:#8dcc92,color:#ffffff;
  classDef browser fill:#48385c,stroke:#c5a5ed,color:#ffffff;
  classDef audit fill:#594323,stroke:#e5b66a,color:#ffffff;
  classDef common fill:#42454c,stroke:#a0a7b2,color:#ffffff;
  class FE,FSTATIC,FTEST,FBUILD frontend;
  class BE,BSTATIC,BTEST,BBUILD backend;
  class E2E,ESTATIC,ETEST browser;
  class FAUDIT,BAUDIT,EAUDIT audit;
  class TRIGGER,REVIEW common;
```

**Color key:** Blue — frontend; green — backend; purple — browser E2E; amber — non-blocking dependency audits; gray — workflow trigger and review.

The diagram shows the successful path through the three independent jobs in `.github/workflows/ci.yml`. A required step failure prevents normal completion of its job; an audit uses `continue-on-error: true`. Job order across the three branches is not guaranteed.

| CI job                         | Concurrency group             | Cancellation policy         |
| ------------------------------ | ----------------------------- | --------------------------- |
| `frontend-check`               | Not explicitly configured     | Not applicable              |
| `backend-check`                | `kochi-backend-test-database` | `cancel-in-progress: false` |
| `e2e-check` (`Playwright E2E`) | `kochi-e2e-test-database`     | `cancel-in-progress: false` |

The two database-backed jobs use distinct concurrency groups to prevent overlapping runs against their respective shared test databases. Preserve these groups and the three-worker limits unless the database strategy changes. The E2E job has a 30-minute timeout and requires isolated MongoDB, R2, PayHere sandbox and tunnel configuration described in [End-to-end testing](e2e-testing.md). Fork and Dependabot pull requests do not execute the credential-backed job. The backend integration step supplies `MONGO_DB_URI_TEST`. Do not print secrets in logs.

Each workspace has a dependency audit:

```yaml
- name: Audit dependencies
  run: npm audit
  continue-on-error: true
```

Notes:

- Audit each workspace with its own `package-lock.json`.
- In the E2E workspace, **include dev dependencies**; do not use `--omit=dev` because Playwright is a dev dependency.
- The audit is **non-blocking by current project decision**, but actual findings must still be reviewed and addressed when safe fixes are available.
- A successful non-blocking audit step does not, by itself, prove there were no findings. Inspect its output.
- Do not add unnecessary audit scripts when the CI step can run `npm audit` directly.

## 11. Test Editing and Code Review Conventions

When updating existing tests:

1. Inspect the live/relevant source and the exact current test file.
2. Identify the smallest existing `describe()` group that fits the new behavior.
3. Preserve original setup, mocks, assertions, comments, and unrelated tests.
4. Add new imports **only at the top** of the file; no dynamic imports.
5. Prefer shared, local fixtures rather than a new helper module for a handful of tests.
6. Add short comments for non-obvious business rules, fixtures, retry boundaries, or safety checks.
7. Avoid extra abstraction and unnecessary test-only dependencies.
8. Check the complete diff and typecheck before saying the changes are correct.
9. If a patch is supplied, **verify it against the actual checked-out commit** and avoid temporary local Git clones/worktrees.
10. Do not create new branches or commits on behalf of a developer unless explicitly requested.

### Suggested header comments

Keep existing header comments; add one only where missing and useful:

```ts
// tests/unit/orderService.test.ts
```

```ts
// tests/integration/orderRoutes.integration.test.ts
```

```ts
// e2e/checkout.spec.ts
```

### Commit and PR references

Use a logical Conventional Commit per completed change, with the issue reference. Example:

```text
test: expand order workflow regression coverage

- Cover checkout validation, order status transitions, and cart recovery.
- Add isolated E2E verification for authenticated customers.
- Preserve the existing test suite structure.

Refs #22
```

Provide commit messages as Markdown content to paste into the IDE Git panel, **not** as `git commit -m` shell commands.

Provide PR and issue descriptions as raw Markdown ready to paste into GitHub, not HTML. Report actual validation outcomes and explicitly identify deferred or unverified checks. Keep issue references in development metadata (issues, branches, commits, PRs and related documentation); use meaningful domain or feature names for source identifiers, storage keys and test names.

## 12. Review Checklist

Use this as a quick check before requesting review:

- [ ] Test cases represent real requirements and behavior.
- [ ] The existing test file was extended where possible.
- [ ] No unnecessary `*EdgeCases*` file or nested unit/integration folder was created.
- [ ] Test names explain expected behavior.
- [ ] Existing comments and assertions were preserved.
- [ ] Imports are at the top and TypeScript checks pass.
- [ ] Unit mocks do not hide the code being tested.
- [ ] Integration tests use the proper isolated test DB and scoped fixtures.
- [ ] E2E tests use accessible selectors and clean up only their own data.
- [ ] No production credentials/data are used.
- [ ] Relevant success, validation, authorization, and failure cases are covered.
- [ ] Tests pass locally in the applicable suites.
- [ ] Actual coverage changes were reviewed without mixing suite percentages.
- [ ] Formatting, linting, typecheck, and Git diff checks pass.
- [ ] CI was checked after pushing.
- [ ] No unrelated implementation changes, new dependencies, or artifact uploads were introduced.

---

## 13. Updating This Document

This guide reflects the repository structure and testing preferences established during KGP-01 in November 2026. Update it intentionally when the project officially changes its frameworks, file conventions, CI workflow, or test database strategy. Do not silently replace these guidelines while implementing an unrelated feature.

The current configuration details have been checked against the cart and order management feature branch. These conventions also apply to future features, including context-aware scroll and list state restoration. Feature-specific tests should be integrated into these same suites after the corresponding implementation becomes available; do not introduce a second testing architecture for an independently developed feature. See [Scroll and List State Restoration](scroll-restoration.md) when that documentation is present on the integrated branch.

When editing Mermaid diagrams in this guide, preserve the semantic color palette, use standard `flowchart` and `classDef` syntax, and verify GitHub rendering in light and dark themes. Local Mermaid rendering checks are useful but do not replace verification of the actual GitHub document.
