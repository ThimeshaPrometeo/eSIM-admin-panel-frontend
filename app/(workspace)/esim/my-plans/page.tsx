import type { Metadata } from "next";
import { MyPlansClient } from "./my-plans-client";

export const metadata: Metadata = { title: "My package templates" };

export default function MyPlansPage() {
  return <MyPlansClient />;
}
