/**
 * eSIM sponsors (the supplier's "Sponsor"): each package template, eSIM and
 * network price belongs to one. SP05 has the reference price list; SP06's
 * real price list hasn't arrived yet, so in demo mode its prices are derived
 * from SP05's and marked as demo (Q-SPONSORS).
 */
export type SponsorId = "SP05" | "SP06";

export type Sponsor = {
  id: SponsorId;
  /** The supplier's network profile for this sponsor. */
  networkProfile: string;
  /** Demo only: prices derived from SP05's list until the real one arrives. */
  demoPrices: boolean;
};

export const SPONSORS: readonly Sponsor[] = [
  { id: "SP05", networkProfile: "SP05_YESEN01", demoPrices: false },
  { id: "SP06", networkProfile: "SP06_YESEN01", demoPrices: true },
];

export const SPONSOR_IDS: readonly SponsorId[] = SPONSORS.map((s) => s.id);

export function isSponsor(x: unknown): x is SponsorId {
  return x === "SP05" || x === "SP06";
}
