import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from '../../components/Modal';
import { Button } from '../../components/Button';
import { Select } from '../../components/Select';
import { MoneyInput, DateField } from '../../components/inputs';
import { MoneyText } from '../../components/MoneyText';
import Icon from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { useApi } from '../../lib/useApi';
import { api, ApiFailure, downloadFile, errorMessage, notifyFailure } from '../../lib/api';
import { monthLabel, rm, buildingName } from '../../lib/format';
import { cx } from '../../lib/design-tokens';
import { PAYERS } from '../../lib/revenueModel';
import { Field } from '../../components/Field';
import { receiptRequired } from '../../lib/receipts';
import { requestsNote, sendUtilityRequests, type ToPay } from '../../lib/utilityRequests';
import { paidAlready } from '../../lib/utilityReplace';

/** A month's utility bills by account number across an owner's units, entered from one screen (the owner page). One
 *  bill at a time is "Add a bill" (Costs.tsx BillModal), which records the same expense row. Money flows one way: an
 *  expense is recorded to its unit; the statement deducts it only when the owner pays it. */

export interface UnitChoice { id: string; label: string }

const lastDayOf = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

function Sheet({ title, sub, onClose, footer, children, wide }: { title: string; sub?: string; onClose: () => void; footer: ReactNode; children: ReactNode; wide?: boolean }) {
  return <Modal title={title} sub={sub} onClose={onClose} footer={footer} width={wide ? 720 : 500}>{children}</Modal>;
}

interface UtilityRow {
  accountId: string; unitId: string; unitLabel: string; kind: string; kindLabel: string; accountNo: string; provider: string | null;
  expenseId: string | null; amount: number | null; chargeTo: string | null; receiptDocumentId: string | null; recordedElsewhere: boolean;
  /** The statement that deducts the bill entered here: a later month when its own was final, or is before the unit's
   *  contract. */
  deductMonth?: string | null; rolled?: boolean;
  /** "Owner paid this bill" on the bill entered, and the payment request it went out on (then it is not replaced here,
   *  unless the request came back: withdrawn, or rejected with its reason; chew, 13 Nov 2026). */
  ownerPaid?: boolean; paymentRequestNo?: string | null; paymentRequestStatus?: string | null; paymentRequestReason?: string | null;
  /** Scanned and split at the contract (or record only): never changed here, also once its request came back. */
  splitScan?: boolean;
}
interface BareUnit { unitId: string; unitLabel: string; recorded?: { kind: string; kindLabel: string; amount: number; deductMonth?: string; rolled?: boolean }[] }
/** A bill typed for a unit with no account number on file: recorded with no reference (POST rows with unitId + kind). */
interface LooseLine { key: string; unitId: string; kind: string; amount: number | null; payer: string; file: File | null; ownerPaid?: boolean }

const ACCOUNT_KINDS = [{ value: 'electricity', label: 'Electricity' }, { value: 'water', label: 'Water' }, { value: 'internet', label: 'Wi-Fi' }, { value: 'sewerage', label: 'IndahWater' }];

/** A month's utility bills, one line per account number on the owner's (or the unit's, or every) unit. A bill the owner
 *  pays goes in with its receipt (src/lib/receipts.ts); one already on file for that bill is kept. Units with no
 *  account number on file are listed under the bills and take a bill too, so none is left out of the month. */
export function UtilitiesModal({ ownerId, unitId, month: initial, onClose, onSaved }: { ownerId?: string; unitId?: string; month: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [month, setMonth] = useState(initial);
  const scope = ownerId ? `&ownerId=${encodeURIComponent(ownerId)}` : unitId ? `&unitId=${encodeURIComponent(unitId)}` : '';
  const { data, loading, error, reload } = useApi<{ data: UtilityRow[]; unitsWithoutAccount?: BareUnit[]; rollsTo?: Record<string, string>; rollsWhy?: Record<string, 'contract' | 'final' | 'locked'> }>(`/expenses/utilities?month=${month}${scope}`);
  // Units whose bills for this month are deducted on a later statement.
  const rollsTo = data?.rollsTo ?? {};
  const rollMonths = [...new Set(Object.values(rollsTo))].sort();
  // Why: the month is before the unit's contract, it is final, or its deductions are locked (owner statement close).
  const why = (reason: string) => Object.keys(rollsTo).filter(u => data?.rollsWhy?.[u] === reason).length;
  const beforeN = why('contract'), lockedN = why('locked'), finalN = Object.keys(rollsTo).length - beforeN - lockedN;
  const units = (n: number) => (n === 1 ? 'one unit' : `${n} units`);
  const rollReason = [beforeN ? `${monthLabel(month)} is before the contract of ${units(beforeN)}` : '', lockedN ? `${monthLabel(month)} deductions are locked for ${units(lockedN)}` : '', finalN ? `${monthLabel(month)} is final for ${units(finalN)}` : ''].filter(Boolean).join(', and ');
  const [amounts, setAmounts] = useState<Record<string, number | null>>({});
  const [payers, setPayers] = useState<Record<string, string>>({});
  const [receipts, setReceipts] = useState<Record<string, File | null>>({});
  const [paidBy, setPaidBy] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [billDate, setBillDate] = useState(lastDayOf(initial));
  useEffect(() => { setAmounts({}); setPayers({}); setReceipts({}); setPaidBy({}); setRowErrors({}); setBillDate(lastDayOf(month)); }, [month]);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(billDate) && billDate.startsWith(month);
  const rows = data?.data ?? [];
  const bare = data?.unitsWithoutAccount ?? [];
  const [loose, setLoose] = useState<LooseLine[]>([]);
  // One empty line per unit without an account, on the first bill kind it has nothing recorded for this month.
  useEffect(() => {
    setLoose((data?.unitsWithoutAccount ?? []).flatMap(u => {
      const kind = ACCOUNT_KINDS.find(k => !u.recorded?.some(x => x.kind === k.value))?.value;
      return kind ? [{ key: `${u.unitId}:${kind}`, unitId: u.unitId, kind, amount: null, payer: 'owner', file: null }] : [];
    }));
  }, [data]);
  const looseEntered = loose.filter(l => (l.amount ?? 0) > 0);
  const looseMissing = looseEntered.filter(l => receiptRequired(l.kind, l.payer) && !l.file);
  // A bill already sent for payment stays as it is (SOP 3.10): shown, not entered again. One whose request came back is
  // fixed here and keeps the request, which goes to finance again with Send again on Utility bills (chew, 13 Nov 2026).
  const cameBack = (r: UtilityRow) => r.paymentRequestStatus === 'WITHDRAWN' || r.paymentRequestStatus === 'REJECTED';
  // Finance rejected it as paid already: Utility bills does not list it to be sent again (owner, 30 Dec 2026).
  const paid = (r: UtilityRow) => paidAlready({ status: r.paymentRequestStatus ?? '', reason: r.paymentRequestReason });
  // A scanned bill split at the contract stays as it is even then: a new entry would drop its owner line (review).
  const fixed = (r: UtilityRow) => r.recordedElsewhere || (!!r.paymentRequestNo && (!cameBack(r) || !!r.splitScan));
  const value = (r: UtilityRow): number | null => r.accountId in amounts ? amounts[r.accountId] : (r.amount != null && !r.recordedElsewhere ? r.amount : null);
  const payer = (r: UtilityRow) => payers[r.accountId] ?? r.chargeTo ?? 'owner';
  const ownerPaid = (r: UtilityRow) => paidBy[r.accountId] ?? r.ownerPaid ?? false;
  // A bill on a request that came back goes only when it was changed here; one left alone stays exactly as it was (review).
  const touched = (r: UtilityRow) => r.accountId in amounts || r.accountId in payers || r.accountId in paidBy || !!receipts[r.accountId];
  const entered = rows.filter(r => !fixed(r) && (value(r) ?? 0) > 0 && (!cameBack(r) || touched(r)));
  const needsReceipt = (r: UtilityRow) => receiptRequired(r.kind, payer(r)) && !receipts[r.accountId] && !r.receiptDocumentId;
  const missing = [...entered.filter(needsReceipt), ...looseMissing];
  const count = entered.length + looseEntered.length;
  // How many bills of the month still have no amount, typed here or recorded before (finance, 26 Oct 2026).
  const lines = rows.length + loose.length;
  const toFill = lines - rows.filter(r => fixed(r) || (value(r) ?? 0) > 0).length - looseEntered.length;

  async function save() {
    setBusy(true); setRowErrors({});
    try {
      const uploaded: Record<string, string> = {};
      for (const x of entered) {
        const file = receipts[x.accountId];
        if (!file || !receiptRequired(x.kind, payer(x))) continue;
        const fd = new FormData();
        fd.append('file', file); fd.append('unitId', x.unitId); fd.append('kind', 'receipt');
        uploaded[x.accountId] = (await api.post<{ id: string }>('/documents', fd)).id;
      }
      for (const l of looseEntered) {
        if (!l.file || !receiptRequired(l.kind, l.payer)) continue;
        const fd = new FormData();
        fd.append('file', l.file); fd.append('unitId', l.unitId); fd.append('kind', 'receipt');
        uploaded[`${l.unitId}:${l.kind}`] = (await api.post<{ id: string }>('/documents', fd)).id;
      }
      const r = await api.post<{ saved: number; locked: string[]; recordedElsewhere: string[]; requested?: string[]; rolled?: { key: string; deductMonth: string }[]; toPay?: ToPay[]; scanned?: string[] }>('/expenses/utilities', {
        month, date: billDate, rows: [
          ...entered.map(x => ({ accountId: x.accountId, amount: value(x), chargeTo: payer(x), receiptDocumentId: uploaded[x.accountId] ?? null, ownerPaid: ownerPaid(x) })),
          ...looseEntered.map(l => ({ unitId: l.unitId, kind: l.kind, amount: l.amount, chargeTo: l.payer, receiptDocumentId: uploaded[`${l.unitId}:${l.kind}`] ?? null, ownerPaid: !!l.ownerPaid })),
        ],
      });
      // The bills the company pays go to finance, one payment request per provider (as on Scan bills).
      const requests = await sendUtilityRequests(r.toPay);
      const sentNote = requestsNote(requests);
      const skipped = r.locked.length + r.recordedElsewhere.length + (r.requested?.length ?? 0) + (r.scanned?.length ?? 0) + requests.failed.length;
      const late = r.rolled ?? [];
      const lateNote = late.length ? `${late.length} ${late.length === 1 ? 'goes' : 'go'} on the ${[...new Set(late.map(x => monthLabel(x.deductMonth)))].join(' or ')} statement. ` : '';
      toast({ tone: skipped ? 'warning' : 'success', title: `${r.saved} ${r.saved === 1 ? 'bill' : 'bills'} recorded for ${monthLabel(month)}.`,
        body: `${lateNote}${r.locked.length ? `${r.locked.length} skipped: already on a final statement. ` : ''}${r.recordedElsewhere.length ? `${r.recordedElsewhere.length} already recorded another way. ` : ''}${r.requested?.length ? `${r.requested.length} skipped: already sent for payment. ` : ''}${r.scanned?.length ? `${r.scanned.length} not changed: scanned and split at the contract. ` : ''}${sentNote}`.trim() || 'Owner-paid bills go on the owner statement with their receipts.' });
      onSaved(); onClose();
    } catch (e) {
      if (e instanceof ApiFailure && e.fields) setRowErrors(e.fields);
      toast({ tone: 'critical', title: 'Bills were not recorded.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  const step = (by: number) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + by, 1)); setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`); };
  const disabledReason = !dateOk ? `Pick a bill date in ${monthLabel(month)}`
    : !count ? 'Enter at least one bill'
    : `Attach the receipt for each bill the owner pays (${missing.length} missing)`;
  return (
    <Sheet wide title="Monthly utility bills" sub="One line per account number. Enter the bill amount and attach its receipt; empty lines are skipped. Re-entering a month replaces what was entered here, except bills already sent for payment. Bills the company pays go to finance as a payment request." onClose={onClose}
      footer={<><Button size="sm" variant="secondary" onClick={onClose}>Cancel</Button><Button size="sm" variant="primary" loading={busy} disabled={!count || !dateOk || missing.length > 0} disabledReason={disabledReason} onClick={() => void save()}>Record {count || ''} {count === 1 ? 'bill' : 'bills'}</Button></>}>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Previous month" onClick={() => step(-1)} className="w-[34px] h-[34px] grid place-items-center rounded-control bg-card border border-solid border-line cursor-pointer text-muted-ink"><Icon name="ChevronLeft" size="sm" /></button>
        <span className="text-copy font-semibold min-w-[96px] text-center">{monthLabel(month)}</span>
        <button type="button" aria-label="Next month" onClick={() => step(1)} className="w-[34px] h-[34px] grid place-items-center rounded-control bg-card border border-solid border-line cursor-pointer text-muted-ink"><Icon name="ChevronRight" size="sm" /></button>
        {data && lines > 0 && (
          <span role="status" className={toFill ? 'text-copy font-semibold text-warning' : 'text-copy font-semibold text-success'}>
            {toFill ? `${toFill} of ${lines} ${lines === 1 ? 'bill' : 'bills'} still to fill` : `All ${lines} ${lines === 1 ? 'bill' : 'bills'} filled`}
          </span>
        )}
      </div>
      {rollMonths.length > 0 && (
        <div role="note" className="text-copy rounded-control border border-solid border-line bg-muted px-3 py-2">
          {rollReason}. Bills entered for {Object.keys(rollsTo).length === 1 ? 'it' : 'them'} will be deducted on the {rollMonths.map(m => monthLabel(m)).join(' or ')} statement.
        </div>
      )}
      <div className="w-[220px] max-w-full">
        <DateField label="Bill date" value={billDate} onChange={setBillDate} min={`${month}-01`} max={lastDayOf(month)}
          error={dateOk ? undefined : `A bill date in ${monthLabel(month)} is required.`} help="Every bill entered here carries this date." />
      </div>
      {loading && !data ? <div className="text-copy text-muted-ink">Loading accounts…</div>
        : error ? <div className="text-copy text-critical">{error}</div>
        : <>
          {rows.length > 0 && (
            <div className="shrink-0 border border-solid border-line rounded-card overflow-hidden">
              {rows.map(r => {
                const amount = value(r);
                const owes = !fixed(r) && (amount ?? 0) > 0 && receiptRequired(r.kind, payer(r));
                return (
                  <div key={r.accountId} className="grid grid-cols-[minmax(0,1fr)_112px] sm:grid-cols-[minmax(0,1fr)_120px_140px_150px] gap-x-3 gap-y-2 items-center py-[10px] px-3 [border-bottom:1px_solid_var(--color-line-soft)] last:border-b-0">
                    <div className="flex flex-col min-w-0">
                      <span className="text-copy font-medium truncate" title={r.unitLabel}>{buildingName(r.unitLabel)}</span>
                      <span className="text-meta text-muted-ink truncate">{r.kindLabel} · {r.accountNo}{r.provider ? ` · ${r.provider}` : ''}{r.recordedElsewhere ? ' · already recorded' : r.paymentRequestNo ? ` · ${cameBack(r) ? (r.paymentRequestStatus === 'REJECTED' ? 'rejected' : 'withdrawn') : 'sent for payment'} (${r.paymentRequestNo})` : r.expenseId ? ' · entered here' : ''}{r.rolled && r.deductMonth ? ` · deducted ${monthLabel(r.deductMonth)}` : !r.expenseId && rollsTo[r.unitId] ? ` · will be deducted ${monthLabel(rollsTo[r.unitId])}` : ''}</span>
                      {cameBack(r) && (
                        <span className="text-meta text-warning">
                          {r.paymentRequestReason ? `Finance: ${r.paymentRequestReason}. ` : ''}
                          {paid(r) ? 'It is paid already, so there is nothing to send again.' : r.splitScan
                            ? 'Scanned and split at the contract, so it is not changed here: scan the bill again on Scan bills, and it takes this one\'s place.'
                            : 'Fix the bill and save, then use Send again on Utility bills (By payment request).'}
                        </span>
                      )}
                    </div>
                    {fixed(r) ? (
                      <MoneyText sen={r.amount ?? 0} mode="exact" tone="muted" className="text-copy text-right" />
                    ) : (
                      <MoneyInput aria-label={`${r.kindLabel} ${r.accountNo} amount in ringgit`}
                        valueSen={amount} onChangeSen={sen => setAmounts(a => ({ ...a, [r.accountId]: sen }))} className="field-input h-[38px]! min-w-0 text-right tabular-nums" />
                    )}
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      {!fixed(r) && <Select size="sm" label={`Who pays ${r.kindLabel} ${r.accountNo}`} className="w-full" value={payer(r)}
                        onChange={v => setPayers(p => ({ ...p, [r.accountId]: v }))} options={PAYERS.map(p => ({ value: p.value, label: p.label }))} />}
                    </div>
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      {!fixed(r) && (
                        <RowReceipt label={`${r.kindLabel} ${r.accountNo}`} file={receipts[r.accountId] ?? null} onPick={f => setReceipts(x => ({ ...x, [r.accountId]: f }))}
                          existing={r.receiptDocumentId} needed={owes && needsReceipt(r)} error={rowErrors[r.accountId]} />
                      )}
                    </div>
                    {!fixed(r) && (amount ?? 0) > 0 && (
                      <OwnerPaidTick label={`${r.kindLabel} ${r.accountNo}`} checked={ownerPaid(r)} onChange={v => setPaidBy(p => ({ ...p, [r.accountId]: v }))} />
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {rows.length === 0 && bare.length === 0 && <div className="text-copy text-muted-ink">No units here.</div>}
          {bare.length > 0 && <NoAccountUnits units={bare} lines={loose} setLines={setLoose} errors={rowErrors} onAdded={reload} />}
        </>}
    </Sheet>
  );
}

/** "Owner paid this bill" (chew, 5 Nov 2026; SOP 3.10, as on Scan bills): the bill is shared as usual and the full
 *  amount goes back to the owner as O2; no payment request goes out for it. */
export function OwnerPaidTick({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="col-span-full inline-flex items-center gap-2 text-meta text-ink cursor-pointer select-none">
      <input type="checkbox" aria-label={`Owner paid this bill: ${label}`} checked={checked} onChange={e => onChange(e.target.checked)} />
      Owner paid this bill <span className="text-muted-ink">(given back as O2; no payment request)</span>
    </label>
  );
}

/** The receipt of one line: a new file picked here, the one already on that month's bill, or "Attach receipt". */
function RowReceipt({ label, file, onPick, existing, needed, error }: {
  label: string; file: File | null; onPick: (f: File | null) => void; existing: string | null; needed: boolean; error?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const LINK = 'p-0 bg-transparent border-none cursor-pointer text-meta underline [font-family:inherit] whitespace-nowrap';
  return (
    <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap min-w-0">
      {file ? (
        <>
          <span className="inline-flex items-center gap-1 text-meta text-ink min-w-0"><Icon name="Paperclip" size="sm" /><span className="truncate max-w-[110px]" title={file.name}>{file.name}</span></span>
          <button type="button" aria-label={`Remove the receipt for ${label}`} onClick={() => onPick(null)} className={cx(LINK, 'text-muted-ink')}>Remove</button>
        </>
      ) : existing ? (
        <>
          <button type="button" onClick={() => downloadFile(`/documents/${existing}/download`).catch(notifyFailure)} className={cx(LINK, 'text-gold-ink')}>Receipt on file</button>
          <button type="button" onClick={() => input.current?.click()} className={cx(LINK, 'text-muted-ink')}>Replace</button>
        </>
      ) : (
        <>
          {needed && <span className="text-meta text-warning font-medium whitespace-nowrap">Receipt needed</span>}
          <button type="button" aria-label={`Attach the receipt for ${label}`} onClick={() => input.current?.click()} className={cx(LINK, 'text-ink')}>Attach receipt</button>
        </>
      )}
      {error && <span className="basis-full text-meta text-critical">{error}</span>}
      <input ref={input} type="file" accept="image/*,application/pdf" hidden onChange={e => { onPick(e.target.files?.[0] ?? null); e.target.value = ''; }} />
    </div>
  );
}

/** Units with no utility account number on file: listed so none is missed in the month. A bill goes in here as on an
 *  account line (bill, amount, who pays, receipt), recorded with no account number; "Add account" saves the number for
 *  next time. */
function NoAccountUnits({ units, lines, setLines, errors, onAdded }: {
  units: BareUnit[]; lines: LooseLine[]; setLines: (f: (l: LooseLine[]) => LooseLine[]) => void; errors: Record<string, string>; onAdded: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const patch = (key: string, p: Partial<LooseLine>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...p, key: p.kind ? `${l.unitId}:${p.kind}` : l.key } : l)));
  const kindLabel = (k: string) => ACCOUNT_KINDS.find(x => x.value === k)?.label ?? k;
  return (
    <div className="shrink-0 flex flex-col gap-2">
      <span className="text-meta font-medium text-muted-ink">No account on file · {units.length} {units.length === 1 ? 'unit' : 'units'}</span>
      <div className="border border-solid border-line rounded-card overflow-hidden">
        {units.map(u => {
          const mine = lines.filter(l => l.unitId === u.unitId);
          const taken = new Set([...(u.recorded ?? []).map(x => x.kind), ...mine.map(l => l.kind)]);
          const nextKind = ACCOUNT_KINDS.find(k => !taken.has(k.value))?.value;
          return (
            <div key={u.unitId} className="py-[10px] px-3 flex flex-col gap-2 [border-bottom:1px_solid_var(--color-line-soft)] last:border-b-0">
              <span className="flex flex-col min-w-0">
                <span className="text-copy font-medium truncate" title={u.unitLabel}>{buildingName(u.unitLabel)}</span>
                <span className="text-meta text-muted-ink">
                  No account on file, a bill can still go in.
                  {(u.recorded ?? []).length > 0 && ` Already recorded this month: ${u.recorded!.map(x => `${kindLabel(x.kind)} ${rm(x.amount)}${x.rolled && x.deductMonth ? ` (deducted ${monthLabel(x.deductMonth)})` : ''}`).join(', ')}.`}
                </span>
              </span>
              {mine.map(l => {
                const owes = (l.amount ?? 0) > 0 && receiptRequired(l.kind, l.payer);
                const what = `${buildingName(u.unitLabel)} ${kindLabel(l.kind)}`;
                return (
                  <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_112px] sm:grid-cols-[minmax(0,1fr)_120px_140px_150px] gap-x-3 gap-y-2 items-center">
                    <Select size="sm" label={`Which bill for ${buildingName(u.unitLabel)}`} className="w-full" value={l.kind}
                      onChange={v => patch(l.key, { kind: v })} options={ACCOUNT_KINDS.filter(k => k.value === l.kind || !taken.has(k.value))} />
                    <MoneyInput aria-label={`${what} amount in ringgit`} valueSen={l.amount} onChangeSen={sen => patch(l.key, { amount: sen })}
                      className="field-input h-[38px]! min-w-0 text-right tabular-nums" />
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      <Select size="sm" label={`Who pays ${what}`} className="w-full" value={l.payer} onChange={v => patch(l.key, { payer: v })}
                        options={PAYERS.map(p => ({ value: p.value, label: p.label }))} />
                    </div>
                    <div className="col-span-2 sm:col-span-1 min-w-0">
                      <RowReceipt label={what} file={l.file} onPick={f => patch(l.key, { file: f })} existing={null} needed={owes && !l.file} error={errors[l.key]} />
                    </div>
                    {(l.amount ?? 0) > 0 && <OwnerPaidTick label={what} checked={!!l.ownerPaid} onChange={v => patch(l.key, { ownerPaid: v })} />}
                  </div>
                );
              })}
              <div className="flex items-center gap-4 flex-wrap">
                {nextKind && (
                  <button type="button" onClick={() => setLines(ls => [...ls, { key: `${u.unitId}:${nextKind}`, unitId: u.unitId, kind: nextKind, amount: null, payer: 'owner', file: null }])}
                    className="p-0 bg-transparent border-none cursor-pointer text-meta font-medium text-gold-ink [font-family:inherit]">Another bill for this unit</button>
                )}
                {open !== u.unitId && (
                  <button type="button" onClick={() => setOpen(u.unitId)}
                    className="p-0 bg-transparent border-none cursor-pointer text-meta font-medium text-ink underline [font-family:inherit]">Add account number</button>
                )}
              </div>
              {open === u.unitId && <AddAccountForm unitId={u.unitId} unitLabel={u.unitLabel} onCancel={() => setOpen(null)} onAdded={() => { setOpen(null); onAdded(); }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AddAccountForm({ unitId, unitLabel, onCancel, onAdded }: { unitId: string; unitLabel: string; onCancel: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState('electricity');
  const [accountNo, setAccountNo] = useState('');
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function save() {
    if (!accountNo.trim() || busy) return;
    setBusy(true); setFields({});
    try {
      await api.post('/expenses/utility-accounts', { unitId, kind, accountNo: accountNo.trim(), provider: provider.trim() || null });
      toast({ tone: 'success', title: 'Account added.', body: `${buildingName(unitLabel)} now has a line for its ${ACCOUNT_KINDS.find(k => k.value === kind)?.label ?? kind} bill.` });
      onAdded();
    } catch (e) {
      if (e instanceof ApiFailure && e.fields) setFields(e.fields);
      toast({ tone: 'critical', title: 'Account was not added.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)] gap-2 items-start">
      <Select showLabel size="md" label="Bill" value={kind} onChange={setKind} options={ACCOUNT_KINDS} />
      <Field label="Account number" placeholder="From the bill" maxLength={60} value={accountNo} onChange={e => setAccountNo(e.target.value)} error={fields.accountNo} />
      <Field label="Provider (optional)" placeholder="e.g. TNB" maxLength={60} value={provider} onChange={e => setProvider(e.target.value)} error={fields.provider} />
      <div className="sm:col-span-3 flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" loading={busy} disabled={!accountNo.trim()} disabledReason="Enter the account number" onClick={() => void save()}>Add account</Button>
      </div>
    </div>
  );
}
