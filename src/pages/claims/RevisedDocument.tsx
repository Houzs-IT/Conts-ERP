import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { ComboSelect } from '../../components/Select';
import { DataTable, type Column } from '../../components/DataTable';
import { FileDropRow } from '../../components/Attachments';
import { Modal } from '../../components/Modal';
import { MoneyLines } from '../../components/MoneyLines';
import { MoneyInput } from '../../components/inputs';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../components/Toast';
import { api, errorMessage } from '../../lib/api';
import { TONE, cx } from '../../lib/design-tokens';
import { date, rm } from '../../lib/format';
import { postWithFiles, requestFileHref, type PaymentRequest } from '../../lib/claims';
import { smallerPhotos } from '../../lib/smallerPhoto';
import { useApi } from '../../lib/useApi';
import {
  figures, kindWord, missing, poSentence, revisionState, waitingOf,
  type PoCard, type PoChange, type ReviewDetail, type ReviewRow, type Revision, type RevisionKind,
} from '../../lib/revisedDocument';
import { ClaimPapers } from './ClaimPapers';

/** A supplier's revised quotation or invoice on My claims (finance, 31 Dec 2026; lib/revisedDocument.ts): the person
 *  sends it and follows it on Mine; the reviewer puts the purchase order right under To review. */

export function Message({ tone, children, alert }: { tone: keyof typeof TONE; children: ReactNode; alert?: boolean }) {
  return <div role={alert ? 'alert' : undefined} className={cx('px-3 py-2 rounded-control text-copy [overflow-wrap:anywhere]', TONE[tone].bg, TONE[tone].text)}>{children}</div>;
}
const signed = (sen: number) => `${sen > 0 ? '+' : sen < 0 ? '−' : ''}${rm(Math.abs(sen))}`;

/** The row's line on Mine while one waits. */
export function WaitingNote({ request }: { request: PaymentRequest }) {
  const r = waitingOf(request);
  if (!r) return null;
  return <span className="block text-meta text-muted-ink whitespace-normal">Revised {kindWord(r.kind)} {rm(r.newTotalSen)} sent. Waiting for {r.status === 'REVIEW' ? 'the reviewer' : 'finance'}.</span>;
}

const MAX_NOTE = 200;
export function RevisedDocumentDialog({ request, onClose, onSent }: { request: PaymentRequest; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const bills = request.splitInvoices?.length ? request.splitInvoices : request.apInvoice ? [request.apInvoice] : [];
  const [billId, setBillId] = useState(bills[0]?.id ?? '');
  const bill = bills.find(b => b.id === billId) ?? bills[0]!;
  const [kind, setKind] = useState<RevisionKind>(bill.provisional ? 'QUOTATION' : 'INVOICE');
  const [files, setFiles] = useState<File[]>([]);
  const [totalSen, setTotalSen] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const f = figures(request, bill, totalSen), firstInvoice = bill.provisional && kind === 'INVOICE';
  const send = async () => {
    const lacks = missing({ kind, totalSen, note, files: files.length }, bill, rm);
    if (lacks) { setProblem(lacks); return; }
    setBusy(true); setProblem(null);
    try {
      const { review } = await postWithFiles<{ review: boolean }>(`/claims/requests/${request.id}/revision`, { kind, newTotalSen: totalSen, note: note.trim(), apInvoiceId: bill.id }, files);
      toast({ tone: 'success', title: `Revised ${kindWord(kind)} sent for ${request.requestNo}`, body: review ? 'The reviewer checks the purchase order first, then finance.' : 'Finance checks it next.' });
      onSent();
    } catch (e) { setProblem(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Revised quotation or invoice for ${request.requestNo}`} eyebrow="My claims" size="md" onClose={onClose} busy={busy} dirty={files.length > 0 || totalSen > 0 || !!note}
      footer={<>
        <Button variant="secondary" className="mr-auto" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={() => void send()}>Send for review</Button>
      </>}>
      <p className="m-0 text-copy">Use this only when the same supplier changes the quotation or invoice for the same job.</p>
      {bills.length > 1 && <ComboSelect label="Which invoice" value={bill.id} onChange={id => { setBillId(id); if (!bills.find(b => b.id === id)?.provisional) setKind('INVOICE'); }}
        options={bills.map(b => ({ value: b.id, label: `${b.invoiceNumber}, ${rm(b.totalSen)}` }))} />}
      <ComboSelect label="What did the supplier send?" value={kind} onChange={v => setKind(v as RevisionKind)}
        options={bill.provisional ? [{ value: 'QUOTATION', label: 'Revised quotation' }, { value: 'INVOICE', label: 'Invoice' }] : [{ value: 'INVOICE', label: 'Revised invoice' }]} />
      {firstInvoice && <Message tone="info">It also counts as the formal invoice for {request.requestNo}, so you do not send it again.</Message>}
      <FileDropRow label={`Attach the ${firstInvoice ? 'invoice' : `revised ${kindWord(kind)}`}`} hint="Photos or a PDF." accept="image/*,application/pdf" multiple disabled={busy}
        onPick={l => { const picked = Array.from(l); void smallerPhotos(picked).then(small => setFiles(all => [...all, ...small].slice(0, 8)), () => setFiles(all => [...all, ...picked].slice(0, 8))); }}
        chosen={files.length ? files.map(x => x.name).join(', ') : null} />
      {files.length > 0 && <div><Button variant="tertiary" size="sm" onClick={() => setFiles([])} disabled={busy}>Remove the files</Button></div>}
      <MoneyInput label="New total" required valueSen={totalSen || null} onChangeSen={v => setTotalSen(v ?? 0)} placeholder="The whole amount, not only the extra" />
      <label className="flex flex-col gap-1.5 text-copy font-semibold">What changed?
        <textarea className="field-input font-normal" rows={2} maxLength={MAX_NOTE} value={note} placeholder="For example: added a wardrobe" onChange={e => setNote(e.target.value)} disabled={busy} />
      </label>
      {totalSen > 0 && (
        <MoneyLines lines={[
          { label: 'Total now', sen: bill.totalSen }, { label: 'New total', sen: totalSen },
          { label: f.differenceSen < 0 ? 'Less by' : 'More by', sen: Math.abs(f.differenceSen) }, { label: 'Already paid', sen: f.paid },
          ...(f.deposit ? [{ label: `Deposit, ${f.deposit.percent}% (was ${rm(f.deposit.oldSen)})`, sen: f.deposit.newSen }] : []),
          f.owedToUsSen > 0 ? { label: 'Supplier owes us', sen: f.owedToUsSen, kind: 'total' as const } : { label: f.deposit ? 'Balance after the deposit' : 'New balance', sen: f.leftSen, kind: 'total' as const },
        ]} />
      )}
      <p className="m-0 text-meta text-muted-ink">It goes to the reviewer for the PO, then to finance. The balance changes once finance accepts it. The first one is kept.</p>
      {problem && <Message tone="critical" alert>{problem}</Message>}
    </Modal>
  );
}

/** Every quotation and invoice sent on a request, the newest first, on its detail. */
export function RevisionHistory({ request }: { request: PaymentRequest }) {
  const all = request.revisions ?? [];
  if (all.length === 0) return null;
  const Item = ({ r }: { r: Revision }) => {
    const state = revisionState(r, all);
    return (
      <li className="flex flex-col gap-1.5 py-2 border-0 border-t border-solid border-line-soft">
        <span className="flex flex-wrap items-center gap-2"><b>Revised {kindWord(r.kind)}, {rm(r.newTotalSen)}</b><StatusBadge size="sm" tone={state.tone} label={state.label} /></span>
        <span className="text-meta text-muted-ink">Sent {date(r.sentAt)} · {r.note}</span>
        {r.status === 'RETURNED' && r.reason && <span className="text-meta text-danger">{r.decidedBy ?? 'Finance'}: {r.reason}</span>}
        <ClaimPapers saved={request.files.filter(f => f.revisionId === r.id)} hrefOf={id => requestFileHref(request.id, id)} picked={[]} />
      </li>
    );
  };
  return (
    <section className="flex flex-col gap-1">
      <span className="ds-eyebrow">Quotations and invoices</span>
      <ul className="m-0 p-0 list-none">
        {[...all].reverse().map(r => <Item key={r.id} r={r} />)}
        <li className="flex flex-wrap items-center gap-2 py-2 border-0 border-t border-solid border-line-soft"><b>First one, {rm(all[0]!.oldTotalSen)}</b>
          <StatusBadge size="sm" tone={all.some(r => r.status === 'ACCEPTED') ? 'neutral' : 'success'} label={all.some(r => r.status === 'ACCEPTED') ? 'Replaced, kept' : 'In use now'} />
          <span className="text-meta text-muted-ink">Its papers are under Papers.</span></li>
      </ul>
    </section>
  );
}

/* ---------- the reviewer ---------- */

const poPath = (id: string) => `/procurement/purchase-orders/${id}`;
const reviewFileHref = (id: string, fileId: string) => `/api/claims/revisions/${id}/files/${fileId}`;

/** Above the renovation reviews, only while there are some. `openId` (?review=): back from the Purchase orders page. */
export function RevisionsToReview({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  const queue = useApi<{ revisions: ReviewRow[] }>('/claims/revisions');
  const rows = queue.data?.revisions ?? null;
  const cols: Column<ReviewRow>[] = [
    { key: 'no', label: 'Request', value: r => r.requestNo, phone: 'title', render: r => (
      <span className="flex flex-col items-start gap-1"><StatusBadge size="sm" tone="warning" label={`Revised ${kindWord(r.kind)}`} /><b>{r.requestNo}</b><span className="text-meta text-muted-ink">Sent {date(r.sentAt)}</span></span>) },
    { key: 'pay', label: 'Paid to', value: r => r.supplierName, sub: r => r.project || null },
    { key: 'po', label: 'Previous PO', value: r => r.pos.map(p => p.poNumber).join(', '), render: r => (r.pos.length === 0 ? <span className="text-muted-ink">No PO named</span> : (
      <span className="flex flex-col gap-1">{r.pos.map(p => (
        <span key={p.id}>{p.poNumber}<span className="block text-meta text-muted-ink">{rm(p.totalSen)}{p.edited && p.wasTotalSen != null ? `. Edited, was ${rm(p.wasTotalSen)}` : ''}</span>
          <span className="block text-meta text-muted-ink">{p.received ? 'Goods received' : 'Goods not received'}</span></span>
      ))}</span>)) },
    { key: 'total', label: 'New total', type: 'money', value: r => r.newTotalSen, sub: r => `Was ${rm(r.oldTotalSen)} (${signed(r.newTotalSen - r.oldTotalSen)})` },
    { key: 'act', label: '', value: () => '', phone: 'action', noExport: true, align: 'right', width: 90, render: r => <Button variant="primary" size="sm" onClick={e => { e.stopPropagation(); onOpen(r.id); }}>Open</Button> },
  ];
  return (
    <>
      {(queue.error || (rows?.length ?? 0) > 0) && (
        <DataTable id="my-claims-revisions" toolbar={<b>Revised quotations and invoices{rows ? ` (${rows.length})` : ''}</b>} columns={cols} rows={rows} rowKey={r => r.id} loading={queue.loading} error={queue.error} onRetry={queue.reload} onRowClick={r => onOpen(r.id)} />
      )}
      {openId && <ReviewDialog key={openId} id={openId} onClose={() => { onOpen(null); queue.reload(); }} />}
    </>
  );
}

function ChangeTable({ head, rows, total }: { head: [string, string, string]; rows: PoChange[]; total?: { beforeSen: number; nowSen: number } }) {
  const cell = 'px-2 py-1.5 text-right tabular-nums whitespace-nowrap';
  const line = (name: string, x: { beforeSen: number; nowSen: number }, key: string, bold = false) => (
    <tr key={key} className={cx('border-0 border-t border-solid border-line-soft', bold && 'font-semibold')}><td className="px-2 py-1.5 [overflow-wrap:anywhere]">{name}</td>
      <td className={cell}>{rm(x.beforeSen)}</td><td className={cell}>{rm(x.nowSen)}</td><td className={cx(cell, 'font-semibold')}>{signed(x.nowSen - x.beforeSen)}</td></tr>
  );
  return (
    <div className="overflow-x-auto border border-solid border-line-soft rounded-control"><table className="w-full border-collapse text-copy">
      <thead><tr className="text-meta text-muted-ink"><th className="px-2 py-1.5 text-left">{head[0]}</th><th className={cell}>{head[1]}</th><th className={cell}>{head[2]}</th><th className={cell}>Change</th></tr></thead>
      <tbody>{rows.map((r, i) => line(r.name, r, `${r.name}${i}`))}{total && line('PO total', total, 'total', true)}</tbody>
    </table></div>
  );
}

function PoCardView({ po, onUse, busy }: { po: PoCard; onUse?: () => void; busy: boolean }) {
  return (
    <div className="flex flex-col gap-2 p-3 border border-solid border-line rounded-control">
      <div className="flex flex-wrap justify-between gap-2"><b>{po.poNumber}</b><b className="tabular-nums">{rm(po.totalSen)}</b></div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-meta text-muted-ink">{po.isNew ? 'New PO' : 'Previous PO'}{po.date ? `, issued ${date(po.date)}` : ''}</span>
        <StatusBadge size="sm" tone={po.received ? 'warning' : 'neutral'} label={po.received ? 'Goods received' : 'Goods not received'} /></div>
      {po.changes.length > 0 ? <>
        <span className="ds-eyebrow">Changes the system detected on this PO</span>
        <ChangeTable head={['Item', 'Before', 'Now']} rows={po.changes} total={{ beforeSen: po.wasTotalSen ?? 0, nowSen: po.totalSen }} />
      </> : <>
        <details className="text-copy"><summary className="cursor-pointer text-muted-ink">What is on this PO</summary>
          <MoneyLines className="mt-2" lines={po.lines.map(l => ({ label: l.qty > 1 ? `${l.name} × ${l.qty}` : l.name, sen: l.sen }))} /></details>
        {!po.isNew && !onUse && <span className="text-meta text-muted-ink">No change on this PO yet.</span>}
      </>}
      <div className="flex flex-wrap gap-2">
        {onUse && <Button variant="primary" size="sm" disabled={busy} onClick={onUse}>Yes, use this PO</Button>}
        <Link className="inline-flex items-center text-copy font-medium text-primary underline" to={poPath(po.id)}>Open {po.poNumber} in Purchase orders</Link>
      </div>
    </div>
  );
}

function ReviewDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast();
  const loaded = useApi<{ revision: ReviewDetail }>(`/claims/revisions/${id}`);
  const [answered, setAnswered] = useState<ReviewDetail | null>(null);
  const d = answered ?? loaded.data?.revision ?? null;
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [paper, setPaper] = useState(false);
  const [noPo, setNoPo] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const tried = useRef(false);
  /* The papers are read once, the first time anyone opens it. */
  useEffect(() => {
    if (!d || d.read || tried.current) return;
    tried.current = true;
    setReading(true);
    api.post<{ revision: ReviewDetail }>(`/claims/revisions/${id}/read`, {})
      .then(x => setAnswered(x.revision), e => setReadNote(errorMessage(e))).finally(() => setReading(false));
  }, [d, id]);
  const act = async (step: 'send' | 'reject' | 'po', body: Record<string, unknown>) => {
    setBusy(step); setProblem(null);
    try {
      const x = await api.post<{ revision?: ReviewDetail }>(`/claims/revisions/${id}/${step}`, body);
      if (step === 'po') { if (x.revision) setAnswered(x.revision); return; }
      toast({ tone: 'success', title: step === 'send' ? `${d?.requestNo}: sent to finance` : `${d?.requestNo}: sent back to the requester` });
      onClose();
    } catch (e) { setProblem(errorMessage(e)); } finally { setBusy(null); }
  };
  if (!d) {
    return <Modal title="Revised document" eyebrow="To review" size="md" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {loaded.error ? <Message tone="critical" alert>{loaded.error}</Message> : <p className="m-0" role="status">Opening…</p>}</Modal>;
  }
  const kind = kindWord(d.kind), changed = d.lines.filter(l => l.newSen !== l.oldSen), { gate, linked, suggested } = d.pos;
  const agrees = gate.state !== 'OFF', sentence = poSentence(d, rm), offer = !agrees && suggested.length > 0;
  const needsNew = !agrees && (linked.length === 0 || linked.every(p => p.received));
  return (
    <Modal title={`Revised ${kind} for ${d.requestNo}, to review`} eyebrow={d.supplierName} size="lg" onClose={onClose} busy={!!busy} dirty={!!reason}
      footer={<>
        <Button variant="secondary" className="mr-auto" disabled={!!busy} onClick={onClose}>Close</Button>
        <Button variant="secondary" loading={busy === 'reject'} disabled={!!busy} onClick={() => {
          if (reason === null) { setReason(''); return; }
          if (!reason.trim()) { setProblem('Say why, so the requester knows.'); return; }
          void act('reject', { reason: reason.trim() });
        }}>Send back</Button>
        <Button variant="primary" loading={busy === 'send'} disabled={!!busy || (!agrees && !noPo)} onClick={() => void act('send', { noPoNeeded: !agrees && noPo })}>Send to finance</Button>
      </>}>
      <p className="m-0 text-copy"><b>{d.sentBy ?? 'Requester'} says:</b> {d.note}</p>
      <MoneyLines lines={[{ label: `Old ${kindWord(d.oldKind)}`, sen: d.oldTotalSen }, { label: `Revised ${kind}`, sen: d.newTotalSen }, { label: d.newTotalSen < d.oldTotalSen ? 'Less by' : 'More by', sen: Math.abs(d.newTotalSen - d.oldTotalSen), kind: 'total' }]} />
      <section className="flex flex-col gap-2">
        <span className="ds-eyebrow">What changed</span>
        {reading ? <p className="m-0 text-meta text-muted-ink" role="status">Reading both papers…</p> : !d.read ? <p className="m-0 text-meta text-muted-ink">{readNote ?? 'The papers were not read.'} Open the paper below.</p> : <>
          <p className="m-0 text-meta text-muted-ink">Read by the system. Check against the paper. Finance corrects the lines and chooses the accounts.</p>
          {changed.length > 0 && <ChangeTable head={['Item', 'Old', 'New']} rows={changed.map(l => ({ name: l.description, beforeSen: l.oldSen, nowSen: l.newSen }))} />}
        </>}
        <div><Button variant="secondary" size="sm" aria-expanded={paper} onClick={() => setPaper(!paper)}>{paper ? 'Hide' : 'Show'} the papers</Button></div>
        {paper && <div className="flex flex-col gap-2">
          <span className="text-meta text-muted-ink">Revised {kind}</span><ClaimPapers saved={d.newFiles} hrefOf={f => reviewFileHref(id, f)} picked={[]} />
          {d.oldFiles.length > 0 && <><span className="text-meta text-muted-ink">Old {kindWord(d.oldKind)}</span><ClaimPapers saved={d.oldFiles} hrefOf={f => reviewFileHref(id, f)} picked={[]} /></>}
        </div>}
      </section>
      <section className="flex flex-col gap-2">
        <span className="ds-eyebrow">Purchase order</span>
        {linked.map(p => <PoCardView key={p.id} po={p} busy={!!busy} />)}
        {offer && <Message tone="warning">{suggested[0]!.isNew ? 'The system found a new PO' : linked.length ? 'The system also found this PO' : 'The request did not name a PO. The system found this one'} for the same supplier and project. Is it the right one?</Message>}
        {offer && suggested.map(p => <PoCardView key={p.id} po={p} busy={!!busy} onUse={() => void act('po', { purchaseOrderId: p.id })} />)}
        {gate.state === 'AGREES' && <Message tone="info">The PO total agrees with the revised {kind}. You can send it to finance.</Message>}
        {sentence && <Message tone="warning">{sentence}</Message>}
        {needsNew && <div><Link className="text-copy font-medium text-primary underline" to="/procurement/purchase-orders/new">Issue a new PO in Purchase orders</Link></div>}
        {!agrees && <label className="flex items-center gap-2 text-copy"><input type="checkbox" checked={noPo} onChange={e => setNoPo(e.target.checked)} /> No PO change needed for this one</label>}
      </section>
      {reason !== null && <label className="flex flex-col gap-1.5 text-copy font-semibold">Why are you sending it back?
        <textarea className="field-input font-normal" rows={2} maxLength={500} autoFocus value={reason} onChange={e => setReason(e.target.value)} /></label>}
      {problem && <Message tone="critical" alert>{problem}</Message>}
    </Modal>
  );
}
