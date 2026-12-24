export function normalizeImportHeader(h: string): string {
  const n = h.trim().toLowerCase().replace(/[\s_]+/g, '_');
  return IMPORT_HEADER_ALIASES[n] ?? n;
}

const IMPORT_HEADER_ALIASES: Record<string, string | undefined> = {
  'sub-category': 'sub_category',
  subcategory: 'sub_category',
  trade: 'sub_category',
};

/* THE OTHER FILE ON THIS PAGE, and why it can never be imported.
 *
 * The grid's export writes what is ON SCREEN: a column per sofa SIZE, headed
 * with the bare size ("24", "26", "28"). It is not enough to alias those
 * headers, and aliasing them would be the DANGEROUS fix — the grid writes the
 * price for whichever tier was selected and carries NO tier column, so an
 * imported price would have no tier, and a price filed under the wrong tier is
 * worse than one not filed. The importer already refuses a priced row whose
 * tier it cannot read; this makes the refusal name the right button.
 *
 * DETECTED ON SHAPE, NOT ON ONE LABEL. Two facts together, neither of which the
 * round-trip export can produce: it has no `code` column at all, and at least
 * one header is a bare number. Keying on the grid's own code-column heading
 * would have been the obvious test and is the worse one — that spelling is
 * retired vocabulary (the catalogue's term is `item_code`), and a detector
 * pinned to one label breaks the day somebody renames a column header. */
export function looksLikeGridExport(header: string[]): boolean {
  return !header.includes('code') && header.some((h) => /^\d+$/.test(h));
}

/* ---------------------------------------------------------------------------
   READING THE TABLE EXPORT — the owner's file, not a hand-made one.

   「为什么我的文件不能用呢？」 It is the page's OWN export, 163 real rows, and
   the system could not read what it had just written. Three things stood in the
   way and only the first is a naming problem:

     1. the headers are what a person reads ("Product Code", not `code`)
     2. the CATEGORY is absent — the screen was already filtered to sofa, so
        the column that would have said so was never written
     3. the sofa PRICE TIER is absent — the grid shows one tier at a time and
        writes those numbers with nothing saying which tier they are

   (1) is ours to fix and this map fixes it. (2) and (3) are facts the file does
   not contain, so they are ASKED ONCE at import and applied to the batch —
   asked, never inferred, because a price filed under the wrong tier is worse
   than one not filed.
   -------------------------------------------------------------------------- */

const GRID_LABEL_TO_KEY: Record<string, string | undefined> = {
  'product code': 'code',
  description: 'name',
  model: 'base_model',
  status: 'status',
  branding: 'branding',
  size: 'size_label',
  category: 'category',
  'sub category': 'sub_category',
  'sub-category': 'sub_category',
  subcategory: 'sub_category',
  trade: 'sub_category',
  unit: 'uom',
  uom: 'uom',
};

function asLabel(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_]+/g, ' ');
}

/** The grid writes a bare seat height ("24") where the round-trip export writes
 *  `price_24`. Its numbers are already SEN, so they map to the `_sen` column and
 *  no conversion happens anywhere — 47250 stays 47250, and RM 472.50 cannot be
 *  lost to a rounding step that never runs. */
export function gridSizeHeaderToKey(h: string): string | null {
  return /^\d+$/.test(h) ? `price_${h}_sen` : null;
}

export function mapGridHeaders(header: string[]): string[] {
  return header.map((h) => GRID_LABEL_TO_KEY[asLabel(h)] ?? gridSizeHeaderToKey(h) ?? h);
}

/** THE GRID'S "NO PRICE" MARKER. `getValue` returns -1 when a size has no price
 *  for the shown tier, so the export writes -1 and it means ABSENT, not free.
 *  Reading it as a number would create a SKU priced at minus one sen. */
export function isGridNoPrice(raw: string): boolean {
  return raw.trim() === '-1';
}

export function missingGridFacts(rawHeader: string[]): { needsCategory: boolean; needsTier: boolean } {
  const mapped = mapGridHeaders(rawHeader);
  return {
    needsCategory: !mapped.includes('category'),
    needsTier: rawHeader.some((h) => gridSizeHeaderToKey(h) !== null) && !mapped.includes('price_tier'),
  };
}

export function importFailureMessage(headersSeen: string[]): string {
  const missing = missingGridFacts(headersSeen);
  const lacks = [
    missing.needsCategory ? 'a category column' : '',
    missing.needsTier ? 'the price tier its prices belong to' : '',
  ].filter(Boolean).join(' and ');
  if (lacks) {
    return `This sheet is missing ${lacks}. Older exports left both out — the table`
      + ' now writes them, so export the page again and edit THAT file. They are not'
      + ' guessed here: a price filed under the wrong tier is worse than one not filed.';
  }
  return `No rows had a code. The columns in this file are: ${headersSeen.join(', ') || '(none)'}.`
    + ' A row needs a `code`; a code the system does not have yet also needs `name`'
    + ' and `category`.';
}
