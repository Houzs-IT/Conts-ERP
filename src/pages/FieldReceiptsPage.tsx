import { useRef, useState } from 'react';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { StaleBanner } from '../components/DataState';
import { SearchSelect, Select } from '../components/Select';
import { Field } from '../components/Field';
import { MoneyInput, DateField } from '../components/inputs';
import { FileDropRow } from '../components/Attachments';
import { ChoiceChips } from '../components/ChoiceChips';
import { ClaimBankFields, useSavedBank } from '../components/ops/ClaimBankFields';
import { useBookedBefore } from '../components/ops/BookedBefore';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/useApi';
import { api, errorMessage } from '../lib/api';
import { rm, todayMyt, buildingName } from '../lib/format';
import { usePortalText, usePortalDates, wordFor } from '../lib/portalI18n';
import {
  bankProblem, postWithFiles, readReceipt, readRequestBill, receiptFileHref, sendFormalInvoice, thisMonthMyt,
  type ClaimBank, type Me, type MyFloat, type PaymentRequest, type Receipt,
} from '../lib/claims';
import { owedFileHref, owedItems, type InvoicesOwed, type OwedItem } from '../lib/invoiceOwed';
import { smallerPhotos } from '../lib/smallerPhoto';

/* ------------------------------------------------------------------ *
 * Portal > Receipts (finance, 28-29 Oct 2026; SOP 6): a cleaner or technician who paid for something for work hands
 * the receipt in from the phone, and sees what became of it. Three ways (chew, 12 Nov 2026): Petty Cash (Claim), the
 * default; Direct Claim to Me, paid back by finance to the bank confirmed on the claim; Direct Pay to Supplier, a payment
 * request finance pays to the supplier named on the bill. A job's own claim is handed in on the job (FieldRepairsPage).
 * Before one goes, the person is asked about a paper already in that looks like it (BookedBefore.tsx). The person who
 * keeps their department's petty cash also sees the float here: what they should hold, the receipts on it this month,
 * and a way to ask finance for a top-up. Amounts are their own receipts' and, for a keeper, their float's; never a
 * job's quote or cost. A formal invoice finance needs for one of theirs (marked by finance, or paid on a quotation) is
 * listed first, to be sent from here (chew, 18 Dec 2026).
 * ------------------------------------------------------------------ */
export default function FieldReceiptsPage() {
  const t = usePortalText();
  const tr = t.receipts;
  const me = useApi<Me>('/claims/me');
  // Every month: a receipt rejected last month must stay in sight until it is dealt with.
  const mine = useApi<{ receipts: Receipt[] }>('/claims/receipts');
  // Suppliers they asked finance to pay (Direct Pay to Supplier): what became of each, as for their receipts.
  const asked = useApi<{ requests: PaymentRequest[] }>('/claims/requests');
  // Formal invoices finance needs from them, every month, until finance has checked what was sent.
  const owed = useApi<InvoicesOwed>('/claims/formal-invoices');
  const owedList = owedItems(owed.data);
  const [handingIn, setHandingIn] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h1 className="m-0 text-title font-semibold">{tr.title}</h1>
        <div className="text-copy text-muted-ink">{tr.intro}</div>
      </div>
      {me.error && <StaleBanner message={me.error} onRetry={me.reload} />}
      {!handingIn && <Button size="touch" variant="primary" className="w-full" icon={<Icon name="Receipt" size="sm" />} onClick={() => setHandingIn(true)}>{tr.handIn}</Button>}
      {handingIn && me.data && <HandIn me={me.data} onClose={() => setHandingIn(false)} onDone={() => { setHandingIn(false); mine.reload(); asked.reload(); }} />}
      {owedList.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{tr.owedTitle}</h2>
          <span className="text-meta text-muted-ink">{tr.owedIntro}</span>
          {owedList.map(o => <OwedCard key={`${o.kind}:${o.id}`} o={o} onSent={() => { owed.reload(); mine.reload(); asked.reload(); }} />)}
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{tr.mine}</h2>
        {mine.error && <StaleBanner message={mine.error} onRetry={mine.reload} />}
        {mine.data && mine.data.receipts.length === 0 && <span className="text-copy text-muted-ink">{tr.none}</span>}
        {mine.data?.receipts.map(r => <ReceiptCard key={r.id} r={r} />)}
      </section>
      {(asked.data?.requests.length ?? 0) > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{tr.requestsTitle}</h2>
          {asked.data!.requests.map(q => <RequestCard key={q.id} q={q} />)}
        </section>
      )}
      {me.data?.keepsFloat && <KeptFloat />}
    </div>
  );
}

function ReceiptCard({ r, by }: { r: Receipt; by?: boolean }) {
  const t = usePortalText();
  const tr = t.receipts;
  const { short } = usePortalDates();
  return (
    <div className="bg-card rounded-card border border-solid border-line px-4 py-3 flex flex-col gap-1">
      <span className="flex items-center justify-between gap-2">
        <span className="text-copy font-semibold">{r.vendorName || r.lines.map(l => l.description).filter(Boolean).join('; ') || r.receiptNo}</span>
        <span className="text-copy font-semibold tabular-nums">{rm(r.amountSen)}</span>
      </span>
      <span className="text-meta text-muted-ink">
        {short(r.spendDate)}{by ? ` · ${tr.by(r.submitterName)}` : ''} · {wordFor(tr.status, r.status)}
      </span>
      {r.status === 'REJECTED' && r.rejectReason && <span className="text-meta text-danger">{tr.rejected(r.rejectReason)}</span>}
      {r.files.length > 0 && (
        <span className="flex gap-3">
          {r.files.map((f, i) => <a key={f.id} className="text-meta underline" href={receiptFileHref(r.id, f.id)} target="_blank" rel="noreferrer">{tr.open}{r.files.length > 1 ? ` ${i + 1}` : ''}</a>)}
        </span>
      )}
    </div>
  );
}

/** One whose formal invoice finance needs: what finance asked for, and the photo or PDF sent from the phone. */
function OwedCard({ o, onSent }: { o: OwedItem; onSent: () => void }) {
  const t = usePortalText();
  const tr = t.receipts;
  const { short } = usePortalDates();
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const f = o.formalInvoice;
  const words = f.state === 'RECEIVED' ? tr.owedSent : f.note ? tr.owedAsked(f.note) : f.auto ? tr.owedQuote : tr.owedNeeded;
  const send = async () => {
    if (!files.length) { toast({ tone: 'critical', title: tr.owedNeedFile }); return; }
    setBusy(true);
    try {
      await sendFormalInvoice(o, await smallerPhotos(files));
      toast({ tone: 'success', title: tr.owedDone });
      setFiles([]);
      onSent();
    } catch (e) { toast({ tone: 'critical', title: tr.notSent, body: errorMessage(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="bg-card rounded-card border border-solid border-line px-4 py-3 flex flex-col gap-2" data-testid="owed-card">
      <span className="flex items-center justify-between gap-2">
        <span className="text-copy font-semibold [overflow-wrap:anywhere]">{o.from || o.what || o.no}</span>
        <span className="text-copy font-semibold tabular-nums">{rm(o.amountSen)}</span>
      </span>
      <span className="text-meta text-muted-ink">{short(o.on)} · {o.no}</span>
      <span className={f.state === 'OWED' ? 'text-meta text-warning' : 'text-meta text-muted-ink'}>{words}</span>
      {o.papers.length > 0 && (
        <span className="flex flex-wrap gap-3">
          {o.papers.map((p, i) => <a key={p.id} className="text-meta underline" href={owedFileHref(o, p.id)} target="_blank" rel="noreferrer">{o.quotation ? tr.owedQuoteFile : tr.open}{o.papers.length > 1 ? ` ${i + 1}` : ''}</a>)}
        </span>
      )}
      <FileDropRow compact label={tr.owedPhoto} accept="image/*,application/pdf" multiple disabled={busy}
        onPick={l => setFiles(x => [...x, ...Array.from(l)].slice(0, 8))} chosen={files.length ? files.map(x => x.name).join(', ') : null} />
      {files.length > 0 && <Button size="touch" variant="primary" className="w-full" loading={busy} onClick={() => void send()}>{tr.owedSend}</Button>}
    </div>
  );
}

type Way = 'float' | 'finance' | 'supplier';

function RequestCard({ q }: { q: PaymentRequest }) {
  const t = usePortalText();
  const tr = t.receipts;
  const { short } = usePortalDates();
  return (
    <div className="bg-card rounded-card border border-solid border-line px-4 py-3 flex flex-col gap-1">
      <span className="flex items-center justify-between gap-2">
        <span className="text-copy font-semibold [overflow-wrap:anywhere]">{q.payeeName}</span>
        <span className="text-copy font-semibold tabular-nums">{rm(q.amountSen)}</span>
      </span>
      <span className="text-meta text-muted-ink">{short(q.createdAt.slice(0, 10))} · {wordFor(tr.requestStatus, q.status)}</span>
      {q.status === 'REJECTED' && q.reason && <span className="text-meta text-danger">{tr.rejected(q.reason)}</span>}
    </div>
  );
}

function HandIn({ me, onClose, onDone }: { me: Me; onClose: () => void; onDone: () => void }) {
  const t = usePortalText();
  const tr = t.receipts;
  const { day } = usePortalDates();
  const p = t.claimPay;
  const toast = useToast();
  const units = useApi<{ units: { id: string; building: string; unitNumber: string }[] }>('/claims/units');
  /* Renovation staff put a cost on its project (chew, 18 Nov 2026: CK 1's bill for ASTRUM R-13-03 went to Company). */
  const onProjects = me.lineDepartment === 'supply';
  const projects = useApi<{ projects: { id: number; code: string | null; name: string; side: string }[] }>(onProjects ? '/claims/projects' : null);
  /* One bill over several units or projects (chew, 27 Nov 2026): a line each, with its amount once there is more than one. */
  const [rows, setRows] = useState<{ id: number; target: string; amountSen: number | null }[]>([{ id: 1, target: '', amountSen: null }]);
  const split = rows.length > 1;
  const splitSen = rows.reduce((n, r) => n + (r.amountSen ?? 0), 0);
  const setRow = (id: number, patch: Partial<{ target: string; amountSen: number | null }>) => { setProblem(null); setRows(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r))); };
  const addRow = () => setRows(rs => {
    const first = rs.length === 1 && rs[0].amountSen == null ? [{ ...rs[0], amountSen: amountSen ?? null }] : rs;
    const left = (amountSen ?? 0) - first.reduce((n, r) => n + (r.amountSen ?? 0), 0);
    return [...first, { id: Math.max(...first.map(r => r.id)) + 1, target: '', amountSen: left > 0 ? left : null }];
  });
  /* Split evenly (chew, 27 Nov 2026): the total over every line, the odd sen on the last (RM 100 over 3: 33.33, 33.33, 33.34). */
  const splitEvenly = () => { if (!amountSen || amountSen <= 0) return; setProblem(null); setRows(rs => {
    const each = Math.floor(amountSen / rs.length);
    return rs.map((r, i) => ({ ...r, amountSen: i === rs.length - 1 ? amountSen - each * (rs.length - 1) : each }));
  }); };
  const removeRow = (id: number) => setRows(rs => { const next = rs.filter(r => r.id !== id); return next.length === 1 ? [{ ...next[0], amountSen: null }] : next; });
  /* Petty Cash (Claim) is the default, and is not offered to someone with no petty cash. */
  const pettyCashOffered = me.route !== 'finance';
  const [chosen, setChosen] = useState<Way>(pettyCashOffered ? 'float' : 'finance');
  const way: Way = !pettyCashOffered && chosen === 'float' ? 'finance' : chosen;
  const [files, setFiles] = useState<File[]>([]);
  const [reading, setReading] = useState(false);
  const reads = useRef(0);
  const [amountSen, setAmountSen] = useState<number | null>(null);
  const [spendDate, setSpendDate] = useState(todayMyt());
  const dateTouched = useRef(false);
  const [vendorName, setVendorName] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [wantedOn, setWantedOn] = useState('');
  const [note, setNote] = useState('');
  // The saved details fill the empty bank fields once, when Direct Claim to Me is first chosen.
  const [bank, setBank] = useSavedBank(way === 'finance');
  const [wrongBank, setWrongBank] = useState<keyof ClaimBank | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /* One id for this form's request and one for its receipt: sent again after a lost reply, the finance system finds the
     first one instead of making a second, so nothing is paid twice. */
  const [ids] = useState(() => ({ request: crypto.randomUUID(), receipt: crypto.randomUUID() }));
  /* What the photo says beyond the amount: the bill's own number, its date and its items. Nothing to fill in; checked
     against the papers already in before sending, and handed in with it, as on My claims. */
  const billRead = useRef<{ no?: string; date?: string; items?: string }>({});
  const [bookedDialog, isNew] = useBookedBefore(t);

  /* The photo is read in the background (the bill reader for a supplier's bill): the person may type and send
     meanwhile, and only the fields still empty are filled, so nothing typed is overwritten. */
  function pick(list: FileList) {
    const all = [...files, ...Array.from(list)].slice(0, 8);
    setFiles(all);
    setReading(true);
    const n = ++reads.current;
    const today = todayMyt();
    void (async () => {
      if (way === 'supplier') {
        const read = await readRequestBill(all);
        if (n === reads.current) billRead.current = { no: read.invoiceNumber ?? undefined, date: read.date ?? undefined, items: read.items ?? undefined };
        if (read.amountSen != null && read.amountSen > 0) setAmountSen(cur => cur ?? read.amountSen);
        const named = read.supplier?.name ?? read.vendorName;
        if (named) setPayeeName(cur => (cur.trim() ? cur : named.slice(0, 200)));
        if (read.dueDate && read.dueDate >= today) { const due = read.dueDate; setWantedOn(cur => cur || due); }
        if (read.summary) { const what = read.summary.slice(0, 300); setNote(cur => (cur.trim() ? cur : what)); }
      } else {
        const read = await readReceipt(all);
        if (n === reads.current) billRead.current = { no: read.invoiceNumber ?? undefined, date: read.date ?? undefined, items: read.items ?? undefined };
        if (read.amountSen != null) setAmountSen(cur => cur ?? read.amountSen);
        if (read.date && read.date <= today && !dateTouched.current) setSpendDate(read.date);
        if (read.vendorName) { const shop = read.vendorName; setVendorName(cur => cur || shop); setPayeeName(cur => (cur.trim() ? cur : shop.slice(0, 200))); }
      }
      if (n === reads.current) setReading(false);
    })();
  }

  async function send() {
    setProblem(null);
    if (files.length === 0) return setProblem(way === 'supplier' ? tr.needBill : tr.needPhoto);
    if (!amountSen || amountSen <= 0) return setProblem(tr.needAmount);
    if (onProjects && rows.some(r => !r.target)) return setProblem(split ? tr.needLineProject : tr.needProject);
    if (split && rows.some(r => !r.amountSen || r.amountSen <= 0)) return setProblem(tr.needLineAmount);
    if (split && splitSen !== amountSen) return setProblem(tr.needSplit);
    const lines = rows.map(r => ({ department: me.lineDepartment, amountSen: split ? r.amountSen! : amountSen, description: note.trim() || undefined,
      ...(onProjects ? { projectId: Number(r.target) } : r.target ? { unitId: r.target } : {}) }));
    if (way === 'supplier' && !payeeName.trim()) return setProblem(tr.needPayee);
    const badBank = way === 'finance' ? bankProblem(bank) : null;
    if (badBank) return setWrongBank(badBank);
    setBusy(true);
    try {
      const said = billRead.current;
      const bill = { billNo: said.no, billDate: said.date, billItems: said.items };
      const id = way === 'supplier' ? ids.request : ids.receipt;
      if (!await isNew({ amountSen, name: (way === 'supplier' ? payeeName : vendorName).trim() || undefined, date: way === 'supplier' ? said.date : spendDate,
        invoiceNumber: said.no, items: said.items, excludeRequestId: id, lines, files })) return;
      if (way === 'supplier') {
        // A field worker names the supplier as on the bill; finance matches it to the list when it pays.
        const asked = await postWithFiles<{ renoReview: boolean }>('/claims/requests', {
          id, type: 'PAYMENT', payeeName: payeeName.trim(), amountSen, wantedOn: wantedOn || undefined, note: note.trim() || undefined, lines, ...bill,
        }, files);
        toast({ tone: 'success', title: tr.supplierSent, body: asked.renoReview ? p.renoSent : undefined });
      } else {
        const made = await postWithFiles<{ route: 'float' | 'finance' }>('/claims/receipts', {
          id, spendDate, amountSen, vendorName: vendorName.trim() || undefined, note: note.trim() || undefined, lines, ...bill,
          ...(way === 'finance' ? { payBack: 'finance', bank } : {}),
        }, files);
        toast({ tone: 'success', title: tr.sent, body: way === 'finance' ? p.directSent : made.route === 'float' ? tr.paidFromFloat : tr.paidByFinance });
      }
      onDone();
    } catch (e) { setProblem(errorMessage(e, tr.notSent)); } finally { setBusy(false); }
  }

  const ways = [
    ...(pettyCashOffered ? [{ value: 'float' as const, label: p.pettyCash }] : []),
    { value: 'finance' as const, label: p.direct },
    { value: 'supplier' as const, label: p.supplier },
  ];
  const wayNote = way === 'supplier' ? p.supplierNote : way === 'finance' ? (pettyCashOffered ? p.directNote : p.noFloatNote) : p.pettyCashNote;
  return (
    <section className="bg-card rounded-card border border-solid border-line px-4 py-4 flex flex-col gap-3">
      {bookedDialog}
      <ChoiceChips label={p.label} options={ways} value={way} help={wayNote} onChange={v => { setChosen(v); setProblem(null); setWrongBank(null); }} />
      <FileDropRow label={reading ? tr.reading : way === 'supplier' ? tr.billPhoto : tr.photo} hint={way === 'supplier' ? tr.billHint : tr.photoHint}
        accept="image/*,application/pdf" multiple onPick={pick} busy={reading} chosen={files.length ? files.map(f => f.name).join(', ') : null} tall />
      {way === 'supplier' && <Field label={tr.payee} value={payeeName} onChange={e => setPayeeName(e.target.value)} placeholder={tr.payeePh} maxLength={200} />}
      <MoneyInput label={tr.amount} valueSen={amountSen} onChangeSen={setAmountSen} />
      {way === 'supplier'
        ? <DateField label={tr.payBy} value={wantedOn} display={day} onChange={setWantedOn} min={todayMyt()} />
        : <DateField label={tr.date} value={spendDate} display={day} onChange={v => { setSpendDate(v); dateTouched.current = true; }} max={todayMyt()} />}
      <Field label={tr.note} value={note} onChange={e => setNote(e.target.value)} placeholder={tr.notePh} maxLength={300} />
      {rows.map((r, n) => (
        <div key={r.id} className={split ? 'flex flex-col gap-2 border-0 border-t border-solid border-line pt-3' : 'contents'}>
          {onProjects
            /* Type a word of the project (chew, 18 Nov 2026: search it by keyword): ASTRUM, R-13-03, RN-2607. */
            ? <SearchSelect label={tr.project} showLabel size="md" value={r.target} onChange={v => setRow(r.id, { target: v })} allLabel={tr.noProject} placeholder={tr.searchProject}
                options={(projects.data?.projects ?? []).filter(x => x.side === 'supply').map(x => ({ value: String(x.id), label: x.code ? `${x.code} ┊ ${x.name}` : x.name }))} />
            : <Select label={tr.unit} showLabel size="md" value={r.target} onChange={v => setRow(r.id, { target: v })}
                options={[{ value: '', label: tr.noUnit }, ...(units.data?.units ?? []).map(u => ({ value: u.id, label: `${buildingName(u.building)} ${u.unitNumber}` }))]} />}
          {split && (
            <span className="flex items-end gap-2">
              <span className="flex-1 min-w-0"><MoneyInput label={tr.lineAmount} valueSen={r.amountSen} onChangeSen={v => setRow(r.id, { amountSen: v })} /></span>
              <Button size="touch" variant="secondary" onClick={() => removeRow(r.id)} aria-label={`${tr.removeLine} ${n + 1}`}>{tr.removeLine}</Button>
            </span>
          )}
        </div>
      ))}
      {split && amountSen != null && splitSen !== amountSen && (
        <span className={`text-meta ${splitSen > amountSen ? 'text-danger' : 'text-muted-ink'}`}>{splitSen > amountSen ? tr.overSplit(rm(splitSen - amountSen)) : tr.leftToSplit(rm(amountSen - splitSen))}</span>
      )}
      <span className="flex flex-wrap gap-2">
        {rows.length < 20 && <Button size="touch" variant="ghost" onClick={addRow}>{onProjects ? tr.addProject : tr.addUnit}</Button>}
        {split && amountSen != null && amountSen > 0 && <Button size="touch" variant="ghost" onClick={splitEvenly}>{tr.splitEvenly}</Button>}
      </span>
      {way === 'finance' && (
        <ClaimBankFields bank={bank} wrong={wrongBank} t={t} touch
          onChange={(k, v) => { setBank(b => ({ ...b, [k]: v })); if (wrongBank === k) setWrongBank(null); }} />
      )}
      {problem && <span role="alert" className="text-meta text-danger">{problem}</span>}
      <span className="flex gap-2">
        <Button size="touch" variant="primary" className="flex-1" loading={busy} disabled={busy} onClick={() => void send()}>{way === 'supplier' ? tr.sendToFinance : tr.send}</Button>
        <Button size="touch" variant="secondary" disabled={busy} onClick={onClose}>{t.common.back}</Button>
      </span>
    </section>
  );
}

function KeptFloat() {
  const t = usePortalText();
  const tr = t.receipts;
  const toast = useToast();
  const q = useApi<MyFloat>(`/claims/float?month=${thisMonthMyt()}`);
  const f = q.data?.float;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{tr.keeper}</h2>
      {q.error && <StaleBanner message={q.error} onRetry={q.reload} />}
      {f && (
        <div className="bg-card rounded-card border border-solid border-line px-4 py-3 flex flex-col gap-1">
          <span className="text-meta text-muted-ink">{tr.balance}</span>
          <span className={`text-[26px] leading-tight font-bold tabular-nums ${f.balanceSen < 0 ? 'text-danger' : ''}`}>{rm(f.balanceSen)}</span>
          <span className="text-meta text-muted-ink">{tr.float(rm(f.floatSen))}</span>
          {(f.balanceSen < 0 || f.low) && <span className="text-meta text-danger">{f.balanceSen < 0 ? tr.belowZero : tr.low}</span>}
          <Button size="touch" variant="secondary" disabled={f.topUpRequested} onClick={async () => {
            try { const r = await api.post<{ requestNo: string }>('/claims/float/top-up-request', {}); toast({ tone: 'success', title: tr.askedTopUp, body: r.requestNo }); q.reload(); }
            catch (e) { toast({ tone: 'critical', title: tr.notSent, body: errorMessage(e) }); }
          }}>{f.topUpRequested ? `${tr.topUpAsked}${f.topUpRequestNo ? ` (${f.topUpRequestNo})` : ''}` : tr.askTopUp}</Button>
        </div>
      )}
      {q.data && q.data.receipts.length > 0 && <span className="text-meta text-muted-ink">{tr.onFloat}</span>}
      {q.data?.receipts.map(r => <ReceiptCard key={r.id} r={r} by />)}
    </section>
  );
}
