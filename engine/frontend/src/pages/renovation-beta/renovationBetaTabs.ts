export const BETA_TABS = [
  { key: "overview", label: "Overview", bundle: "A" },
  { key: "drawings", label: "Drawings", bundle: "A" },
  { key: "vo", label: "VO", bundle: "B" },
  { key: "po", label: "SO", bundle: "B" },
  { key: "client-po", label: "Client PO", bundle: "B" },
  { key: "do", label: "DO", bundle: "C" },
  { key: "gr", label: "GR", bundle: "C" },
  { key: "site", label: "Site & photos", bundle: "A" },
  { key: "defects", label: "Defects", bundle: "A" },
  { key: "timeline", label: "Timeline", bundle: "A" },
] as const;

export type BetaTabKey = (typeof BETA_TABS)[number]["key"];

function isBetaTabKey(v: string): v is BetaTabKey {
  return BETA_TABS.some((t) => t.key === v);
}

export function tabFromParam(v: string | null): BetaTabKey {
  return v && isBetaTabKey(v) ? v : "overview";
}
