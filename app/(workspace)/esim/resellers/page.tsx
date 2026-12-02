import type { Metadata } from "next";
import { Suspense } from "react";
import { ResellersClient } from "./resellers-client";

export const metadata: Metadata = { title: "Resellers" };

export default function ResellersPage() {
  return (
    <Suspense>
      <ResellersClient />
    </Suspense>
  );
}
