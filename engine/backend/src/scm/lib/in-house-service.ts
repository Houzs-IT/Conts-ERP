/* Services The Conts does itself (owner, 29 Nov 2026: yes to auto-marking them No PO): no contractor is paid, so the
   PO tab starts them as No PO and MRP leaves them out. A No PO the PO tab sets or clears on the line wins
   (scm.reno_beta_line_plans.no_po; NULL there means "the system default", migration 0400). */
const IN_HOUSE_SERVICE_CODES: ReadonlySet<string> = new Set([
  'RN-PROJECT_MGMT', 'CUS-PROJECT_MGMT',
  'RN-AIRBNB_SETUP', 'CUS-AIRBNB_SETUP', 'SRV-0001',
]);

export const isInHouseServiceCode = (code: string | null | undefined): boolean =>
  IN_HOUSE_SERVICE_CODES.has(String(code ?? '').trim().toUpperCase());

/* The renovation document's own rows (discount, lump sum, progress billing, credit) are filed under SERVICE but are
   never bought. */
export const isRenoSystemCode = (code: string | null | undefined): boolean => String(code ?? '').toUpperCase().startsWith('RENO-');

/** Whether the line needs no PO: the PO tab's own choice, else the system default for its SKU. */
export const effectiveNoPo = (saved: boolean | null | undefined, itemCode: string | null | undefined): boolean =>
  saved ?? isInHouseServiceCode(itemCode);
