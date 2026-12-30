import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import PageHeader from '../../components/PageHeader';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { FileDropRow } from '../../components/Attachments';
import { Select } from '../../components/Select';
import { UnitPicker } from '../../components/UnitPicker';
import { MoneyInput, DateField } from '../../components/inputs';
import { useToast } from '../../components/Toast';
import { useApi } from '../../lib/useApi';
import { useUnitRoster } from '../../lib/useUnitRoster';
import { api, ApiFailure, errorMessage } from '../../lib/api';
import { monthLabel, rm, todayMyt } from '../../lib/format';
import { StatusBadge } from '../../components/StatusBadge';
import { contractSplit, type SplitContract } from '../../lib/utilitySplit';
import { pdfToJpegs, photoForReader } from '../../lib/pdfPages';
import { pageFileName } from '../../lib/scanPage';
import { nextToRead, pagesToSkip } from '../../lib/scanPages';
import { replacedBy, replaceNotes, replaceProblem, tickReplace, type SentBackBill } from '../../lib/utilityReplace';

/** Scan bills (finance, chew 2 Nov 2026; plan docs/superpowers/plans/2026-11-02-utility-bill-scan.md Task 5): pick a
 *  month's PDFs or photos; every page is read (three at a time, no time limit) and shown as it finishes, with the unit
 *  it is for and how sure that is. Everything can be changed by hand. "Record" saves the ticked rows in one go
 *  (functions/_lib/utilityScan.ts): a period crossing the contract start or end is split by days, "Owner paid this
 *  bill" gives the bill back to the owner, and the bills the company pays go to finance as one payment request per
 *  provider. A page for a bill finance sent back takes that bill's place, and its request goes out again with the new
 *  file (owner, 30 Dec 2026): the row says which bill first (lib/utilityReplace.ts). */
type Kind = 'electricity' | 'water' | 'internet' | 'sewerage';
type Read = {
  kind: string; provider: string | null; billMonth: string | null; periodFrom: string | null; periodTo: string | null;
  /** The day to pay by, as printed (chew, 18 Nov 2026). */
  dueDate?: string | null;
  amountDueSen: number | null; currentChargesSen: number | null; accountNoVisible: string | null; accountNoFull: string | null; confidenceNotes: string | null;
  /** "Page 1 of 5" as printed (chew, 16 Nov 2026): a bill's later pages are not read. */
  pageNo?: number | null; pageCount?: number | null;
};
type Match = { colour: 'green' | 'amber' | 'red'; accountId: string | null; alreadyRecorded: boolean; reasons: string[] };
type ScanAnswer = { scanId: string; read: Read; match: Match; replaces?: SentBackBill | null; unitId: string | null; candidates: { accountId: string; unitId: string | null; clues: string[] }[] };
type Row = {
  key: string; file: File; fileName: string; pageNo: number; thumb: string;
  state: 'waiting' | 'reading' | 'done' | 'failed' | 'recorded' | 'skipped'; problem?: string;
  scan?: ScanAnswer;
  kind: Kind | ''; billMonth: string; periodFrom: string; periodTo: string; dueDate: string; amountSen: number | null; unitId: string;
  /** The account the page matched, kept while its unit is the one proposed (a unit can have two meters of a kind). */
  accountId: string | null;
  ownerPaid: boolean; tick: boolean;
  /** The owner's own part typed by hand (chew, 19 Nov 2026: scanned bills must still take a hand edit); left blank, the days outside the
   *  contract as worked out. */
  ownerPartSen?: number | null;
  /** Unticked: the company bears this unit's part, nothing is deducted from its owner (charge_to the_conts). */
  deductOwner?: boolean;
  /** The bill split with other units, an amount typed for each (chew, 25 Nov 2026); this row's unit keeps the rest. */
  shares?: Share[];
  /** The bill on file this page would replace, one whose payment request came back (lib/utilityReplace.ts). */
  replaces?: SentBackBill | null;
};
type Share = { key: string; unitId: string; amountSen: number | null; deductOwner: boolean; ownerPaid: boolean };
type Group = { provider: string; count: number; amountSen: number; scanIds: string[] };
type Sent = Group & { part: number; requestNo?: string; again?: boolean; failed?: string };
type ScanUnit = { id: string; label: string; contracts: SplitContract[] };

const KINDS: { value: Kind; label: string }[] = [
  { value: 'electricity', label: 'Electricity' }, { value: 'water', label: 'Water' }, { value: 'internet', label: 'Internet' }, { value: 'sewerage', label: 'Indah Water' },
];
const AT_ONCE = 3;
const COLOUR: Record<Match['colour'], { tone: 'success' | 'warning' | 'danger'; label: string }> = {
  green: { tone: 'success', label: 'Matched' }, amber: { tone: 'warning', label: 'Check' }, red: { tone: 'danger', label: 'Pick the unit' },
};
/** The bill month: the last 18 months and next month, and whatever the page says if it is outside them. */
const monthOptions = (current: string) => {
  const [y, m] = todayMyt().slice(0, 7).split('-').map(Number);
  const list = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(y, m - i, 1)).toISOString().slice(0, 7));
  if (current && !list.includes(current)) list.unshift(current);
  return list.map(v => ({ value: v, label: monthLabel(`${v}-01`) }));
};
const cell ='px-2 py-2 align-top border-b border-[var(--color-border-muted)]';
/** The bill a row replaces, while it is still for that unit, kind and month; and what the row now says of its page. */
const backOf = (r: Row) => replacedBy(r.replaces, r);
const pageOf = (r: Row) => ({ amountSen: r.amountSen, periodFrom: r.periodFrom || null, periodTo: r.periodTo || null, ownerPaid: r.ownerPaid });
/** The page a refused save names (scan/record.ts), and the bill on file it could replace; `onFile` when that is why. */
const refusedPage = (e: unknown): { scanId: string; replaces: SentBackBill | null; onFile: boolean } | null => {
  if (!(e instanceof ApiFailure)) return null;
  const err = (e.body as { error?: { fields?: Record<string, string>; replaces?: SentBackBill } } | null)?.error;
  const scanId = Object.keys(err?.fields ?? {})[0];
  return scanId ? { scanId, replaces: err?.replaces ?? null, onFile: e.code === 'ALREADY_RECORDED' } : null;
};

export default function ScanBills({ onBack, onRecorded }: { onBack: () => void; onRecorded: () => void }) {
  const toast = useToast();
  const roster = useUnitRoster();
  const ctx = useApi<{ units: ScanUnit[] }>('/expenses/utilities/scan');
  const contractsOf = useMemo(() => new Map((ctx.data?.units ?? []).map(u => [u.id, u.contracts])), [ctx.data]);
  const [batchId] = useState(() => crypto.randomUUID());
  const [rows, setRows] = useState<Row[]>([]);
  const [splitting, setSplitting] = useState(0);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [toPay, setToPay] = useState<Sent[]>([]);
  const stopped = useRef(false);
  const running = useRef(0);
  const part = useRef(0);
  /* The rows live here and every change goes through it first, so a page added while others are being read never
     overwrites their results (the screen state is only a copy for drawing). */
  const rowsRef = useRef<Row[]>([]);
  useEffect(() => () => rowsRef.current.forEach(r => URL.revokeObjectURL(r.thumb)), []);
  const commit = (next: Row[]) => { rowsRef.current = next; setRows(next); };
  const patch = (key: string, p: Partial<Row>) => commit(rowsRef.current.map(r => (r.key === key ? { ...r, ...p } : r)));

  /* Three pages at a time; a slow page holds up only its own slot. A page waits for the page before it in its PDF, so a
     bill's later pages are known before they are read, and not read (lib/scanPages.ts). */
  function pump() {
    while (!stopped.current && running.current < AT_ONCE) {
      const next = nextToRead(rowsRef.current);
      if (!next) return;
      running.current++;
      patch(next.key, { state: 'reading' });
      void readOne(next).finally(() => { running.current--; pump(); });
    }
  }

  /* The row's fields as the reader saw them. */
  const fromScan = (s: ScanAnswer): Partial<Row> => {
    const kind = (KINDS.some(k => k.value === s.read.kind) ? s.read.kind : '') as Kind | '';
    return {
      state: 'done', scan: s, problem: undefined, kind, billMonth: s.read.billMonth ?? '', periodFrom: s.read.periodFrom ?? '', periodTo: s.read.periodTo ?? '', dueDate: s.read.dueDate ?? '',
      amountSen: s.read.currentChargesSen, unitId: s.unitId ?? '', accountId: s.unitId ? s.match.accountId : null, replaces: s.replaces ?? null,
      tick: s.match.colour === 'green' && (s.replaces ? tickReplace(s.replaces, { ...s.read, amountSen: s.read.currentChargesSen }) : !s.match.alreadyRecorded),
    };
  };

  /* A page taken for a later page of a bill is opened as a bill of its own (chew, 19 Nov 2026: the page count the reader
     sees is not to lock anyone out): read now if it was never read, and nothing else is skipped because of it. */
  async function ownBill(row: Row) {
    if (row.scan) { patch(row.key, fromScan(row.scan)); return; }
    patch(row.key, { state: 'reading', problem: undefined });
    await readOne(row, true);
  }

  /* One page uploaded and read. `peek` keeps nothing: only what the reader saw comes back. */
  async function readPage(row: Row, peek = false) {
    const fd = new FormData();
    /* Sent as the type it really is: a PNG labelled JPEG is refused by the reader. */
    const page = await (await fetch(row.thumb)).blob();
    const type = page.type || 'image/jpeg';
    fd.append('file', new File([page], pageFileName(row.fileName, row.pageNo, type), { type }));
    fd.append('kind', 'receipt');
    const doc = await api.post<{ id: string }>('/documents', fd);
    return api.post<ScanAnswer>('/expenses/utilities/scan', { documentId: doc.id, batchId, ...(peek ? { peek: true } : {}) });
  }

  /* The pages taken for page 1's later pages are not taken on trust (chew, 19 Nov 2026: one unit's PDF often holds
     several bills; a page count read wrong would hide the next bill). Each is read for a look, nothing kept: the first
     gives page 1 its period when page 1 prints none (a Unifi bill prints it beside the plan on page 2); a page that is
     the first page of a bill, or prints no page number but a bill's amount and account, starts the next bill, and it
     and the pages after it are read as usual. */
  async function checkFollowing(row: Row, s: ScanAnswer, keys: string[]) {
    const later = keys.map(k => rowsRef.current.find(r => r.key === k)).filter((r): r is Row => !!r).sort((x, y) => x.pageNo - y.pageNo);
    for (const [i, r] of later.entries()) {
      if (stopped.current) return;
      let look: ScanAnswer;
      try { look = await readPage(r, true); } catch { return; }
      const p = look.read;
      if (i === 0 && !(s.read.periodFrom && s.read.periodTo) && p.periodFrom && p.periodTo && p.pageNo !== 1) {
        patch(row.key, { periodFrom: p.periodFrom, periodTo: p.periodTo });
      }
      const newBill = p.pageNo === 1 || (p.pageNo == null && p.currentChargesSen != null && !!(p.accountNoVisible || p.accountNoFull));
      if (newBill) {
        const back = new Set(later.slice(i).map(x => x.key));
        commit(rowsRef.current.map(x => (back.has(x.key) && x.state === 'skipped' ? { ...x, state: 'waiting', problem: undefined } : x)));
        pump();
        return;
      }
      patch(r.key, { problem: `Page ${r.pageNo - row.pageNo + 1} of the bill on page ${row.pageNo}: checked, not recorded on its own` });
    }
  }

  async function readOne(row: Row, own = false) {
    try {
      const s = await readPage(row);
      /* A later page of a bill, or page 1 of a bill of several: those other pages are not read nor recorded. */
      const skip = new Set(own ? [] : pagesToSkip(row, s.read, rowsRef.current));
      if (skip.has(row.key)) {
        patch(row.key, { state: 'skipped', scan: s, tick: false, problem: `Page ${s.read.pageNo} of the bill: not recorded on its own` });
        return;
      }
      const taken = rowsRef.current.filter(r => skip.has(r.key) && (r.state === 'waiting' || r.state === 'failed' || r.state === 'done')).map(r => r.key);
      if (taken.length) {
        commit(rowsRef.current.map(r => (taken.includes(r.key)
          ? { ...r, state: 'skipped', tick: false, problem: `Page ${r.pageNo - row.pageNo + 1} of the bill on page ${row.pageNo}: checking` } : r)));
      }
      /* A page with no amount read is no bill's first page (a detail page of a bill that prints no page number). */
      if (!own && s.read.currentChargesSen == null && s.read.amountDueSen == null) {
        patch(row.key, { state: 'skipped', scan: s, tick: false, problem: 'No bill amount on this page: not recorded on its own' });
        return;
      }
      patch(row.key, fromScan(s));
      if (taken.length) await checkFollowing(row, s, taken);
    } catch (e) {
      patch(row.key, { state: 'failed', problem: errorMessage(e) });
    }
  }

  async function pick(list: FileList) {
    setProblem(null);
    stopped.current = false;
    const files = Array.from(list);
    setSplitting(n => n + files.length);
    for (const file of files) {
      /* Each page joins the queue as soon as it is drawn, so reading starts while the rest of the PDF is still drawn. */
      const add = (b: Blob, pageNo: number) => {
        commit([...rowsRef.current, {
          key: crypto.randomUUID(), file, fileName: file.name, pageNo, thumb: URL.createObjectURL(b), state: 'waiting',
          kind: '', billMonth: '', periodFrom: '', periodTo: '', dueDate: '', amountSen: null, unitId: '', accountId: null, ownerPaid: false, tick: false,
        }]);
        pump();
      };
      try {
        if (file.type === 'application/pdf') {
          let n = 0;
          for await (const p of pdfToJpegs(file)) { if (stopped.current) break; add(p, ++n); }
        } else if (!stopped.current) add(await photoForReader(file), 1);
      } catch (e) {
        setProblem(`${file.name} could not be opened: ${errorMessage(e)}`);
      } finally {
        setSplitting(n => n - 1);
      }
      if (stopped.current) break;
    }
  }

  /* Stop: no more pages are drawn or read; the pages being read finish. Each stopped or failed page can be read again. */
  function stop() {
    stopped.current = true;
    commit(rowsRef.current.map(r => (r.state === 'waiting' ? { ...r, state: 'failed', problem: 'Stopped' } : r)));
  }
  function readAgain(key: string) {
    stopped.current = false;
    patch(key, { state: 'waiting', problem: undefined });
    pump();
  }

  /* This row's unit's part: the bill less what is split to other units. */
  const sharedOf = (r: Row) => (r.shares ?? []).reduce((n, x) => n + (x.amountSen ?? 0), 0);
  const partOf = (r: Row) => (r.amountSen ?? 0) - sharedOf(r);
  const sharesProblem = (r: Row): string | null => {
    const list = r.shares ?? [];
    if (!list.length) return null;
    if (list.some(x => !x.unitId)) return 'Pick the unit of each part.';
    if (list.some(x => !(x.amountSen && x.amountSen > 0))) return 'Enter the amount of each part.';
    if (new Set([r.unitId, ...list.map(x => x.unitId)]).size !== list.length + 1) return 'A unit is in the split twice.';
    if (partOf(r) <= 0) return "The parts come to the whole bill or more: leave this unit's part.";
    return null;
  };
  const ready = (r: Row) => r.state === 'done' && r.tick && !!r.kind && /^\d{4}-\d{2}$/.test(r.billMonth) && (r.amountSen ?? 0) > 0 && !!r.unitId && !sharesProblem(r);
  const patchShare = (key: string, shareKey: string, p: Partial<Share>) => {
    const r = rowsRef.current.find(x => x.key === key);
    if (r) patch(key, { shares: (r.shares ?? []).map(x => (x.key === shareKey ? { ...x, ...p } : x)) });
  };
  const chosen = rows.filter(r => r.state === 'done' && r.tick);
  const recordable = chosen.filter(ready);
  /* What this save replaces, said by the button too: the Check column is off to the right on a smaller screen. */
  const replacing = recordable.flatMap(r => {
    const back = backOf(r);
    return back && !replaceProblem(back, pageOf(r)) ? [{ key: r.key, text: `Page ${r.pageNo} of ${r.fileName}: ${replaceNotes(back, pageOf(r), rm).join(' ')}` }] : [];
  });
  const total = rows.length, finished = rows.filter(r => r.state !== 'waiting' && r.state !== 'reading').length;

  /* A save whose answer never came back can simply be pressed again: pages already recorded are skipped, and the
     answer still lists what finance pays, so the payment requests go out (functions/_lib/utilityScan.ts). */
  async function record() {
    setProblem(null);
    if (chosen.length !== recordable.length) return setProblem(chosen.map(sharesProblem).find(Boolean) ?? 'Every ticked row needs its kind, month, amount and unit.');
    setSaving(true);
    try {
      const res = await api.post<{ recorded: number; alreadyDone: number; rolled: unknown[]; ownerLines: number; notSplit: string[]; toPay: Group[]; replaced: string[]; notices: string[] }>(
        '/expenses/utilities/scan/record', {
          batchId, rows: recordable.map(r => {
            const back = backOf(r);
            return {
              scanId: r.scan!.scanId, unitId: r.unitId, accountId: r.accountId, kind: r.kind, billMonth: r.billMonth, amountSen: r.amountSen,
              periodFrom: r.periodFrom || null, periodTo: r.periodTo || null, dueDate: r.dueDate || null, ownerPaid: r.ownerPaid,
              /* A bill replaced on one unit has no box saying who bears it: it stays with whoever bore the old one. */
              ...(back && !(r.shares ?? []).length ? {} : { chargeTo: r.deductOwner === false ? 'the_conts' : 'owner' }),
              ...(r.ownerPartSen != null && !r.ownerPaid && r.deductOwner !== false ? { ownerPartSen: r.ownerPartSen } : {}),
              ...((r.shares ?? []).length ? { shares: r.shares!.map(x => ({ unitId: x.unitId, amountSen: x.amountSen, chargeTo: x.deductOwner ? 'owner' : 'the_conts', ownerPaid: x.ownerPaid })) } : {}),
              ...(back && !replaceProblem(back, pageOf(r)) ? { replaces: back.id } : {}),
            };
          }),
        });
      const done = new Set(recordable.map(r => r.key));
      commit(rowsRef.current.map(r => (done.has(r.key) ? { ...r, state: 'recorded', tick: false } : r)));
      const n = res.recorded + res.alreadyDone;
      toast({ tone: 'success', title: `${n} bill${n === 1 ? '' : 's'} recorded`,
        body: [res.replaced.length ? `${res.replaced.length} took the place of ${res.replaced.length === 1 ? 'a bill' : 'bills'} finance sent back.` : '', ...res.notices,
          res.rolled.length ? `${res.rolled.length} ${res.rolled.length === 1 ? 'goes' : 'go'} on a later statement.` : '', res.ownerLines ? `${res.ownerLines} owner line${res.ownerLines === 1 ? '' : 's'} added.` : ''].filter(Boolean).join(' ') || undefined });
      onRecorded();
      part.current += 1;
      await sendToFinance(res.toPay, part.current);
    } catch (e) {
      const hit = refusedPage(e), row = hit && rowsRef.current.find(r => r.scan?.scanId === hit.scanId), back = hit?.replaces;
      if (!row) return setProblem(errorMessage(e));
      /* On file already, on a request that came back (its unit or month was corrected by hand, say): the row says which
         bill it would replace, and the next press replaces it. */
      if (back) patch(row.key, { replaces: back, ...(hit.onFile ? { tick: tickReplace(back, pageOf(row)) } : {}) });
      const next = back && hit.onFile ? `. ${replaceProblem(back, pageOf(row)) ?? 'Check which bill it replaces, tick it and record again.'}` : '';
      setProblem(`Page ${row.pageNo} of ${row.fileName}: ${errorMessage(e)}${next}`);
    } finally {
      setSaving(false);
    }
  }

  /* One payment request per provider and save; the PDFs and photos its bills came from go with it when small enough. */
  async function sendToFinance(groups: Group[], n: number) {
    const out: Sent[] = [];
    for (const g of groups) {
      const ids = new Set(g.scanIds);
      const sources = [...new Set(rowsRef.current.filter(r => r.scan && ids.has(r.scan.scanId)).map(r => r.file))];
      const size = sources.reduce((s, f) => s + f.size, 0);
      const form = new FormData();
      form.set('data', JSON.stringify({ batchId, part: n, scanIds: g.scanIds, provider: g.provider }));
      if (sources.length <= 8 && size <= 20 * 1024 * 1024) for (const f of sources) form.append('file', f);
      try {
        const made = await api.post<{ requestNo: string; again?: boolean }>('/expenses/utilities/scan/payment-requests', form);
        out.push({ ...g, part: n, requestNo: made.requestNo, again: made.again });
      } catch (e) {
        out.push({ ...g, part: n, failed: errorMessage(e) });
      }
    }
    setToPay(prev => [...prev, ...out]);
  }
  /* Only the requests that failed, each with its own save number (so one that went through is never sent again). */
  async function sendAgain() {
    const failed = toPay.filter(t => t.failed);
    setToPay(prev => prev.filter(t => !t.failed));
    for (const f of failed) await sendToFinance([f], f.part);
  }

  /* The owner's own part as worked out: the days outside the contract (null when the bill is not split). */
  const autoPart = (r: Row): number | null => {
    if (!r.unitId || !r.periodFrom || !r.periodTo || !r.amountSen) return null;
    const s = contractSplit({ from: r.periodFrom, to: r.periodTo }, partOf(r), contractsOf.get(r.unitId) ?? []);
    return s.kind === 'split' ? s.outsideSen : null;
  };
  /* What the row saves (functions/_lib/utilityScan.ts): a typed part is the owner's whole, and the rest of the bill is
     still split by days at the contract (chew, 19 Nov 2026). */
  const splitText = (r: Row) => {
    const typed = r.ownerPartSen != null && !r.ownerPaid ? r.ownerPartSen : 0;
    if (!r.amountSen || typed > partOf(r)) return null;
    const rest = partOf(r) - typed;
    const s = r.unitId && r.periodFrom && r.periodTo ? contractSplit({ from: r.periodFrom, to: r.periodTo }, rest, contractsOf.get(r.unitId) ?? []) : { kind: 'none' as const };
    if (s.kind === 'two-contracts') return 'Two contracts in this period: split by hand';
    const days = s.kind === 'split' ? `${s.outsideDays} days outside the contract ${rm(s.outsideSen)}` : '';
    if (!typed && !days) return null;
    const owner = typed + (s.kind === 'split' ? s.outsideSen : 0);
    const shared = s.kind === 'split' ? `${s.insideDays} days shared ${rm(s.insideSen)}` : `shared ${rm(rest)}`;
    return `Owner alone ${rm(owner)} (${[typed ? `${rm(typed)} set by hand` : '', days].filter(Boolean).join(' + ')}) · ${shared}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Scan bills" sub="Read a month's utility bills from their PDFs or photos, check them, and record them in one go."
        actions={<Button size="sm" variant="secondary" icon={<Icon name="ArrowLeft" size="sm" />} onClick={onBack}>Utility bills</Button>} />
      <Card className="p-4 flex flex-col gap-3">
        <FileDropRow label="Add bills" hint="PDFs (every page is read on its own) or photos." accept="application/pdf,image/*" multiple
          onPick={l => void pick(l)} busy={splitting > 0} />
        {total > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-[length:var(--text-small)]">
            <span>{finished < total ? `Reading page ${finished + 1} of ${total}` : `${total} page${total === 1 ? '' : 's'} read`}</span>
            {finished < total && <Button size="sm" variant="ghost" onClick={stop}>Stop</Button>}
          </div>
        )}
        {ctx.error && <div role="alert" className="text-danger">{ctx.error}</div>}
      </Card>

      {rows.length > 0 && (
        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse text-[length:var(--text-small)]">
              <thead className="sticky top-0 bg-[var(--color-surface)]">
                <tr className="text-left">
                  {['Record', 'Page', 'Kind', 'Bill month', 'Period', 'Amount (RM)', 'Unit', 'Owner paid this bill', 'Check'].map(h => <th key={h} className={`${cell} font-semibold`}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const editable = r.state === 'done';
                  const c = r.scan ? COLOUR[r.scan.match.colour] : null;
                  const split = splitText(r);
                  const back = backOf(r);
                  return (
                    <tr key={r.key} className={r.state === 'recorded' || r.state === 'skipped' ? 'opacity-60' : undefined}>
                      <td className={cell}>
                        <input type="checkbox" aria-label={`Record page ${r.pageNo} of ${r.fileName}`} checked={r.tick} disabled={!editable}
                          onChange={e => patch(r.key, { tick: e.target.checked })} />
                      </td>
                      <td className={cell}>
                        <a href={r.thumb} target="_blank" rel="noreferrer" title="Open the page">
                          <img src={r.thumb} alt={`Page ${r.pageNo} of ${r.fileName}`} className="w-14 h-14 object-cover rounded border border-[var(--color-border-muted)]" />
                        </a>
                        <div className="mt-1 max-w-[7rem] truncate text-[var(--color-text-muted)]" title={r.fileName}>p. {r.pageNo}</div>
                      </td>
                      <td className={cell}><Select label="Kind" value={r.kind} onChange={v => patch(r.key, { kind: v as Kind })} options={KINDS} placeholder="Kind" disabled={!editable} className="w-36" /></td>
                      <td className={cell}>
                        <Select label="Bill month" value={r.billMonth} onChange={v => patch(r.key, { billMonth: v })} options={monthOptions(r.billMonth)} placeholder="Month" disabled={!editable} className="w-32" />
                      </td>
                      <td className={`${cell} min-w-[12rem]`}>
                        <div className="flex flex-col gap-1">
                          <DateField aria-label="Period from" value={r.periodFrom} onChange={v => patch(r.key, { periodFrom: v })} />
                          <DateField aria-label="Period to" value={r.periodTo} onChange={v => patch(r.key, { periodTo: v })} />
                          {split && <span className="text-[var(--color-text-muted)]">{split}</span>}
                        </div>
                      </td>
                      <td className={`${cell} min-w-[9rem]`}>
                        <div className="flex flex-col gap-1">
                          <MoneyInput aria-label="Amount" valueSen={r.amountSen} onChangeSen={v => patch(r.key, { amountSen: v })} disabled={!editable} />
                          {!r.ownerPaid && (
                            <MoneyInput aria-label="Owner's own part" help="Owner alone" valueSen={r.ownerPartSen ?? null}
                              placeholder={autoPart(r) != null ? (autoPart(r)! / 100).toFixed(2) : '0.00'}
                              onChangeSen={v => patch(r.key, { ownerPartSen: v })} disabled={!editable}
                              error={r.ownerPartSen != null && r.amountSen != null && r.ownerPartSen > r.amountSen
                                // The read amount can leave out a previous balance (chew, 19 Nov 2026): say what to put in Amount.
                                ? `More than the bill. If it has a previous balance, put the whole bill in Amount (${rm(r.amountSen + r.ownerPartSen)} with both).`
                                : undefined} />
                          )}
                          <DateField aria-label="Due date" help="Due" value={r.dueDate} onChange={v => patch(r.key, { dueDate: v })} />
                        </div>
                      </td>
                      <td className={`${cell} min-w-[14rem]`}>
                        <div className="flex flex-col gap-2">
                          <UnitPicker label="Unit" units={roster} value={r.unitId} disabled={!editable}
                            onChange={id => patch(r.key, { unitId: id, accountId: id && id === r.scan?.unitId ? r.scan.match.accountId : null, tick: r.tick || !!id })} />
                          {/* Only on a bill split across units (chew, 26 Nov 2026): a bill on one unit is the owner's
                              share, as before the split came in; split, each part says whether its owner shares it. */}
                          {(r.shares ?? []).length > 0 && (
                            <label className="flex items-center gap-2">
                              <input type="checkbox" aria-label="Deduct from this unit's owner" checked={r.deductOwner !== false} disabled={!editable}
                                onChange={e => patch(r.key, { deductOwner: e.target.checked })} />
                              Deduct from owner
                            </label>
                          )}
                          {/* One bill for two or more units (chew, 25 Nov 2026): an amount typed for each other unit, each
                              deducted from its owner or not and paid back to its owner or not; this unit keeps the rest. */}
                          {(r.shares ?? []).length > 0 && (
                            <span className="text-[var(--color-text-muted)]">This unit's part {rm(Math.max(0, partOf(r)))}</span>
                          )}
                          {(r.shares ?? []).map((x, i) => (
                            <div key={x.key} className="flex flex-col gap-1 rounded border border-[var(--color-border-muted)] p-2">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold">Part {i + 2}</span>
                                <Button size="sm" variant="ghost" disabled={!editable} aria-label={`Remove part ${i + 2}`}
                                  onClick={() => {
                                    const shares = (r.shares ?? []).filter(y => y.key !== x.key);
                                    /* Back to one unit: the bill is the owner's share again, with no box left to say otherwise. */
                                    patch(r.key, shares.length ? { shares } : { shares, deductOwner: true });
                                  }}>Remove</Button>
                              </div>
                              <UnitPicker label={`Part ${i + 2} unit`} units={roster} value={x.unitId} disabled={!editable} onChange={id => patchShare(r.key, x.key, { unitId: id })} />
                              <MoneyInput aria-label={`Part ${i + 2} amount`} valueSen={x.amountSen} disabled={!editable} onChangeSen={v => patchShare(r.key, x.key, { amountSen: v })} />
                              <label className="flex items-center gap-2">
                                <input type="checkbox" aria-label={`Part ${i + 2}: deduct from its owner`} checked={x.deductOwner} disabled={!editable}
                                  onChange={e => patchShare(r.key, x.key, { deductOwner: e.target.checked })} />
                                Deduct from owner
                              </label>
                              <label className="flex items-center gap-2">
                                <input type="checkbox" aria-label={`Part ${i + 2}: its owner paid it, pay it back`} checked={x.ownerPaid} disabled={!editable}
                                  onChange={e => patchShare(r.key, x.key, { ownerPaid: e.target.checked })} />
                                Owner paid (pay back)
                              </label>
                            </div>
                          ))}
                          {editable && (
                            <Button size="sm" variant="secondary" onClick={() => patch(r.key, { shares: [...(r.shares ?? []), { key: crypto.randomUUID(), unitId: '', amountSen: null, deductOwner: true, ownerPaid: false }] })}>
                              Split with another unit
                            </Button>
                          )}
                          {sharesProblem(r) && <span className="text-danger">{sharesProblem(r)}</span>}
                        </div>
                      </td>
                      <td className={cell}>
                        <input type="checkbox" aria-label="Owner paid this bill" checked={r.ownerPaid} disabled={!editable} onChange={e => patch(r.key, { ownerPaid: e.target.checked })} />
                      </td>
                      <td className={`${cell} min-w-[14rem]`}>
                        {r.state === 'waiting' && <span className="text-[var(--color-text-muted)]">Waiting</span>}
                        {r.state === 'reading' && <span className="text-[var(--color-text-muted)]">Reading…</span>}
                        {r.state === 'failed' && (
                          <div className="flex flex-col items-start gap-1">
                            <span className="text-danger">{r.problem}</span>
                            <Button size="sm" variant="ghost" onClick={() => readAgain(r.key)}>Read again</Button>
                          </div>
                        )}
                        {r.state === 'recorded' && <span>Recorded</span>}
                        {r.state === 'skipped' && (
                          <span className="flex flex-col items-start gap-1">
                            <span className="text-[var(--color-text-muted)]">{r.problem}</span>
                            <Button size="sm" variant="secondary" onClick={() => void ownBill(r)}>Record as its own bill</Button>
                          </span>
                        )}
                        {c && r.state === 'done' && (
                          <div className="flex flex-col gap-1">
                            <span className="self-start"><StatusBadge tone={c.tone} label={c.label} size="sm" /></span>
                            {r.scan!.match.reasons.filter(x => !(back && x === 'Already recorded')).map(x => <span key={x} className={x === 'Already recorded' ? 'font-semibold' : 'text-[var(--color-text-muted)]'}>{x}</span>)}
                            {back && replaceNotes(back, pageOf(r), rm).map((x, i) => <span key={x} className={i === 0 ? 'font-semibold' : undefined}>{x}</span>)}
                            {r.scan!.read.confidenceNotes && <span className="text-[var(--color-text-muted)]">{r.scan!.read.confidenceNotes}</span>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 p-4 border-t border-[var(--color-border-muted)]">
            {replacing.length > 0 && (
              <div className="basis-full flex flex-col gap-1 text-[length:var(--text-small)]">
                {replacing.map(x => <span key={x.key}>{x.text}</span>)}
              </div>
            )}
            <Button variant="primary" disabled={saving || recordable.length === 0} onClick={() => void record()}>
              {saving ? 'Recording…' : `Record ${recordable.length} bill${recordable.length === 1 ? '' : 's'}`}
            </Button>
            {problem && <span role="alert" className="text-danger">{problem}</span>}
          </div>
        </Card>
      )}

      {toPay.length > 0 && (
        <Card className="p-4 flex flex-col gap-2">
          <h2 className="font-semibold">Sent to finance</h2>
          {toPay.map((t, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              <span>{t.provider} {rm(t.amountSen)} ({t.count} bill{t.count === 1 ? '' : 's'})</span>
              {t.requestNo ? <span className="text-[var(--color-text-muted)]">Payment request {t.requestNo}{t.again ? ', sent again' : ''}</span>
                : <span className="text-danger">Not sent: {t.failed}</span>}
            </div>
          ))}
          {toPay.some(t => t.failed) && <div><Button size="sm" variant="secondary" onClick={() => void sendAgain()}>Send to finance again</Button></div>}
        </Card>
      )}
    </div>
  );
}

