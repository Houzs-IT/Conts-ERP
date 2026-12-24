const IN_HOUSE_SERVICE_CODES: ReadonlySet<string> = new Set([
  'RN-PROJECT_MGMT', 'CUS-PROJECT_MGMT',
  'RN-AIRBNB_SETUP', 'CUS-AIRBNB_SETUP', 'SRV-0001',
]);

export const isInHouseServiceCode = (code: string | null | undefined): boolean =>
  IN_HOUSE_SERVICE_CODES.has(String(code ?? '').trim().toUpperCase());

/* The renovation document's own rows (discount, lump sum, progress billing, credit) are filed under SERVICE but are
   never bought. */
export const isRenoSystemCode = (code: string | null | undefined): boolean => String(code ?? '').toUpperCase().startsWith('RENO-');

export const effectiveNoPo = (saved: boolean | null | undefined, itemCode: string | null | undefined): boolean =>
  saved ?? isInHouseServiceCode(itemCode);
