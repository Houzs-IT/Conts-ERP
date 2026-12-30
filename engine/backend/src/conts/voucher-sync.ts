// Conts only (not part of Houzs's code): what finance corrects on a voucher goes back to the payment requests and staff
// claims it pays (chew, 16 Nov 2026: corrected on the Payment voucher, not on the request; "要，同步回去"). Each line of
// the voucher names what it pays (migration 0330); after the voucher is made or its draft edited:
//   a request open and paid by this voucher alone takes its lines (description, amount, department, sub-department,
//     project, unit, account) and their total; what was first asked is kept (asked_lines), as an AP invoice does;
//   a request alone on the voucher takes its payee (and supplier, when the voucher names one);
//   a claim paid back by it takes its lines and total; one with no line left on a draft waits to be paid again.
// A voucher to several payees begins each line with its payee: that name is not carried back.
// Best effort: a failure is logged and never undoes the voucher.
import { staffNames } from './petty-cash-store';
import { requestPayments } from './request-vouchers';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;
const now = () => new Date().toISOString();
const OPEN = new Set(['SUBMITTED', 'PART_PAID']);

type PvLine = { line_no: number; description: string | null; amount_sen: number; department: string; sub_department_id?: string | null; project_id: number | null; unit_id: string | null;
  debit_account_code: string | null; payment_request_id?: string | null; staff_receipt_id?: string | null };

type Money = { amount_sen: number; description?: string | null };
/** The line each line there is now came from, of the lines there were (`had`). Finance splits a line over projects, adds
 *  one below another or at the end, or takes one off (chew, 17 Dec 2026), and what only the old line knew (its job, its
 *  PO, a bill's date; what a voucher line pays) goes where its money went. In turn: a line left as it was (from the top,
 *  from the end, anywhere); one that kept its text; the others in order when as many are left on both sides; else by
 *  money: the line with exactly that much left, with more, with anything, or the line above's. */
export function cameFrom<T extends Money>(nowLines: readonly Money[], had: readonly T[]): Array<T | undefined> {
  const from = nowLines.map(() => -1);
  const left = had.map(h => Number(h.amount_sen));
  const unused = new Set(had.keys());
  const sen = (i: number) => Number(nowLines[i]!.amount_sen);
  const sameText = (i: number, k: number) => (nowLines[i]!.description ?? '') === (had[k]!.description ?? '');
  const asItWas = (i: number, k: number) => unused.has(k) && sen(i) === Number(had[k]!.amount_sen) && sameText(i, k);
  const take = (i: number, k: number) => { from[i] = k; left[k] = Math.max(0, left[k]! - sen(i)); unused.delete(k); };
  const open = () => [...nowLines.keys()].filter(i => from[i]! < 0);
  for (let i = 0; i < nowLines.length && i < had.length && asItWas(i, i); i += 1) take(i, i);
  for (let i = nowLines.length - 1, k = had.length - 1; i >= 0 && k >= 0 && from[i]! < 0 && asItWas(i, k); i -= 1, k -= 1) take(i, k);
  for (const i of open()) {
    const k = [...unused].find(x => asItWas(i, x));
    if (k != null) take(i, k);
  }
  for (const i of open()) {
    const k = nowLines[i]!.description ? left.findIndex((v, x) => v > 0 && sameText(i, x)) : -1;
    if (k >= 0) take(i, k);
  }
  const rest = open();
  if (rest.length === unused.size) [...unused].forEach((k, j) => { take(rest[j]!, k); });
  else if (had.length) {
    for (const i of rest) take(i, [left.indexOf(sen(i)), left.findIndex(v => v > sen(i)), left.findIndex(v => v > 0), from[i - 1] ?? 0].find(k => k >= 0)!);
  }
  return from.map(k => had[k]);
}

/** "Ah Seng · Tiles" back to "Tiles": the payee a voucher to several begins the line with, by any name the one paid goes
 *  by, whatever finance typed as the voucher's own payee. With no name known, what a "Various" voucher put there. */
const unprefixed = (d: string | null, payees: readonly string[], various: boolean): string | null => {
  const at = d ? d.indexOf(' · ') : -1;
  if (!d || at <= 0) return d;
  const plain = (v: string) => v.replace(/\s+/g, ' ').trim().toUpperCase();
  const named = payees.length ? payees.some(p => plain(p) === plain(d.slice(0, at))) : various;
  return named ? d.slice(at + 3) : d;
};
const asLine = (l: PvLine, payees: readonly string[], various: boolean) => ({
  department: l.department, sub_department_id: l.sub_department_id ?? null, unit_id: l.unit_id ?? null, project_id: l.project_id ?? null,
  account_code: l.debit_account_code || null, amount_sen: Number(l.amount_sen), description: unprefixed(l.description, payees, various),
});
const same = (a: Array<ReturnType<typeof asLine>>, b: Array<Record<string, any>>) => a.length === b.length && a.every((x, i) => {
  const y = b[i]!;
  return x.amount_sen === Number(y.amount_sen) && (x.description ?? '') === (y.description ?? '') && String(x.project_id ?? '') === String(y.project_id ?? '')
    && String(x.unit_id ?? '') === String(y.unit_id ?? '') && String(x.sub_department_id ?? '') === String(y.sub_department_id ?? '') && String(x.account_code ?? '') === String(y.account_code ?? '');
});

export async function syncFromVoucherBestEffort(sb: Db, pvId: string): Promise<void> {
  try {
    const { data: pvRow } = await sb.from('payment_vouchers').select('id, status, payee_name, supplier_id, payment_request_id, staff_receipt_id').eq('id', pvId).maybeSingle();
    const pv = pvRow as { id: string; status: string; payee_name: string | null; supplier_id: string | null; payment_request_id: string | null; staff_receipt_id?: string | null } | null;
    if (!pv || pv.status === 'CANCELLED') return;
    const { data: lr } = await sb.from('payment_voucher_lines').select('*').eq('pv_id', pv.id);
    const lines = ((lr ?? []) as PvLine[]).sort((a, b) => Number(a.line_no) - Number(b.line_no));
    /* A voucher for one request or claim names it on the voucher; its lines naming none are that one's. */
    const reqOf = (l: PvLine) => l.payment_request_id ?? (!l.staff_receipt_id ? pv.payment_request_id : null);
    const recOf = (l: PvLine) => l.staff_receipt_id ?? (!l.payment_request_id ? pv.staff_receipt_id ?? null : null);
    const reqIds = [...new Set(lines.map(reqOf).filter((x): x is string => !!x))];
    const recIds = [...new Set(lines.map(recOf).filter((x): x is string => !!x))];
    if (reqIds.length + recIds.length === 0) return;
    const various = /^Various\b/.test(pv.payee_name ?? '');
    const alone = reqIds.length + recIds.length === 1;

    /* A claim every line of which was taken off a draft for several is not paid by it: it waits to be paid again. */
    const { data: tied } = await sb.from('staff_receipts').select('id').eq('payback_pv_id', pv.id).eq('status', 'CHECKED');
    const off = ((tied ?? []) as Array<{ id: string }>).map(r => r.id).filter(id => !recIds.includes(id));
    if (off.length && pv.status === 'DRAFT') {
      const freed = await sb.from('staff_receipts').update({ payback_pv_id: null, updated_at: now() }).in('id', off).eq('payback_pv_id', pv.id);
      if (freed.error) throw new Error(freed.error.message);
    }

    const pays = reqIds.length ? await requestPayments(sb, reqIds) : null;
    for (const q of reqIds) {
      const { data: rr } = await sb.from('payment_requests').select('id, status, payee_name, supplier_id, amount_sen, asked_lines').eq('id', q).maybeSingle();
      const req = rr as { id: string; status: string; payee_name: string; supplier_id: string | null; amount_sen: number; asked_lines: unknown } | null;
      if (!req || !OPEN.has(req.status)) continue;
      const patch: Record<string, unknown> = {};
      /* Its payee, when it is the voucher's only payee. */
      if (alone && pv.payee_name && !various && pv.payee_name !== req.payee_name) Object.assign(patch, { payee_name: pv.payee_name.slice(0, 200) });
      if (alone && pv.supplier_id && pv.supplier_id !== req.supplier_id) Object.assign(patch, { supplier_id: pv.supplier_id, payee_to_check: false });
      /* Its lines, when this voucher alone pays it (a part paid one keeps what the earlier voucher paid). */
      const live = (pays?.vouchers.get(q) ?? []).filter(v => v.status !== 'CANCELLED');
      const mine = lines.filter(l => reqOf(l) === q).map(l => asLine(l, [req.payee_name], various));
      if (live.length === 1 && live[0]!.id === pv.id && mine.length) {
        const { data: had } = await sb.from('payment_request_lines').select('*').eq('request_id', q);
        const current = ((had ?? []) as Array<Record<string, any> & Money>).sort((a, b) => Number(a.sort) - Number(b.sort));
        if (!same(mine, current)) {
          if (req.asked_lines == null) {
            patch.asked_lines = current.map(h => ({ department: h.department, subDepartmentId: h.sub_department_id ?? null, unitId: h.unit_id, maintenanceIssueId: h.maintenance_issue_id,
              projectId: h.project_id, amountSen: Number(h.amount_sen), description: h.description }));
            patch.asked_amount_sen = Number(req.amount_sen);
          }
          patch.amount_sen = mine.reduce((n, l) => n + l.amount_sen, 0);
          const gone = await sb.from('payment_request_lines').delete().eq('request_id', q);
          if (gone.error) throw new Error(gone.error.message);
          /* A maintenance job a line named, and a bill's date, stay with the money it asked. */
          const from = cameFrom(mine, current);
          const ins = await sb.from('payment_request_lines').insert(mine.map((l, i) => ({ ...l, maintenance_issue_id: from[i]?.maintenance_issue_id ?? null, bill_date: from[i]?.bill_date ?? null, sort: i, request_id: q })));
          if (ins.error) {
            await sb.from('payment_request_lines').insert(current.map(({ id: _i, ...l }) => l));
            throw new Error(ins.error.message);
          }
        }
      }
      if (Object.keys(patch).length) await sb.from('payment_requests').update({ ...patch, updated_at: now() }).eq('id', q);
    }

    const names = recIds.length ? await staffNames(sb) : new Map<string, string>();
    for (const id of recIds) {
      const { data: rr } = await sb.from('staff_receipts').select('id, status, payback_pv_id, submitter_user_id, payee_account_name').eq('id', id).maybeSingle();
      const rec = rr as { id: string; status: string; payback_pv_id: string | null; submitter_user_id?: string | null; payee_account_name?: string | null } | null;
      if (!rec || rec.payback_pv_id !== pv.id || rec.status !== 'CHECKED') continue;
      /* Who it is paid to: the person, or the name on the account the claim gives (claimPayee in petty-cash-routes.ts). */
      const payees = [names.get(String(rec.submitter_user_id ?? '')), rec.payee_account_name].filter((x): x is string => !!x);
      const mine = lines.filter(l => recOf(l) === id).map(l => asLine(l, payees, various));
      const { data: had } = await sb.from('staff_receipt_lines').select('*').eq('receipt_id', id);
      const current = ((had ?? []) as Array<Record<string, any> & Money>).sort((a, b) => Number(a.sort) - Number(b.sort));
      if (!mine.length || same(mine, current)) continue;
      const gone = await sb.from('staff_receipt_lines').delete().eq('receipt_id', id);
      if (gone.error) throw new Error(gone.error.message);
      /* Its job and the order it paid for stay with the money: each part of a line split over projects is for the same PO. */
      const from = cameFrom(mine, current);
      const ins = await sb.from('staff_receipt_lines').insert(mine.map((l, i) => ({ ...l, maintenance_issue_id: from[i]?.maintenance_issue_id ?? null,
        purchase_order_id: from[i]?.purchase_order_id ?? null, production_order_id: from[i]?.production_order_id ?? null, sort: i, receipt_id: id })));
      if (ins.error) {
        await sb.from('staff_receipt_lines').insert(current.map(({ id: _i, ...l }) => l));
        throw new Error(ins.error.message);
      }
      await sb.from('staff_receipts').update({ amount_sen: mine.reduce((n, l) => n + l.amount_sen, 0), updated_at: now() }).eq('id', id);
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(`[claims] voucher ${pvId} did not carry back to its requests:`, (e as Error).message);
  }
}
