# Scroll and List State Restoration

Related issue: [KGP-03 — Context-aware scroll and list state restoration (#25)](https://github.com/ishara-dhanushan/kochi-guru-pizza/issues/25).

## Overview

Preserve a user's position and list filters when returning from an associated detail, creation or editing page. Ordinary navigation must continue to use the existing Next.js App Router behavior. The mechanism is not a permanent history of every visited page.

## Supported Navigation

| Navigation | Expected behavior |
| --- | --- |
| Home, About or Contact to Menu | Default filters; start at the top |
| Menu to `/menu/[id]` | Capture current position and filters; open details normally |
| `/menu/[id]` directly back to Menu | Restore a valid matching record once |
| Menu to details to an unrelated page to Menu | Invalidate the record; default filters |
| Direct detail URL to Menu | No restoration without a known in-app departure |
| Dashboard to Menu Management | Default filters; start at the top |
| Menu Management to `/dashboard/menu/new` or `/dashboard/menu/[id]` | Capture position and filters before navigation |
| Creation or editing page to Menu Management (save, cancel or back) | Restore valid filters and a reachable position |
| Logout or account change | Remove records belonging to the previous account |

The coordinator leaves native history and hash navigation enabled. It does not globally set `history.scrollRestoration` or disable scrolling on navigation links. Browser Back and Forward are supported through the route lifecycle and a `popstate` listener; native history interactions require browser-level verification.

## Architecture

```mermaid
%%{init: {"flowchart": {"curve": "basis", "nodeSpacing": 30, "rankSpacing": 48}}}%%
flowchart TB
    A["AppProviders"] --> B["ScrollRestoration"]
    B --> C["Restoration utility"]
    D["Public menu"] --> E["useListRestoration"]
    F["Dashboard menu"] --> E
    E --> C
    C --> G["sessionStorage"]
    B --> H["Document observers"]

    classDef integration fill:#17405c,stroke:#63b3ed,color:#ffffff;
    classDef coordination fill:#48385c,stroke:#c5a5ed,color:#ffffff;
    classDef state fill:#344538,stroke:#8dcc92,color:#ffffff;
    classDef browser fill:#594323,stroke:#e5b66a,color:#ffffff;

    class A,D,F integration;
    class B,H coordination;
    class C,E state;
    class G browser;
```

**Color key:** Blue — application integration; purple — restoration coordination; green — list and record state; amber — browser storage.

| File under `frontend/src/` | Responsibility |
| --- | --- |
| `lib/scrollRestoration.ts` | Route matching, record validation, storage, active list registration and pending state |
| `hooks/useListRestoration.ts` | Register list filters and readiness; apply incoming filters |
| `components/ScrollRestoration.tsx` | Detect route transitions, coordinate restoration and clean up pending work |
| `contexts/AppProviders.tsx` | Mount the coordinator inside authentication context |
| `contexts/AuthContext.tsx` | Clear private records on successful logout |
| `app/menu/page.tsx` | Mark the public page wrapper for first-paint suppression |
| `app/globals.css` | Hide only the marked public page while restoration is armed |
| `app/menu/components/MenuContent.tsx` | Register public filters and ready list markup |
| `components/MenuItemCard.tsx` | Capture public detail navigation using `Link.onNavigate` |
| `app/dashboard/menu/page.tsx` | Register private filters and initial loading state; capture creation navigation |
| `app/dashboard/components/MenuItemCard.tsx` | Capture edit navigation |
| `app/dashboard/components/DashboardGuard.tsx` | Mark authentication loading |
| `app/dashboard/menu/[id]/page.tsx` | Mark edit-page loading |

## Restoration Record

A single temporary record is stored in `sessionStorage` under `navigation:scroll-restoration:v1`. The key is defined by `SCROLL_RESTORATION_STORAGE_KEY` in `frontend/src/lib/scrollRestoration.ts` and shared by all record operations. The `navigation` namespace identifies the feature area, and `v1` identifies the storage schema version.

```json
{
  "version": 1,
  "listPath": "/menu",
  "childPath": "/menu/example-id",
  "scrollY": 1250,
  "filters": {
    "category": "pizza",
    "search": "cheese"
  },
  "ownerId": null
}
```

For dashboard records, `ownerId` is the authenticated user's opaque identifier and filters include `availability`. Do not store credentials, access tokens or unnecessary personal information. Record validation rejects malformed data, unregistered paths, invalid owner combinations and negative or non-finite positions. Storage errors are handled without preventing ordinary navigation.

The storage is scoped to the browser's page session. A new document visit has no known in-app source and clears the record. It is not intended to restore across full reloads, independent tabs or browser sessions.

## Navigation Lifecycle

```mermaid
%%{init: {"flowchart": {"curve": "basis", "nodeSpacing": 30, "rankSpacing": 48}}}%%
flowchart TB
    A["Registered list"] --> B["Capture before child navigation"]
    B --> C["Associated child page"]
    C --> D{"Return to matching list?"}
    D -->|No| E["Discard record"]
    D -->|Yes| F["Publish pending record"]
    F --> G["Apply saved filters"]
    G --> H["Wait for ready content"]
    H --> I{"Position reachable?"}
    I -->|Yes| J["Restore position"]
    I -->|No| K["Wait for layout then clamp"]
    K --> J
    J --> L["Consume record and clean up"]
    H -->|Cancel or timeout| E

    classDef navigation fill:#17405c,stroke:#63b3ed,color:#ffffff;
    classDef decision fill:#48385c,stroke:#c5a5ed,color:#ffffff;
    classDef waiting fill:#594323,stroke:#e5b66a,color:#ffffff;
    classDef success fill:#344538,stroke:#8dcc92,color:#ffffff;
    classDef cancelled fill:#632b37,stroke:#f09aa9,color:#ffffff;

    class A,C navigation;
    class B,D,F,I decision;
    class H,K waiting;
    class G,J,L success;
    class E cancelled;
```

**Color key:** Blue — navigation; purple — capture, coordination and decisions; amber — asynchronous waiting and fallback; green — restoration and successful completion; red — invalidation or cancellation.

- Capture at the navigation entry point, before Next.js changes the source layout. A list must be registered and ready. If child navigation is initiated while the list is not ready, the existing restoration record is discarded instead of capturing a loading screen. Public cards use `onNavigate`, so a modified click opening another tab does not capture a same-tab navigation. Homepage trending cards are not a registered list.
- The coordinator checks the exact source and destination against the saved list and child paths. Unrelated navigation invalidates the record. A valid return publishes the record for the list hook.
- Filters are applied before scrolling. Public filters include category and search; dashboard filters include category, availability and search. Invalid category or availability values fall back to defaults.
- On success, consume the record but retain the restored filters in the mounted list. Ordinary navigation does not reuse consumed data.
- Cancel on wheel, touch movement, document-scrollbar interaction, relevant scroll keys, hash change or leaving the route. Clean up pending observers, timers and animation frames.

## Asynchronous Content and Layout

List roots use `data-scroll-restoration-list` with the list path, and `data-scroll-restoration` with either `loading` or `ready`. Authentication and other relevant initial-loading containers use `data-scroll-restoration="loading"`.

The dashboard distinguishes initial `loading` from background `refreshing`; only initial loading prevents readiness. The coordinator waits for the matching ready list and, for private records, the matching authenticated account.

| Attribute | Value | Purpose |
| --- | --- | --- |
| `data-scroll-restoration-list` | Registered list path | Identifies the destination list root |
| `data-scroll-restoration` | `loading` or `ready` | Indicates initial content readiness |
| `data-scroll-restoration-page` | `/menu` | Identifies the public page wrapper |
| `data-menu-scroll-restoring` | Presence on `html` | Enables public-menu visibility suppression |

The public list also marks its empty state as ready. Dashboard request failures end initial loading and permit the empty-state layout to be used.

- `MutationObserver` detects DOM and readiness changes.
- `ResizeObserver` detects document size changes.
- Two `requestAnimationFrame` callbacks coordinate filter rendering and navigation scrolling.
- If the target is not reachable after readiness, allow up to 1,500 ms for layout settling, then clamp to the maximum reachable scroll position.
- The initial loading safety timeout is 60,000 ms. These are implementation constants, not API timeouts.

The reachable position is `max(0, min(savedY, scrollHeight - clientHeight))`. An empty or shorter list must not be forced beyond its scrollable range.

## Public Menu Visibility During Restoration

The two-frame scheduling can allow the menu hero banner to paint before the saved position is applied. For a valid public-menu departure with a positive saved position, the coordinator arms `data-menu-scroll-restoring` on the HTML element once the detail route commits. Only the public menu wrapper (`data-scroll-restoration-page="/menu"`) matches the CSS rule, so the detail page remains visible. The return route also sets the marker in a layout effect before paint.

The rule uses `visibility: hidden`, preserving the document dimensions for scroll calculations. The coordinator retains the existing readiness checks and two-frame scheduling, scrolls instantly, and removes the marker in its shared cleanup path. Cancellation, unrelated navigation, unmount and timeout also release suppression. A 3,000 ms fail-open timer cancels a suppressed public return if it cannot finish; the usual 1,500 ms layout fallback remains in place. Dashboard loading indicators and ordinary navigation are unaffected.

A brief themed background may be visible while the page is hidden, particularly when layout settling is required. This is not a smooth-scroll animation and does not globally disable Next.js scrolling. Browser performance recordings can be used to verify that the intermediate hero frame is not painted.

### Timing Constants

| Constant | Value | Purpose |
| --- | ---: | --- |
| `SETTLE_TIMEOUT_MS` | 1,500 ms | Allow the ready layout to grow before clamping the saved position |
| `LOADING_TIMEOUT_MS` | 60,000 ms | Cancel an unresolved initial restoration attempt |
| `PUBLIC_VISIBILITY_TIMEOUT_MS` | 3,000 ms | Cancel a suppressed public-menu return and reveal the page |

These are safety limits for a restoration effect, not fixed waiting periods. The coordinator restores as soon as the scheduled readiness and reachability checks succeed. The loading timer is cleared when readiness is first observed; effect cleanup clears all remaining timers. The public visibility timer starts when the pending return effect runs, not when the user first enters the detail page.

## Extending to Another List

1. Add the list route to `LIST_ROUTES` in the utility with the correct privacy flag. The current matcher supports a single direct child segment; extend matching deliberately if nested routes are required.
2. Register the list with `useListRestoration`, including defaults, a normalization function, readiness and an authenticated owner for private lists.
3. Add the matching readiness attributes to every list rendering branch, including empty and error states.
4. Call `captureListNavigation` before navigation to an associated child. Use `Link.onNavigate` for Next.js links and capture before `router.push` for programmatic navigation.
5. Add tests for successful return, unrelated navigation, malformed records, asynchronous readiness, shorter lists, cancellation and account isolation as applicable.

## Verification

The following scenarios define the regression checks for this feature. They are not a record of completed test runs.

| Area | Scenarios |
| --- | --- |
| Public navigation | Explicit return links, browser Back and Forward, direct detail URLs, unrelated routes, filtered returns, homepage trending items and modified link clicks |
| Dashboard navigation | Create, edit, save and cancel; category, search and availability filters; background refresh |
| Asynchronous content | Delayed authentication and API responses, failed requests, empty lists, shorter destination layouts |
| Lifecycle and security | Record consumption, malformed or inaccessible storage, logout, account switching, manual scroll cancellation, route changes and anchors |
| Rendering | Hero-banner flash, visibility release on cancellation and timeout, mobile and desktop viewports, light and dark themes |

Use Vitest for frontend unit tests, Vitest with React Testing Library for integration tests, and Playwright for browser-level end-to-end tests. For paint-related regressions, inspect a browser performance recording or filmstrip; DOM-only tests cannot establish whether an intermediate frame was painted.

## Scope and Constraints

- Restoration is limited to the document scroll position and the configured list-to-child relationships.
- Records are temporary and do not support restoration after full document reloads or across independent browser sessions.
- The current route matcher supports one direct child path segment.
- Public-menu visibility suppression may briefly show the themed page background while the layout settles. Dashboard loading indicators are not suppressed.
- There are no backend, database or authentication protocol changes.

Implementation and test completion are tracked in [issue #25](https://github.com/ishara-dhanushan/kochi-guru-pizza/issues/25).
