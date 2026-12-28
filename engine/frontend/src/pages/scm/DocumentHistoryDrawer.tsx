/* DocumentHistoryDrawer — one line per document detail page.

   EntityHistoryPanel already takes the five props a drawer needs, and the four
   existing call sites each spell all five out. That was fine at four; at nine it
   is nine places to keep a label dictionary, an entity name and a StatusPill
   vocabulary agreed with each other, and the whole reason this change exists is
   that TWO such lists had silently disagreed for months.

   So the per-document constants live here, in one registry keyed by the same
   entity type the backend records under, and a page mounts its history with:

     {historyOpen && (
       <DocumentHistoryDrawer doc="SALES_INVOICE" id={inv.id} label={inv.doc_no}
                              onClose={closeHistory} />
     )}

   Adding a document is one row in DOCS, not a fifth copy of the same six lines.

   Not every AuditEntityType is in DOCS. PURCHASE_RETURN and
   INVENTORY_ADJUSTMENT are recorded write-only today and have no detail screen
   asking for them, so the registry's key type is a SUBSET rather than the full
   union — an entry appears when a page needs it, and the compiler refuses a
   `doc` this file cannot render. */

import { memo, useCallback, useState, type CSSProperties } from 'react';
import { Button } from '@2990s/design-system';
import { History } from 'lucide-react';
import { EntityHistoryPanel } from './EntityHistoryPanel';
import type { RecordStamps } from '../../conts/beforeHistory';
import type { AuditLabelDictionary } from '../../components/audit/audit-labels';
import type { AuditEntityType } from '../../vendor/scm/lib/entity-audit-queries';
import type { StatusDocType } from '../../vendor/scm/lib/status-pill';
import {
  PURCHASE_ORDER_AUDIT_LABELS,
  PRODUCTION_ORDER_AUDIT_LABELS,
  PURCHASE_INVOICE_AUDIT_LABELS,
  SALES_INVOICE_AUDIT_LABELS,
  DELIVERY_ORDER_AUDIT_LABELS,
} from './document-audit-labels';
import {
  AP_INVOICE_AUDIT_LABELS,
  GRN_AUDIT_LABELS,
  JOURNAL_ENTRY_AUDIT_LABELS,
  PAYMENT_VOUCHER_AUDIT_LABELS,
  STOCK_TAKE_AUDIT_LABELS,
  STOCK_TRANSFER_AUDIT_LABELS,
} from './entity-audit-labels';

type DocSpec = {
  /* Shown in the drawer's accessible dialog label, in the words staff use for
     the document rather than the backend's SCREAMING_CASE. */
  entityName: string;
  labels: AuditLabelDictionary;
  statusDocType: StatusDocType;
};

export type HistoryDocType = Extract<
  AuditEntityType,
  'PURCHASE_ORDER' | 'PRODUCTION_ORDER' | 'PURCHASE_INVOICE' | 'SALES_INVOICE' | 'DELIVERY_ORDER'
  | 'GRN' | 'PAYMENT_VOUCHER' | 'STOCK_TAKE' | 'STOCK_TRANSFER' | 'AP_INVOICE' | 'JOURNAL_ENTRY'
>;

export const DOCS: Record<HistoryDocType, DocSpec> = {
  PURCHASE_ORDER:   { entityName: 'Purchase order',   labels: PURCHASE_ORDER_AUDIT_LABELS,   statusDocType: 'po' },
  PRODUCTION_ORDER: { entityName: 'Production order',   labels: PRODUCTION_ORDER_AUDIT_LABELS,   statusDocType: 'production' },
  PURCHASE_INVOICE: { entityName: 'Purchase invoice', labels: PURCHASE_INVOICE_AUDIT_LABELS, statusDocType: 'pi' },
  SALES_INVOICE:    { entityName: 'Invoice',          labels: SALES_INVOICE_AUDIT_LABELS,    statusDocType: 'si' },
  DELIVERY_ORDER:   { entityName: 'Delivery order',   labels: DELIVERY_ORDER_AUDIT_LABELS,   statusDocType: 'do' },
  GRN:              { entityName: 'Goods receipt',    labels: GRN_AUDIT_LABELS,              statusDocType: 'grn' },
  PAYMENT_VOUCHER:  { entityName: 'Payment voucher',  labels: PAYMENT_VOUCHER_AUDIT_LABELS,  statusDocType: 'pv' },
  STOCK_TAKE:       { entityName: 'Stock take',       labels: STOCK_TAKE_AUDIT_LABELS,       statusDocType: 'stockTake' },
  STOCK_TRANSFER:   { entityName: 'Stock transfer',   labels: STOCK_TRANSFER_AUDIT_LABELS,   statusDocType: 'stockTransfer' },
  AP_INVOICE:       { entityName: 'AP invoice',       labels: AP_INVOICE_AUDIT_LABELS,       statusDocType: 'apInvoice' },
  JOURNAL_ENTRY:    { entityName: 'Journal',          labels: JOURNAL_ENTRY_AUDIT_LABELS,    statusDocType: 'journal' },
};

export type DocumentHistoryDrawerProps = {
  doc: HistoryDocType;
  /* The header row's UUID. The log is keyed on the id, NOT the doc number —
     passing the doc number here returns an empty history that looks real. */
  id: string;
  /* Human document number, shown in the drawer title. */
  label: string;
  /* Conts: the record itself, for a document that may be older than its history (conts/beforeHistory.ts). */
  record?: RecordStamps;
  onClose: () => void;
};

export const DocumentHistoryDrawer = memo(({ doc, id, label, record, onClose }: DocumentHistoryDrawerProps) => {
  const spec = DOCS[doc];
  return (
    <EntityHistoryPanel
      entityType={doc}
      entityId={id}
      recordLabel={label}
      entityName={spec.entityName}
      labels={spec.labels}
      statusDocType={spec.statusDocType}
      record={record}
      onClose={onClose}
    />
  );
});
DocumentHistoryDrawer.displayName = 'DocumentHistoryDrawer';

/** Conts: the History button with its drawer, for a record that opens inside its list (an AP invoice's pop-out, a
    journal's card). `style`: the dress of a card whose buttons are its own. */
export const DocumentHistoryButton = ({ style, ...drawer }: Omit<DocumentHistoryDrawerProps, 'onClose'> & { style?: CSSProperties }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = () => setOpenId(drawer.id);
  const close = useCallback(() => setOpenId(null), []);
  return (
    <>
      {style
        ? <button type="button" style={style} onClick={open}>History</button>
        : <Button variant="ghost" size="sm" onClick={open}><History size={16} strokeWidth={1.75} /> History</Button>}
      {openId === drawer.id && <DocumentHistoryDrawer {...drawer} onClose={close} />}
    </>
  );
};
