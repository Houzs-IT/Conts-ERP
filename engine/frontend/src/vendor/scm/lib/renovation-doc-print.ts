import { subCategoryLabelOf } from '../../shared/renovation-catalog';
import { mfgCategoryLabel } from '../../shared/product-categories';

export interface RenoLineProject { id: number; code: string | null; name: string | null }
export interface RenoDocLine {
  room: string; categoryGroup: string; subCategory: string;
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
    categoryGroup?: string;
    subCategory?: string;
  } | null;
  lines: Record<string, RenoDocLine>;
}

export const projectText = (p: RenoLineProject): string => [p.code, p.name].filter(Boolean).join(' · ') || `#${p.id}`;

export function renoProjectLabel(d: RenoDocInfo | null | undefined): string | null {
  const i = d?.info;
  return i?.projectId == null ? null : projectText({ id: i.projectId, code: i.projectCode, name: i.projectName });
}

export function renoLineProjects(d: RenoDocInfo | null | undefined): Array<RenoLineProject | null> {
  const byId = new Map(Object.values(d?.lines ?? {}).map((l) => [l.project?.id ?? null, l.project ?? null]));
  return [...byId.values()].sort((a, b) => (a && b ? projectText(a).localeCompare(projectText(b)) : Number(!a) - Number(!b)));
}

export const renoSeveralProjects = (d: RenoDocInfo | null | undefined): boolean => renoLineProjects(d).length > 1;

export function renoCategoryLabel(l: RenoDocLine | undefined): string {
  if (!l) return '';
  const group = mfgCategoryLabel(l.categoryGroup);
  const sub = subCategoryLabelOf(l.categoryGroup, l.subCategory);
  return [group, sub].filter(Boolean).join(' / ');
}

export function renoDetailRows(d: RenoDocInfo | null | undefined, opts: { short?: boolean } = {}): Array<[string, string | null]> {
  if (!d?.ready || !d.info) return [];
  const project = opts.short ? (d.info.projectCode ?? renoProjectLabel(d)) : renoProjectLabel(d);
  const cat = d.info.categoryGroup ? renoCategoryLabel({ room: '', categoryGroup: d.info.categoryGroup, subCategory: d.info.subCategory ?? '' }) : null;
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

export function renoLineProjectNote(d: RenoDocInfo | null | undefined, itemId: string | null | undefined): string {
  const project = d && itemId ? (d.lines as Partial<Record<string, RenoDocLine>>)[itemId]?.project : null;
  return project && renoSeveralProjects(d) ? `Project: ${projectText(project)}` : '';
}

export function renoLineNote(d: RenoDocInfo | null | undefined, itemId: string | null | undefined, withCategory = false): string {
  if (!d?.ready || !itemId) return '';
  const l = (d.lines as Partial<Record<string, RenoDocLine>>)[itemId];
  if (!l) return '';
  const parts = [renoLineProjectNote(d, itemId), l.room ? `Room: ${l.room}` : '', withCategory ? renoCategoryLabel(l) : ''].filter(Boolean);
  return parts.join(' · ');
}

export function renoHasInfo(d: RenoDocInfo | null | undefined): boolean {
  if (!d?.ready || !d.info) return false;
  return d.info.projectId != null || !!d.info.building || !!d.info.unitNo
    || Object.values(d.lines).some((l) => !!l.room || !!l.categoryGroup || !!l.project);
}
