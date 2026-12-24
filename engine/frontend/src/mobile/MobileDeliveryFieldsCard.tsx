import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { HC_SUBSTATUS_VALUES } from "../vendor/scm/lib/delivery-planning-queries";
import { procLockActive } from "../vendor/scm/lib/so-detail-gates";
import { DateField } from "../vendor/scm/components/DateField";
import { DateTimeField } from "../vendor/scm/components/DateTimeField";
import { formatDate } from "../lib/utils";

export const EM = "—";

export const hhmm = (ts: string | null | undefined): string => {
  if (!ts) return "";
  const dt = new Date(ts);
  if (isNaN(+dt)) return "";
  return `${String(dt.getHours()).padStart(2, "0")}:${String(
    dt.getMinutes(),
  ).padStart(2, "0")}`;
};

export function pdRow(label: string, val: ReactNode, strong?: boolean, last?: boolean) {
  return (
    <div className="row" style={last ? { borderBottom: "none" } : undefined}>
      <span className="row-l">{label}</span>
      <span className={strong ? "row-v strong" : "row-v"}>{val}</span>
    </div>
  );
}

const toDtLocal = (iso: string | null | undefined): string =>
  iso ? String(iso).slice(0, 16) : "";
const toDateInput = (d: string | null | undefined): string =>
  d ? String(d).slice(0, 10) : "";

const HOUSE_TYPES = ["New House", "Replacement"] as const;

export type DeliveryFieldsOrder = {
  so_doc_no: string;
  status: string | null;
  processing_date: string | null;
  po_locked?: boolean | null;
  possession_date: string | null;
  house_type: string | null;
  replacement_disposal: string | null;
  referral: string | null;
  time_range?: string | null;
  time_confirmed?: boolean | null;
  arrival_at?: string | null;
  departure_at?: string | null;
  shipout_date?: string | null;
  customer_delivered_date?: string | null;
  eta_arriving_port?: string | null;
  delivery_substatus?: string | null;
};

export type DeliveryFieldsForm = {
  possessionDate: string;
  houseType: string;
  referral: string;
  replacementDisposal: string;
  timeRange: string;
  timeConfirmed: boolean;
  arrivalAt: string;
  departureAt: string;
  shipoutDate: string;
  customerDeliveredDate: string;
  etaArrivingPort: string;
  deliverySubstatus: string;
};

export type DeliveryFieldsPatch = {
  body: Record<string, unknown>;
  disposalViaAmendment: boolean;
  amendmentDisposal: string | null;
  empty: boolean;
};

/* buildDeliveryFieldsPatch — the whole save DECISION, as a pure function.
   Changed-only (mobile keeps its diff; the desktop drawer posts the full form),
   plus the desktop drawer's two gates: DO-execution needs a DO, and a disposal
   change on a locked order leaves the body and becomes an amendment. */
export function buildDeliveryFieldsPatch(
  initial: DeliveryFieldsForm,
  form: DeliveryFieldsForm,
  opts: { procLocked: boolean; hasDo: boolean },
): DeliveryFieldsPatch {
  const body: Record<string, unknown> = {};

  if (form.possessionDate !== initial.possessionDate)
    body.possessionDate = form.possessionDate || null;
  if (form.houseType !== initial.houseType) body.houseType = form.houseType || null;
  if (form.referral !== initial.referral) body.referral = form.referral || null;

  const disposalNow = form.replacementDisposal.trim() || null;
  const disposalWas = initial.replacementDisposal.trim() || null;
  const disposalDirty = disposalNow !== disposalWas;
  const disposalViaAmendment = opts.procLocked && disposalDirty;
  if (disposalDirty && !disposalViaAmendment) body.replacementDisposal = disposalNow;

  if (opts.hasDo) {
    if (form.timeRange !== initial.timeRange) body.timeRange = form.timeRange || null;
    if (form.timeConfirmed !== initial.timeConfirmed) body.timeConfirmed = form.timeConfirmed;
    if (form.arrivalAt !== initial.arrivalAt) body.arrivalAt = form.arrivalAt || null;
    if (form.departureAt !== initial.departureAt) body.departureAt = form.departureAt || null;
    if (form.shipoutDate !== initial.shipoutDate) body.shipoutDate = form.shipoutDate || null;
    if (form.customerDeliveredDate !== initial.customerDeliveredDate)
      body.customerDeliveredDate = form.customerDeliveredDate || null;
    if (form.etaArrivingPort !== initial.etaArrivingPort)
      body.etaArrivingPort = form.etaArrivingPort || null;
    if (form.deliverySubstatus !== initial.deliverySubstatus)
      body.deliverySubstatus = form.deliverySubstatus || null;
  }

  return {
    body,
    disposalViaAmendment,
    amendmentDisposal: disposalViaAmendment ? disposalNow : null,
    empty: Object.keys(body).length === 0 && !disposalViaAmendment,
  };
}

export function DeliveryFieldsCard({
  order,
  hasDo,
  editing,
  saving,
  onEdit,
  onCancel,
  onSave,
}: {
  order: DeliveryFieldsOrder;
  hasDo: boolean;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (
    body: Record<string, unknown>,
    amendment: { disposal: string | null } | null,
  ) => void;
}) {
  const procLocked = procLockActive({
    processing_date: order.processing_date,
    status: order.status,
    po_locked: order.po_locked,
  });

  const initial = useMemo(
    () => ({
      possessionDate: toDateInput(order.possession_date),
      houseType: order.house_type ?? "",
      referral: order.referral ?? "",
      replacementDisposal: order.replacement_disposal ?? "",
      timeRange: order.time_range ?? "",
      timeConfirmed: !!order.time_confirmed,
      arrivalAt: toDtLocal(order.arrival_at),
      departureAt: toDtLocal(order.departure_at),
      shipoutDate: toDateInput(order.shipout_date),
      customerDeliveredDate: toDateInput(order.customer_delivered_date),
      etaArrivingPort: order.eta_arriving_port ?? "",
      deliverySubstatus: order.delivery_substatus ?? "",
    }),
    [order],
  );
  const [form, setForm] = useState(initial);
  const startEdit = () => {
    setForm(initial);
    onEdit();
  };
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((s) => ({ ...s, [k]: v }));

  const save = () => {
    const patch = buildDeliveryFieldsPatch(initial, form, { procLocked, hasDo });
    if (patch.empty) {
      onCancel();
      return;
    }
    onSave(
      patch.body,
      patch.disposalViaAmendment ? { disposal: patch.amendmentDisposal } : null,
    );
  };

  const inputStyle: CSSProperties = {
    width: "100%",
    fontFamily: "inherit",
    fontSize: 13,
    color: "var(--ink)",
    background: "var(--bg)",
    border: "1px solid var(--line)",
    borderRadius: 9,
    padding: "9px 10px",
    marginTop: 3,
  };
  const groupStyle: CSSProperties = {
    fontSize: 11,
    fontWeight: 800,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    color: "var(--mut)",
    margin: "2px 0 8px",
  };
  const hintStyle: CSSProperties = {
    background: "rgba(232, 107, 58, 0.06)",
    border: "1px solid #e86b3a",
    color: "#8a3d15",
    padding: "8px 10px",
    borderRadius: 9,
    fontSize: 11.5,
    lineHeight: 1.45,
    marginBottom: 10,
  };

  const disposal = (order.replacement_disposal && order.replacement_disposal.trim()) || "";

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="card-h">
        <span className="card-t">Delivery details</span>
        {!editing && (
          <span
            onClick={startEdit}
            className="card-sub"
            style={{ color: "var(--brand)", fontWeight: 700, cursor: "pointer" }}
          >
            Edit
          </span>
        )}
      </div>
      {editing ? (
        <div className="card-b">
          <div style={groupStyle}>Order context</div>
          <label style={{ display: "block", marginBottom: 10 }}>
            <span className="fld-l">Move-in date</span>
            <DateField
              value={form.possessionDate}
              onChange={(iso) => set("possessionDate", iso)}
              style={inputStyle}
            />
          </label>
          <label style={{ display: "block", marginBottom: 10 }}>
            <span className="fld-l">House type</span>
            <select
              value={form.houseType}
              onChange={(e) => set("houseType", e.target.value)}
              style={inputStyle}
            >
              <option value="">{EM}</option>
              {HOUSE_TYPES.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "block", marginBottom: 10 }}>
            <span className="fld-l">Referral</span>
            <input
              value={form.referral}
              placeholder="Referral source / channel"
              onChange={(e) => set("referral", e.target.value)}
              style={inputStyle}
            />
          </label>
          <label style={{ display: "block", marginBottom: 10 }}>
            <span className="fld-l">Replacement / disposal</span>
            <input
              value={form.replacementDisposal}
              placeholder="What's being disposed / how the old set is handled"
              onChange={(e) => set("replacementDisposal", e.target.value)}
              style={inputStyle}
            />
            {procLocked && (
              <span
                style={{
                  display: "block",
                  marginTop: 4,
                  fontSize: 11,
                  lineHeight: 1.45,
                  color: "#8a3d15",
                }}
              >
                Order is locked — saving a change here raises a VO for
                Logistics to approve.
              </span>
            )}
          </label>

          <div style={{ ...groupStyle, marginTop: 16 }}>
            Delivery execution {hasDo ? "" : "(needs a DO)"}
          </div>
          {hasDo ? (
            <>
              <label style={{ display: "block", marginBottom: 10 }}>
                <span className="fld-l">Time window</span>
                <input
                  value={form.timeRange}
                  placeholder="e.g. 10am-12pm"
                  onChange={(e) => set("timeRange", e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <input
                  type="checkbox"
                  checked={form.timeConfirmed}
                  onChange={(e) => set("timeConfirmed", e.target.checked)}
                  style={{ width: 18, height: 18, accentColor: "#16695f" }}
                />
                <span style={{ fontSize: 12.5, color: "var(--ink2)" }}>Time confirmed with customer</span>
              </label>
              <label style={{ display: "block", marginBottom: 10 }}>
                <span className="fld-l">Departure</span>
                <DateTimeField
                  fullWidth
                  aria-label="Departure"
                  value={form.departureAt}
                  onChange={(v) => set("departureAt", v)}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "block", marginBottom: 10 }}>
                <span className="fld-l">Arrival</span>
                <DateTimeField
                  fullWidth
                  aria-label="Arrival"
                  value={form.arrivalAt}
                  onChange={(v) => set("arrivalAt", v)}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "block", marginBottom: 10 }}>
                <span className="fld-l">Shipout date (EM/SG)</span>
                <DateField value={form.shipoutDate} onChange={(iso) => set("shipoutDate", iso)} style={inputStyle}/>
              </label>
              <label style={{ display: "block", marginBottom: 10 }}>
                <span className="fld-l">Customer delivered date</span>
                <DateField value={form.customerDeliveredDate} onChange={(iso) => set("customerDeliveredDate", iso)} style={inputStyle}/>
              </label>
              <label style={{ display: "block", marginBottom: 10 }}>
                <span className="fld-l">ETA / arriving port (EM/SG)</span>
                <input
                  value={form.etaArrivingPort}
                  placeholder="Port / shipment ref e.g. KUC3012008"
                  onChange={(e) => set("etaArrivingPort", e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: "block", marginBottom: 12 }}>
                <span className="fld-l">Delivery status</span>
                <select
                  value={form.deliverySubstatus}
                  onChange={(e) => set("deliverySubstatus", e.target.value)}
                  style={inputStyle}
                >
                  <option value="">{EM}</option>
                  {HC_SUBSTATUS_VALUES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <div style={hintStyle}>
              No delivery order yet — create one to record the time window,
              shipout, port and delivery status.
            </div>
          )}

          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={onCancel}
              disabled={saving}
              style={{
                flex: 1,
                height: 42,
                border: "1px solid #d6d9d2",
                borderRadius: 11,
                background: "#fff",
                color: "var(--ink2)",
                fontFamily: "inherit",
                fontSize: 13,
                fontWeight: 700,
                cursor: saving ? "default" : "pointer",
              }}
            >
              Cancel
            </button>
            <button
              onClick={save}
              disabled={saving}
              style={{
                flex: 1,
                height: 42,
                border: "none",
                borderRadius: 11,
                background: saving ? "#7fb4ad" : "#16695f",
                color: "#fff",
                fontFamily: "inherit",
                fontSize: 13,
                fontWeight: 800,
                cursor: saving ? "default" : "pointer",
              }}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : (
        <>
          {pdRow("Replacement / disposal", disposal || EM, true, !hasDo)}
          {hasDo && (
            <>
              {pdRow("Time window", (order.time_range && order.time_range.trim()) || EM, true)}
              {pdRow(
                "Time confirmed",
                order.time_confirmed == null ? EM : order.time_confirmed ? "Yes" : "No",
                true,
              )}
              {pdRow("Departure", order.departure_at ? hhmm(order.departure_at) : EM, false)}
              {pdRow("Arrival", order.arrival_at ? hhmm(order.arrival_at) : EM, true)}
              {pdRow("Shipout date", formatDate(order.shipout_date), false)}
              {pdRow("Delivered date", formatDate(order.customer_delivered_date), true)}
              {pdRow(
                "Arriving port",
                (order.eta_arriving_port && order.eta_arriving_port.trim()) || EM,
                false,
              )}
              {pdRow(
                "Delivery status",
                (order.delivery_substatus && order.delivery_substatus.trim()) || EM,
                true,
                true,
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
