import { ShieldCheck } from "lucide-react";
import { useToast } from "../hooks/useToast";
import { api } from "../api/client";
import { UserMultiSelect, type UserOptionItem } from "./UserMultiSelect";
import { PanelSection } from "./Panel";

type AccessRow = { user_id?: number; userId?: number; user_name?: string | null; userName?: string | null };

export function CaseAccessSection({
  caseId,
  access,
  onChanged,
}: {
  caseId: number;
  access: AccessRow[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const accessIds: number[] = access
    .map((a) => Number(a.user_id ?? a.userId))
    .filter((n: number) => Number.isFinite(n) && n > 0);
  const accessItems: UserOptionItem[] = access.map((a) => ({
    id: Number(a.user_id ?? a.userId),
    name: (a.user_name ?? a.userName ?? `#${a.user_id ?? a.userId}`) as string,
  }));

  async function syncAccess(ids: number[]) {
    const current = new Set(accessIds);
    const wanted = new Set(ids);
    const toAdd = ids.filter((x) => !current.has(x));
    const toRemove = [...current].filter((x) => !wanted.has(x));
    try {
      for (const uid of toAdd) await api.post(`/api/assr/${caseId}/access`, { user_id: uid });
      for (const uid of toRemove) await api.del(`/api/assr/${caseId}/access/${uid}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't update access");
    }
    onChanged();
  }

  return (
    <PanelSection title="Access" icon={<ShieldCheck size={13} />}>
      <UserMultiSelect
        value={accessIds}
        selectedItems={accessItems}
        onChange={(ids) => syncAccess(ids)}
        placeholder="Search to grant access"
      />
      <div className="mt-1.5 text-[11px] leading-snug text-ink-muted">
        Extra people who can see this case. Does not change the Salesperson or Assigned-to.
      </div>
    </PanelSection>
  );
}
