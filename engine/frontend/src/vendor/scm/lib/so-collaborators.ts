export type CollaboratorHeader = {
  collaborator_staff_ids?: readonly (string | null)[] | null;
};

export type CollaboratorStaff = {
  id?: string;
  name?: string;
  staffCode?: string;
};

export function collaboratorEntries(
  header: CollaboratorHeader | null | undefined,
  staff: readonly CollaboratorStaff[] | null | undefined,
): Array<{ id: string; name: string }> {
  const ids = (header?.collaborator_staff_ids ?? []).filter(
    (id): id is string => typeof id === "string" && id.trim() !== "",
  );
  if (ids.length === 0) return [];

  const byId = new Map<string, string>();
  for (const s of staff ?? []) {
    if (s.id) byId.set(s.id, (s.name || s.staffCode || "").trim());
  }

  const seen = new Set<string>();
  const entries: Array<{ id: string; name: string }> = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const looked = byId.get(id);
    entries.push({ id, name: looked && looked !== "" ? looked : "Unknown user" });
  }
  return entries.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export function collaboratorNames(
  header: CollaboratorHeader | null | undefined,
  staff: readonly CollaboratorStaff[] | null | undefined,
): string[] {
  return collaboratorEntries(header, staff).map((e) => e.name);
}

export function collaboratorLabel(
  header: CollaboratorHeader | null | undefined,
  staff: readonly CollaboratorStaff[] | null | undefined,
): string | null {
  const names = collaboratorNames(header, staff);
  return names.length === 0 ? null : names.join(", ");
}
