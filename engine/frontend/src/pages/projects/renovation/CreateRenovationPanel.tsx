/* New renovation project (owner, 14 Oct 2026): type, then the customer and property block shared with
   the sales order (CustomerPropertyFields, migration 0112), planned handover, and
   the people: Project PIC and Attending (owner, 14 Oct 2026: no Sales / Designer
   split; a person's roles say what they do). Attending uses the Team card's own
   picker. No name field: the project is named Building + Unit (else the customer's
   name), shown as it will be saved; no "Customer is" either. No event type or
   venue: those belong to exhibitions. The brand — Dream Crafter or The Conts — is
   chosen here (chew, 10 Nov 2026) for every customer project and an internal
   Renovation one; it brings the finance type (301 or 302). */

import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/Button";
import { useQuery } from "../../../hooks/useQuery";
import { renovationApi } from "./renovationApi";
import { errorText } from "./renovationModel";
import { Dialog, Field, inputClass, selectClass } from "./renovationUi";
import { PersonSelect, usePeople } from "./PersonSelect";
import { AttendingPicker } from "./ProjectRecords";
import type { AttendingPerson } from "./simpleApi";
import { CustomerBlock } from "./CustomerBlock";
import { projectInfoApi } from "./customerPropertyApi";
import { EMPTY_CUSTOMER_PROPERTY, missingFields, toProjectBody, type CustomerPropertyValue } from "./customerPropertyModel";
import { projectNameFrom } from "../../../vendor/shared/renovation-property";
import { useBrands } from "../../../lib/renovation/api";
import { cn } from "../../../lib/utils";
import { missingFieldsMessage, scrollToFirstMissing } from "../../../lib/missingFields";

export function CreateRenovationPanel({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const types = useQuery(["renovation", "types"], () => renovationApi.types());
  const lists = useQuery(["renovation", "property-lists"], () => projectInfoApi.lists());
  const [f, setF] = useState({ projectTypeId: "", plannedHandoverDate: "" });
  const [cp, setCp] = useState<CustomerPropertyValue>(EMPTY_CUSTOMER_PROPERTY);
  const [picPersonId, setPicPersonId] = useState<number | null>(null);
  const people = usePeople();
  const [attending, setAttending] = useState<AttendingPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* Conts (finance phase 1.5; SOP 3.4): a customer project, or an internal one — the company's own money (a unit to
     rent out, the showroom) — with its department and budget instead of a customer. */
  const [funding, setFunding] = useState<"customer" | "internal">("customer");
  const [department, setDepartment] = useState<"" | "rental" | "supply">("");
  const [budgetRm, setBudgetRm] = useState("");
  /* chew, 10 Nov 2026 (SOP 1.1, 2.1): every customer project and an internal Renovation one names its brand when it
     opens; the server saves the brand's finance type with it. An internal Rental project has none. */
  const brands = useBrands();
  const brandRows = (brands.data?.brands ?? []).filter((b) => b.active);
  const [brandId, setBrandId] = useState<number | null>(null);
  const internal = funding === "internal";
  const branded = !internal || department === "supply";
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const activeTypes = (types.data?.data ?? []).filter((t) => t.active);
  const typeId = f.projectTypeId || (activeTypes[0] ? String(activeTypes[0].id) : "");
  const propertyReady = lists.data?.ready === true;
  const projectName = projectNameFrom(cp.building, cp.unitNo, cp.customerName);
  const [tried, setTried] = useState(false);
  /* The same required fields as the sales order (owner, 14 Oct 2026); the server checks them too. */
  const missing = tried && propertyReady && !internal ? missingFields(cp, true) : undefined;
  const budgetSen = Math.round(Number(budgetRm.replace(/,/g, "")) * 100);
  /* Every field still needed, in the order of the form: one sentence for all of them, each marked red, and Create takes
     the person to the first (walk W2-7: nine went red but one sentence at a time showed, two scrolls from the field). */
  const lacking = [
    !typeId && "Project type",
    internal && !department && "Counts to",
    branded && !brandId && "Brand",
    internal && !(budgetSen > 0) && "Budget",
    !internal && !cp.customerName.trim() && "Customer name",
    ...(!internal && propertyReady ? [...missingFields(cp, true)] : []),
    !picPersonId && "Project PIC",
  ];
  const lackingMessage = tried ? missingFieldsMessage(lacking) : null;
  const bodyRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { if (attempt) scrollToFirstMissing(bodyRef.current); }, [attempt]);
  const red = (bad: boolean) => (tried && bad ? "border-err ring-2 ring-err/15" : undefined);

  async function submit() {
    setTried(true);
    if (missingFieldsMessage(lacking)) { setError(null); setAttempt((n) => n + 1); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await renovationApi.create({
        name: projectName || (internal ? `INTERNAL ${department.toUpperCase()}` : projectName), projectTypeId: Number(typeId), customerName: cp.customerName.trim() || (internal ? "INTERNAL" : ""),
        ...(internal ? { funding: "internal", internalDepartment: department, budgetSen } : {}),
        ...(branded && brandId ? { brandId } : {}),
        customerPhone: cp.customerPhone || null, customerEmail: cp.customerEmail.trim() || null, building: cp.building.trim() || null,
        unitNo: cp.unitNo.trim() || null, plannedHandoverDate: f.plannedHandoverDate || null,
        renoPicPersonId: picPersonId, attendingPersonIds: attending.map((a) => a.id),
        /* The whole block, checked and saved with the project in one request. */
        ...(propertyReady && !internal ? { customerInfo: toProjectBody(cp) } : {}),
      });
      onCreated(r.id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New renovation project"
      keepOpen={JSON.stringify(cp) !== JSON.stringify(EMPTY_CUSTOMER_PROPERTY) || budgetRm !== "" || f.plannedHandoverDate !== ""}
      wide
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={submit} disabled={busy}>{busy ? "Creating..." : "Create project"}</Button></>}
    >
      <div ref={bodyRef} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="min-w-0 text-sm sm:col-span-2">
            <span className="mb-1 block text-ink-secondary">Project name</span>
            <div className="flex h-[38px] items-center rounded-md border border-dashed border-border bg-surface-dim px-3 text-ink" aria-live="polite">
              {projectName ? <span className="truncate font-medium">{projectName}</span> : <span className="text-ink-secondary">Building and unit (or the customer name)</span>}
            </div>
          </div>
          <Field label="Project type">
            <select className={cn(selectClass, red(!typeId))} aria-invalid={tried && !typeId ? true : undefined} value={typeId} onChange={set("projectTypeId")}>
              {activeTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        </div>
        <section>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Funding">
              <select aria-label="Funding" className={selectClass} value={funding} onChange={(e) => setFunding(e.target.value as "customer" | "internal")}>
                <option value="customer">Customer project</option>
                <option value="internal">Internal (our own money)</option>
              </select>
            </Field>
            {internal && (
              <Field label="Counts to">
                <select aria-label="Counts to" className={cn(selectClass, red(!department))} aria-invalid={tried && !department ? true : undefined}
                  value={department} onChange={(e) => setDepartment(e.target.value as "" | "rental" | "supply")}>
                  <option value="">— Choose —</option>
                  <option value="rental">Rental (a unit to rent out)</option>
                  <option value="supply">Renovation (showroom)</option>
                </select>
              </Field>
            )}
            {branded && (
              <Field label="Brand *">
                <select aria-label="Brand" className={cn(selectClass, red(!brandId))} aria-invalid={tried && !brandId ? true : undefined} value={brandId ?? ""} disabled={busy}
                  onChange={(e) => setBrandId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">— Choose —</option>
                  {brandRows.map((b) => <option key={b.brandId} value={b.brandId}>{b.name}</option>)}
                </select>
              </Field>
            )}
            {internal && (
              <Field label="Budget (RM)"><input aria-label="Budget (RM)" inputMode="decimal" className={cn(inputClass, red(!(budgetSen > 0)))} aria-invalid={tried && !(budgetSen > 0) ? true : undefined}
                value={budgetRm} onChange={(e) => setBudgetRm(e.target.value)} placeholder="0.00" /></Field>
            )}
          </div>
        </section>
        <section>
          <CustomerBlock mode="project" isNew value={cp} onChange={setCp} lists={lists.data ?? undefined} disabled={busy}
            hideProperty={!propertyReady} missing={missing} />
        </section>
        <section>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">People and dates</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Project PIC *">
              <div data-missing={tried && !picPersonId ? "true" : undefined}>
                <PersonSelect label="Project PIC" picOnly value={picPersonId} onChange={setPicPersonId} disabled={busy}
                  className={cn(inputClass, tried && !picPersonId && "border-err ring-2 ring-err/15")} />
              </div>
            </Field>
            <Field label="Planned handover"><input type="date" className={inputClass} value={f.plannedHandoverDate} onChange={set("plannedHandoverDate")} /></Field>
            <div className="rounded-md border border-border p-2 sm:col-span-2">
              <AttendingPicker
                attending={attending}
                canWrite={!busy}
                onSave={async (ids) => {
                  /* Nothing is saved yet: the picked people go with the new project. */
                  const all = people.data?.data ?? [];
                  setAttending(ids.map((pid) => attending.find((a) => a.id === pid)
                    ?? (() => { const p = all.find((x) => x.id === pid)!; return { id: p.id, name: p.name, active: p.active, phone: p.phone ?? null, roles: p.roles }; })()));
                }}
              />
            </div>
          </div>
        </section>
        {(lackingMessage ?? error) && <p role="alert" className="text-sm text-err">{lackingMessage ?? error}</p>}
      </div>
    </Dialog>
  );
}
