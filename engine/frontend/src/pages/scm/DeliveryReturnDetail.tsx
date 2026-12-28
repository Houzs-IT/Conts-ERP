import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Edit3,
  History,
  MoreHorizontal,
  Phone as PhoneIcon,
  Printer,
  Save,
  Share2,
  Warehouse,
  XCircle,
} from "lucide-react";
import { buildVariantSummary, fmtDate, fmtMoneySen, fmtQty, orderLineIdentity } from "@2990s/shared";
import { formatPhone } from "@2990s/shared/phone";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { DataTable, type Column } from "../../components/DataTable";
import { DATA_TABLE_LAYOUT_FAMILIES } from "../../components/dataTableLayoutFamilies";
import { DetailAside, DetailGrid, DetailMain, Section } from "../../components/DetailLayout";
import { DocAttachments, LineFilesButton } from "../../components/doc-attachments/DocAttachments";
import {
  DocumentChoiceDialog,
  DocumentRelationshipMapModal,
} from "../../components/scm/DocumentRelationshipMapModal";
import { PHONE_MORE_BUTTON, phoneMoreHeaderClass } from "../../components/scm/phoneMoreActions";
import { PrintPreviewModal, useOpenPrintPreviewFromUrl, usePrintPreview } from "../../components/scm/PrintPreviewModal";
import { useSetBreadcrumbs } from "../../hooks/useBreadcrumbs";
import { useStaffLookup } from "../../hooks/useStaffLookup";
import { ADDRESS_LINE_1_LABEL, ADDRESS_LINE_1_PLACEHOLDER, ADDRESS_LINE_2_LABEL, ADDRESS_LINE_2_PLACEHOLDER } from "../../lib/addressLineCopy";
import { takeBack } from "../../lib/backTrail";
import { transferFromColumnLabel } from "../../lib/convertScope";
import { customerRefOf } from "../../lib/customer-ref";
import { useDocNumberInAddress } from "../../lib/docRef";
import { scmListReturnTo } from "../../lib/scmListReturn";
import { cn } from "../../lib/utils";
import { useConfirm } from "../../vendor/scm/components/ConfirmDialog";
import { DateField } from "../../vendor/scm/components/DateField";
import { GrowingTextarea } from "../../vendor/scm/components/GrowingTextarea";
import { useNotify } from "../../vendor/scm/components/NotifyDialog";
import { PhoneInput } from "../../vendor/scm/components/PhoneInput";
import { SoLineCard, type SoLineDraft } from "../../vendor/scm/components/SoLineCard";
import { StatePicker } from "../../vendor/scm/components/StatePicker";
import { pickState } from "../../vendor/scm/lib/address-cascade";
import { useStaff } from "../../vendor/scm/lib/admin-queries";
import {
  DELIVERY_RETURN_REF,
  useDeleteDeliveryReturnItem,
  useDeliveryReturnDetail,
  useUpdateDeliveryReturnHeader,
  useUpdateDeliveryReturnItem,
  useUpdateDeliveryReturnStatus,
} from "../../vendor/scm/lib/delivery-return-queries";
import { citiesInState, postcodesInCity, useLocalities } from "../../vendor/scm/lib/localities-queries";
import type { PdfAction } from "../../vendor/scm/lib/pdf-common";
import { optionsOrFallback, useSoDropdownOptions } from "../../vendor/scm/lib/so-dropdown-options-queries";
import { sortByNumeric, sortByText } from "../../vendor/scm/lib/sort-options";
import { DetailLoadFailure } from "./DetailLoadFailure";
import { useDrRelationshipMap } from "./sales-doc-relationship-map";
import { ActivityRow, AsideCard, Divider, Field, initialsOf, KeyDateRow, PersonRow } from "./soDetailParts";
import styles from "./SalesOrderDetail.module.css";
import { userErrorText } from "../../lib/error-sentences";
import { lineNumbersWhere, noProductMessage } from "../../lib/line-numbers";

type DrHeader = {
  id: string;
  return_number: string;
  do_doc_no: string | null;
  delivery_order_id: string | null;
  status: string | null;
  return_date: string;
  reason: string | null;
  debtor_code: string | null;
  debtor_name: string;
  salesperson_id: string | null;
  agent: string | null;
  branding: string | null;
  venue: string | null;
  ref: string | null;
  customer_so_no: string | null;
  sales_location: string | null;
  customer_state: string | null;
  customer_country: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  postcode: string | null;
  customer_type: string | null;
  building_type: string | null;
  phone: string | null;
  email: string | null;
  note: string | null;
  notes: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relationship: string | null;
  local_total_sen: number;
  currency: string;
};

type DrItem = {
  id: string;
  item_code: string;
  description: string | null;
  description2: string | null;
  uom: string | null;
  qty_returned: number;
  condition: string | null;
  unit_price_sen: number;
  discount_sen: number;
  line_total_sen: number | null;
  unit_cost_sen?: number | null;
  cancelled?: boolean;
  item_group?: string | null;
  variants?: Record<string, unknown> | null;
  warehouse_code?: string | null;
  notes?: string | null;
};

type Effective = "open" | "inspected" | "refunded" | "cancelled";

const NOT_SET = "\u2014";
const LIST_PATH = "/scm/delivery-returns";
const LABEL_CLASS = "font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted";
const PHONE_PRIMARY_BUTTON =
  "inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary text-[13.5px] font-bold text-white shadow-sm hover:bg-primary-ink disabled:opacity-40";
const PHONE_ICON_BUTTON =
  "inline-flex h-11 w-11 items-center justify-center rounded-lg bg-surface-2 text-primary-ink hover:bg-primary-soft disabled:opacity-40";

const EFFECTIVE_TONE: Record<
  Effective,
  { tone: "success" | "warning" | "error" | "neutral"; label: string; blurb: string }
> = {
  open: { tone: "warning", label: "Awaiting inspection", blurb: "Goods back · awaiting QC" },
  inspected: { tone: "warning", label: "Ready to refund", blurb: "Inspected · awaiting refund" },
  refunded: { tone: "success", label: "Refunded", blurb: "Loop closed · money returned" },
  cancelled: { tone: "error", label: "Closed", blurb: "Closed · no further action" },
};

const HERO_DOT: Record<"success" | "warning" | "error" | "neutral", string> = {
  success: "bg-synced",
  warning: "bg-accent-bright",
  error: "bg-err",
  neutral: "bg-sidebar-ink-muted",
};

const STAGE_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PENDING: "Pending",
  RECEIVED: "Received",
  INSPECTED: "Inspected",
  REFUNDED: "Refunded",
  CREDIT_NOTED: "Credit noted",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

const statusOf = (header: DrHeader): string => (header.status ?? "").toUpperCase();

const stageLabelOf = (header: DrHeader): string =>
  Object.hasOwn(STAGE_LABEL, statusOf(header)) ? STAGE_LABEL[statusOf(header)] : (header.status ?? "");

const effectiveOf = (header: DrHeader): Effective => {
  const status = statusOf(header);
  if (status === "REFUNDED" || status === "CREDIT_NOTED") return "refunded";
  if (status === "REJECTED" || status === "CANCELLED") return "cancelled";
  if (status === "INSPECTED") return "inspected";
  return "open";
};

const refundLabelOf = (header: DrHeader): string => {
  const effective = effectiveOf(header);
  if (effective === "refunded") return "Refunded";
  if (effective === "cancelled") return statusOf(header) === "REJECTED" ? "Rejected" : "Cancelled";
  return "Refund pending";
};

const refOf = (header: DrHeader): string | null => customerRefOf(header) || null;
const deliveryOrderOf = (header: DrHeader): string | null =>
  header.do_doc_no || header.delivery_order_id?.slice(0, 8) || null;

const refundSenOf = (header: DrHeader, items: DrItem[]): number =>
  header.local_total_sen || items.reduce((sumSen, line) => sumSen + (line.line_total_sen ?? 0), 0);

const lineCountLabel = (count: number): string => `${count} line${count === 1 ? "" : "s"}`;

const headerFormOf = (header: DrHeader) => ({
  customerCode: header.debtor_code ?? "",
  customerName: header.debtor_name,
  customerSoNo: header.customer_so_no ?? "",
  email: header.email ?? "",
  customerType: header.customer_type ?? "",
  salespersonId: header.salesperson_id ?? "",
  buildingType: header.building_type ?? "",
  venue: header.venue ?? "",
  phone: header.phone ?? "",
  address1: header.address1 ?? "",
  address2: header.address2 ?? "",
  city: header.city ?? "",
  postcode: header.postcode ?? "",
  state: header.customer_state ?? "",
  emergencyContactName: header.emergency_contact_name ?? "",
  emergencyContactPhone: header.emergency_contact_phone ?? "",
  emergencyContactRelationship: header.emergency_contact_relationship ?? "",
  returnDate: header.return_date,
  reason: header.reason ?? "",
  note: header.note ?? header.notes ?? "",
  salesLocation: header.sales_location ?? "",
});

type HeaderForm = ReturnType<typeof headerFormOf>;
type EditSectionProps = { form: HeaderForm; onPatch: (patch: Partial<HeaderForm>) => void };

const headerPatchOf = (form: HeaderForm): Record<string, unknown> => ({
  debtorCode: form.customerCode,
  debtorName: form.customerName,
  customerSoNo: form.customerSoNo || null,
  email: form.email,
  customerType: form.customerType,
  salespersonId: form.salespersonId || null,
  buildingType: form.buildingType,
  venue: form.venue,
  phone: form.phone,
  address1: form.address1,
  address2: form.address2,
  city: form.city,
  postcode: form.postcode,
  customerState: form.state,
  state: form.state,
  emergencyContactName: form.emergencyContactName,
  emergencyContactPhone: form.emergencyContactPhone,
  emergencyContactRelationship: form.emergencyContactRelationship,
  returnDate: form.returnDate || null,
  reason: form.reason,
  note: form.note,
  salesLocation: form.salesLocation || null,
});

const lineDraftOf = (line: DrItem): SoLineDraft => ({
  itemCode: line.item_code,
  itemGroup: line.item_group ?? "others",
  description: line.description ?? "",
  uom: line.uom ?? "UNIT",
  qty: line.qty_returned,
  unitPriceSen: line.unit_price_sen,
  discountSen: line.discount_sen,
  unitCostSen: line.unit_cost_sen ?? 0,
  variants: line.variants ?? {},
  remark: line.notes ?? "",
});

const linePatchOf = (draft: SoLineDraft): Record<string, unknown> => ({
  itemCode: draft.itemCode,
  itemGroup: draft.itemGroup,
  description: draft.description,
  uom: draft.uom,
  qtyReturned: draft.qty,
  unitPriceSen: draft.unitPriceSen,
  discountSen: draft.discountSen,
  unitCostSen: draft.unitCostSen,
  variants: draft.variants,
  notes: draft.remark,
});

type ReturnEditor = {
  form: HeaderForm | null;
  patchForm: (patch: Partial<HeaderForm>) => void;
  lineDrafts: ReadonlyMap<string, SoLineDraft>;
  patchLine: (lineId: string, patch: Partial<SoLineDraft>) => void;
  isSaving: boolean;
  saveError: string | null;
  save: () => Promise<void>;
};

function useReturnEditor({ header, items, isEditing, onSaved }: {
  header: DrHeader | null;
  items: DrItem[];
  isEditing: boolean;
  onSaved: () => void;
}): ReturnEditor {
  const updateHeader = useUpdateDeliveryReturnHeader();
  const updateLine = useUpdateDeliveryReturnItem();
  const [typedHeader, setTypedHeader] = useState<Partial<HeaderForm>>({});
  const [lineDrafts, setLineDrafts] = useState<ReadonlyMap<string, SoLineDraft>>(new Map());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const returnId = header?.id;
  useEffect(() => {
    setTypedHeader({});
    setSaveError(null);
  }, [isEditing, returnId]);

  useEffect(() => {
    setLineDrafts((previous) =>
      isEditing ? new Map(items.map((line) => [line.id, previous.get(line.id) ?? lineDraftOf(line)])) : new Map(),
    );
  }, [isEditing, items]);

  const form = useMemo(() => (header ? { ...headerFormOf(header), ...typedHeader } : null), [header, typedHeader]);
  const patchForm = useCallback(
    (patch: Partial<HeaderForm>) => setTypedHeader((previous) => ({ ...previous, ...patch })),
    [],
  );
  const patchLine = useCallback((lineId: string, patch: Partial<SoLineDraft>) => {
    setLineDrafts((previous) => {
      const draft = previous.get(lineId);
      return draft ? new Map(previous).set(lineId, { ...draft, ...patch }) : previous;
    });
  }, []);

  const save = async (): Promise<void> => {
    if (!header || !form || isSaving) return;
    setSaveError(null);
    if ([...lineDrafts.values()].some((draft) => !draft.itemCode.trim())) {
      setSaveError(noProductMessage(lineNumbersWhere(items, (line) => lineDrafts.get(line.id)?.itemCode.trim() === "")));
      return;
    }
    setIsSaving(true);
    let didHeaderSave = false;
    try {
      await updateHeader.mutateAsync({ id: header.id, ...headerPatchOf(form) });
      didHeaderSave = true;
      await Promise.all(
        [...lineDrafts].map(([lineId, draft]) =>
          updateLine.mutateAsync({ id: header.id, itemId: lineId, ...linePatchOf(draft) })),
      );
      onSaved();
    } catch (error) {
      setSaveError(didHeaderSave
        ? `The items were not saved. ${userErrorText(error, "Check them and try again.")}`
        : userErrorText(error, "The return was not saved. Check the details and try again."));
    } finally {
      setIsSaving(false);
    }
  };

  return { form, patchForm, lineDrafts, patchLine, isSaving, saveError, save };
}

function returnLineColumns(header: DrHeader): Column<DrItem>[] {
  return [
    {
      key: "item",
      label: "Item",
      alwaysVisible: true,
      getValue: (line) => line.item_code,
      render: (line) => <ReturnLineItemCell header={header} line={line} />,
    },
    {
      key: "condition",
      label: "Condition",
      width: "108px",
      getValue: (line) => line.condition ?? "",
      render: (line) =>
        line.condition ? (
          <Badge tone="warning" size="xs">{line.condition}</Badge>
        ) : (
          <span className="text-ink-muted">{NOT_SET}</span>
        ),
    },
    {
      key: "qty",
      label: "Qty",
      width: "72px",
      align: "right",
      getValue: (line) => line.qty_returned,
      render: (line) => (
        <span className="font-money text-[13px] text-ink-secondary">
          {fmtQty(line.qty_returned)} <span className="text-[10.5px] text-ink-muted">{line.uom}</span>
        </span>
      ),
    },
    {
      key: "unit",
      label: "Unit price",
      width: "108px",
      align: "right",
      getValue: (line) => line.unit_price_sen,
      render: (line) => (
        <span className="font-money text-[13px] text-ink-secondary">{fmtMoneySen(line.unit_price_sen, header.currency)}</span>
      ),
    },
    {
      key: "total",
      label: "Refund",
      width: "132px",
      align: "right",
      getValue: (line) => line.line_total_sen,
      render: (line) => (
        <span className="font-money text-[13px] font-semibold text-err">{fmtMoneySen(line.line_total_sen ?? 0, header.currency)}</span>
      ),
    },
  ];
}

function ReturnLineItemCell({ header, line }: { header: DrHeader; line: DrItem }) {
  const { primary, secondary } = orderLineIdentity({
    code: line.item_code,
    description: line.description,
    variant: buildVariantSummary(line.item_group ?? "others", line.variants) || (line.description2 ?? ""),
  });
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="truncate text-[13px] font-semibold text-ink">{primary}</div>
        {(secondary || line.warehouse_code) && (
          <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-ink-muted">
            {secondary && <span className="truncate text-ink-secondary">{secondary}</span>}
            {line.warehouse_code && (
              <span className="inline-flex items-center gap-0.5 rounded bg-primary-soft px-1.5 py-0 text-[10px] font-semibold text-primary-ink">
                <Warehouse size={9} />
                {line.warehouse_code}
              </span>
            )}
          </div>
        )}
      </div>
      <LineFilesButton docType="delivery_return" docId={header.id} lineId={line.id} canEdit={statusOf(header) !== "CANCELLED"} />
    </div>
  );
}

type OptionSelectProps = {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  emptyLabel: string;
  missingLabel?: string;
  disabled?: boolean;
  onChange: (nextValue: string) => void;
};

function OptionSelect({ label, value, options, emptyLabel, missingLabel, disabled, onChange }: OptionSelectProps) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      <span className={styles.selectWrap}>
        <select className={styles.fieldSelect} value={value} disabled={disabled}
          onChange={(event) => onChange(event.target.value)}>
          <option value="">{emptyLabel}</option>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          {value && !options.some((option) => option.value === value) && (
            <option value={value}>{missingLabel ?? value}</option>
          )}
        </select>
        <ChevronDown size={14} strokeWidth={1.75} className={styles.selectChevron} />
      </span>
    </label>
  );
}

function CustomerEditFields({ form, onPatch }: EditSectionProps) {
  const customerTypeQuery = useSoDropdownOptions("customer_type");
  const customerTypeOptions = optionsOrFallback("customer_type", customerTypeQuery.data);

  return (
    <div className={styles.formGrid4}>
      <label className={styles.field} style={{ gridColumn: "span 3" }}>
        <span className={styles.fieldLabel}>Customer Name *</span>
        <input className={styles.fieldInput} value={form.customerName}
          onChange={(event) => onPatch({ customerName: event.target.value })} />
      </label>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Ref No.</span>
        <input className={styles.fieldInput} value={form.customerSoNo}
          placeholder="Their PO / SO number"
          onChange={(event) => onPatch({ customerSoNo: event.target.value })} />
      </label>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Phone *</span>
        <PhoneInput className={styles.fieldInput} value={form.phone}
          onChange={(nextPhone) => onPatch({ phone: nextPhone })} />
      </label>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Email</span>
        <input type="email" className={styles.fieldInput} value={form.email}
          onChange={(event) => onPatch({ email: event.target.value })} />
      </label>
      <OptionSelect label="Customer Type" value={form.customerType} options={customerTypeOptions}
        emptyLabel={NOT_SET} onChange={(nextValue) => onPatch({ customerType: nextValue })} />
    </div>
  );
}

function ReturnInfoEditFields({ form, onPatch }: EditSectionProps) {
  const staffQuery = useStaff();
  const activeStaff = (staffQuery.data ?? []).filter((staffMember) => staffMember.active);
  const salespersonOptions = sortByText(activeStaff)
    .map((staffMember) => ({ value: staffMember.id, label: staffMember.name }));
  const buildingTypeQuery = useSoDropdownOptions("building_type");
  const buildingTypeOptions = optionsOrFallback("building_type", buildingTypeQuery.data);

  return (
    <div className={styles.formGrid4}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Return Date</span>
        <DateField className={styles.fieldInput} fullWidth value={form.returnDate}
          onChange={(isoDate) => onPatch({ returnDate: isoDate })} />
      </label>
      <OptionSelect label="Salesperson" value={form.salespersonId} options={salespersonOptions}
        emptyLabel={`${NOT_SET} Pick staff ${NOT_SET}`} missingLabel="(former staff)"
        onChange={(nextValue) => onPatch({ salespersonId: nextValue })} />
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Venue</span>
        <input className={styles.fieldInput} value={form.venue}
          onChange={(event) => onPatch({ venue: event.target.value })} />
      </label>
      <OptionSelect label="Building Type" value={form.buildingType} options={buildingTypeOptions}
        emptyLabel={NOT_SET} onChange={(nextValue) => onPatch({ buildingType: nextValue })} />
      <label className={styles.field} style={{ gridColumn: "span 2" }}>
        <span className={styles.fieldLabel}>Reason</span>
        <GrowingTextarea className={styles.fieldInput} value={form.reason}
          placeholder="Why is this being returned?"
          onChange={(event) => onPatch({ reason: event.target.value })} />
      </label>
      <label className={styles.field} style={{ gridColumn: "span 2" }}>
        <span className={styles.fieldLabel}>Note</span>
        <GrowingTextarea className={styles.fieldInput} value={form.note}
          onChange={(event) => onPatch({ note: event.target.value })} />
      </label>
    </div>
  );
}

function AddressEditFields({ form, onPatch }: EditSectionProps) {
  const localities = useLocalities();
  const localityRows = useMemo(() => localities.data ?? [], [localities.data]);
  const cityOptions = useMemo(
    () => sortByText(form.state ? citiesInState(localityRows, form.state) : [])
      .map((cityName) => ({ value: cityName, label: cityName })),
    [localityRows, form.state],
  );
  const postcodeOptions = useMemo(
    () => sortByNumeric(form.state && form.city ? postcodesInCity(localityRows, form.state, form.city) : [])
      .map((postcodeValue) => ({ value: postcodeValue, label: postcodeValue })),
    [localityRows, form.state, form.city],
  );
  const relationshipQuery = useSoDropdownOptions("relationship");
  const relationshipOptions = optionsOrFallback("relationship", relationshipQuery.data);

  return (
    <>
      <div className={styles.formGrid4}>
        <label className={styles.field} style={{ gridColumn: "span 4" }}>
          <span className={styles.fieldLabel}>{ADDRESS_LINE_1_LABEL}</span>
          <input className={styles.fieldInput} value={form.address1}
            placeholder={ADDRESS_LINE_1_PLACEHOLDER}
            onChange={(event) => onPatch({ address1: event.target.value })} />
        </label>
        <label className={styles.field} style={{ gridColumn: "span 4" }}>
          <span className={styles.fieldLabel}>{ADDRESS_LINE_2_LABEL}</span>
          <input className={styles.fieldInput} value={form.address2}
            placeholder={ADDRESS_LINE_2_PLACEHOLDER}
            onChange={(event) => onPatch({ address2: event.target.value })} />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>State</span>
          <StatePicker value={form.state} onChange={(nextState) => onPatch(pickState(nextState))} />
        </label>
        <OptionSelect label="City" value={form.city} options={cityOptions} disabled={!form.state}
          emptyLabel={form.state ? "Pick city" : `${NOT_SET} pick state first`}
          onChange={(nextValue) => onPatch({ city: nextValue, postcode: "" })} />
        <OptionSelect label="Postcode" value={form.postcode} options={postcodeOptions} disabled={!form.city}
          emptyLabel={form.city ? "Pick postcode" : `${NOT_SET} pick city first`}
          onChange={(nextValue) => onPatch({ postcode: nextValue })} />
        <div className={styles.field}>
          <span className={styles.fieldLabel}>Sales Location</span>
          <span className={styles.fieldInput} style={{ display: "inline-flex", alignItems: "center", height: 26, color: "var(--fg-muted)" }}>
            {form.salesLocation || NOT_SET}
          </span>
        </div>
      </div>
      <div className="mt-4 border-t border-border-subtle pt-3">
        <h3 className={LABEL_CLASS}>Emergency contact</h3>
        <p className="mb-3 mt-1 text-[12.5px] text-ink-muted">
          Used only if we cannot reach the customer on collection day
        </p>
        <div className={styles.formGrid4}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Contact Name</span>
            <input className={styles.fieldInput} value={form.emergencyContactName}
              placeholder="e.g. Lim Mei Hua"
              onChange={(event) => onPatch({ emergencyContactName: event.target.value })} />
          </label>
          <OptionSelect label="Relationship" value={form.emergencyContactRelationship} options={relationshipOptions}
            emptyLabel={NOT_SET}
            onChange={(nextValue) => onPatch({ emergencyContactRelationship: nextValue })} />
          <label className={styles.field} style={{ gridColumn: "span 2" }}>
            <span className={styles.fieldLabel}>Phone</span>
            <PhoneInput className={styles.fieldInput} value={form.emergencyContactPhone}
              onChange={(nextPhone) => onPatch({ emergencyContactPhone: nextPhone })} />
          </label>
        </div>
      </div>
    </>
  );
}

function CustomerFields({ header }: { header: DrHeader }) {
  const deliveryOrder = deliveryOrderOf(header);
  const customerRef = refOf(header);
  return (
    <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-3">
      <Field label="Customer name" value={header.debtor_name || NOT_SET} />
      <Field label="Phone" value={formatPhone(header.phone) || "Not provided"} muted={!header.phone} mono={!!header.phone} />
      <Field label="Email" value={header.email ? <span className="[overflow-wrap:anywhere]">{header.email}</span> : "Not provided"} muted={!header.email} />
      <Field label={transferFromColumnLabel("do")} value={deliveryOrder ?? NOT_SET} mono={!!deliveryOrder} muted={!deliveryOrder} />
      <Field label="Ref No." value={customerRef ?? NOT_SET} mono={!!customerRef} muted={!customerRef} />
      <Field label="Customer type" value={header.customer_type || NOT_SET} muted={!header.customer_type} />
    </div>
  );
}

function ReturnInfoFields({ header, salesperson }: { header: DrHeader; salesperson: string }) {
  const note = header.note || header.notes;
  return (
    <>
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-4">
        <Field label="Return date" value={fmtDate(header.return_date)} />
        <Field label="Salesperson" value={salesperson} muted={!header.agent && !header.salesperson_id} />
        <Field label="Branding" value={header.branding || NOT_SET} muted={!header.branding} />
        <Field label="Venue" value={header.venue || NOT_SET} muted={!header.venue} />
        <Field label="Building type" value={header.building_type || NOT_SET} muted={!header.building_type} />
        <Field label="Sales location" value={header.sales_location || NOT_SET} muted={!header.sales_location} />
      </div>
      {note && (
        <div className="mt-4 rounded-lg border border-warning-text/25 bg-warning-bg px-4 py-3">
          <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-warning-text">Note</div>
          <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-warning-text">{note}</p>
        </div>
      )}
    </>
  );
}

function AddressFields({ header }: { header: DrHeader }) {
  const addressLines = [
    header.address1,
    header.address2,
    [header.city, header.postcode].filter(Boolean).join(" "),
    [header.customer_state, header.customer_country].filter(Boolean).join(", "),
  ].filter(Boolean);
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-[1.4fr_1fr] sm:divide-x sm:divide-border-subtle">
      <div className="sm:pr-6">
        <div className={LABEL_CLASS}>From</div>
        <div className="mt-1.5 text-[14px] font-semibold leading-relaxed text-ink">
          {addressLines.map((addressLine, position) => <div key={position}>{addressLine}</div>)}
          {!header.address1 && !header.city && <span className="text-ink-muted">Not provided</span>}
        </div>
        {header.sales_location && (
          <div className="mt-3 inline-flex items-center gap-2 rounded-md bg-primary-soft px-2.5 py-1 text-[11.5px] font-semibold text-primary-ink">
            <Warehouse size={12} />
            {header.sales_location}
          </div>
        )}
      </div>
      <div className="sm:pl-6">
        <div className={LABEL_CLASS}>Emergency contact</div>
        <div className="mt-1.5 text-[12.5px] text-ink-muted">Copied from the origin DO</div>
        <div className="mt-2.5 text-[14px] font-semibold text-ink">{header.emergency_contact_name || "Not provided"}</div>
        <div className="mt-1 font-mono text-[12.5px] text-ink-secondary">
          {formatPhone(header.emergency_contact_phone) || NOT_SET}
        </div>
        {header.emergency_contact_relationship && (
          <div className="mt-1 text-[12px] text-ink-muted">{header.emergency_contact_relationship}</div>
        )}
      </div>
    </div>
  );
}

function ReturnReasonBanner({ reason }: { reason: string }) {
  return (
    <div className="mb-4 rounded-lg border-l-4 border-err bg-err-soft px-4 py-3">
      <div className={LABEL_CLASS}>Return reason</div>
      <div className="mt-1 whitespace-pre-wrap break-words text-[14px] font-semibold italic text-ink">“{reason}”</div>
    </div>
  );
}

function RefundHeroCard({ header, refundSen }: { header: DrHeader; refundSen: number }) {
  const { tone, blurb } = EFFECTIVE_TONE[effectiveOf(header)];
  const refundText = fmtMoneySen(refundSen, header.currency);
  return (
    <div className="rounded-lg bg-sidebar px-5 py-5 text-sidebar-ink shadow-stone">
      <div className="font-mono text-[10px] font-semibold uppercase tracking-brand text-sidebar-ink-muted">{refundLabelOf(header)}</div>
      <div className="mt-1.5 font-money text-[28px] font-bold leading-none tracking-tight text-white">{refundText}</div>
      <div className="mt-3 flex items-center gap-2">
        <span className={cn("h-2 w-2 rounded-full", HERO_DOT[tone])} />
        <span className="text-[12.5px] text-sidebar-ink-muted">{blurb}</span>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-4">
        <span className="text-[12.5px] font-semibold text-white">Refund</span>
        <span className="font-money text-[16px] font-bold text-sidebar-ink">{refundText}</span>
      </div>
    </div>
  );
}

function PhoneRefundCard({ header, refundSen, lineCount }: { header: DrHeader; refundSen: number; lineCount: number }) {
  const effective = effectiveOf(header);
  const refundInk = effective === "refunded" ? "text-synced" : effective === "cancelled" ? "text-ink-muted" : "text-err";
  return (
    <div className="rounded-lg border border-border bg-surface p-4 shadow-stone md:hidden">
      <div className={LABEL_CLASS}>{refundLabelOf(header)}</div>
      <div className={cn("mt-1 font-money text-[26px] font-bold leading-none tracking-tight", refundInk)}>
        {fmtMoneySen(refundSen, header.currency)}
      </div>
      <div className="mt-1.5 text-[12px] text-ink-muted">{lineCountLabel(lineCount)} · {EFFECTIVE_TONE[effective].blurb}</div>
    </div>
  );
}

function ReturnAsideCards({ header, refundSen, lineCount, nameOf }: {
  header: DrHeader;
  refundSen: number;
  lineCount: number;
  nameOf: (agent: string | null, salespersonId: string | null, emptyText: string) => string;
}) {
  const hasSalesperson = !!(header.agent || header.salesperson_id);
  const returnDate = fmtDate(header.return_date);
  const deliveryOrder = deliveryOrderOf(header);
  const { tone, label } = EFFECTIVE_TONE[effectiveOf(header)];
  return (
    <div className="hidden space-y-3 md:block lg:sticky lg:top-[124px]">
      <RefundHeroCard header={header} refundSen={refundSen} />
      <AsideCard title="Key dates">
        <KeyDateRow k="Return date" v={returnDate} />
      </AsideCard>
      <AsideCard title="People">
        <PersonRow
          initials={hasSalesperson ? initialsOf(nameOf(header.agent, header.salesperson_id, "")) : "?"}
          name={nameOf(header.agent, header.salesperson_id, "Salesperson")}
          role={hasSalesperson ? "Salesperson" : "Not yet assigned"}
          tone={hasSalesperson ? "accent" : "neutral"}
        />
        <PersonRow
          initials={initialsOf(header.debtor_name)}
          name={header.debtor_name || NOT_SET}
          role={deliveryOrder ? `Customer · DO ${deliveryOrder}` : "Customer"}
        />
      </AsideCard>
      <AsideCard title="Recent activity">
        <ActivityRow title={`Return ${label.toLowerCase()}`} meta={returnDate} dot={tone === "success" ? "success" : "primary"} />
        <ActivityRow title={`Lines received (${lineCount})`} meta={returnDate} dot="primary" />
        <ActivityRow
          title="Created"
          meta={header.sales_location ? `${returnDate} · ${header.sales_location}` : returnDate}
          dot="muted"
          isLast
        />
      </AsideCard>
    </div>
  );
}

function ReturnHeader({ header, lineCount, backLabel, onBack, isBackDisabled, isMoreOpen, onToggleMore, actions }: {
  header: DrHeader;
  lineCount: number;
  backLabel: string;
  onBack: () => void;
  isBackDisabled: boolean;
  isMoreOpen: boolean;
  onToggleMore: (() => void) | null;
  actions: ReactNode;
}) {
  const badgeTone = EFFECTIVE_TONE[effectiveOf(header)].tone;
  const customerName = header.debtor_name || NOT_SET;
  const deliveryOrder = deliveryOrderOf(header);
  const customerRef = refOf(header);
  return (
    <>
      <div className="sticky top-0 z-20 -mx-4 -mt-4 bg-sidebar text-sidebar-ink shadow-slab md:hidden">
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <button type="button" onClick={onBack} disabled={isBackDisabled} aria-label={backLabel} className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-bright disabled:opacity-40">
            <ArrowLeft size={16} /> {onToggleMore ? "Returns" : "View"}
          </button>
          <span className="font-mono text-[12.5px] font-semibold text-sidebar-ink">{header.return_number}</span>
          {onToggleMore ? (
            <button type="button" className={PHONE_MORE_BUTTON} aria-label="More actions" aria-expanded={isMoreOpen} onClick={onToggleMore}>
              <MoreHorizontal size={18} />
            </button>
          ) : (
            <span className="h-11 w-8" />
          )}
        </div>
        <div className="px-4 pb-4 pt-3">
          <h1 className="font-display text-[19px] font-bold leading-tight text-white">{customerName}</h1>
          <div className="mt-2">
            <Badge tone={badgeTone} variant="solid" size="xs">{stageLabelOf(header)}</Badge>
          </div>
        </div>
      </div>

      <div className={phoneMoreHeaderClass(isMoreOpen && onToggleMore !== null)}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <button
              type="button"
              onClick={onBack}
              disabled={isBackDisabled}
              aria-label={backLabel}
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-ink-secondary hover:border-primary/50 hover:text-primary disabled:opacity-40"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-ink">{customerName}</h1>
                <Badge tone={badgeTone} size="sm">{stageLabelOf(header)}</Badge>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-secondary">
                <span className="font-mono font-semibold text-primary-ink">{header.return_number}</span>
                <Divider />
                <span>Returned {fmtDate(header.return_date)}</span>
                <Divider />
                <span>{lineCountLabel(lineCount)}</span>
                {deliveryOrder && (
                  <>
                    <Divider />
                    <span>{transferFromColumnLabel("do")} <span className="font-mono font-semibold">{deliveryOrder}</span></span>
                  </>
                )}
                {customerRef && (
                  <>
                    <Divider />
                    <span>Ref <span className="font-mono font-semibold">{customerRef}</span></span>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
        </div>
      </div>
    </>
  );
}

function EditableReturnLines({ items, drafts, onPatchLine, onRemoveLine }: {
  items: DrItem[];
  drafts: ReadonlyMap<string, SoLineDraft>;
  onPatchLine: (lineId: string, patch: Partial<SoLineDraft>) => void;
  onRemoveLine: (line: DrItem) => void;
}) {
  const callbacksByLine = useMemo(
    () => new Map(items.map((line) => [line.id, {
      onChange: (patch: Partial<SoLineDraft>) => onPatchLine(line.id, patch),
      onRemove: () => onRemoveLine(line),
    }])),
    [items, onPatchLine, onRemoveLine],
  );
  if (items.length === 0) return <p className={styles.emptyRow}>No items on this return.</p>;
  return (
    <div className="flex flex-col gap-3">
      {items.map((line, position) => {
        const draft = drafts.get(line.id);
        const callbacks = callbacksByLine.get(line.id);
        if (!draft || !callbacks) return null;
        return (
          <SoLineCard
            key={line.id}
            index={position}
            draft={draft}
            onChange={callbacks.onChange}
            onRemove={callbacks.onRemove}
            canRemove
            variantsRequired={false}
            seedSofaLegDefault={false}
          />
        );
      })}
    </div>
  );
}

function useReturnPrint(header: DrHeader | null, items: DrItem[]) {
  const notify = useNotify();
  const deliverPrintPdf = (action: PdfAction) => {
    if (!header) return;
    return import("../../vendor/scm/lib/delivery-return-pdf")
      .then(({ generateDeliveryReturnPdf }) =>
        generateDeliveryReturnPdf(
          {
            return_number: header.return_number,
            status: header.status ?? "",
            return_date: header.return_date,
            debtor_code: header.debtor_code,
            debtor_name: header.debtor_name,
            reason: header.reason,
            refund_sen: header.local_total_sen,
            notes: header.note ?? header.notes,
            delivery_order_id: header.delivery_order_id,
            sales_invoice_id: null,
            address1: header.address1,
            address2: header.address2,
            city: header.city,
            state: header.customer_state,
            postcode: header.postcode,
            phone: header.phone,
            email: header.email,
          },
          items.map((line) => ({
            item_code: line.item_code,
            description: line.description,
            qty_returned: line.qty_returned,
            condition: line.condition,
            unit_price_sen: line.unit_price_sen,
            refund_sen: line.line_total_sen ?? 0,
          })),
          { action },
        ))
      .catch((error: unknown) => notify({ title: "PDF generation failed", body: userErrorText(error, "Try again."), tone: "error" }));
  };
  const print = usePrintPreview(deliverPrintPdf);
  useOpenPrintPreviewFromUrl(print.openPreview, !!header);
  return print;
}

export function DeliveryReturnDetail() {
  const { id: docRef } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const askConfirm = useConfirm();
  const { nameOf } = useStaffLookup();
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);

  const detail = useDeliveryReturnDetail(docRef ?? null);
  useDocNumberInAddress(DELIVERY_RETURN_REF, docRef, detail.data);
  const updateStatus = useUpdateDeliveryReturnStatus();
  const { mutate: deleteLine } = useDeleteDeliveryReturnItem();

  const header = (detail.data?.deliveryReturn as DrHeader | undefined) ?? null;
  const items = useMemo(
    () => ((detail.data?.items as DrItem[] | undefined) ?? []).filter((line) => !line.cancelled),
    [detail.data],
  );
  const returnId = header?.id;
  const isClosed = header !== null && ["refunded", "cancelled"].includes(effectiveOf(header));
  const isEditRequested = params.get("edit") === "1";
  const isEditing = isEditRequested && header !== null && !isClosed;

  const pagePath = DELIVERY_RETURN_REF.pagePath(docRef ?? "");
  const leaveEdit = () => void navigate(pagePath, { replace: true });
  const editor = useReturnEditor({ header, items, isEditing, onSaved: leaveEdit });
  const print = useReturnPrint(header, items);

  useSetBreadcrumbs([
    { label: "Delivery Returns", to: LIST_PATH },
    { label: header?.return_number ?? "Delivery Return" },
  ]);

  const chain = useDrRelationshipMap(useMemo(
    () => header && {
      id: header.id,
      return_number: header.return_number,
      do_doc_no: header.do_doc_no,
      customer_so_no: header.customer_so_no,
      ref: header.ref,
    },
    [header],
  ));

  const removeLine = useCallback(async (line: DrItem): Promise<void> => {
    if (!returnId) return;
    const isConfirmed = await askConfirm({
      title: `Remove ${line.item_code} from this return?`,
      body: "The returned stock for this line is taken back out.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (isConfirmed) deleteLine({ id: returnId, itemId: line.id });
  }, [askConfirm, deleteLine, returnId]);
  const handleRemoveLine = useCallback((line: DrItem) => void removeLine(line), [removeLine]);

  const goBack = () =>
    void navigate(takeBack(`${window.location.pathname}${window.location.search}`) ?? scmListReturnTo(LIST_PATH));

  if (!docRef) return <div className="p-8 text-center text-ink-muted">No delivery return specified.</div>;
  if (detail.isPending) {
    return <div className="animate-fade-in p-8 text-center text-ink-muted">Loading delivery return…</div>;
  }
  if (detail.isError || !header || !editor.form) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <DetailLoadFailure noun="Delivery return" error={detail.isError ? detail.error : null} onRetry={() => void detail.refetch()} retrying={detail.isFetching} />
        <div className="mt-4">
          <Button variant="secondary" onClick={goBack} icon={<ArrowLeft size={14} />}>Back to Delivery Returns</Button>
        </div>
      </div>
    );
  }

  const status = statusOf(header);
  const canInspect = status === "PENDING" || status === "RECEIVED";
  const canRefund = status === "INSPECTED";
  const refundSen = refundSenOf(header, items);
  const enterEdit = () => {
    setIsMoreOpen(false);
    void navigate(`${pagePath}?edit=1`);
  };
  const setStatus = (nextStatus: string) => updateStatus.mutate({ id: header.id, status: nextStatus });
  const cancelReturn = async (): Promise<void> => {
    const isConfirmed = await askConfirm({
      title: `Cancel return ${header.return_number}?`,
      body: "The stock added on create will be reversed via a negative ADJUSTMENT.",
      confirmLabel: "Cancel return",
      danger: true,
    });
    if (isConfirmed) setStatus("CANCELLED");
  };
  const saveLabel = editor.isSaving ? "Saving…" : "Save";

  const editActions = (
    <>
      <Button variant="ghost" onClick={leaveEdit} disabled={editor.isSaving}>Cancel</Button>
      <Button variant="primary" icon={<Save size={14} />} onClick={() => void editor.save()} disabled={editor.isSaving}>{saveLabel}</Button>
    </>
  );
  const viewActions = (
    <>
      <Button variant="ghost" icon={<History size={14} />} onClick={() => void navigate(`${pagePath}?tab=history`)}>History</Button>
      <Button variant="ghost" icon={<Share2 size={14} />} onClick={() => setIsMapOpen(true)}>Relationship Map</Button>
      <Button variant="secondary" icon={<Printer size={14} />} onClick={print.openPreview}>Print PDF</Button>
      {!isClosed && <Button variant="danger" icon={<XCircle size={14} />} onClick={() => void cancelReturn()}>Cancel return</Button>}
      {canInspect && <Button variant="secondary" icon={<ClipboardCheck size={14} />} onClick={() => setStatus("INSPECTED")}>Mark inspected</Button>}
      {canRefund && <Button variant="secondary" icon={<CheckCircle2 size={14} />} onClick={() => setStatus("REFUNDED")}>Mark refunded</Button>}
      {!isClosed && <Button variant="primary" icon={<Edit3 size={14} />} onClick={enterEdit}>Edit</Button>}
    </>
  );

  return (
    <div className="pb-24 md:pb-0 [&_input]:scroll-mb-28 [&_select]:scroll-mb-28 [&_textarea]:scroll-mb-28">
      <ReturnHeader
        header={header}
        lineCount={items.length}
        backLabel={isEditing ? "Leave edit" : "Back to Delivery Returns"}
        onBack={isEditing ? leaveEdit : goBack}
        isBackDisabled={editor.isSaving}
        isMoreOpen={isMoreOpen}
        onToggleMore={isEditing ? null : () => setIsMoreOpen((isOpen) => !isOpen)}
        actions={isEditing ? editActions : viewActions}
      />

      <div className="flex flex-col gap-3 py-5">
        {isEditRequested && isClosed && (
          <div className={styles.bannerWarn} role="status">
            <strong>{header.return_number} is closed ({stageLabelOf(header)}) and cannot be edited.</strong>
          </div>
        )}
        {isEditing && editor.saveError && (
          <div className={styles.bannerWarn} role="alert">
            <strong>Save failed.</strong>
            <span>{editor.saveError}</span>
          </div>
        )}
        <PhoneRefundCard header={header} refundSen={refundSen} lineCount={items.length} />

        <DetailGrid>
          <DetailMain>
            {!isEditing && header.reason && <ReturnReasonBanner reason={header.reason} />}
            <Section title="Customer">
              {isEditing ? <CustomerEditFields form={editor.form} onPatch={editor.patchForm} /> : <CustomerFields header={header} />}
            </Section>
            <Section title="Return info">
              {isEditing ? (
                <ReturnInfoEditFields form={editor.form} onPatch={editor.patchForm} />
              ) : (
                <ReturnInfoFields header={header} salesperson={nameOf(header.agent, header.salesperson_id, "Unassigned")} />
              )}
            </Section>
            <Section title="Pickup / return address">
              {isEditing ? <AddressEditFields form={editor.form} onPatch={editor.patchForm} /> : <AddressFields header={header} />}
            </Section>
          </DetailMain>
          <DetailAside>
            <ReturnAsideCards header={header} refundSen={refundSen} lineCount={items.length} nameOf={nameOf} />
          </DetailAside>
        </DetailGrid>

        <Section title={`Returned items · ${items.length}`}>
          {isEditing ? (
            <EditableReturnLines items={items} drafts={editor.lineDrafts} onPatchLine={editor.patchLine} onRemoveLine={handleRemoveLine} />
          ) : (
            <DataTable<DrItem>
              tableId={`dr-lines-${header.id}`}
              layoutFamily={DATA_TABLE_LAYOUT_FAMILIES.deliveryReturnLines} persistSort={false} persistFilters={false}
              rows={items}
              loading={false}
              columns={returnLineColumns(header)}
              getRowKey={(line) => line.id}
              emptyLabel="No line items"
            />
          )}
        </Section>

        <DocAttachments docType="delivery_return" docId={header.id} canEdit={status !== "CANCELLED"} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-3 pb-6 pt-2.5 shadow-slab backdrop-blur-sm md:hidden">
        {isEditing && editor.saveError && <p className="mb-2 line-clamp-3 text-[12.5px] font-semibold text-err">Save failed: {editor.saveError}</p>}
        <div className="flex items-center gap-2">
          {isEditing ? (
            <>
              <button type="button" onClick={leaveEdit} disabled={editor.isSaving}
                className="inline-flex h-11 items-center justify-center rounded-lg bg-surface-2 px-4 text-[13.5px] font-semibold text-ink-secondary disabled:opacity-40">
                Cancel
              </button>
              <button type="button" onClick={() => void editor.save()} disabled={editor.isSaving} className={PHONE_PRIMARY_BUTTON}>
                <Save size={16} /> {saveLabel}
              </button>
            </>
          ) : (
            <>
              {canInspect && (
                <button type="button" onClick={() => setStatus("INSPECTED")} className={PHONE_PRIMARY_BUTTON}>
                  <ClipboardCheck size={16} /> Mark inspected
                </button>
              )}
              {canRefund && (
                <button type="button" onClick={() => setStatus("REFUNDED")} className={PHONE_PRIMARY_BUTTON}>
                  <CheckCircle2 size={16} /> Mark refunded
                </button>
              )}
              {!isClosed && !canInspect && !canRefund && (
                <button type="button" onClick={enterEdit} className={PHONE_PRIMARY_BUTTON}>
                  <Edit3 size={16} /> Edit
                </button>
              )}
              <button type="button" onClick={print.openPreview} className={PHONE_ICON_BUTTON} aria-label="Print PDF">
                <Printer size={17} />
              </button>
              <button
                type="button"
                onClick={() => { window.location.href = `tel:${(header.phone ?? "").replace(/\s+/g, "")}`; }}
                disabled={!header.phone}
                className={PHONE_ICON_BUTTON}
                aria-label={header.phone ? `Call ${header.phone}` : "No phone on file"}
              >
                <PhoneIcon size={17} />
              </button>
            </>
          )}
        </div>
      </div>

      <DocumentRelationshipMapModal
        open={isMapOpen}
        onClose={() => setIsMapOpen(false)}
        nodes={chain.nodes}
        onNodeClick={(node) => { if (chain.onNodeClick(node)) setIsMapOpen(false); }}
      />
      <DocumentChoiceDialog prompt={chain.choice} onClose={chain.closeChoice} onPick={chain.pickChoice} />
      <PrintPreviewModal
        open={print.open}
        onClose={print.close}
        docTitle="Delivery Return"
        docNo={header.return_number}
        rows={[
          { label: "Customer", value: header.debtor_name || NOT_SET },
          { label: "Return date", value: fmtDate(header.return_date) },
          { label: "Reason", value: header.reason || NOT_SET },
          { label: "Items", value: lineCountLabel(items.length) },
          { label: "Refund", value: fmtMoneySen(refundSen, header.currency) },
        ]}
        {...print.handlers}
      />
    </div>
  );
}
