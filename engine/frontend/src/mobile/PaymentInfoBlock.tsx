import { formatDate } from "../lib/utils";

export type RecordedPaymentLike = {
  method: string | null;
  paid_at: string | null;
  account_sheet?: string | null;
  collected_by_name?: string | null;
  approval_code?: string | null;
  merchant_provider?: string | null;
  installment_months?: number | null;
  online_type?: string | null;
  merchantProvider?: string | null;
  installmentMonths?: number | null;
  onlineType?: string | null;
  converted_from_so_doc_no?: string | null;
  convertedFromSoDocNo?: string | null;
  amount_sen?: number | null;
  converted_to_so_doc_no?: string | null;
  refund_pv_id?: string | null;
};

const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash', transfer: 'Online', merchant: 'Merchant', installment: 'Installment', converted: 'Convert from another SO',
};
const methodLabel = (m: string | null): string => (m ? METHOD_LABELS[m] ?? m : '—');

const dm = (d: string | null | undefined): string => formatDate(d);

export function PaymentInfoBlock({ payment }: { payment: RecordedPaymentLike }) {
  const p = payment;
  const bank = p.merchantProvider ?? p.merchant_provider;
  const months = p.installmentMonths ?? p.installment_months;
  const online = p.onlineType ?? p.online_type;
  const meta = [dm(p.paid_at), p.account_sheet, p.collected_by_name]
    .filter((x) => x && String(x).trim())
    .join(' · ');
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink)' }}>{Number(p.amount_sen) < 0 ? (p.refund_pv_id ? 'Refund' : 'Moved out') : methodLabel(p.method)}</div>
      <div className="money" style={{ fontSize: 10.5, color: 'var(--mut)', marginTop: 2 }}>{meta}</div>
      {(p.method === 'merchant' || p.method === 'installment') && (
        <div className="money" style={{ fontSize: 10, color: 'var(--mut2)' }}>
          {[bank, typeof months === 'number' ? `${months} month${months === 1 ? '' : 's'}` : 'One shot']
            .filter((x) => x && String(x).trim())
            .join(' · ')}
        </div>
      )}
      {p.method === 'converted' && Number(p.amount_sen) < 0 ? (
        <div className="money" style={{ fontSize: 10, color: 'var(--mut2)' }}>{p.converted_to_so_doc_no ? `to ${p.converted_to_so_doc_no}` : 'money that left this order'}</div>
      ) : p.method === 'converted' ? (
        <div className="money" style={{ fontSize: 10, color: 'var(--mut2)' }}>from {p.convertedFromSoDocNo ?? p.converted_from_so_doc_no ?? '—'}</div>
      ) : null}
      {p.method === 'transfer' && online ? (
        <div className="money" style={{ fontSize: 10, color: 'var(--mut2)' }}>{online}</div>
      ) : null}
      {p.approval_code ? (
        <div className="money" style={{ fontSize: 10, color: 'var(--mut2)' }}>Approval {p.approval_code}</div>
      ) : null}
    </div>
  );
}
