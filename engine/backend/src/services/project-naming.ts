function slugSegment(s: string | null | undefined): string {
  return (s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function deriveProjectCode(input: {
  year: number;
  month: number;
  organizer?: string | null;
  state?: string | null;
  venue?: string | null;
  brand?: string | null;
  event_type_slug?: string | null;
}): string {
  const state = slugSegment(input.state);
  const venue = slugSegment(input.venue);
  const brand = slugSegment(input.brand);
  if (!state) throw new Error("state is required to generate a project code");
  if (!venue) throw new Error("venue is required to generate a project code");
  if (!brand) throw new Error("brand is required to generate a project code");
  const isSolo = (input.event_type_slug || "").toLowerCase() === "solo";
  const organizer = isSolo ? "SOLO" : (slugSegment(input.organizer) || "SOLO");
  const yyyy = String(input.year);
  const mm = String(input.month).padStart(2, "0");
  return `${yyyy}-${mm}-${organizer}-${state}-${venue}-${brand}`;
}

export function syncedNameForOrganizerChange(
  currentName: string | null | undefined,
  currentOrganizer: string | null | undefined,
  nextOrganizer: string | null | undefined,
): string | null {
  const m = (currentName ?? "").match(/^(.*\[[^\]]*\]\s*)(.*?)(\s*@.*)$/);
  if (!m) return null;
  const slot = m[2].trim().toUpperCase();
  const oldOrg = (currentOrganizer ?? "").trim().toUpperCase();
  if (slot !== "SOLO" && (!oldOrg || slot !== oldOrg)) return null;
  const nextOrg = (nextOrganizer ?? "").trim() || "SOLO";
  return `${m[1]}${nextOrg}${m[3]}`;
}

export function deriveProjectName(input: {
  state?: string | null;
  brand?: string | null;
  organizer?: string | null;
  venue?: string | null;
  event_type_slug?: string | null;
}): string {
  const state = (input.state || "").trim() || "—";
  const brand = (input.brand || "").trim() || "—";
  const venue = (input.venue || "").trim() || "—";
  const organizer = (input.organizer || "").trim() || "SOLO";
  return `${state} [${brand}] ${organizer} @ ${venue}`;
}
