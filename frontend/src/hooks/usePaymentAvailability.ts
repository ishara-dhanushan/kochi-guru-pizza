// src/hooks/usePaymentAvailability.ts
"use client";

import { useEffect, useState } from "react";
import { paymentService } from "@services/paymentService";

export function usePaymentAvailability(active: boolean): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!active) return;
    let current = true;
    void paymentService.getAvailability().then(
      ({ enabled }) => {
        if (current) setAvailable(enabled === true);
      },
      () => {
        if (current) setAvailable(false);
      }
    );
    return () => {
      current = false;
    };
  }, [active]);

  return active && available;
}
