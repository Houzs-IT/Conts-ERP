// Conts only (not part of Houzs's code): the project a purchase order is for (chew, 16 Dec 2026: "开manual po的时候要可以
// 连接project"), and each of its lines ("per item line 可能多个project呢？"; backend scm/lib/po-project.ts and
// scm/routes/po-project.ts).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import type { RenoDocInfo } from "../vendor/scm/lib/renovation-doc-print";
import { projectLabel } from "./Pickers";

export type PoProject = { id: number; code: string | null; name: string | null };
/** As the picker labels it: "Cedar Court B-8-2 · RN-2612-008". */
export const poProjectName = (p: PoProject): string => projectLabel({ code: p.code, name: p.name ?? `Project ${p.id}` });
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

/** What a petty cash receipt says of the PO raised from it: the one project every line names is the PO's; when they
    differ (a line that names none counts) each line keeps its own. */
export function projectsOfReceipt(lines: ReadonlyArray<{ projectId?: number | null }>): { po: number | null; perLine: boolean } {
  const named = [...new Set(lines.map((l) => l.projectId ?? null))];
  return named.length > 1 ? { po: null, perLine: true } : { po: named[0] ?? null, perLine: false };
}

const NOTHING: RenoDocInfo = {
  ready: true,
  info: { projectId: null, projectCode: null, projectName: null, building: "", unitNo: "", soDocNos: [], poNumbers: [] },
  lines: {},
};
/** A PO's renovation information naming this project: what its page shows once the project is saved, before the rest is
    read again. What its lines are for is read apart (usePoProject), so they say nothing here. */
export function withPoProject(d: RenoDocInfo | null, p: PoProject | null): RenoDocInfo {
  const base = d ?? NOTHING;
  return { ...base, info: { ...(base.info ?? NOTHING.info!), projectId: p?.id ?? null, projectCode: p?.code ?? null, projectName: p?.name ?? null }, lines: {} };
}

/** A line of a saved PO: the project it is for, what that comes from (the order it was raised from, the line itself, or
    the PO), and its amount. */
export type PoLineRead = { itemId: string; project: PoProject | null; from: PoProjectSource | "line" | "po" | null; sen: number };
export const fromOrder = (l: PoLineRead): boolean => l.from === "sales order" || l.from === "production order";

/** What a PO's lines buy for each project, in the order the projects first appear; null for the lines of none. */
export function projectShares(lines: readonly PoLineRead[]): Array<{ project: PoProject | null; lines: number; sen: number }> {
  const shares = new Map<number | null, { project: PoProject | null; lines: number; sen: number }>();
  for (const { project, sen } of lines) {
    const share = shares.get(project?.id ?? null) ?? { project, lines: 0, sen: 0 };
    shares.set(project?.id ?? null, { project, lines: share.lines + 1, sen: share.sen + sen });
  }
  return [...shares.values()];
}

const keyOf = (poId: string) => ["po-project", poId] as const;

/** A saved PO's project, the document its lines take it from (such a project cannot be changed on the PO), and the
    project of each line. */
export const usePoProject = (poId: string | undefined) => useQuery({
  queryKey: keyOf(poId ?? ""),
  enabled: Boolean(poId),
  queryFn: () => authedFetch<{ project: PoProject | null; from: PoProjectSource | null; lines: PoLineRead[] }>(`/mfg-purchase-orders/${poId}/project`),
});

/** Saves the project of the PO, or of one of its lines (`itemId`); null has the line follow the PO again. */
export const useSavePoProject = (poId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, itemId }: { projectId: number | null; itemId?: string }) =>
      authedFetch<{ project: PoProject | null }>(`/mfg-purchase-orders/${poId}${itemId ? `/items/${itemId}` : ""}/project`, { method: "PUT", body: JSON.stringify({ projectId }) }),
    onSuccess: () => {
      /* The lists' Project column, the projects' own pages, which list the PO and its goods receipts, and the claims on it. */
      for (const key of ["mfg-purchase-orders", "mfg-purchase-order-detail", "grns", "production-orders", "reno", "petty-finance", "petty-float"]) void qc.invalidateQueries({ queryKey: [key] });
      /* Waited for: what each line is for after this is the server's answer, and nothing shows saved before it is in. */
      return qc.invalidateQueries({ queryKey: keyOf(poId) });
    },
  });
};
