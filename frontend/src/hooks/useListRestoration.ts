// src/hooks/useListRestoration.ts
"use client";

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import {
  getPending,
  getServerPending,
  registerList,
  subscribe,
  type ListFilters,
  type ListPath,
  type RestorationRecord
} from "@lib/scrollRestoration";

interface ListRestorationOptions<T extends ListFilters> {
  path: ListPath;
  defaults: T;
  normalize: (filters: ListFilters) => T;
  ownerId?: string | null;
  ready?: boolean;
}

export function useListRestoration<T extends ListFilters>({
  path,
  defaults,
  normalize,
  ownerId = null,
  ready = true
}: ListRestorationOptions<T>) {
  const pending = useSyncExternalStore(subscribe, getPending, getServerPending);
  const incoming =
    pending?.listPath === path && pending.ownerId === ownerId ? pending : null;

  const [state, setState] = useState<{
    filters: T;
    applied: RestorationRecord | null;
  }>(() => ({
    filters: incoming ? normalize(incoming.filters) : defaults,
    applied: incoming
  }));

  // Apply a return record before committing the filtered list to the DOM.
  // Keep the restored filters when the temporary record is consumed.
  if (incoming && incoming !== state.applied) {
    setState({ filters: normalize(incoming.filters), applied: incoming });
  }

  useLayoutEffect(
    () =>
      registerList({
        path,
        filters: state.filters,
        ownerId,
        ready
      }),
    [path, state.filters, ownerId, ready]
  );

  const setFilter = <K extends keyof T>(key: K, value: T[K]) => {
    setState((previous) => ({
      ...previous,
      filters: { ...previous.filters, [key]: value }
    }));
  };

  return { filters: state.filters, setFilter };
}
