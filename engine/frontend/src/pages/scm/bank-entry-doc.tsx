// ----------------------------------------------------------------------------
// bank-entry-doc — an entry's document on the bank reconciliation, its orders one
// click away (owner 2026-11-10, 2990 October, Not on the bank yet: 我希望这里也可以
// 点开so, 点开后也可以返回这里). The text is the server's (acc/journal-refs: a
// customer's payment reads "OR · SO", money moved off a cancelled order "SO ← SO");
// each order number in it is a FinanceDocLink — its own tab of the in-app strip,
// the order's Back returning here — as Merchant Recon's are. A plain click notes
// where the page was scrolled and what it had ticked, so the way back lands on
// the page as it was.
//
// Every other document opens too (finance, 22 Dec 2026: "add the links on the document"):
// a payment voucher its own page; one with no page here (AutoCount's OR-… and HPV-…,
// an Airbnb payout, a manual journal) its journal entry. The entry number is a link
// to the journal entry as well.
// ----------------------------------------------------------------------------

import { Fragment, useContext } from 'react';
import { rememberReturnScroll } from '../../lib/returnScroll';
import { FinanceDocLink, financeDocHref, journalEntryHref, officialReceiptHref } from './finance/FinanceDocLink';
import { ReconcilePickContext } from './bank-reconcile-pick';
import type { BankReceiptCandidate, LedgerEntry } from './bank-queries';
import look from './BankStatements.module.css';

/** A sales order number: HC-SO-2608-001, 2990-SO-2609-016, HC-SO-013512. */
const ORDER_NO = /^[A-Z0-9]+-SO-\d[\d-]*$/;

/** The document text, cut where the server joined its parts, each part saying whether it is an order. */
export const orderLinkParts = (text: string): Array<{ text: string; order: boolean }> =>
  text.split(/( · | ← )/).filter((t) => t !== '').map((t) => ({ text: t, order: ORDER_NO.test(t) }));

/** What the entry is, in the words a person holds: its reference, else its source and document. */
export const entryDocText = (e: Pick<LedgerEntry, 'sourceType' | 'sourceDocNo'> & { reference?: string | null }): string =>
  e.reference ?? ([e.sourceType, e.sourceDocNo].filter(Boolean).join(' · ') || '—');

type EntryRef = Pick<LedgerEntry, 'jeNo' | 'entryDate' | 'sourceType' | 'sourceDocNo'>;

/** Where an entry's document opens when it names no order: a voucher's own page, else the journal entry. */
export const entryDocHref = (e: EntryRef): string =>
  /^PV(_REVERSAL)?$/.test(e.sourceType ?? '') && e.sourceDocNo
    ? financeDocHref('PV', e.sourceDocNo)
    : journalEntryHref(e.jeNo, e.entryDate);

/** What the page notes as a link leaves it: its scroll and its ticks. */
const useNoteReturn = (): (() => void) => {
  const pick = useContext(ReconcilePickContext);
  return () => {
    rememberReturnScroll();
    pick?.keepForReturn();
  };
};

/** The entry number, opening the journal entry. */
export function EntryNumber({ entry }: { entry: Pick<LedgerEntry, 'jeNo' | 'entryDate'> }) {
  const onOpen = useNoteReturn();
  return <span className={look.entryDoc}><FinanceDocLink to={journalEntryHref(entry.jeNo, entry.entryDate)} onOpen={onOpen}>{entry.jeNo}</FinanceDocLink></span>;
}

/** A waiting receipt's number, opening that receipt on the receipts page. */
export function ReceiptNumber({ receipt }: { receipt: Pick<BankReceiptCandidate, 'id' | 'orNumber' | 'paidAt'> }) {
  const onOpen = useNoteReturn();
  return <span className={look.entryDoc}><FinanceDocLink to={officialReceiptHref(receipt.id, receipt.paidAt)} onOpen={onOpen}>{receipt.orNumber}</FinanceDocLink></span>;
}

export function EntryDocument({ text, entry }: { text: string; entry?: EntryRef }) {
  const onOpen = useNoteReturn();
  const parts = orderLinkParts(text);
  if (entry && text !== '—' && !parts.some((p) => p.order)) {
    return <span className={look.entryDoc}><FinanceDocLink to={entryDocHref(entry)} onOpen={onOpen}>{text}</FinanceDocLink></span>;
  }
  /* In the cell's own type (a bold document stays bold), with the Finance link's dotted underline. */
  return (
    <span className={look.entryDoc}>
      {parts.map((p, i) => (p.order
        ? <FinanceDocLink key={i} to={`/scm/sales-orders/${encodeURIComponent(p.text)}`} onOpen={onOpen}>{p.text}</FinanceDocLink>
        : <Fragment key={i}>{p.text}</Fragment>))}
    </span>
  );
}
