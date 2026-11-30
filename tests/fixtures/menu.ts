// fixtures/menu.ts
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { test as accountTest, expect } from "./accounts";
import { localAPI } from "../config/endpoints";
import { getAccountToken } from "../helpers/auth";
import { withE2eDatabase } from "../helpers/database";

export interface TestMenuItem {
  id: string;
  name: string;
  largePrice: number;
}

interface TestFixtures {
  menuItem: TestMenuItem;
}

export const test = accountTest.extend<TestFixtures>({
  menuItem: async ({ admin, request }, use) => {
    // Give each test its own product and use the real authenticated menu API.
    const name = `E2E Margherita ${randomUUID()}`;
    const token = await getAccountToken(request, admin);
    let menuId: ObjectId | undefined;

    try {
      const response = await request.post(`${localAPI}/menu`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          name,
          description: "Pizza used for automated testing.",
          category: "pizza",
          variants: [
            { size: "small", price: 1000 },
            { size: "medium", price: 1450 },
            { size: "large", price: 1900 }
          ],
          isAvailable: true,
          images: [],
          sortOrder: 0
        }
      });
      expect(response.status()).toBe(201);
      const result = (await response.json()) as { _id: string };
      expect(ObjectId.isValid(result._id)).toBe(true);
      menuId = new ObjectId(result._id);
      const stored = await withE2eDatabase(async (database) =>
        database.collection("menuitems").findOne({ _id: menuId, name })
      );
      expect(stored).not.toBeNull();
      await use({ id: result._id, name, largePrice: 1900 });
    } finally {
      // Clean up the exact created item, even if the creation response failed.
      // Image tests own their R2 cleanup separately, before this fixture ends.
      await withE2eDatabase(async (database) => {
        await database
          .collection("menuitems")
          .deleteOne(menuId ? { _id: menuId } : { name });
      });
    }
  }
});

export { expect };
