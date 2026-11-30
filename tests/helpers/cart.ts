// helpers/cart.ts
import type { Page } from "@playwright/test";

export async function getStoredQuantity(
  page: Page,
  menuItemId: string
): Promise<number> {
  // Read the real cart storage rather than injecting artificial cart data.
  return page.evaluate((id) => {
    const raw = localStorage.getItem("kochi-guru-pizza-cart-v1");

    if (!raw) {
      return 0;
    }

    const items = JSON.parse(raw) as Array<{
      menuItemId: string;
      selectedSize?: string;
      quantity: number;
    }>;

    // A product with different sizes can have separate cart entries.
    return (
      items.find(
        (item) => item.menuItemId === id && item.selectedSize === "large"
      )?.quantity ?? 0
    );
  }, menuItemId);
}
