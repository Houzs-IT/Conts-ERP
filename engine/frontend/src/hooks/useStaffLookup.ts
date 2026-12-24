import { useMemo } from "react";
import { useStaff } from "../vendor/scm/lib/admin-queries";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useStaffLookup() {
  const staffQ = useStaff();
  return useMemo(() => {
    const byId = new Map<string, string>();
    for (const s of staffQ.data ?? []) {
      if (s.id) byId.set(s.id, s.name || s.staffCode || "");
    }
    const nameOf = (
      agent: string | null | undefined,
      salespersonId: string | null | undefined,
      fallback = "—"
    ): string => {
      const trimmedAgent = agent?.trim();
      if (trimmedAgent && !UUID_RE.test(trimmedAgent)) return trimmedAgent;
      if (salespersonId) {
        const looked = byId.get(salespersonId);
        if (looked && looked.trim()) return looked;
      }
      if (trimmedAgent && UUID_RE.test(trimmedAgent)) {
        const looked = byId.get(trimmedAgent);
        if (looked && looked.trim()) return looked;
      }
      return fallback;
    };

    const actorNameOf = (
      staffId: string | null | undefined,
      empty = "—"
    ): string => {
      const id = staffId?.trim();
      if (!id) return empty;
      if (staffQ.isLoading) return empty;
      return nameOf(null, id, "Unknown user");
    };

    return { nameOf, actorNameOf, byId, isLoading: staffQ.isLoading };
  }, [staffQ.data, staffQ.isLoading]);
}
