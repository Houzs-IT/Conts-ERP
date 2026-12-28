import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { instalmentsFromTermLines, useTerms, type Instalment, type TermTemplate } from './api';

export function customerTerms(templates: readonly TermTemplate[], brandId: number | null): TermTemplate[] {
  return templates.filter((t) => t.kind === 'CUSTOMER' && t.active && (brandId === null || t.brandId === null || t.brandId === brandId));
}

export function findMatchingTerm(rows: readonly Instalment[], templates: readonly TermTemplate[]): TermTemplate | undefined {
  return templates.find((template) => template.lines.length === rows.length && template.lines.every((line, index) => {
    const row = rows.at(index);
    return row !== undefined && row.pctBp === line.pctBp && row.label.trim().toLowerCase() === line.label.trim().toLowerCase();
  }));
}

export function startingTerm(templates: readonly TermTemplate[], brandId: number | null): TermTemplate | null {
  const defaults = customerTerms(templates, brandId).filter((t) => t.isDefault);
  return defaults.find((t) => t.brandId !== null && t.brandId === brandId) ?? defaults.find((t) => t.brandId === null) ?? null;
}

export function useStartingTerms(enabled: boolean, brandId: number | null, setRows: Dispatch<SetStateAction<Instalment[]>>): void {
  const templates = useTerms().data?.templates;
  useEffect(() => {
    if (!enabled || !templates) return;
    const start = startingTerm(templates, brandId);
    if (!start) return;
    const defaults = templates.filter((t) => t.kind === 'CUSTOMER' && t.isDefault);
    setRows((rows) => (rows.length === 0 || findMatchingTerm(rows, defaults) ? instalmentsFromTermLines(start.lines) : rows));
  }, [enabled, templates, brandId, setRows]);
}
