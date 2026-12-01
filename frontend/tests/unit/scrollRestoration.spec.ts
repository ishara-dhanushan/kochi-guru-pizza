// tests/unit/scrollRestoration.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCROLL_RESTORATION_STORAGE_KEY,
  captureListNavigation,
  clampScrollY,
  clearPrivateRestoration,
  discardRestoration,
  getPending,
  getServerPending,
  isDeparture,
  isListChild,
  isRestorationRecord,
  isReturn,
  normalizeChoice,
  publishPending,
  readRecord,
  registerList,
  subscribe,
  writeRecord,
  type RestorationRecord
} from "@lib/scrollRestoration";

const publicRecord: RestorationRecord = {
  version: 1,
  listPath: "/menu",
  childPath: "/menu/item-1",
  scrollY: 850,
  filters: { category: "pizza", search: "cheese" },
  ownerId: null
};

const privateRecord: RestorationRecord = {
  ...publicRecord,
  listPath: "/dashboard/menu",
  childPath: "/dashboard/menu/new",
  filters: { category: "pizza", search: "cheese", availability: "available" },
  ownerId: "admin-1"
};

let unregister: (() => void) | undefined;

beforeEach(() => {
  window.history.replaceState(null, "", "/menu");
  vi.stubGlobal("scrollY", 850);
});

afterEach(() => {
  unregister?.();
  unregister = undefined;
  discardRestoration();
  vi.unstubAllGlobals();
});

describe("Registered navigation routes and record validation", () => {
  it("should recognize only registered direct child routes", () => {
    expect(isListChild("/menu", "/menu/item-1")).toBe(true);
    expect(isListChild("/dashboard/menu", "/dashboard/menu/new")).toBe(true);
    expect(isListChild("/dashboard/menu", "/dashboard/menu/item-1")).toBe(true);
    for (const [from, to] of [
      ["/", "/menu/item-1"],
      ["/menu", "/about"],
      ["/menu", "/menu"],
      ["/menu", "/menus/item-1"],
      ["/menu", "/menu/item-1/edit"],
      ["/menu", "/menu/item-1#details"],
      ["/menu", "/menu/item-1?foo=bar"],
      ["/dashboard/menu", "/dashboard/orders"]
    ]) {
      expect(isListChild(from, to)).toBe(false);
    }
  });

  it("should require the exact associated child for a return", () => {
    expect(isReturn(publicRecord, "/menu/item-1", "/menu")).toBe(true);
    expect(isReturn(publicRecord, "/menu/item-2", "/menu")).toBe(false);
    expect(isReturn(publicRecord, "/about", "/menu")).toBe(false);
    expect(isDeparture(publicRecord, "/menu", "/menu/item-1")).toBe(true);
    expect(isDeparture(publicRecord, "/menu", "/menu/item-2")).toBe(false);
  });

  it("should validate public and account-scoped dashboard records", () => {
    expect(isRestorationRecord(publicRecord)).toBe(true);
    expect(isRestorationRecord(privateRecord)).toBe(true);
    for (const invalid of [
      null,
      [],
      "invalid",
      {},
      { ...publicRecord, version: 2 },
      { ...publicRecord, childPath: "/about" },
      { ...publicRecord, scrollY: -1 },
      { ...publicRecord, scrollY: Infinity },
      { ...publicRecord, scrollY: NaN },
      { ...publicRecord, filters: [] },
      { ...publicRecord, filters: null },
      { ...publicRecord, filters: { category: 1 } },
      { ...publicRecord, ownerId: "admin-1" },
      { ...privateRecord, ownerId: null },
      { ...privateRecord, ownerId: "" }
    ]) {
      expect(isRestorationRecord(invalid)).toBe(false);
    }
  });
});

describe("Session storage lifecycle and failure handling", () => {
  it("should write, read and consume a valid record", () => {
    expect(writeRecord(publicRecord)).toBe(true);
    expect(readRecord()).toEqual(publicRecord);
    publishPending(readRecord());
    expect(getPending()).toEqual(publicRecord);
    discardRestoration();
    expect(getPending()).toBe(null);
    expect(readRecord()).toBe(null);
  });

  it("should discard malformed JSON and invalid stored records", () => {
    for (const invalid of ["{broken", "null", JSON.stringify({ version: 2 })]) {
      window.sessionStorage.setItem(SCROLL_RESTORATION_STORAGE_KEY, invalid);
      expect(readRecord()).toBe(null);
      expect(
        window.sessionStorage.getItem(SCROLL_RESTORATION_STORAGE_KEY)
      ).toBeNull();
    }
  });

  it("should not write an invalid record", () => {
    expect(writeRecord({ ...privateRecord, ownerId: null })).toBe(false);
    expect(
      window.sessionStorage.getItem(SCROLL_RESTORATION_STORAGE_KEY)
    ).toBeNull();
  });

  it("should not crash if sessionStorage access is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    try {
      expect(readRecord()).toBe(null);
      expect(writeRecord(publicRecord)).toBe(false);
      expect(discardRestoration).not.toThrow();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("List navigation capture", () => {
  it("should capture position and filters only from the registered list", () => {
    unregister = registerList({
      path: "/menu",
      filters: publicRecord.filters,
      ownerId: null,
      ready: true
    });
    captureListNavigation("/menu/item-1");
    expect(readRecord()).toEqual(publicRecord);
  });

  it("should not create a record from home or an unrelated route", () => {
    unregister = registerList({
      path: "/menu",
      filters: publicRecord.filters,
      ownerId: null,
      ready: true
    });
    captureListNavigation("/menu/item-1", "/");
    captureListNavigation("/about");
    expect(readRecord()).toBe(null);
  });

  it("should not capture from an unmounted list", () => {
    unregister = registerList({
      path: "/menu",
      filters: publicRecord.filters,
      ownerId: null,
      ready: true
    });
    unregister();
    captureListNavigation("/menu/item-1");
    expect(readRecord()).toBe(null);
  });

  it("should discard a record rather than capture a new departure from a loading list", () => {
    writeRecord(privateRecord);
    unregister = registerList({
      path: "/dashboard/menu",
      filters: privateRecord.filters,
      ownerId: "admin-1",
      ready: false
    });
    vi.stubGlobal("scrollY", 0);
    captureListNavigation("/dashboard/menu/new", "/dashboard/menu");
    expect(readRecord()).toBe(null);
  });

  it("should capture a new intentional departure from a ready returning list", () => {
    publishPending(publicRecord);
    unregister = registerList({
      path: "/menu",
      filters: publicRecord.filters,
      ownerId: null,
      ready: true
    });
    vi.stubGlobal("scrollY", 400);
    captureListNavigation("/menu/item-2");
    expect(getPending()).toBe(null);
    expect(readRecord()).toEqual({
      ...publicRecord,
      childPath: "/menu/item-2",
      scrollY: 400
    });
  });
});

describe("Private account isolation", () => {
  it("should retain private records for the same account only", () => {
    writeRecord(privateRecord);
    publishPending(privateRecord);
    clearPrivateRestoration("admin-1");
    expect(readRecord()).toEqual(privateRecord);
    expect(getPending()).toEqual(privateRecord);
    clearPrivateRestoration("admin-2");
    expect(readRecord()).toBe(null);
    expect(getPending()).toBe(null);
  });

  it("should clear private records on logout but leave public ones alone", () => {
    writeRecord(privateRecord);
    publishPending(privateRecord);
    clearPrivateRestoration(null);
    expect(readRecord()).toBe(null);
    expect(getPending()).toBe(null);
    writeRecord(publicRecord);
    publishPending(publicRecord);
    clearPrivateRestoration(null);
    expect(readRecord()).toEqual(publicRecord);
    expect(getPending()).toEqual(publicRecord);
  });
});

describe("Pending state, filter validation and scroll fallback", () => {
  it("should notify subscribers only when the pending record changes", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => calls++);
    publishPending(publicRecord);
    publishPending(publicRecord);
    publishPending(null);
    expect(calls).toBe(2);
    unsubscribe();
    publishPending(publicRecord);
    expect(calls).toBe(2);
  });

  it("should clamp positions to a shorter page or a non-scrollable page", () => {
    expect(clampScrollY(850, 1200)).toBe(850);
    expect(clampScrollY(850, 400)).toBe(400);
    expect(clampScrollY(850, 0)).toBe(0);
    expect(clampScrollY(-50, 100)).toBe(0);
  });

  it("should normalize invalid category and availability values", () => {
    expect(normalizeChoice("pizza", ["all", "pizza"], "all")).toBe("pizza");
    expect(normalizeChoice("pasta", ["all", "pizza"], "all")).toBe("all");
    expect(normalizeChoice(undefined, ["all", "pizza"], "all")).toBe("all");
    expect(
      normalizeChoice("unavailable", ["all", "available", "unavailable"], "all")
    ).toBe("unavailable");
    expect(
      normalizeChoice("deleted", ["all", "available", "unavailable"], "all")
    ).toBe("all");
  });

  it("should not expose client restoration state during server rendering", () => {
    publishPending(publicRecord);
    expect(getServerPending()).toBe(null);
  });
});

// A stale cleanup must not unregister the most recently mounted list.
describe("List registration lifecycle", () => {
  it("should keep the newer registration when an older list unmounts", () => {
    const unregisterOld = registerList({
      path: "/menu",
      filters: { category: "all", search: "old" },
      ownerId: null,
      ready: true
    });
    unregister = registerList({
      path: "/menu",
      filters: publicRecord.filters,
      ownerId: null,
      ready: true
    });
    unregisterOld();
    captureListNavigation(publicRecord.childPath);
    expect(readRecord()).toEqual(publicRecord);
  });

  it("should save a snapshot of filters and a nonnegative scroll position", () => {
    const filters = { ...publicRecord.filters };
    unregister = registerList({
      path: "/menu",
      filters,
      ownerId: null,
      ready: true
    });
    vi.stubGlobal("scrollY", -20);
    captureListNavigation(publicRecord.childPath);
    filters.search = "changed";
    expect(readRecord()).toEqual({ ...publicRecord, scrollY: 0 });
  });
});
