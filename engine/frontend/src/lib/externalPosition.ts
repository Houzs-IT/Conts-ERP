export const EXTERNAL_POSITION_MESSAGE =
  "Outsourced transport belongs in Fleet, not Members. Add this driver in the Fleet module under a 3PL company — creating them here also duplicates them in the fleet.";

export function isExternalPosition(
  position: { name?: string | null; slug?: string | null } | null | undefined,
): boolean {
  const name = (position?.name ?? "").toLowerCase();
  const slug = (position?.slug ?? "").toLowerCase();
  return /\boutsource/.test(name) || slug.includes("outsource");
}
