import type { Metadata } from "next";
import { Suspense } from "react";
import { ZoneBuilderClient } from "./zone-builder-client";

export const metadata: Metadata = { title: "Build a zone" };

export default function ZoneBuilderPage() {
  return (
    <Suspense>
      <ZoneBuilderClient />
    </Suspense>
  );
}
