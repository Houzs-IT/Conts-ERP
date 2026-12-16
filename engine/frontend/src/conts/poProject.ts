// Conts only (not part of Houzs's code): the project a purchase order is for (chew, 16 Dec 2026: "开manual po的时候要可以
// 连接project"; backend scm/lib/po-project.ts and scm/routes/po-project.ts).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import type { RenoDocInfo } from "../vendor/scm/lib/renovation-doc-print";

export type PoProject = { id: number; code: string | null; name: string | null };
export type PoProjectSource = "sales order" | "production order";

/** The project a picked New PO line is for. */
export type LineProject = { id: number; label: string };
export const lineProjectOf = (p: { projectId?: number | null; projectCode?: string | null; projectName?: string | null }): LineProject | null =>
  p.projectId == null ? null : { id: p.projectId, label: [p.projectName?.trim(), p.projectCode?.trim()].filter(Boolean).join(" · ") || `Project ${p.projectId}` };

/** The project a New PO takes from its lines, by the rule the server saves it with: the one project all its production
    order materials are for, else its sales order's. Null when they give none, and the form asks for it. */
export function projectFromLines(
  lines: ReadonlyArray<{ soItemId?: string | null; productionMaterialId?: string | null; project?: LineProject | null }>,
): { project: LineProject; from: PoProjectSource } | null {
  const materials = lines.filter((l) => l.productionMaterialId);
  const shared = materials[0]?.project;
  if (shared && materials.every((l) => l.project?.id === shared.id)) return { project: shared, from: "production order" };
  const ordered = lines.find((l) => l.soItemId && l.project)?.project;
  return ordered ? { project: ordered, from: "sales order" } : null;
}

const NOTHING: RenoDocInfo = {
  ready: true,
  info: { projectId: null, projectCode: null, projectName: null, building: "", unitNo: "", soDocNos: [], poNumbers: [] },
  lines: {},
};
/** A PO's renovation information naming this project: what its page shows once the project is saved, before the rest is read again. */
export function withPoProject(d: RenoDocInfo | null, p: PoProject | null): RenoDocInfo {
  const base = d ?? NOTHING;
  return { ...base, info: { ...(base.info ?? NOTHING.info!), projectId: p?.id ?? null, projectCode: p?.code ?? null, projectName: p?.name ?? null } };
}

const keyOf = (poId: string) => ["po-project", poId] as const;

/** A saved PO's project, and the document its lines take it from (such a project cannot be changed on the PO). */
export const usePoProject = (poId: string) => useQuery({
  queryKey: keyOf(poId),
  queryFn: () => authedFetch<{ project: PoProject | null; from: PoProjectSource | null }>(`/mfg-purchase-orders/${poId}/project`),
});

export const useSavePoProject = (poId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: number | null) =>
      authedFetch<{ project: PoProject | null }>(`/mfg-purchase-orders/${poId}/project`, { method: "PUT", body: JSON.stringify({ projectId }) }),
    onSuccess: ({ project }) => {
      qc.setQueryData(keyOf(poId), { project, from: null });
      /* Read again, as the project chosen may be the one its lines bring; with it the lists' Project column and the
         projects' own pages, which list the PO and its goods receipts. */
      for (const key of ["po-project", "mfg-purchase-orders", "grns", "production-orders", "reno"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
};
