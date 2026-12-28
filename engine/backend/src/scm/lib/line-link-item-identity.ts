export const normLinkItemCode = (v: unknown) =>
  String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

export type LineLinkClaim = { linkId: string; itemCode: unknown };

export type LineLinkMismatch = {
  error: 'link_material_mismatch';
  reason: string;
  linkId: string;
  itemCode: string | null;
  sourceItemCode: string | null;
};

export type LineLinkCheck =
  | { ok: true }
  | { ok: false; status: 409; body: LineLinkMismatch }
  | { ok: false; status: 503; body: { error: 'link_identity_unavailable'; reason: string } };

/**
 * The FIRST claim whose source line names a different product, or null when
 * every claim agrees with its source.
 *
 * A SOURCE THAT IS NOT IN THE MAP IS REFUSED, NOT SKIPPED. An id that resolved
 * to nothing cannot be asserted equal to anything, and every caller has already
 * run `assertSourceLinesInCompany` (404/409 on an id it cannot see) before this
 * runs, so a claim reaching here with no row is a genuine anomaly rather than
 * routine. The alternative — treating "not found" as "nothing to compare" — is
 * precisely the false negative docs/bugs/0672 is about: a check that answers a
 * different question and prints like a clean one.
 *
 * A BLANK CODE ON EITHER SIDE IS ALSO REFUSED, for the same reason: there is
 * nothing to assert. This mirrors `soLinkItemMismatch`, whose
 * `if (soCode && soCode === poCode) continue` falls through to the refusal on a
 * blank source code.
 */
export function lineLinkItemMismatch(
  claims: LineLinkClaim[],
  sourceItemCodeById: Map<string, string | null>,
  labels: { source: string },
): LineLinkMismatch | null {
  for (const claim of claims) {
    if (!claim.linkId) continue;
    const sourceCode = sourceItemCodeById.get(claim.linkId);
    const src = normLinkItemCode(sourceCode);
    const mine = normLinkItemCode(claim.itemCode);
    if (src && src === mine) continue;
    const known = sourceItemCodeById.has(claim.linkId);
    return {
      error: 'link_material_mismatch',
      reason: known
        ? `This line is for ${String(claim.itemCode ?? '(no item)')}, but the ${labels.source} it is taken from is for ${sourceCode ?? '(no item)'}. Pick the matching ${labels.source}, or leave the source blank.`
        : `The ${labels.source} this line is taken from could not be read back, so it cannot be confirmed to be the same product. Pick the source line again.`,
      linkId: claim.linkId,
      itemCode: (claim.itemCode as string | undefined) ?? null,
      sourceItemCode: sourceCode ?? null,
    };
  }
  return null;
}

/**
 * Read the source lines and apply the rule. One batched `IN` read; call it
 * beside the existing `assertSourceLinesInCompany` at each bind point.
 *
 * A FAILED READ IS A 503, NEVER A PASS. If the source rows cannot be read we do
 * not know whether the link is right, and "we could not check" must not be
 * spelled the same way as "we checked and it was fine". Same stance as
 * `remainingUnavailableResponse` in lib/do-line-remaining.ts, whose header
 * records what the other choice cost.
 */
export async function assertLinkedLineItemsMatch(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  table: string,
  claims: Array<{ linkId: string | null | undefined; itemCode: unknown }>,
  labels: { source: string },
): Promise<LineLinkCheck> {
  const live = claims.filter((cl): cl is LineLinkClaim => typeof cl.linkId === 'string' && cl.linkId.length > 0);
  if (live.length === 0) return { ok: true };
  const ids = [...new Set(live.map((cl) => cl.linkId))];
  const { data, error } = await sb.from(table).select('id, item_code').in('id', ids);
  if (error) {
    return { ok: false, status: 503, body: { error: 'link_identity_unavailable', reason: `${table}: ${error.message}` } };
  }
  const byId = new Map<string, string | null>();
  for (const r of (data ?? []) as Array<{ id: string; item_code: string | null }>) byId.set(r.id, r.item_code);
  const mismatch = lineLinkItemMismatch(live, byId, labels);
  return mismatch ? { ok: false, status: 409, body: mismatch } : { ok: true };
}
