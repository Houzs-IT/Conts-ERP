/* Which payment terms a renovation order offers, and which one a new order starts on. The customer terms are kept per
   brand (finance, 30 Nov 2026), so New Sales Order, which only knew a default for every brand, had none to show: orders
   were saved without payment terms and nobody was told (owner, 21 Dec 2026). */
import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { instalmentsFromTermLines, useTerms, type Instalment, type TermTemplate } from './api';

/** A brand's own terms and the ones for every brand. No brand known yet: all of them. */
export function customerTerms(templates: readonly TermTemplate[], brandId: number | null): TermTemplate[] {
  return templates.filter((t) => t.kind === 'CUSTOMER' && t.active && (brandId === null || t.brandId === null || t.brandId === brandId));
}

/** The template these instalments are, by percentage and name. */
export function findMatchingTerm(rows: readonly Instalment[], templates: readonly TermTemplate[]): TermTemplate | undefined {
  return templates.find((template) => template.lines.length === rows.length && template.lines.every((line, index) => {
    const row = rows.at(index);
    return row !== undefined && row.pctBp === line.pctBp && row.label.trim().toLowerCase() === line.label.trim().toLowerCase();
  }));
}

/** The term a new order starts on: the brand's default, else the default for every brand. Null: the person picks one. */
export function startingTerm(templates: readonly TermTemplate[], brandId: number | null): TermTemplate | null {
  const defaults = customerTerms(templates, brandId).filter((t) => t.isDefault);
  return defaults.find((t) => t.brandId !== null && t.brandId === brandId) ?? defaults.find((t) => t.brandId === null) ?? null;
}

/** A new order's payment terms follow its project's brand until somebody sets others. */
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
