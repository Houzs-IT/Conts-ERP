/* A draft with no project is deleted; every other quotation is rejected, revised, or cancelled. Cancel is offered on a
 * project-linked draft or a sent quotation only, asks first in plain words with an optional reason, and a cancelled quotation shows
 * when it was cancelled and that it can be restored. Restore is offered on a cancelled one, asks first, and brings it
 * back (owner, 27 Dec 2026). The list finds a cancelled quotation under Cancelled and leaves it out of the open value. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocHeader, QuotationListRow, QuotationStatus, QuotationView } from '../../lib/renovation/api';

const h = vi.hoisted(() => ({
  sent: [] as Array<{ path: string; method: string; body: unknown }>, rows: [] as unknown[], cutAt: null as number | null, view: undefined as unknown,
  asked: [] as Array<{ title: string; body?: unknown; confirmLabel?: string }>, answer: true,
}));

vi.mock('../../vendor/scm/lib/dialog-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/dialog-service')>()),
  serviceConfirm: (opts: { title: string; body?: unknown; confirmLabel?: string }) => { h.asked.push(opts); return Promise.resolve(h.answer); },
}));
vi.mock('../../lib/renovation/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/renovation/api')>()),
  renoSend: (path: string, method: string, body: unknown) => { h.sent.push({ path, method, body }); return Promise.resolve({ status: 'CANCELLED', version: 4 }); },
  useBrands: () => ({ data: { brands: [] } }),
  useQuotations: () => ({ data: { quotations: h.rows, cutAt: h.cutAt }, error: null, isLoading: false, refetch: vi.fn() }),
  useQuotation: () => ({ data: h.view, error: null, isLoading: h.view === undefined }),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true, pageAccess: () => 'full', user: { id: 1 } }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }));
vi.mock('./renovationQuotationPrint', () => ({ QuotationSoPrint: () => null }));
vi.mock('../renovation/renovationPackagePick', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../renovation/renovationPackagePick')>()),
  SaveAsPackageDialog: () => null,
}));

import { PromptProvider } from '../../vendor/scm/components/PromptDialog';
import { QuotationActions, QuotationNotices } from './renovationQuotationChrome';
import { QuotationDrawer, QuotationsList } from '../renovation/QuotationsList';
import { cancelledNotice } from '../renovation/renovationQuotationCancel';

const header: DocHeader = {
  printFormat: 'AMOUNT', attention: '', customerName: 'Mr Tan', building: 'Ava', unitNo: 'A-1', preparedBy: '', docDate: '2026-12-20',
  lastAmended: null, validUntil: null, intro: null, termsNote: '', termTemplateId: null, docDiscountSen: 0, docDiscountLabel: '', promoLines: [],
};

const viewOf = (status: QuotationStatus, more: Partial<QuotationView['quotation']> = {}): QuotationView => ({
  quotation: {
    id: 'q-1', quoteNo: 'QT-2612-005', projectId: null, brandId: null, status, currentRev: 1, acceptedRev: status === 'ACCEPTED' ? 1 : null,
    convertedSoDocNo: null, lockedAt: null, templateId: null, version: 3, createdAt: '2026-12-20T00:00:00Z', ...more,
  },
  revisions: [{ revNo: 1, docNo: 'QT-2612-005', frozenAt: null, createdAt: '2026-12-20T00:00:00Z' }],
  revision: {
    id: 'rev-1', revNo: 1, docNo: 'QT-2612-005', frozenAt: null, header: { ...header }, sections: [], instalments: [],
    totals: { listSen: 0, netSen: 0, docDiscountSen: 0, finalSen: 0, totalDiscountSen: 0, overriddenLines: 0 },
  },
  editable: status === 'DRAFT',
});

const wrap = (ui: ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><PromptProvider>{ui}</PromptProvider></MemoryRouter></QueryClientProvider>,
);

const actions = (view: QuotationView) => wrap(
  <QuotationActions view={view} canQuote editable={view.editable} sections={[]} header={view.revision.header} instalments={[]} brandId={null} onEdit={vi.fn()} />,
);

afterEach(() => { cleanup(); sessionStorage.clear(); h.sent.length = 0; h.rows = []; h.view = undefined; h.asked.length = 0; h.answer = true; });

describe('Cancel quotation', () => {
  it('is offered on a project-linked draft and on a sent quotation', () => {
    actions(viewOf('DRAFT', { projectId: 7 }));
    expect(screen.getByRole('button', { name: 'Cancel quotation' })).toBeTruthy();
    cleanup();
    actions(viewOf('SENT'));
    expect(screen.getByRole('button', { name: 'Cancel quotation' })).toBeTruthy();
  });

  it('is never offered on an accepted, converted, rejected or already cancelled quotation', () => {
    for (const view of [
      viewOf('ACCEPTED'), viewOf('SENT', { lockedAt: '2026-12-21T00:00:00Z', convertedSoDocNo: 'TC-SO-2612-001' }), viewOf('REJECTED'), viewOf('CANCELLED'),
    ]) {
      actions(view);
      expect(screen.queryByRole('button', { name: 'Cancel quotation' })).toBeNull();
      cleanup();
    }
  });

  it('asks first in plain words, and sends the cancel with the reason typed', async () => {
    actions(viewOf('SENT'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel quotation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel quotation QT-2612-005?' });
    expect(dialog.textContent).toContain('It stays in the list under Cancelled, with its number, and no longer counts in the open value.');
    expect(dialog.textContent).toContain('If it was cancelled by mistake, you can restore it later.');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '  Customer went with another contractor ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel quotation' }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0]).toEqual({
      path: '/quotations/q-1/status', method: 'POST', body: { status: 'CANCELLED', version: 3, reason: 'Customer went with another contractor' },
    });
  });

  it('the reason may be left blank; Go back sends nothing', async () => {
    actions(viewOf('DRAFT', { projectId: 7 }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel quotation' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h.sent).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel quotation' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel quotation' }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0]?.body).toEqual({ status: 'CANCELLED', version: 3, reason: null });
  });

  it('a cancelled quotation offers no new revision and says it was cancelled', () => {
    actions(viewOf('CANCELLED'));
    expect(screen.queryByRole('button', { name: /New revision/ })).toBeNull();
    cleanup();
    wrap(<QuotationNotices view={viewOf('CANCELLED')} editable={false} />);
    expect(screen.getByText(cancelledNotice(null))).toBeTruthy();
    expect(screen.queryByText(/start a new revision/)).toBeNull();
  });
});

describe('Restore quotation', () => {
  it('is offered on a cancelled or deleted quotation only', () => {
    actions(viewOf('CANCELLED'));
    expect(screen.getByRole('button', { name: 'Restore quotation' })).toBeTruthy();
    cleanup();
    for (const view of [viewOf('DRAFT'), viewOf('SENT'), viewOf('ACCEPTED'), viewOf('REJECTED'), viewOf('EXPIRED')]) {
      actions(view);
      expect(screen.queryByRole('button', { name: 'Restore quotation' })).toBeNull();
      cleanup();
    }
  });

  it('on a deleted quotation is the only move offered, and says it goes back to Draft', async () => {
    actions(viewOf('DELETED'));
    for (const name of ['Delete', 'Cancel quotation', 'Mark sent', 'Edit', /New revision/]) expect(screen.queryByRole('button', { name })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore quotation' }));
    await waitFor(() => expect(h.sent).toEqual([{ path: '/quotations/q-1/restore', method: 'POST', body: { version: 3 } }]));
    expect(h.asked[0]?.body).toBe('It goes back to Draft, with its lines, revisions and files.');
  });

  it('is not offered on one made into a sales order', () => {
    actions(viewOf('CANCELLED', { lockedAt: '2026-12-21T00:00:00Z', convertedSoDocNo: 'TC-SO-2612-001' }));
    expect(screen.queryByRole('button', { name: 'Restore quotation' })).toBeNull();
  });

  it('asks first, naming the quotation and what restoring means, then sends the restore', async () => {
    actions(viewOf('CANCELLED'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore quotation' }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.asked).toEqual([{
      title: 'Restore quotation QT-2612-005?',
      body: 'It goes back to what it was before it was cancelled, counts in the open value again, and can be sent, accepted or revised as before.',
      confirmLabel: 'Restore quotation',
    }]);
    /* The status it comes back as is the server's to decide, from the cancel's own audit row. */
    expect(h.sent[0]).toEqual({ path: '/quotations/q-1/restore', method: 'POST', body: { version: 3 } });
  });

  it('saying no sends nothing', async () => {
    h.answer = false;
    actions(viewOf('CANCELLED'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore quotation' }));
    await waitFor(() => expect(h.asked).toHaveLength(1));
    expect(h.sent).toHaveLength(0);
  });
});

/* The cancel's audit row, as GET /quotations/:id hands it over (renovation-quotation.ts readCancellation). */
const BY_LEE = { by: 'Lee Wei Siang', on: '2026-12-26', reason: 'made by mistake' };
const AFTER = 'It keeps its number, and Restore quotation puts it back as it was.';
const listRowOf = (view: QuotationView): QuotationListRow => ({
  ...view.quotation, docNo: view.revision.docNo, customerName: 'Mr Tan', building: 'Ava', unitNo: 'A-1', docDate: '2026-12-20',
  printFormat: 'AMOUNT', totalSen: 0, projectCode: null, brandName: null,
});

describe('Delete quotation', () => {
  const button = () => screen.queryByRole('button', { name: 'Delete' });

  it('is offered only on a draft with no project, in place of Cancel', () => {
    actions(viewOf('DRAFT'));
    expect(button()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel quotation' })).toBeNull();
    for (const view of [viewOf('DRAFT', { projectId: 7 }), viewOf('SENT'), viewOf('ACCEPTED'), viewOf('REJECTED'), viewOf('CANCELLED')]) {
      cleanup();
      actions(view);
      expect(button()).toBeNull();
    }
  });

  it('asks first, then deletes; saying no sends nothing', async () => {
    h.answer = false;
    actions(viewOf('DRAFT'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.asked).toHaveLength(1));
    expect(h.asked[0]?.title).toBe('Delete quotation QT-2612-005?');
    expect(h.sent).toHaveLength(0);
    h.answer = true;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.sent).toEqual([{ path: '/quotations/q-1', method: 'DELETE', body: { version: 3 } }]));
  });
});

describe('the banner on a deleted quotation', () => {
  it('says who deleted it, when, and until when it can be restored', () => {
    wrap(<QuotationNotices view={{ ...viewOf('DELETED'), deletion: { by: 'Lee Wei Siang', on: '2026-12-31', restorableUntil: '2027-01-07' } }} editable={false} />);
    expect(screen.getByText('Deleted by Lee Wei Siang on 31/12/2026. It can be restored until 07/01/2027, then it is permanently deleted.')).toBeTruthy();
    expect(screen.queryByText(/start a new revision/)).toBeNull();
  });
});

describe('the banner on a cancelled quotation says who cancelled it, when and why', () => {
  it('in the audit row\'s words, the day as dd/mm/yyyy, the reason only when one was given', () => {
    expect(cancelledNotice(BY_LEE)).toBe(`Cancelled by Lee Wei Siang on 26/12/2026: made by mistake. ${AFTER}`);
    expect(cancelledNotice({ ...BY_LEE, reason: null })).toBe(`Cancelled by Lee Wei Siang on 26/12/2026. ${AFTER}`);
    expect(cancelledNotice({ ...BY_LEE, reason: 'Customer chose another contractor!' }))
      .toBe(`Cancelled by Lee Wei Siang on 26/12/2026: Customer chose another contractor! ${AFTER}`);
    expect(cancelledNotice({ ...BY_LEE, by: null })).toBe(`Cancelled on 26/12/2026: made by mistake. ${AFTER}`);
    expect(cancelledNotice(null)).toBe(`This quotation was cancelled. ${AFTER}`);
  });

  it('on the full page', () => {
    wrap(<QuotationNotices view={{ ...viewOf('CANCELLED'), cancellation: BY_LEE }} editable={false} />);
    expect(screen.getByText(`Cancelled by Lee Wei Siang on 26/12/2026: made by mistake. ${AFTER}`)).toBeTruthy();
  });

  it('on the quick view from the list', () => {
    const view: QuotationView = { ...viewOf('CANCELLED'), cancellation: BY_LEE };
    h.view = view;
    wrap(<QuotationDrawer row={listRowOf(view)} onClose={vi.fn()} />);
    expect(screen.getByText(`Cancelled by Lee Wei Siang on 26/12/2026: made by mistake. ${AFTER}`)).toBeTruthy();
  });

  it('not on the quick view of a quotation that is not cancelled', () => {
    const view = viewOf('SENT');
    h.view = view;
    wrap(<QuotationDrawer row={listRowOf(view)} onClose={vi.fn()} />);
    expect(screen.queryByText(new RegExp(AFTER))).toBeNull();
  });
});

describe('the quotation list', () => {
  const row = (id: string, status: QuotationStatus, totalSen: number): QuotationListRow => ({
    ...viewOf(status).quotation, id, quoteNo: id, docNo: id, customerName: 'Mr Tan', building: 'Ava', unitNo: 'A-1', docDate: '2026-12-20',
    printFormat: 'AMOUNT', totalSen, projectCode: null, brandName: null,
  });

  it('finds a cancelled quotation under Cancelled and leaves it out of the open value', () => {
    h.rows = [row('QT-1', 'DRAFT', 10_000), row('QT-2', 'SENT', 20_000), row('QT-3', 'CANCELLED', 40_000)];
    wrap(<QuotationsList />);
    const open = screen.getByText('Open Value').closest('div')?.parentElement;
    expect(open?.textContent).toContain('300.00');
    expect(open?.textContent).not.toContain('700.00');
    const pill = screen.getByRole('button', { name: /Cancelled/ });
    expect(pill.textContent).toContain('1');
    fireEvent.click(pill);
    expect(screen.queryByText('QT-1')).toBeNull();
    expect(screen.getAllByText('QT-3').length).toBeGreaterThan(0);
  });

  it('leaves a cancelled quotation out of All, its count and the total', () => {
    h.rows = [row('QT-1', 'DRAFT', 10_000), row('QT-2', 'SENT', 20_000), row('QT-3', 'CANCELLED', 40_000)];
    wrap(<QuotationsList />);
    expect(screen.getAllByText('QT-1').length).toBeGreaterThan(0);
    expect(screen.queryByText('QT-3')).toBeNull();
    expect(screen.getByRole('button', { name: /^All/ }).textContent).toContain('2');
    expect(screen.getByText('Total Quotations').closest('div')?.parentElement?.textContent).toContain('2');
  });

  it('shows a deleted quotation only under Deleted', () => {
    h.rows = [row('QT-1', 'DRAFT', 10_000), row('QT-4', 'DELETED', 40_000)];
    wrap(<QuotationsList />);
    expect(screen.queryByText('QT-4')).toBeNull();
    expect(screen.getByRole('button', { name: /^All/ }).textContent).toContain('1');
    fireEvent.click(screen.getByRole('button', { name: /^Deleted/ }));
    expect(screen.queryByText('QT-1')).toBeNull();
    expect(screen.getAllByText('QT-4').length).toBeGreaterThan(0);
  });

  it('says so when older quotations are left out, and only then', () => {
    h.rows = [row('QT-1', 'DRAFT', 10_000)];
    wrap(<QuotationsList />);
    expect(screen.queryByText(/Only the newest/)).toBeNull();
    cleanup();
    h.cutAt = 2000;
    wrap(<QuotationsList />);
    expect(screen.getByText(/Only the newest 2,000 quotations/)).toBeTruthy();
    h.cutAt = null;
  });
});
