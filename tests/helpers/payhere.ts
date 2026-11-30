// helpers/payhere.ts
import { expect, type Frame, type Locator, type Page } from "@playwright/test";

const sandboxOrigin = "https://sandbox.payhere.lk";

// Official PayHere sandbox test cards. Never use personal card information.
export const sandboxCards = {
  success: "4916217501611292",
  insufficientFunds: "4024007194349121"
} as const;

export async function beginGatewayPayment(
  page: Page,
  orderId: string,
  total: number
): Promise<void> {
  // This is a safety guard, not a mock: the actual SDK and sandbox traffic are
  // allowed through; a live payment submission is explicitly blocked.
  await page
    .context()
    .route(/^https:\/\/(?:www\.)?payhere\.lk\/(?:pay|merchant)\//i, (route) =>
      route.abort()
    );

  await page.getByLabel("First Name").fill("E2E");
  await page.getByLabel("Last Name").fill("Customer");
  await page.getByLabel("Billing Address").fill("123 Test Street");
  await page.getByLabel("City", { exact: true }).fill("Colombo");
  await page.getByLabel("Country").fill("Sri Lanka");

  const pay = page.getByRole("button", { name: /^Pay Rs\./ });
  await expect(pay).toBeEnabled();

  // Register both listeners before clicking. The JavaScript SDK uses
  // checkoutJ, not the redirect-based Checkout API's checkout endpoint.
  const [response, gatewayResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/v1/orders/${orderId}/payments` &&
        response.request().method() === "POST",
      { timeout: 30_000 }
    ),
    page.waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return (
          url.origin === sandboxOrigin &&
          response.request().method() === "POST" &&
          url.pathname === "/pay/checkoutJ"
        );
      },
      { timeout: 30_000 }
    ),
    pay.click()
  ]);
  expect(response.status()).toBe(201);
  expect(gatewayResponse.status()).toBe(200);
  const gateway = (await gatewayResponse.json()) as { status: number };
  // This confirms checkout initialization only, not payment success.
  expect(gateway.status).toBe(1);
  const result = (await response.json()) as {
    payment: {
      orderId: string;
      amountMinor: number;
      environment: string;
      status: string;
      merchantOrderId: string;
    };
    checkout: {
      sandbox: boolean;
      merchant_id: string;
      order_id: string;
      amount: string;
      notify_url: string;
      currency: string;
    };
  };
  expect(result.payment).toMatchObject({
    orderId,
    amountMinor: Math.round(total * 100),
    environment: "sandbox",
    status: "pending"
  });
  expect(result.checkout).toMatchObject({
    sandbox: true,
    merchant_id: process.env.PAYHERE_MERCHANT_ID_E2E?.trim(),
    order_id: result.payment.merchantOrderId,
    amount: total.toFixed(2),
    currency: "LKR",
    notify_url: process.env.PAYHERE_NOTIFY_URL_E2E?.trim()
  });

  // Wait for the real sandbox chooser before proceeding or abandoning it.
  await findSandboxCardFrame(page);
}

function isSandboxFrame(frame: Frame): boolean {
  try {
    return new URL(frame.url()).origin === sandboxOrigin;
  } catch {
    return false;
  }
}

function cardNumber(frame: Frame): Locator {
  return frame
    .getByLabel(/card (number|no\.?)/i)
    .or(
      frame.locator(
        'input[autocomplete="cc-number"], input[name="card_no"], input[name="cardNumber"], input[name="card_number"], input[placeholder*="Card Number" i]'
      )
    )
    .filter({ visible: true })
    .first();
}

function cardMethod(frame: Frame): Locator {
  // The real sandbox chooser renders VISA as a clickable div containing an
  // image, not as a button or a text label (confirmed in the browser traces).
  return frame.locator("#payment_container_VISA").filter({ visible: true });
}

async function findSandboxCardFrame(page: Page): Promise<Frame> {
  let result: Frame | undefined;
  await expect
    .poll(
      async () => {
        for (const frame of page.frames().filter(isSandboxFrame)) {
          if (
            (await cardNumber(frame).isVisible()) ||
            (await cardMethod(frame).isVisible())
          ) {
            result = frame;
            return true;
          }
        }
        return false;
      },
      {
        timeout: 30_000,
        message:
          "PayHere sandbox card form or payment-method chooser did not appear"
      }
    )
    .toBe(true);
  if (!result || !isSandboxFrame(result))
    throw new Error("Refusing to enter test card data outside PayHere sandbox");
  return result;
}

async function fillExpiryPart(
  field: Locator,
  value: string,
  alternative?: string
): Promise<void> {
  await expect(field).toBeVisible();
  if ((await field.evaluate((element) => element.tagName)) === "SELECT") {
    const values = await field
      .locator("option")
      .evaluateAll((options) =>
        options.map((option) => (option as HTMLOptionElement).value)
      );
    const matching = values.find(
      (option) =>
        option === value ||
        option === alternative ||
        (Number(option) === Number(value) && option !== "")
    );
    if (!matching) throw new Error("Sandbox expiry option is not available");
    await field.selectOption(matching);
  } else {
    await field.fill(value);
  }
}

// Keep provider-specific selectors in one place. The chooser is confirmed in
// the traces; the card-entry markup still needs a successful headed run.
export async function completeSandboxCardPayment(
  page: Page,
  card: keyof typeof sandboxCards
): Promise<void> {
  let frame = await findSandboxCardFrame(page);
  if (!(await cardNumber(frame).isVisible())) {
    await cardMethod(frame).click({ timeout: 15_000 });
    await expect
      .poll(
        async () => {
          for (const candidate of page.frames().filter(isSandboxFrame)) {
            if (await cardNumber(candidate).isVisible()) {
              frame = candidate;
              return true;
            }
          }
          return false;
        },
        {
          timeout: 30_000,
          message:
            "PayHere sandbox card number field did not appear after VISA selection"
        }
      )
      .toBe(true);
  }
  if (!isSandboxFrame(frame))
    throw new Error("Refusing to enter test card data outside PayHere sandbox");

  // Visible inputs can appear before PayHere's validation scripts initialize.
  // Observe the provider's validator instance; never invoke or bypass it.
  await frame.waitForLoadState("domcontentloaded", {
    timeout: 15_000
  });

  await frame.waitForFunction(
    (origin) => {
      if (window.location.origin !== origin) return false;

      const form = document.querySelector("#paymentForm");
      const jquery = (
        window as Window & {
          jQuery?: (element: Element) => { data(key: string): unknown };
        }
      ).jQuery;

      return Boolean(
        form &&
        typeof jquery === "function" &&
        jquery(form).data("bootstrapValidator")
      );
    },
    sandboxOrigin,
    { timeout: 15_000 }
  );

  if (!isSandboxFrame(frame))
    throw new Error("Refusing to enter test card data outside PayHere sandbox");

  const holder = frame
    .getByLabel(/name on card|cardholder|card holder/i)
    .or(
      frame.locator(
        'input[autocomplete="cc-name"], input[name*="holder" i], input[placeholder*="Name on" i]'
      )
    )
    .filter({ visible: true })
    .first();
  const number = cardNumber(frame);
  await expect(number).toBeVisible();
  await number.fill(sandboxCards[card], { timeout: 15_000 });
  await expect(holder, "PayHere sandbox cardholder field").toBeVisible();
  await holder.fill("E2E CUSTOMER", { timeout: 15_000 });

  const expiryYear = String(new Date().getFullYear() + 2);
  const combinedExpiry = frame
    .locator(
      'input[autocomplete="cc-exp"], input[placeholder*="MM/YY" i], input[name="expiry"], input[name="card_expiry"]'
    )
    .filter({ visible: true })
    .first();
  if (await combinedExpiry.isVisible()) {
    await combinedExpiry.fill(`12/${expiryYear.slice(-2)}`);
  } else {
    const month = frame
      .getByLabel(/expiry month|expiration month|^month$/i)
      .or(
        frame.locator(
          '[autocomplete="cc-exp-month"], select[name*="month" i], input[placeholder="MM"]'
        )
      )
      .filter({ visible: true })
      .first();
    const year = frame
      .getByLabel(/expiry year|expiration year|^year$/i)
      .or(
        frame.locator(
          '[autocomplete="cc-exp-year"], select[name*="year" i], input[placeholder="YY"]'
        )
      )
      .filter({ visible: true })
      .first();
    await fillExpiryPart(month, "12");
    await fillExpiryPart(year, expiryYear.slice(-2), expiryYear);
  }
  const cvv = frame
    .getByLabel(/cvv|cvc|security code/i)
    .or(
      frame.locator(
        'input[autocomplete="cc-csc"], input[name*="cvv" i], input[name*="cvc" i], input[placeholder*="CVV" i]'
      )
    )
    .filter({ visible: true })
    .first();
  await expect(cvv, "PayHere sandbox security-code field").toBeVisible();
  await cvv.fill("123", { timeout: 15_000 });
  if (!isSandboxFrame(frame))
    throw new Error("Refusing to submit outside PayHere sandbox");

  const submit = frame
    .getByRole("button", { name: /^(pay|submit|confirm payment)/i })
    .or(frame.locator('input[type="submit"]'))
    .filter({ visible: true })
    .first();

  await expect(submit, "PayHere sandbox form must pass validation").toBeEnabled(
    {
      timeout: 15_000
    }
  );

  await submit.click({ timeout: 15_000 });
}
