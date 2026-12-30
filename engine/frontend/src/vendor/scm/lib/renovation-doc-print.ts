/* Renovation mode (Conts, 14 Oct 2026, "batch 4"; mig 0116): what a delivery order, sales invoice, purchase
   order or goods receipt carries from its sales order, for the page and the print. Read from
   GET <document>/:id/renovation-info (engine/backend/src/scm/routes/renovation-doc-flow.ts). Pure. */

import { subCategoryLabelOf } from '../../shared/renovation-catalog';
import { mfgCategoryLabel } from '../../shared/product-categories';

export interface RenoLineProject { id: number; code: string | null; name: string | null }
export interface RenoDocLine {
  room: string; categoryGroup: string; subCategory: string;
  /** On a PO or goods receipt: the project the line is for, null for none. One PO can buy for several (chew, 16 Dec 2026). */
  project?: RenoLineProject | null;
}
export interface RenoDocInfo {
  ready: boolean;
  info: {
    projectId: number | null;
    projectCode: string | null;
    projectName: string | null;
    projectTitle?: string | null;
    building: string;
    unitNo: string;
    soDocNos: string[];
    poNumbers: string[];
    /** A renovation PO's one category (and sub-category while its lines share one); '' elsewhere. */
    categoryGroup?: string;
    subCategory?: string;
  } | null;
  lines: Record<string, RenoDocLine>;
}

export const projectText = (p: RenoLineProject): string => [p.code, p.name].filter(Boolean).join(' · ') || `#${p.id}`;

/** "RN-2610-001 · Vista Harmoni B-8-2", or null without a project. */
export function renoProjectLabel(d: RenoDocInfo | null | undefined): string | null {
  const i = d?.info;
  return i?.projectId == null ? null : projectText({ id: i.projectId, code: i.projectCode, name: i.projectName });
}

/** The projects a document's lines are for, each once, by name; null last, for the lines of none. */
export function renoLineProjects(d: RenoDocInfo | null | undefined): Array<RenoLineProject | null> {
  const byId = new Map(Object.values(d?.lines ?? {}).map((l) => [l.project?.id ?? null, l.project ?? null]));
  return [...byId.values()].sort((a, b) => (a && b ? projectText(a).localeCompare(projectText(b)) : Number(!a) - Number(!b)));
}

/** The lines are for different projects (one for none counts as different), so each has to say its own. */
export const renoSeveralProjects = (d: RenoDocInfo | null | undefined): boolean => renoLineProjects(d).length > 1;

/** "Works / Electrical" label of a line's category (the catalog's names), '' when none. */
export function renoCategoryLabel(l: RenoDocLine | undefined): string {
  if (!l) return '';
  const group = mfgCategoryLabel(l.categoryGroup);
  const sub = subCategoryLabelOf(l.categoryGroup, l.subCategory);
  return [group, sub].filter(Boolean).join(' / ');
}

/** Rows for a print's details column: Project, Building, Unit (null rows are skipped by drawInfoColumns). */
export function renoDetailRows(d: RenoDocInfo | null | undefined, opts: { short?: boolean } = {}): Array<[string, string | null]> {
  if (!d?.ready || !d.info) return [];
  /* short: the project code only, for a print column that does not wrap (the DO); its name is building + unit, printed below. */
  const project = opts.short ? (d.info.projectCode ?? renoProjectLabel(d)) : renoProjectLabel(d);
  const cat = d.info.categoryGroup ? renoCategoryLabel({ room: '', categoryGroup: d.info.categoryGroup, subCategory: d.info.subCategory ?? '' }) : null;
  /* Project ID and name on their own rows (owner, 5 Nov 2026): together they ran past the page margin. */
  const projectRows: Array<[string, string | null]> = renoSeveralProjects(d) ? [['Project', 'See each line']]
    : opts.short ? [['Project', project]]
    : d.info.projectCode ? [['Project ID', d.info.projectCode], ['Project Name', d.info.projectName]] : [['Project', project]];
  return [
    ...projectRows,
    ['Category', cat],
    ['Building', d.info.building || null],
    ['Unit No.', d.info.unitNo || null],
  ];
}

/** "Project: RN-2612-008 · Cedar Court B-8-2" for a line of a document whose lines are for several, '' otherwise. */
export function renoLineProjectNote(d: RenoDocInfo | null | undefined, itemId: string | null | undefined): string {
  const project = d && itemId ? (d.lines as Partial<Record<string, RenoDocLine>>)[itemId]?.project : null;
  return project && renoSeveralProjects(d) ? `Project: ${projectText(project)}` : '';
}

/** A line's extra print text: its project where the lines are for several, "Room: Bedroom 1" (and "· WORKS / ELECTRICAL"
    on a PO or GR), '' when nothing. */
export function renoLineNote(d: RenoDocInfo | null | undefined, itemId: string | null | undefined, withCategory = false): string {
  if (!d?.ready || !itemId) return '';
  const l = (d.lines as Partial<Record<string, RenoDocLine>>)[itemId];
  if (!l) return '';
  const parts = [renoLineProjectNote(d, itemId), l.room ? `Room: ${l.room}` : '', withCategory ? renoCategoryLabel(l) : ''].filter(Boolean);
  return parts.join(' · ');
}

/** True when the document has anything renovation to show (a project, building, unit or any line room or project). */
export function renoHasInfo(d: RenoDocInfo | null | undefined): boolean {
  if (!d?.ready || !d.info) return false;
  return d.info.projectId != null || !!d.info.building || !!d.info.unitNo
    || Object.values(d.lines).some((l) => !!l.room || !!l.categoryGroup || !!l.project);
}
