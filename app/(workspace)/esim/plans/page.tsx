import type { Metadata } from "next";
import { Suspense } from "react";
import { PlansClient } from "./plans-client";

export const metadata: Metadata = { title: "Package templates" };

export default function PlansPage() {
  return (
    <Suspense>
      <PlansClient />
    </Suspense>
  );
}
