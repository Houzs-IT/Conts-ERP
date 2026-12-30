/** On the Unit report: how what the month owes owners stands in the books (chew, 21 and 22 Dec 2026; functions/_lib/
 *  ownerLedger.ts). Make final records it by itself, a few seconds after its answer. The button is for a month made final
 *  before it did (November 2026), and for one the books refused, once the reason is put right. The page reads the same
 *  answer for its Paid column and the Paid button (ownerPaidPick.tsx). */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { useToast } from '../components/Toast';
import { api, notifyFailure } from '../lib/api';
import { cx } from '../lib/design-tokens';
import { monthLabel } from '../lib/format';
import { booksNotes, standingText, toRecord, type OwnersInBooks } from '../lib/ownersInBooks';
import { engineAddress } from '../lib/scmEngine';
import { useApi } from '../lib/useApi';

/** How long the books may still be taking a Make final (it waits 6 s for more of them, then takes up to 18 s), and how
 *  often to look meanwhile. */
const SETTLING_MS = 35_000, EVERY_MS = 4_000;

/** The month in the books, read once for the page. `on`: the month has final statements, and this person may see it.
 *  `finalAt`: the month's latest Make final. `readAt`: when the report was read, by the same clock, the server's. */
export function useOwnersInBooks({ month, on, finalAt, readAt }: { month: string; on: boolean; finalAt: string | null; readAt: string }) {
  const toast = useToast();
  const path = on ? `/statements/owner-ledger?month=${month}` : null;
  const { data: answer, error, reload, poll } = useApi<OwnersInBooks>(path);
  const books = on && answer?.month === month ? answer : null;
  const due = !!books && books.may.record && toRecord(books);
  const [recordingMonth, setRecordingMonth] = useState<string | null>(null);
  const busy = recordingMonth === month;

  // The report was read again (a Make final, an Unlock): so is this. Another month is another path, read by itself.
  const seen = useRef({ path, readAt });
  useEffect(() => {
    const was = seen.current;
    seen.current = { path, readAt };
    if (path && was.path === path && was.readAt !== readAt) reload();
  }, [path, readAt, reload]);
  // A statement made final a moment ago is being recorded now: look again until it is.
  const left = on && finalAt ? SETTLING_MS - (Date.parse(readAt) - Date.parse(finalAt)) : 0;
  const [settling, setSettling] = useState(left > 0);
  useEffect(() => {
    setSettling(left > 0);
    if (left <= 0) return;
    const end = setTimeout(() => setSettling(false), left);
    return () => clearTimeout(end);
  }, [readAt, left]);
  const recording = busy || (settling && due);
  useEffect(() => {
    if (busy || !settling || !due) return;
    const timer = setInterval(poll, EVERY_MS);
    return () => clearInterval(timer);
  }, [busy, settling, due, poll]);

  async function record() {
    setRecordingMonth(month);
    try {
      const now = await api.post<OwnersInBooks>('/statements/owner-ledger', { month });
      if (!toRecord(now)) toast({ tone: 'success', title: `${monthLabel(month, { long: true })}'s owners are in the books.` });
    } catch (e) { notifyFailure(e); } finally { setRecordingMonth(null); reload(); }
  }
  return { books, error: on ? error : null, reload, due, recording, record };
}

export function OwnersInBooksBar({ of, codeOf }: { of: ReturnType<typeof useOwnersInBooks>; codeOf: (unitId: string) => string }) {
  const { books, error, reload, due, recording, record } = of;
  if (!books) {
    return error ? (
      <p className="m-0 flex items-start gap-2 text-meta text-muted-ink">
        <span aria-hidden className="inline-flex pt-px text-warning"><Icon name="TriangleAlert" size="sm" /></span>
        <span>What this month owes owners could not be checked in the books. {error} <button type="button" onClick={reload}
          className="p-0 border-0 bg-transparent font-sans text-meta font-semibold text-ink underline cursor-pointer">Check again</button></span>
      </p>
    ) : null;
  }
  const kinds = books.kinds.flatMap(s => { const t = standingText(s); return t ? [{ ...t, s }] : []; });
  const notes = booksNotes(books, codeOf);
  if (!kinds.length && !notes.length) return null;
  return (
    <section aria-label="Owners in the books" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-solid border-line bg-card px-4 py-2.5">
      <div className="min-w-0 grow basis-72 flex flex-col gap-1">
        {kinds.length > 0 && (
          <ul className="m-0 p-0 list-none flex flex-wrap gap-x-6 gap-y-1 text-copy tabular-nums">
            {kinds.map(({ s, what, how, ok }) => (
              <li key={s.ref} className="flex items-start gap-1.5">
                <span aria-hidden className={cx('inline-flex pt-0.5', ok ? 'text-success' : 'text-warning')}><Icon name={ok ? 'Check' : 'TriangleAlert'} size="sm" /></span>
                <span>
                  {what}
                  {s.invoice && <> · <Link className="font-semibold text-ink underline" to={engineAddress('/finance/ap-invoices', `/scm/ap-invoices?open=${encodeURIComponent(s.invoice.id)}`)}>{s.invoice.no}</Link></>}
                  <span className={ok ? 'text-muted-ink' : 'text-warning'}> · {how}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {notes.length > 0 && <p className="m-0 text-meta text-muted-ink">{notes.join(' ')}</p>}
      </div>
      {due && <Button size="sm" loading={recording} onClick={() => void record()}>{recording ? 'Recording…' : 'Record in the books'}</Button>}
    </section>
  );
}
