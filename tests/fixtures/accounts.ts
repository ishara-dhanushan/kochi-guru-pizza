// fixtures/accounts.ts
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { test as base, expect, type APIRequestContext } from "@playwright/test";
import { localAPI } from "../config/endpoints";
import { withE2eDatabase } from "../helpers/database";

type Role = "customer" | "staff" | "admin";

export interface AccountIdentity {
  name: string;
  email: string;
  password: string;
}

export interface TestAccount extends AccountIdentity {
  id: string;
  role: Role;
}

interface AccountFixtures {
  customer: TestAccount;
  staff: TestAccount;
  admin: TestAccount;
}

export function newAccountIdentity(role: Role = "customer"): AccountIdentity {
  const suffix = randomUUID();
  return {
    name: `E2E ${role} ${suffix.slice(0, 8)}`,
    email: `kochi-e2e-${suffix}@example.com`,
    password: `KochiE2e#${randomUUID()}`
  };
}

export async function deleteTestAccount(email: string): Promise<void> {
  // Also handles a registration that committed before its HTTP response failed.
  // No shared merchant cooldown or other test's documents are ever removed.
  if (!/^kochi-e2e-[a-f0-9-]{36}@example\.com$/.test(email)) {
    throw new Error("Refusing to delete a non-fixture account");
  }
  await withE2eDatabase(async (database) => {
    const user = await database.collection("users").findOne({ email });
    if (!user) return;
    const ownerId = user._id;
    const orders = await database
      .collection("orders")
      .find({ userId: ownerId })
      .project({ _id: 1 })
      .toArray();
    const orderIds = orders.map((order) => order._id);
    await database
      .collection("paymentchecks")
      .deleteMany({ orderId: { $in: orderIds } });
    await database
      .collection("payments")
      .deleteMany({ orderId: { $in: orderIds } });
    await database.collection("orders").deleteMany({ userId: ownerId });
    await database.collection("users").deleteOne({ _id: ownerId, email });
  });
}

export async function withTestAccount(
  request: APIRequestContext,
  role: Role,
  use: (account: TestAccount) => Promise<void>
): Promise<void> {
  const identity = newAccountIdentity(role);
  try {
    // Register through the real API, which hashes passwords and persists users.
    const registration = await request.post(`${localAPI}/auth/register`, {
      data: identity
    });
    expect(registration.status()).toBe(201);
    const { user } = (await registration.json()) as { user: { _id: string } };
    expect(ObjectId.isValid(user._id)).toBe(true);
    const id = new ObjectId(user._id);

    await withE2eDatabase(async (database) => {
      const users = database.collection("users");
      const saved = await users.findOne({ _id: id, email: identity.email });
      expect(saved).not.toBeNull();
      expect(saved?.role).toBe("customer");
      expect(saved?.authProvider).toBe("local");
      expect(typeof saved?.password).toBe("string");
      expect(saved?.password).not.toBe(identity.password);

      // Public registration cannot create privileged users. Role assignment is
      // a test precondition restricted to the actual dedicated E2E database.
      if (role !== "customer") {
        const result = await users.updateOne(
          { _id: id, email: identity.email },
          { $set: { role } }
        );
        expect(result.modifiedCount).toBe(1);
      }
    });

    await use({ ...identity, id: user._id, role });
  } finally {
    await deleteTestAccount(identity.email);
  }
}

export const test = base.extend<AccountFixtures>({
  customer: async ({ request }, use) =>
    withTestAccount(request, "customer", use),
  staff: async ({ request }, use) => withTestAccount(request, "staff", use),
  admin: async ({ request }, use) => withTestAccount(request, "admin", use)
});

export { expect };
