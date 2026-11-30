import type { Metadata } from "next";
import { ZonesClient } from "./zones-client";

export const metadata: Metadata = { title: "Location zones" };

export default function ZonesPage() {
  return <ZonesClient />;
}
