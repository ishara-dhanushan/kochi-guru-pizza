// tests/integration/ScrollRestoration.spec.tsx
import type { ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "@contexts/AppProviders";
import { useListRestoration } from "@/hooks/useListRestoration";
import {
  captureListNavigation,
  discardRestoration,
  getPending,
  normalizeChoice,
  publishPending,
  readRecord,
  writeRecord,
  type ListPath,
  type RestorationRecord
} from "@lib/scrollRestoration";

const navigation = vi.hoisted(() => ({ pathname: "/menu" }));
const auth = vi.hoisted(() => ({
  user: null as { _id: string } | null,
  loading: false
}));

// Keep the actual AppProviders wiring, coordinator, hook and storage utility.
// Only unrelated providers and the Next.js/authentication boundaries are mocked.
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname
}));
vi.mock("@contexts/AuthContext", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => auth
}));
vi.mock("@contexts/ThemeContext", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children
}));
vi.mock("@contexts/CartContext", () => ({
  CartProvider: ({ children }: { children: ReactNode }) => children
}));
vi.mock("@components/FloatingThemeToggle", () => ({ default: () => null }));
vi.mock("react-hot-toast", () => ({ Toaster: () => null }));

const publicRecord: RestorationRecord = {
  version: 1,
  listPath: "/menu",
  childPath: "/menu/item-1",
  scrollY: 850,
  filters: { category: "pizza", search: "cheese", availability: "all" },
  ownerId: null
};

const privateRecord: RestorationRecord = {
  ...publicRecord,
  listPath: "/dashboard/menu",
  childPath: "/dashboard/menu/item-1",
  filters: { category: "pizza", search: "cheese", availability: "available" },
  ownerId: "staff-1"
};

function useMenuFilters(path: ListPath, ready = true) {
  return useListRestoration({
    path,
    ready,
    ownerId: path === "/dashboard/menu" ? (auth.user?._id ?? null) : null,
    defaults: { category: "all", search: "", availability: "all" },
    normalize: (saved) => ({
      category: normalizeChoice(saved.category, ["all", "pizza"], "all"),
      search: saved.search ?? "",
      availability: normalizeChoice(
        saved.availability,
        ["all", "available", "unavailable"],
        "all"
      )
    })
  });
}

function ListPage({ path, ready }: { path: ListPath; ready: boolean }) {
  const { filters } = useMenuFilters(path, ready);
  return (
    <div
      data-scroll-restoration-list={path}
      data-scroll-restoration={ready ? "ready" : "loading"}
    >
      <input aria-label="Search" value={filters.search} readOnly />
      <output aria-label="Filters">
        {filters.category}:{filters.search}:{filters.availability}
      </output>
    </div>
  );
}

function App({ ready = true }: { ready?: boolean }) {
  const path = navigation.pathname;
  return (
    <AppProviders>
      {path === "/menu" || path === "/dashboard/menu" ? (
        <ListPage key={path} path={path} ready={ready} />
      ) : null}
    </AppProviders>
  );
}

function navigate(path: string) {
  navigation.pathname = path.split("#")[0];
  window.history.replaceState(null, "", path);
}

// jsdom has no real layout. Trigger the observer boundary deterministically and
// assert actual coordinator effects; browser tests cover real document geometry.
function observerHarness() {
  const observers: Array<{
    notify: () => void;
    observe: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  class Observer {
    observe = vi.fn();
    disconnect = vi.fn();
    constructor(notify: () => void) {
      observers.push({
        notify,
        observe: this.observe,
        disconnect: this.disconnect
      });
    }
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("MutationObserver", Observer);
  return observers;
}

let observers: ReturnType<typeof observerHarness>;

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

function notifyLayout() {
  act(() => observers.forEach(({ notify }) => notify()));
  advance(40);
}

function startReturn(record = publicRecord, ready = false) {
  navigate(record.listPath);
  const view = render(<App />);
  // Save after mounting the coordinator, which clears stale document records.
  writeRecord(record);
  navigate(record.childPath);
  view.rerender(<App />);
  navigate(record.listPath);
  view.rerender(<App ready={ready} />);
  return view;
}

beforeEach(() => {
  discardRestoration();
  navigate("/menu");
  auth.user = null;
  auth.loading = false;
});

afterEach(() => {
  cleanup();
  discardRestoration();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-menu-scroll-restoring");
});

describe("List filter restoration", () => {
  it("should initialize default filters for an ordinary visit", () => {
    const { result } = renderHook(() => useMenuFilters("/menu"));
    expect(result.current.filters).toEqual({
      category: "all",
      search: "",
      availability: "all"
    });
  });

  it("should normalize invalid filters and retain restored values after consumption", () => {
    const { result } = renderHook(() => useMenuFilters("/menu"));
    act(() =>
      publishPending({
        ...publicRecord,
        filters: {
          category: "deleted",
          search: "cheese",
          availability: "bad"
        }
      })
    );
    expect(result.current.filters).toEqual({
      category: "all",
      search: "cheese",
      availability: "all"
    });
    act(() => discardRestoration());
    expect(result.current.filters.search).toBe("cheese");
    act(() => result.current.setFilter("search", "new search"));
    captureListNavigation(publicRecord.childPath);
    expect(readRecord()?.filters).toEqual({
      category: "all",
      search: "new search",
      availability: "all"
    });
  });

  it("should apply a matching private record but ignore other accounts", () => {
    auth.user = { _id: "staff-2" };
    publishPending(privateRecord);
    const { result, rerender } = renderHook(() =>
      useMenuFilters("/dashboard/menu")
    );
    expect(result.current.filters.search).toBe("");
    auth.user = { _id: "staff-1" };
    rerender();
    expect(result.current.filters).toEqual(privateRecord.filters);
  });

  it("should ignore a pending record for a different list", () => {
    publishPending(privateRecord);
    const { result } = renderHook(() => useMenuFilters("/menu"));
    expect(result.current.filters.search).toBe("");
  });
});

describe("Scroll restoration navigation and readiness", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    observers = observerHarness();
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
      window.setTimeout(() => callback(0), 16)
    );
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) =>
      window.clearTimeout(id)
    );
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(2000);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
  });

  it("should wait for initial loading and restore after filters are rendered", () => {
    const view = startReturn();
    advance(100);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(readRecord()).toEqual(publicRecord);
    expect(view.getByLabelText("Search")).toHaveValue("cheese");
    expect(document.documentElement).toHaveAttribute(
      "data-menu-scroll-restoring"
    );

    view.rerender(<App ready />);
    notifyLayout();
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollTo).toHaveBeenCalledWith({
      top: 850,
      behavior: "instant"
    });
    expect(readRecord()).toBeNull();
    expect(getPending()).toBeNull();
    expect(view.getByLabelText("Search")).toHaveValue("cheese");
    expect(document.documentElement).not.toHaveAttribute(
      "data-menu-scroll-restoring"
    );
    expect(observers.length).toBeGreaterThanOrEqual(2);
    for (const observer of observers) {
      expect(observer.disconnect).toHaveBeenCalled();
    }
    // A later background refresh must not restore a consumed record.
    view.rerender(<App />);
    notifyLayout();
    advance(2000);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });

  it("should preserve a saved position during loading and reject a new loading capture", () => {
    startReturn();
    advance(100);
    expect(readRecord()).toEqual(publicRecord);
    act(() => captureListNavigation(publicRecord.childPath));
    expect(readRecord()).toBeNull();
    expect(getPending()).toBeNull();
    advance(100);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("should clamp an unreachable position after the layout settling period", () => {
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1200);
    startReturn(publicRecord, true);
    advance(40);
    expect(window.scrollTo).not.toHaveBeenCalled();
    advance(1500);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollTo).toHaveBeenCalledWith({
      top: 400,
      behavior: "instant"
    });
    expect(readRecord()).toBeNull();
  });

  it("should restore early if layout grows before the fallback", () => {
    const height = vi
      .spyOn(Element.prototype, "scrollHeight", "get")
      .mockReturnValue(1200);
    startReturn(publicRecord, true);
    advance(40);
    height.mockReturnValue(2000);
    notifyLayout();
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollTo).toHaveBeenCalledWith({
      top: 850,
      behavior: "instant"
    });
    advance(1500);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });

  it.each(["wheel", "touchmove", "hashchange"])(
    "should cancel pending restoration on %s",
    (eventName) => {
      const view = startReturn();
      act(() => window.dispatchEvent(new Event(eventName)));
      expect(readRecord()).toBeNull();
      expect(getPending()).toBeNull();
      view.rerender(<App ready />);
      notifyLayout();
      advance(2000);
      expect(window.scrollTo).not.toHaveBeenCalled();
      expect(document.documentElement).not.toHaveAttribute(
        "data-menu-scroll-restoring"
      );
    }
  );

  it("should ignore typing keys on controls but cancel document scroll keys", () => {
    const view = startReturn();
    act(() =>
      view
        .getByLabelText("Search")
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "End", bubbles: true })
        )
    );
    expect(readRecord()).toEqual(publicRecord);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })));
    expect(readRecord()).toEqual(publicRecord);
    act(() =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }))
    );
    expect(readRecord()).toBeNull();
  });

  it("should cancel direct document scrollbar interaction", () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
    startReturn();
    act(() =>
      window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 100 }))
    );
    expect(readRecord()).toEqual(publicRecord);
    act(() =>
      window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 1000 }))
    );
    expect(readRecord()).toBeNull();
  });

  it("should discard pending restoration and release resources on unrelated navigation", () => {
    const removeListener = vi.spyOn(window, "removeEventListener");
    const view = startReturn();
    navigate("/about");
    view.rerender(<App />);
    expect(readRecord()).toBeNull();
    expect(getPending()).toBeNull();
    expect(removeListener).toHaveBeenCalledWith("wheel", expect.any(Function));
    expect(removeListener).toHaveBeenCalledWith(
      "keydown",
      expect.any(Function)
    );
    for (const observer of observers) {
      expect(observer.disconnect).toHaveBeenCalled();
    }
    notifyLayout();
    advance(60000);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(document.documentElement).not.toHaveAttribute(
      "data-menu-scroll-restoring"
    );
  });

  it("should clear an old record when starting a new document on a detail page", () => {
    writeRecord(publicRecord);
    navigate(publicRecord.childPath);
    const view = render(<App />);
    expect(readRecord()).toBeNull();
    navigate(publicRecord.listPath);
    view.rerender(<App />);
    advance(100);
    expect(view.getByLabelText("Search")).toHaveValue("");
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("should leave anchor navigation alone", () => {
    const view = render(<App />);
    writeRecord(publicRecord);
    navigate(publicRecord.childPath);
    view.rerender(<App />);
    navigate("/menu#details");
    view.rerender(<App />);
    advance(100);
    expect(readRecord()).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("should capture native forward navigation from the registered list", () => {
    const view = render(<App />);
    vi.stubGlobal("scrollY", 850);
    window.history.replaceState(null, "", publicRecord.childPath);
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    expect(readRecord()?.childPath).toBe(publicRecord.childPath);
    navigate(publicRecord.childPath);
    view.rerender(<App />);
    expect(document.documentElement).toHaveAttribute(
      "data-menu-scroll-restoring"
    );
  });

  it("should release suppression if a public return never becomes ready", () => {
    startReturn();
    advance(2999);
    expect(readRecord()).toEqual(publicRecord);
    advance(1);
    expect(readRecord()).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(document.documentElement).not.toHaveAttribute(
      "data-menu-scroll-restoring"
    );
  });

  it("should wait for authentication and then restore a matching dashboard account", () => {
    auth.user = { _id: "staff-1" };
    auth.loading = true;
    const view = startReturn(privateRecord, true);
    advance(100);
    expect(readRecord()).toEqual(privateRecord);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(document.documentElement).not.toHaveAttribute(
      "data-menu-scroll-restoring"
    );
    auth.loading = false;
    view.rerender(<App />);
    advance(40);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollTo).toHaveBeenCalledWith({
      top: 850,
      behavior: "instant"
    });
  });

  it("should discard a pending private record when another account authenticates", () => {
    auth.user = { _id: "staff-1" };
    const view = startReturn(privateRecord);
    auth.user = { _id: "staff-2" };
    view.rerender(<App />);
    advance(100);
    expect(readRecord()).toBeNull();
    expect(getPending()).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("should cancel a dashboard return after the initial loading safety timeout", () => {
    auth.user = { _id: "staff-1" };
    startReturn(privateRecord);
    advance(59999);
    expect(readRecord()).toEqual(privateRecord);
    advance(1);
    expect(readRecord()).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("should clear observers and pending callbacks when the provider unmounts", () => {
    const view = startReturn();
    view.unmount();
    for (const observer of observers) {
      expect(observer.disconnect).toHaveBeenCalled();
    }
    notifyLayout();
    advance(60000);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(document.documentElement).not.toHaveAttribute(
      "data-menu-scroll-restoring"
    );
  });
});
