/* What a saved quotation has that a sales order does not, around the sales order's page: its status steps, revisions,
   print, and the print details and payment terms under the lines (owner, 6 Nov 2026). */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CircleX, Copy, FileCheck2, FileDown, FilePlus2, Pencil, Printer, Send, Undo2 } from 'lucide-react';
import { Button } from '../../components/Button';
import { DocAttachments } from '../../components/doc-attachments/DocAttachments';
import { useToast } from '../../hooks/useToast';
import {
  contractPostingWarning, instalmentsForSave, refusalOf, renoSend, sectionsForSave, useBrands, useRenoMutation, useTerms,
  type ContractPosting, type DocHeader, type DocSection, type Instalment, type QuotationView,
} from '../../lib/renovation/api';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';
import { useConvertAskingCustomer } from '../renovation/useCustomerForSo';
import { DeleteQuotationButton } from '../renovation/DeleteRecordButton';
import { HeaderForm, InstalmentEditor, totalsOfSections, TotalsCard } from '../renovation/DocParts';
import { QuotationPhoneBar, type QuotationAction } from './QuotationPhoneBar';
import { QuotationSoPrint } from './renovationQuotationPrint';
import { Card, ErrorBanner, todayIso } from '../renovation/shared';
import { SaveAsPackageDialog } from '../renovation/renovationPackagePick';

/** The header a copied quotation starts with: who the customer is and where the work is are cleared (the copy is
    for someone else), the dates restart today, and the package's own wording, discount and print setup stay. */
export function copiedHeader(h: DocHeader, brandId: number | null): DocHeader {
  return {
    ...h,
    brandId,
    attention: '', customerName: '', customerPhone: '', customerEmail: '',
    building: '', unitNo: '', siteAddress: '', propertyType: '', layoutLabel: '',
    bedrooms: null, bedroomsText: '', bathrooms: null, builtUpSqft: null, landAreaSqft: null, landSize: '',
    state: '', city: '', postcode: '',
    docDate: todayIso(), lastAmended: null, validUntil: null,
  };
}

export function useQuotationActions({ view, canQuote, editable, sections, header, instalments, brandId, onEdit }: {
  view: QuotationView;
  canQuote: boolean;
  editable: boolean;
  sections: DocSection[];
  header: DocHeader;
  instalments: Instalment[];
  brandId: number | null;
  onEdit: () => void;
}): { headerActions: ReactNode; phoneError: ReactNode; phoneBar: ReactNode; dialogs: ReactNode } {
  const { quotation, revision, revisions } = view;
  const navigate = useNavigate();
  const toast = useToast();
  const brands = useBrands();
  const convertAskingCustomer = useConvertAskingCustomer();
  const [, setParams] = useSearchParams();
  const [refusal, setRefusal] = useState<{ message: string } | null>(null);
  const setError = (message: string | null) => setRefusal(message === null ? null : { message });
  const phoneErrorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (refusal) phoneErrorRef.current?.scrollIntoView({ block: 'center' }); }, [refusal]);
  const [printOpen, setPrintOpen] = useState(false);
  const [isSavingPackage, setIsSavingPackage] = useState(false);
  const run = useRenoMutation(async (fn: () => Promise<unknown>) => fn());
  const busy = run.isPending;
  const current = canQuote && !quotation.lockedAt && revision.revNo === quotation.currentRev;

  const act = async (fn: (version: number) => Promise<unknown>) => {
    setError(null);
    try { return await run.mutateAsync(() => fn(quotation.version)); } catch (e) { setError(refusalOf(e).message); return null; }
  };
  const status = async (to: string, confirm?: string) => {
    if (confirm && !(await serviceConfirm({ title: confirm }))) return;
    /* Sending freezes the lines, and convert refuses a priced line with no product: say so while it can still be fixed. */
    const noProduct = to === 'SENT' && quotation.status === 'DRAFT' ? sections.flatMap((s) => s.lines).filter((l) => l.kind === 'ITEM' && !l.itemCode).length : 0;
    if (noProduct) { setError(`${noProduct} priced line${noProduct === 1 ? ' has' : 's have'} no product picked. Pick one first (RN- for generic works).`); return; }
    await act((version) => renoSend(`/quotations/${quotation.id}/status`, 'POST', { status: to, version }));
  };
  const newRevision = async () => {
    if (!(await serviceConfirm({ title: `Start revision R${quotation.currentRev + 1}?`, body: `${revision.docNo} is frozen as sent; the new revision is a copy you can edit.` }))) return;
    await act((version) => renoSend(`/quotations/${quotation.id}/revisions`, 'POST', { version }));
    setParams({}, { replace: true });
  };
  const convert = async () => {
    if (!(await serviceConfirm({ title: 'Convert to the sales order?', body: `Every line of ${revision.docNo} becomes the contract of this project, and the quotation locks.`, confirmLabel: 'Convert' }))) return;
    const r = await act((version) => convertAskingCustomer(revision.header, (customer) => (
      renoSend<{ docNo: string; posting?: ContractPosting }>(`/quotations/${quotation.id}/convert`, 'POST', { version, soDate: todayIso(), ...customer })))) as { docNo: string; posting?: ContractPosting } | null;
    if (!r) return;
    const warning = contractPostingWarning(r.posting);
    if (warning) toast.warning(warning);
    navigate(`/scm/renovation/contracts/${encodeURIComponent(r.docNo)}`);
  };
  /* Copy as new (owner, 9 Nov 2026): a renovation package reused for another customer. Lines, payment terms and
     the quotation's own wording come across; the customer, the property and the project are left blank to fill in,
     and the copy starts as a fresh draft dated today. */
  const copyAsNew = async () => {
    if (!(await serviceConfirm({
      title: `Copy ${revision.docNo} as a new quotation?`,
      body: 'Every line and the payment terms are copied into a new draft. Customer, property and project are left blank for you to fill in.',
      confirmLabel: 'Copy',
    }))) return;
    const r = await act(() => renoSend<{ id: string }>('/quotations', 'POST', {
      projectId: null,
      brandId,
      header: copiedHeader(header, brandId),
      sections: sectionsForSave(sections),
      instalments: instalmentsForSave(instalments),
    })) as { id: string } | null;
    if (!r) return;
    toast.success(`Copied from ${revision.docNo}. Fill in the customer and property.`);
    navigate(`/scm/renovation/quotations/${r.id}`);
  };
  const brand = brands.data?.brands.find((b) => b.brandId === brandId);

  const isStatus = (...statuses: string[]) => current && statuses.includes(quotation.status);
  const actions: QuotationAction[] = [
    ...(canQuote ? [{ label: 'Copy as new', icon: Copy, variant: 'ghost', phoneSlot: 'reuse', isDisabled: busy, onPress: copyAsNew } as const] : []),
    ...(current ? [{ label: 'Save as package', icon: FileDown, variant: 'ghost', phoneSlot: 'reuse', onPress: () => setIsSavingPackage(true) } as const] : []),
    ...(isStatus('DRAFT') ? [{ label: 'Mark sent', icon: Send, variant: 'secondary', phoneSlot: 'bar', isDisabled: busy, onPress: () => status('SENT') } as const] : []),
    ...(isStatus('SENT') ? [{ label: 'Accepted', icon: FileCheck2, variant: 'primary', phoneSlot: 'bar', isDisabled: busy, onPress: () => status('ACCEPTED', `Mark ${revision.docNo} accepted by the customer?`) } as const] : []),
    ...(isStatus('DRAFT', 'SENT') ? [{ label: 'Rejected', icon: CircleX, isIconPhoneOnly: true, variant: 'danger', phoneSlot: 'danger', isDisabled: busy, onPress: () => status('REJECTED', 'Mark this quotation rejected?') } as const] : []),
    ...(isStatus('ACCEPTED') ? [{ label: 'Undo accept', icon: Undo2, isIconPhoneOnly: true, variant: 'secondary', phoneSlot: 'step', isDisabled: busy, onPress: () => status('SENT') } as const] : []),
    ...(current && !isStatus('ACCEPTED', 'DRAFT') ? [{ label: `New revision R${quotation.currentRev + 1}`, icon: FilePlus2, isIconPhoneOnly: true, variant: 'secondary', phoneSlot: isStatus('SENT') ? 'step' : 'bar', isDisabled: busy, onPress: newRevision } as const] : []),
    ...(isStatus('ACCEPTED') ? [{ label: 'Convert to sales order', icon: FileCheck2, isIconPhoneOnly: true, variant: 'primary', phoneSlot: 'bar', isDisabled: busy, onPress: convert } as const] : []),
    ...(editable ? [{ label: 'Edit', icon: Pencil, variant: 'primary', phoneSlot: 'bar', isDisabled: busy, onPress: onEdit } as const] : []),
  ];
  const openPrint = () => setPrintOpen(true);

  return {
    headerActions: (
      <>
        {revisions.length > 1 && (
          <select aria-label="Revision" className="h-9 rounded-md border border-border bg-surface px-2 text-[13px]" value={revision.revNo}
            onChange={(e) => setParams(Number(e.target.value) === quotation.currentRev ? {} : { rev: e.target.value })}>
            {revisions.map((r) => <option key={r.revNo} value={r.revNo}>{r.docNo}{r.frozenAt ? ' (frozen)' : ''}</option>)}
          </select>
        )}
        <Button variant="secondary" icon={<Printer size={15} />} onClick={openPrint}>Print PDF</Button>
        {actions.map(({ label, icon: Icon, isIconPhoneOnly, variant, isDisabled, onPress }) => (
          <Button key={label} variant={variant} icon={isIconPhoneOnly ? undefined : <Icon size={15} />} disabled={isDisabled} onClick={onPress}>{label}</Button>
        ))}
        {current && quotation.canDelete && (
          <DeleteQuotationButton quotation={quotation} docNo={revision.docNo} onError={setError}
            onDeleted={() => navigate('/scm/renovation/quotations', { replace: true })} />
        )}
        {refusal && <div className="basis-full"><ErrorBanner error={refusal.message} onClose={() => setError(null)} /></div>}
      </>
    ),
    phoneError: refusal && <div ref={phoneErrorRef} className="md:hidden"><ErrorBanner error={refusal.message} onClose={() => setError(null)} /></div>,
    phoneBar: <QuotationPhoneBar actions={actions} onPrint={openPrint} />,
    dialogs: (
      <>
        <SaveAsPackageDialog docNo={revision.docNo} defaultName={`${header.building || header.customerName} ${header.unitNo}`.trim()} sections={sections}
          open={isSavingPackage} onClose={() => setIsSavingPackage(false)}
          onSaved={(id, code, openIt, replaced) => { setIsSavingPackage(false); toast.success(replaced ? `Lines in ${code} replaced.` : `${code} saved as a draft package.`); if (openIt) navigate(`/scm/renovation/packages/${id}`); }} />
        <QuotationSoPrint open={printOpen} onClose={() => setPrintOpen(false)} docNo={revision.docNo} status={quotation.status} header={header} sections={sections}
          instalments={instalments} brand={brand} />
      </>
    ),
  };
}

export function QuotationNotices({ view, editable }: { view: QuotationView; editable: boolean }) {
  const { quotation, revision } = view;
  if (quotation.convertedSoDocNo) {
    return (
      <div className="rounded-lg border border-synced/30 bg-synced-bg px-3 py-2 text-[13px] text-synced">
        Converted to sales order <Link className="font-semibold underline" to={`/scm/renovation/contracts/${encodeURIComponent(quotation.convertedSoDocNo)}`}>{quotation.convertedSoDocNo}</Link>. This quotation is locked.
      </div>
    );
  }
  if (editable || revision.revNo !== quotation.currentRev || quotation.status === 'DRAFT') return null;
  return <div className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-[13px] text-ink-secondary">This revision is {quotation.status.toLowerCase()}; start a new revision to change it.</div>;
}

/** Under the lines: print details, payment terms, files and the totals as the quotation prints them. */
export function QuotationCards({ view, canQuote, editable, sections, header, onHeader, instalments, onInstalments, brandId }: {
  view: QuotationView;
  canQuote: boolean;
  editable: boolean;
  sections: DocSection[];
  header: DocHeader;
  onHeader: (patch: Partial<DocHeader>) => void;
  instalments: Instalment[];
  onInstalments: (rows: Instalment[]) => void;
  brandId: number | null;
}) {
  const terms = useTerms();
  const totals = totalsOfSections(sections, header.docDiscountSen);
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-3">
        <Card title="Quotation details">
          <HeaderForm header={header} disabled={!editable} brands={[]} brandId={brandId} partyElsewhere onChange={onHeader} />
        </Card>
        <Card title="Payment terms">
          <InstalmentEditor rows={instalments} disabled={!editable} terms={(terms.data?.templates ?? []).filter((t) => t.brandId == null || t.brandId === brandId)}
            totalSen={totals.finalSen} onChange={onInstalments} />
        </Card>
        <DocAttachments docType="quotation" docId={view.quotation.id} canEdit={canQuote} />
      </div>
      <div><TotalsCard sections={sections} docDiscountSen={header.docDiscountSen} /></div>
    </div>
  );
}
