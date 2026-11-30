import type { Metadata } from "next";
import { Suspense } from "react";
import { PlanDetailClient } from "./plan-detail-client";

export const metadata: Metadata = { title: "Package template" };

export default async function PlanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <PlanDetailClient id={id} />
    </Suspense>
  );
}
