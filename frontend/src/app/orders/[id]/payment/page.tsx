// src/app/orders/[id]/payment/page.tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Header from "@components/Header";
import Footer from "@components/Footer";
import OrderPaymentRecoveryContent from "./components/OrderPaymentRecoveryContent";

export const metadata: Metadata = {
  title: "Order Payment — Kochi Guru Pizza",
  description: "Recover and verify your existing online order.",
  robots: { index: false, follow: false }
};

interface Props {
  params: Promise<{ id: string }>;
}

export default async function OrderPaymentPage({ params }: Props) {
  const { id } = await params;
  if (!/^[a-fA-F0-9]{24}$/.test(id)) notFound();
  return (
    <>
      <Header />
      <OrderPaymentRecoveryContent orderId={id.toLowerCase()} />
      <Footer />
    </>
  );
}
