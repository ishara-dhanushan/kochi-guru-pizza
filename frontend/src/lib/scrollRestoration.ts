// src/lib/scrollRestoration.ts
export const SCROLL_RESTORATION_STORAGE_KEY =
  "navigation:scroll-restoration:v1";

export const LIST_ROUTES = [
  { path: "/menu", private: false },
  { path: "/dashboard/menu", private: true }
] as const;

export type ListPath = (typeof LIST_ROUTES)[number]["path"];
export type ListFilters = Record<string, string>;

export interface RestorationRecord {
  version: 1;
  listPath: ListPath;
  childPath: string;
  scrollY: number;
  filters: ListFilters;
  ownerId: string | null;
}

interface ListRegistration {
  path: ListPath;
  filters: ListFilters;
  ownerId: string | null;
  ready: boolean;
}

export function isListChild(listPath: string, childPath: string): boolean {
  return (
    LIST_ROUTES.some(({ path }) => path === listPath) &&
    childPath.startsWith(`${listPath}/`) &&
    /^[^/?#]+$/.test(childPath.slice(listPath.length + 1))
  );
}

export function isReturn(
  record: RestorationRecord,
  from: string,
  to: string
): boolean {
  return from === record.childPath && to === record.listPath;
}

export function isDeparture(
  record: RestorationRecord,
  from: string,
  to: string
): boolean {
  return from === record.listPath && to === record.childPath;
}

export function normalizeChoice<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  return allowed.find((choice) => choice === value) ?? fallback;
}

export function clampScrollY(scrollY: number, maxScrollY: number): number {
  return Math.max(0, Math.min(scrollY, maxScrollY));
}

export function isRestorationRecord(
  value: unknown
): value is RestorationRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Partial<RestorationRecord>;
  const route = LIST_ROUTES.find(({ path }) => path === record.listPath);

  return (
    record.version === 1 &&
    route !== undefined &&
    typeof record.childPath === "string" &&
    isListChild(route.path, record.childPath) &&
    typeof record.scrollY === "number" &&
    Number.isFinite(record.scrollY) &&
    record.scrollY >= 0 &&
    (route.private
      ? typeof record.ownerId === "string" && record.ownerId.length > 0
      : record.ownerId === null) &&
    typeof record.filters === "object" &&
    record.filters !== null &&
    !Array.isArray(record.filters) &&
    Object.values(record.filters).every((filter) => typeof filter === "string")
  );
}

export function clearRecord(): void {
  try {
    window.sessionStorage.removeItem(SCROLL_RESTORATION_STORAGE_KEY);
  } catch {
    // Storage can be disabled or unavailable; normal navigation must still work.
  }
}

export function readRecord(): RestorationRecord | null {
  try {
    const raw = window.sessionStorage.getItem(SCROLL_RESTORATION_STORAGE_KEY);
    if (raw === null) return null;

    const parsed: unknown = JSON.parse(raw);
    if (isRestorationRecord(parsed)) return parsed;
  } catch {
    // Invalid JSON and inaccessible storage are handled the same way.
  }

  clearRecord();
  return null;
}

export function writeRecord(record: RestorationRecord): boolean {
  if (!isRestorationRecord(record)) return false;

  try {
    window.sessionStorage.setItem(
      SCROLL_RESTORATION_STORAGE_KEY,
      JSON.stringify(record)
    );
    return true;
  } catch {
    clearRecord();
    return false;
  }
}

// Only one list-to-child flow can be active in the current tab.
let activeList: ListRegistration | null = null;
let pending: RestorationRecord | null = null;
const listeners = new Set<() => void>();

export function registerList(registration: ListRegistration): () => void {
  activeList = registration;
  return () => {
    if (activeList === registration) activeList = null;
  };
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPending(): RestorationRecord | null {
  return pending;
}

export function getServerPending(): null {
  return null;
}

export function publishPending(record: RestorationRecord | null): void {
  if (pending === record) return;
  pending = record;
  listeners.forEach((listener) => listener());
}

export function discardRestoration(): void {
  clearRecord();
  publishPending(null);
}

export function clearPrivateRestoration(ownerId: string | null): void {
  const record = readRecord();
  if (record?.ownerId && record.ownerId !== ownerId) clearRecord();
  if (pending?.ownerId && pending.ownerId !== ownerId) publishPending(null);
}

export function captureListNavigation(
  childPath: string,
  sourcePath = window.location.pathname
): void {
  const list = activeList;
  if (!list || list.path !== sourcePath || !isListChild(list.path, childPath)) {
    return;
  }

  // Never save a temporary loading screen over an existing position.
  if (!list.ready) {
    discardRestoration();
    return;
  }

  if (pending) discardRestoration();

  writeRecord({
    version: 1,
    listPath: list.path,
    childPath,
    scrollY: Math.max(0, window.scrollY),
    filters: { ...list.filters },
    ownerId: list.ownerId
  });
}
