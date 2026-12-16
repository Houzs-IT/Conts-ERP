import { describe, expect, it } from 'vitest';
import { readPoSchedule, recordPoPayment } from './renovation-po-schedule';
import type { RenoDb } from './renovation-db';
import type { RenoActor } from './renovation-quotation';

/* A PO for two projects (chew, 16 Dec 2026): RM 300 for project 7 and RM 100 for project 8, its last 25% kept until handover. */
type Line = { project_id: number | null; line_total_sen: number | null };
const TWO: Line[] = [{ project_id: 7, line_total_sen: 30_000 }, { project_id: null, line_total_sen: 0 }, { project_id: 8, line_total_sen: 10_000 }];

const dbOf = (handedOver: number[], lines: Line[] = TWO) => ({
  q: (sql: string, params: unknown[] = []) => Promise.resolve(
    /project_handovers/.test(sql) ? handedOver.includes(Number(params[0])) ? [{ ok: 1 }] : []
      : /v_po_line_projects/.test(sql) ? lines
        : /s\.control_account/.test(sql) ? [{ id: 's', name: 'S', code: '400-S001', control_account: null }]
          : /from scm\.purchase_orders po/.test(sql) ? [{ id: 'p', po_number: 'PO-1', status: 'SUBMITTED', total_sen: 40_000, supplier_id: 's', supplier_name: 'S', line_count: 3, open_lines: 3 }]
            : /from scm\.reno_po_instalments i where/.test(sql) ? [
              { id: 'a', seq: 1, label: 'Mobilise', pct_bp: 7500, amount_sen: 30_000, payable_on: 'ON_CONFIRM', released_at: null, released_by: null, release_note: '', paid_sen: 0 },
              { id: 'b', seq: 2, label: 'Retention', pct_bp: 2500, amount_sen: 10_000, payable_on: 'ON_HANDOVER', released_at: null, released_by: null, release_note: '', paid_sen: 0 },
            ]
              : /from scm\.reno_po_instalments where id/.test(sql) ? [{ purchase_order_id: 'p', label: 'Mobilise' }]
                : /insert into scm\.reno_po_instalment_payments/.test(sql) ? [{ id: 'pay' }] : []),
}) as unknown as RenoDb;

describe('the payment schedule of a PO for several projects', () => {
  const lastOf = async (handedOver: number[], lines?: Line[]) => {
    const view = await readPoSchedule(dbOf(handedOver, lines), 'p', 1);
    return [view.handover, view.instalments[1].payable];
  };

  it('keeps the last payment until every project is handed over', async () => {
    expect(await lastOf([7])).toEqual(['not_handed_over', false]);
    expect(await lastOf([7, 8])).toEqual(['handed_over', true]);
  });

  it('keeps it too when no line has a project', async () => {
    expect(await lastOf([7, 8], [{ project_id: null, line_total_sen: 40_000 }])).toEqual(['unknown', false]);
  });

  it('pays an instalment for each project by what the PO buys there', async () => {
    const chew: RenoActor = { companyId: 1, name: 'Chew', staffId: 'st', docPrefix: 'TC-' };
    const paid = await recordPoPayment(dbOf([]), chew, 'a', { amountSen: 30_000 });
    expect(paid.voucher).toMatchObject({ amountSen: 30_000, projects: [{ projectId: 7, sen: 30_000 }, { projectId: 8, sen: 10_000 }] });
  });
});
