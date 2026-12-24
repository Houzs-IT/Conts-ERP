export function mailboxDomains(brandingEmail: string | null | undefined, extra: string | null | undefined): string[] {
  const own = (brandingEmail ?? "").split("@")[1] ?? "";
  const all = [own, ...(extra ?? "").split(",")].map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
  return [...new Set(all)];
}
