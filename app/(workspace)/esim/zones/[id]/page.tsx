import type { Metadata } from "next";
import { ZoneDetailClient } from "./zone-detail-client";

export const metadata: Metadata = { title: "Location zone" };

export default async function ZoneDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ZoneDetailClient id={id} />;
}
