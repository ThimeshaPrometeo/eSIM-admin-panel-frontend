import type { Metadata } from "next";
import { Suspense } from "react";
import { WalletClient } from "./wallet-client";

export const metadata: Metadata = { title: "Wallet" };

export default function WalletPage() {
  return (
    <Suspense>
      <WalletClient />
    </Suspense>
  );
}
