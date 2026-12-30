/* May this supplier invoice owe money for these receipt lines? Ported from Houzs #6191: a receipt cancelled after the
   draft invoice was saved has already taken its goods out of stock again, and confirming the draft owed the supplier for
   them. A receipt still in Draft received nothing yet. CLOSED is a finished receipt and stays billable. */
import { scopeToCompanyId } from './companyScope';
import { chunkIn } from './paginate-all';

type Refusal = { status: 409; body: { error: 'grn_not_posted'; message: string; grnNumbers: string[] } }
  | { status: 503; body: { error: 'lookup_failed'; message: string; reason: string } };

const NOT_RECEIVED = new Set(['DRAFT', 'CANCELLED']);

export async function unreceivedGrnRefusal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST-shaped client, as in the routes.
  sb: any,
  companyId: number,
  grnItemIds: ReadonlyArray<string | null>,
): Promise<Refusal | null> {
  const unread = (reason: string): Refusal => ({
    status: 503,
    body: { error: 'lookup_failed', message: 'Could not check that the goods on this invoice were received, so it was not confirmed. Please try again.', reason },
  });
  const ids = [...new Set(grnItemIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return null;
  const items = await chunkIn<{ grn_id: string | null }>(ids, (batch, from, to) =>
    scopeToCompanyId(sb.from('grn_items').select('id, grn_id').in('id', batch), companyId).order('id').range(from, to));
  if (items.error) return unread(`grn_items: ${items.error.message}`);
  const grnIds = [...new Set(items.data.map((r) => r.grn_id).filter((x): x is string => !!x))];
  const grns = await chunkIn<{ grn_number: string | null; status: string | null }>(grnIds, (batch, from, to) =>
    scopeToCompanyId(sb.from('grns').select('id, grn_number, status').in('id', batch), companyId).order('id').range(from, to));
  if (grns.error) return unread(`grns: ${grns.error.message}`);
  const grnNumbers = grns.data
    .filter((g) => NOT_RECEIVED.has(String(g.status ?? '').trim().toUpperCase()))
    .map((g) => g.grn_number ?? '(no number)')
    .sort();
  if (grnNumbers.length === 0) return null;
  return {
    status: 409,
    body: {
      error: 'grn_not_posted',
      message: `This invoice bills goods from ${grnNumbers.join(', ')}, which ${grnNumbers.length === 1 ? 'is' : 'are'} cancelled or still a draft. `
        + 'Those goods are not in stock, so the invoice was not confirmed. Remove those lines, or cancel this invoice.',
      grnNumbers,
    },
  };
}
