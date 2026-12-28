import { Fragment, useContext } from 'react';
import { rememberReturnScroll } from '../../lib/returnScroll';
import { FinanceDocLink, financeDocHref, journalEntryHref } from './finance/FinanceDocLink';
import { ReconcilePickContext } from './bank-reconcile-pick';
import type { LedgerEntry } from './bank-queries';
import look from './BankStatements.module.css';

const ORDER_NO = /^[A-Z0-9]+-SO-\d[\d-]*$/;

export const orderLinkParts = (text: string): Array<{ text: string; order: boolean }> =>
  text.split(/( · | ← )/).filter((t) => t !== '').map((t) => ({ text: t, order: ORDER_NO.test(t) }));

export const entryDocText = (e: Pick<LedgerEntry, 'sourceType' | 'sourceDocNo'> & { reference?: string | null }): string =>
  e.reference ?? ([e.sourceType, e.sourceDocNo].filter(Boolean).join(' · ') || '—');

type EntryRef = Pick<LedgerEntry, 'jeNo' | 'entryDate' | 'sourceType' | 'sourceDocNo'>;

export const entryDocHref = (e: EntryRef): string =>
  /^PV(_REVERSAL)?$/.test(e.sourceType ?? '') && e.sourceDocNo
    ? financeDocHref('PV', e.sourceDocNo)
    : journalEntryHref(e.jeNo, e.entryDate);

const useNoteReturn = (): (() => void) => {
  const pick = useContext(ReconcilePickContext);
  return () => {
    rememberReturnScroll();
    pick?.keepForReturn();
  };
};

export function EntryNumber({ entry }: { entry: Pick<LedgerEntry, 'jeNo' | 'entryDate'> }) {
  const onOpen = useNoteReturn();
  return <span className={look.entryDoc}><FinanceDocLink to={journalEntryHref(entry.jeNo, entry.entryDate)} onOpen={onOpen}>{entry.jeNo}</FinanceDocLink></span>;
}

export function EntryDocument({ text, entry }: { text: string; entry?: EntryRef }) {
  const onOpen = useNoteReturn();
  const parts = orderLinkParts(text);
  if (entry && text !== '—' && !parts.some((p) => p.order)) {
    return <span className={look.entryDoc}><FinanceDocLink to={entryDocHref(entry)} onOpen={onOpen}>{text}</FinanceDocLink></span>;
  }
  return (
    <span className={look.entryDoc}>
      {parts.map((p, i) => (p.order
        ? <FinanceDocLink key={i} to={`/scm/sales-orders/${encodeURIComponent(p.text)}`} onOpen={onOpen}>{p.text}</FinanceDocLink>
        : <Fragment key={i}>{p.text}</Fragment>))}
    </span>
  );
}
