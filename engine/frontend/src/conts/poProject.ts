import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import type { RenoDocInfo } from "../vendor/scm/lib/renovation-doc-print";
import { projectLabel } from "./Pickers";

export type PoProject = { id: number; code: string | null; name: string | null };
export const poProjectName = (p: PoProject): string => projectLabel({ code: p.code, name: p.name ?? `Project ${p.id}` });
export type PoProjectSource = "sales order" | "production order";

export type LineProject = { id: number; label: string };
export const lineProjectOf = (p: { projectId?: number | null; projectCode?: string | null; projectName?: string | null }): LineProject | null =>
  p.projectId == null ? null : { id: p.projectId, label: [p.projectName?.trim(), p.projectCode?.trim()].filter(Boolean).join(" · ") || `Project ${p.projectId}` };

export function projectFromLines(
  lines: ReadonlyArray<{ soItemId?: string | null; productionMaterialId?: string | null; project?: LineProject | null }>,
): { project: LineProject; from: PoProjectSource } | null {
  const materials = lines.filter((l) => l.productionMaterialId);
  const shared = materials[0]?.project;
  if (shared && materials.every((l) => l.project?.id === shared.id)) return { project: shared, from: "production order" };
  const ordered = lines.find((l) => l.soItemId && l.project)?.project;
  return ordered ? { project: ordered, from: "sales order" } : null;
}

export function projectsOfReceipt(lines: ReadonlyArray<{ projectId?: number | null }>): { po: number | null; perLine: boolean } {
  const named = [...new Set(lines.map((l) => l.projectId ?? null))];
  return named.length > 1 ? { po: null, perLine: true } : { po: named[0] ?? null, perLine: false };
}

const NOTHING: RenoDocInfo = {
  ready: true,
  info: { projectId: null, projectCode: null, projectName: null, building: "", unitNo: "", soDocNos: [], poNumbers: [] },
  lines: {},
};
export function withPoProject(d: RenoDocInfo | null, p: PoProject | null): RenoDocInfo {
  const base = d ?? NOTHING;
  return { ...base, info: { ...(base.info ?? NOTHING.info!), projectId: p?.id ?? null, projectCode: p?.code ?? null, projectName: p?.name ?? null }, lines: {} };
}

export type PoLineRead = { itemId: string; project: PoProject | null; from: PoProjectSource | "line" | "po" | null; sen: number };
export const fromOrder = (l: PoLineRead): boolean => l.from === "sales order" || l.from === "production order";

export function projectShares(lines: readonly PoLineRead[]): Array<{ project: PoProject | null; lines: number; sen: number }> {
  const shares = new Map<number | null, { project: PoProject | null; lines: number; sen: number }>();
  for (const { project, sen } of lines) {
    const share = shares.get(project?.id ?? null) ?? { project, lines: 0, sen: 0 };
    shares.set(project?.id ?? null, { project, lines: share.lines + 1, sen: share.sen + sen });
  }
  return [...shares.values()];
}

const keyOf = (poId: string) => ["po-project", poId] as const;

export const usePoProject = (poId: string | undefined) => useQuery({
  queryKey: keyOf(poId ?? ""),
  enabled: Boolean(poId),
  queryFn: () => authedFetch<{ project: PoProject | null; from: PoProjectSource | null; lines: PoLineRead[] }>(`/mfg-purchase-orders/${poId}/project`),
});

export const useSavePoProject = (poId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, itemId }: { projectId: number | null; itemId?: string }) =>
      authedFetch<{ project: PoProject | null }>(`/mfg-purchase-orders/${poId}${itemId ? `/items/${itemId}` : ""}/project`, { method: "PUT", body: JSON.stringify({ projectId }) }),
    onSuccess: () => {
      for (const key of ["mfg-purchase-orders", "mfg-purchase-order-detail", "grns", "production-orders", "reno", "petty-finance", "petty-float"]) void qc.invalidateQueries({ queryKey: [key] });
      return qc.invalidateQueries({ queryKey: keyOf(poId) });
    },
  });
};
