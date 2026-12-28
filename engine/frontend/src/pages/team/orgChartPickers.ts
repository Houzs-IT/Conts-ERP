import type { TeamMember } from "../../types";

export function isDescendantOf(
  candidateId: number,
  ancestorId: number,
  users: TeamMember[],
): boolean {
  const byId = new Map(users.map((u) => [u.id, u]));
  const seen = new Set<number>();
  let cursor: number | null = candidateId;
  while (cursor != null && !seen.has(cursor)) {
    seen.add(cursor);
    const node: TeamMember | undefined = byId.get(cursor);
    if (!node) return false;
    if (node.manager_id === ancestorId) return true;
    cursor = node.manager_id;
  }
  return false;
}

export const ORG_PICKER_CLS =
  "h-8 w-full rounded-md border border-border bg-surface px-2 text-[11px] text-ink outline-none focus:border-primary";

export function managerOptions(
  user: TeamMember,
  users: TeamMember[],
): Array<{ value: string; label: string }> {
  const rows = users
    .filter((m) => m.id !== user.id && !isDescendantOf(m.id, user.id, users))
    .map((m) => ({
      value: String(m.id),
      label: m.department_name
        ? `${m.name || m.email} · ${m.department_name}`
        : m.name || m.email,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  const missing =
    user.manager_id != null && !users.some((m) => m.id === user.manager_id)
      ? [{ value: String(user.manager_id), label: "(not in this list)" }]
      : [];
  return [{ value: "", label: "— No manager —" }, ...missing, ...rows];
}
