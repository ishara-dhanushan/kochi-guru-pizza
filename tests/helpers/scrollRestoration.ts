// helpers/scrollRestoration.ts
import { expect, type Locator, type Page } from "@playwright/test";
import {
  SCROLL_RESTORATION_STORAGE_KEY,
  type RestorationRecord
} from "../../frontend/src/lib/scrollRestoration";

export function readSavedRestoration(page: Page) {
  return page.evaluate((key) => {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as RestorationRecord) : null;
  }, SCROLL_RESTORATION_STORAGE_KEY);
}

export async function scrollToListTarget(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  await target.evaluate((element) => {
    element.scrollIntoView({ block: "center", behavior: "instant" });
  });
  // Let Playwright wait for the target to settle without navigating.
  await target.click({ trial: true });
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(40);
  return page.evaluate(() => window.scrollY);
}

export async function clickListTargetAndReadPosition(
  page: Page,
  target: Locator
): Promise<number> {
  await scrollToListTarget(page, target);

  // Measure the real click before React handles navigation. Playwright can
  // scroll again after the trial click while waiting for animations to settle.
  await target.evaluate((element) => {
    const browserWindow = window as Window & {
      scrollAtNavigationClick?: number;
    };
    delete browserWindow.scrollAtNavigationClick;

    window.addEventListener(
      "click",
      (event) => {
        if (event.target instanceof Node && element.contains(event.target)) {
          browserWindow.scrollAtNavigationClick = window.scrollY;
        }
      },
      { capture: true, once: true }
    );
  });

  await target.click();

  const position = await page.evaluate(() => {
    const browserWindow = window as Window & {
      scrollAtNavigationClick?: number;
    };
    const scrollY = browserWindow.scrollAtNavigationClick;
    delete browserWindow.scrollAtNavigationClick;
    return scrollY;
  });

  expect(typeof position).toBe("number");
  expect(position).toBeGreaterThan(40);
  return position!;
}

export async function expectRestoredPosition(
  page: Page,
  savedY: number,
  shorter = false
) {
  await expect.poll(() => readSavedRestoration(page)).toBeNull();
  const maxScroll = () =>
    page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement;
      return Math.max(0, root.scrollHeight - root.clientHeight);
    });
  if (shorter) {
    await expect.poll(maxScroll).toBeLessThan(savedY);
  } else {
    await expect.poll(maxScroll).toBeGreaterThanOrEqual(savedY - 12);
  }
  // Use real layout, allowing for minor browser pixel rounding.
  await expect
    .poll(() =>
      page.evaluate((position) => {
        const root = document.scrollingElement ?? document.documentElement;
        const max = Math.max(0, root.scrollHeight - root.clientHeight);
        return Math.abs(window.scrollY - Math.min(position, max));
      }, savedY)
    )
    .toBeLessThanOrEqual(12);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-menu-scroll-restoring",
    ""
  );
}
