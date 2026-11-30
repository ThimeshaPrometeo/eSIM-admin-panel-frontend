import type { Metadata } from "next";
import { Suspense } from "react";
import { PlanDetailClient } from "../../../plans/[id]/plan-detail-client";

export const metadata: Metadata = { title: "Package template" };

/** Resellers and assistants: a package template they may assign, in their own prices (under My package templates). */
export default async function ResellerTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <PlanDetailClient id={id} />
    </Suspense>
  );
}
