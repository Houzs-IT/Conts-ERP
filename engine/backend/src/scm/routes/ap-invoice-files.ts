import { scopeToCompany } from '../lib/companyScope';
import { makeDocFileHandlers, type DocFilesSpec } from '../lib/doc-files';

type Row = Record<string, any>;

export const AP_INVOICE_FILES: DocFilesSpec = {
  table: 'acc_ap_invoice_files',
  fkColumn: 'ap_invoice_id',
  keyPrefix: 'ap-invoice-files',
  writePerms: ['scm.payment_voucher.create', 'scm.payment_voucher.write'],
  load: async (c: any) => {
    const sb = c.get('supabase');
    const { data, error } = await scopeToCompany(
      sb.from('ap_invoices').select('id, invoice_number, status, company_id').eq('id', c.req.param('id')), c,
    ).maybeSingle();
    if (error) return { resp: c.json({ error: 'load_failed', reason: error.message }, 500) };
    if (!data) return { resp: c.json({ error: 'not_found', message: 'That AP invoice is not in the company you are working in.' }, 404) };
    const inv = data as Row;
    return { doc: { id: String(inv.id), closed: inv.status === 'CANCELLED', locked: inv.status !== 'DRAFT' && inv.status !== 'CANCELLED' } };
  },
  closedRefusal: { error: 'invoice_cancelled', message: 'A cancelled bill takes no more evidence.' },
  lockedRefusal: { error: 'evidence_locked', message: 'The bill is posted — its evidence stays.' },
};

const handlers = makeDocFileHandlers(AP_INVOICE_FILES);
export const uploadApInvoiceFileHandler = handlers.upload;
export const listApInvoiceFilesHandler = handlers.list;
export const streamApInvoiceFileHandler = handlers.stream;
export const deleteApInvoiceFileHandler = handlers.remove;
export const reorderApInvoiceFilesHandler = handlers.reorder;
