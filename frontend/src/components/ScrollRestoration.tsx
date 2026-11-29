// src/components/ScrollRestoration.tsx
"use client";

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@contexts/AuthContext";
import {
  captureListNavigation,
  clampScrollY,
  clearPrivateRestoration,
  discardRestoration,
  getPending,
  getServerPending,
  isDeparture,
  isReturn,
  publishPending,
  readRecord,
  subscribe
} from "@lib/scrollRestoration";

const SETTLE_TIMEOUT_MS = 1500;
const LOADING_TIMEOUT_MS = 60000;
const PUBLIC_VISIBILITY_TIMEOUT_MS = 3000;
const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " "
]);

// The public page remains laid out while its intermediate paint is suppressed.
function suppressPublicMenu(suppress: boolean) {
  document.documentElement.toggleAttribute(
    "data-menu-scroll-restoring",
    suppress
  );
}

export default function ScrollRestoration() {
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const ownerId = user?._id ?? null;
  const previousPath = useRef<string | null>(null);
  const pending = useSyncExternalStore(subscribe, getPending, getServerPending);

  useLayoutEffect(() => {
    const from = previousPath.current;
    if (from === pathname) return;
    previousPath.current = pathname;
    suppressPublicMenu(false);

    // A new document visit has no known in-app navigation source.
    if (from === null) {
      discardRestoration();
      return;
    }

    publishPending(null);
    const record = readRecord();
    if (!record) return;

    const suppressMenu = record.listPath === "/menu" && record.scrollY > 0;

    if (window.location.hash) {
      discardRestoration();
    } else if (isReturn(record, from, pathname)) {
      suppressPublicMenu(suppressMenu);
      publishPending(record);
    } else if (isDeparture(record, from, pathname)) {
      // Arm suppression on the detail page so a returning menu cannot flash.
      // The CSS targets only the public menu, not the current detail page.
      suppressPublicMenu(suppressMenu);
    } else {
      discardRestoration();
    }
  }, [pathname]);

  useLayoutEffect(() => {
    if (!loading) clearPrivateRestoration(ownerId);
  }, [loading, ownerId, pathname]);

  useLayoutEffect(() => {
    const handlePopState = () => {
      // popstate fires before the new route has committed. The old list is
      // still registered, including its current filters.
      const from = previousPath.current;
      if (from && !window.location.hash) {
        captureListNavigation(window.location.pathname, from);
      }
    };

    window.addEventListener("popstate", handlePopState, true);
    return () => {
      window.removeEventListener("popstate", handlePopState, true);
      suppressPublicMenu(false);
    };
  }, []);

  useLayoutEffect(() => {
    if (!pending || pending.listPath !== pathname) return;
    if (pending.ownerId && !loading && pending.ownerId !== ownerId) return;

    const record = pending;
    const suppressMenu = record.listPath === "/menu" && record.scrollY > 0;
    if (suppressMenu) suppressPublicMenu(true);

    let stopped = false;
    let frame: number | undefined;
    let settleTimer: number | undefined;
    let loadingTimer: number | undefined;
    let visibilityTimer: number | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let mutationObserver: MutationObserver | undefined;

    const maxScrollY = () => {
      const root = document.scrollingElement ?? document.documentElement;
      return Math.max(0, root.scrollHeight - root.clientHeight);
    };

    const isReady = () =>
      (!record.ownerId || (!loading && record.ownerId === ownerId)) &&
      !document.querySelector('[data-scroll-restoration="loading"]') &&
      !!document.querySelector(
        `[data-scroll-restoration-list="${record.listPath}"][data-scroll-restoration="ready"]`
      );

    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      window.clearTimeout(loadingTimer);
      window.clearTimeout(visibilityTimer);
      if (suppressMenu) suppressPublicMenu(false);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("wheel", cancel);
      window.removeEventListener("touchmove", cancel);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("hashchange", cancel);
    };

    const cancel = () => {
      stop();
      if (getPending() === record) discardRestoration();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        SCROLL_KEYS.has(event.key) &&
        !(
          target instanceof HTMLElement &&
          target.closest("input, textarea, select, button, [contenteditable]")
        )
      ) {
        cancel();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      // Give direct interaction with the document scrollbar priority as well.
      if (event.clientX >= document.documentElement.clientWidth) cancel();
    };

    const restore = () => {
      if (stopped || getPending() !== record) return;
      if (window.location.hash) {
        cancel();
        return;
      }
      window.scrollTo({
        top: clampScrollY(record.scrollY, maxScrollY()),
        behavior: "instant"
      });
      cancel();
    };

    const attempt = () => {
      if (stopped || getPending() !== record) return;
      if (window.location.hash) {
        cancel();
        return;
      }
      if (!isReady()) {
        window.clearTimeout(settleTimer);
        settleTimer = undefined;
        return;
      }

      window.clearTimeout(loadingTimer);
      loadingTimer = undefined;

      if (record.scrollY <= maxScrollY()) {
        restore();
      } else if (settleTimer === undefined) {
        // The updated list may be shorter. Wait for layout changes before
        // falling back to the closest reachable position.
        settleTimer = window.setTimeout(() => {
          settleTimer = undefined;
          if (isReady()) restore();
        }, SETTLE_TIMEOUT_MS);
      }
    };

    const schedule = () => {
      if (stopped || frame !== undefined) return;
      // Allow restored filters and Next.js navigation scrolling to commit.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          frame = undefined;
          attempt();
        });
      });
    };

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(schedule);
      resizeObserver.observe(document.documentElement);
      resizeObserver.observe(document.body);
    }

    if (typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(schedule);
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-scroll-restoration"]
      });
    }

    window.addEventListener("wheel", cancel, { passive: true });
    window.addEventListener("touchmove", cancel, { passive: true });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("hashchange", cancel);
    // Do not retain observers indefinitely if a request never resolves.
    loadingTimer = window.setTimeout(cancel, LOADING_TIMEOUT_MS);
    // Fail open if the public menu never becomes ready. Do not hide dashboard
    // loading indicators or change their existing timeout.
    if (suppressMenu) {
      visibilityTimer = window.setTimeout(cancel, PUBLIC_VISIBILITY_TIMEOUT_MS);
    }
    schedule();

    return stop;
  }, [pathname, pending, ownerId, loading]);

  return null;
}
