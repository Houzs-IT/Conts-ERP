/* The one customer block the renovation sales order and the project share (owner,
   14 Oct 2026: "the project and the sales order must ask for exactly the same
   information"; migrations 0112, 0115). Three sections, the same fields, order,
   labels and required marks everywhere it is used:

     Order information  Project, Start date, End date, Building, Unit *, Property type *, Layout *, Built-up sq ft
     Customer           Customer name *, Phone, Email, Salesperson
     Delivery address   Address line 1 *, Address line 2, State, City, Postcode (the last four required on a new record), Country, Sales location

   Order information comes first (picking the project fills the rest), full width;
   Customer and Delivery address follow side by side at equal height on wide pages.

   Used by New SO and Edit SO (renovation mode), the New project form, the project's
   Customer info Edit dialog, and read-only (`readOnly`) by the project's Customer
   info card. The required list and the two-way sync rule live in
   vendor/shared/renovation-property.ts, the same file the server runs. */

import { isLanded } from "../../../vendor/shared/renovation-property";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { cn } from "../../../lib/utils";
import { PhoneInput } from "../../../vendor/scm/components/PhoneInput";
import { StatePicker } from "../../../vendor/scm/components/StatePicker";
import { SearchableSelect } from "../../../vendor/scm/components/SearchableSelect";
import { NotOnList } from "../../../vendor/scm/components/NotOnList";
import { useLocalities, countryForState } from "../../../vendor/scm/lib/localities-queries";
import { useAddressCascade, pickState, pickCity, cityPlaceholder } from "../../../vendor/scm/lib/address-cascade";
import { useStateWarehouseMappings } from "../../../vendor/scm/lib/state-warehouse-queries";
import { usePickableStaff } from "../../../vendor/scm/lib/admin-queries";
import { soInfoApi } from "./customerPropertyApi";
import {
  applyLayout,
  cleanBedroomsTyped,
  layoutFor,
  OTHER_LAYOUT_VALUE,
  projectGaps,
  projectDatesText,
  type CustomerPropertyValue,
  type ProjectShared,
  type PropertyLists,
} from "./customerPropertyModel";
import { ADDRESS_LINE_1_LABEL, ADDRESS_LINE_2_LABEL, ADDRESS_LINE_1_PLACEHOLDER, ADDRESS_LINE_2_PLACEHOLDER } from "../../../lib/addressLineCopy";

const input = "h-9 w-full min-w-0 rounded-md border border-border bg-surface px-2.5 text-sm text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-surface-dim disabled:text-ink-secondary";
// Native selects indent their text ~4px past the padding; appearance-none lines it up with the inputs (index.css paints the chevron).
const selectInput = `${input} appearance-none`;
const ring = "border-err ring-2 ring-err/15";
const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-wide";

function Cell({ label, required, missing, className, children, htmlFor }: {
  label: string; required?: boolean; missing?: boolean; className?: string; children: ReactNode; htmlFor?: string;
}) {
  return (
    <div className={cn("min-w-0", className)} data-missing={missing ? "true" : undefined}>
      <label htmlFor={htmlFor} className={cn(labelCls, missing ? "text-err" : "text-ink-secondary")}>
        {label}{required && <span className="text-err"> *</span>}
      </label>
      {children}
    </div>
  );
}

function ReadOnly({ children }: { children: ReactNode }) {
  return <div className="flex h-9 min-w-0 items-center truncate rounded-md border border-dashed border-border bg-surface-dim px-2.5 text-sm text-ink-secondary">{children}</div>;
}

function Section({ title, children, note, compact, fill }: { title: string; children: ReactNode; note?: ReactNode; compact?: boolean; fill?: boolean }) {
  return (
    <section className={cn("min-w-0 rounded-lg border border-border bg-surface", compact ? "p-3" : "p-3 sm:p-4", fill && "h-full")}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[12px] font-bold uppercase tracking-wide text-ink">{title}</h3>
        {note}
      </div>
      {children}
    </section>
  );
}

/** Read-only: one label / value row, a muted dash when empty. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 py-0.5 text-[13px] leading-snug">
      <dt className="w-24 shrink-0 text-ink-secondary">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-ink">{children || <span className="text-ink-muted">—</span>}</dd>
    </div>
  );
}

/** Search renovation projects by code, name, building or customer; picking one fills the block. */
function ProjectPicker({ value, project, onPick, disabled, id, startSearch = "" }: {
  value: number | null; project: ProjectShared | null; onPick: (p: ProjectShared | null) => void; disabled?: boolean; id: string; startSearch?: string;
}) {
  const [q, setQ] = useState(startSearch);
  /* An IR CRM quotation names its project once it is read: the box then opens on that search. */
  useEffect(() => { if (startSearch) setQ((typed) => typed || startSearch); }, [startSearch]);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ProjectShared[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setState("loading");
    const t = setTimeout(() => {
      soInfoApi.projects(q.trim())
        .then((r) => { if (live) { setRows(r.data); setState("idle"); } })
        .catch(() => { if (live) setState("error"); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, open]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (value != null && !open) {
    return (
      <div className="flex h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-sm">
        <span className="min-w-0 flex-1 truncate">
          {project ? <><span className="font-semibold">{project.code ?? `#${project.id}`}</span> · {project.name}</> : `Project #${value}`}
        </span>
        {!disabled && (
          <>
            <button type="button" className="text-xs font-semibold text-primary" onClick={() => { setQ(""); setOpen(true); }}>Change</button>
            <button type="button" aria-label="Remove the project" className="text-ink-secondary hover:text-ink" onClick={() => onPick(null)}><X size={14} /></button>
          </>
        )}
      </div>
    );
  }
  return (
    <div ref={box} className="relative">
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-secondary" />
        <input
          id={id}
          className={cn(input, "pl-8")}
          placeholder="Search project, building or customer"
          value={q}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          autoComplete="off"
        />
      </div>
      {open && (
        <ul role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-lg">
          {state === "loading" && rows.length === 0 && <li className="px-3 py-2 text-sm text-ink-secondary">Searching...</li>}
          {state === "error" && <li className="px-3 py-2 text-sm text-err">Projects could not be loaded. Try again.</li>}
          {state !== "error" && rows.length === 0 && state !== "loading" && <li className="px-3 py-2 text-sm text-ink-secondary">No project matches. To start a new one, create it under Projects first.</li>}
          {rows.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                role="option"
                aria-selected={p.id === value}
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-primary-soft"
                onClick={() => { onPick(p); setOpen(false); }}
              >
                <span className="font-semibold">{p.code ?? `#${p.id}`}</span> · {p.name}
                <span className="block truncate text-xs text-ink-secondary">{[p.building, p.unitNo, p.customerName].filter(Boolean).join(" · ") || "No building or customer yet"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


export interface CustomerBlockProps {
  /** What the Project box searches for before anything is typed. */
  projectSearch?: string;
  /** "so": the Project field picks a project; "project": it names the project itself. */
  mode: "so" | "project";
  value: CustomerPropertyValue;
  onChange: (next: CustomerPropertyValue) => void;
  lists: PropertyLists | undefined;
  /** SO: the picked project (its name, dates, and what it has no details for). Project: the project itself, null when new. */
  project?: ProjectShared | null;
  onPickProject?: (p: ProjectShared | null) => void;
  /** Required fields still missing, by their check name (REQUIRED_FIELDS): ringed red. */
  missing?: ReadonlySet<string>;
  disabled?: boolean;
  /** Fields that stay locked while the rest is editable (an SO whose delivery order already went out). */
  lockedKeys?: ReadonlySet<keyof CustomerPropertyValue>;
  readOnly?: boolean;
  /** The Order information card title; a quotation calls it Quotation information (experience walk W1-18). */
  orderInfoTitle?: string;
  /** Only managers may give an order to another salesperson (the SO's own rule); the project lets anyone with edit rights. */
  canChangeSalesperson?: boolean;
  /** A record not saved yet: Address line 2, State, City and Postcode are required too. */
  isNew?: boolean;
  /** A new sales order: it becomes the project's contract, so it must name the project. */
  isProjectRequired?: boolean;
  isCustomerRequired?: boolean;
  isAddressRequired?: boolean;
  /** Before migration 0112: no property lists, so the property fields are left out. */
  hideProperty?: boolean;
  /** "columns": Customer and Delivery address on the left, Order information on the right (wide pages). */
  arrangement?: "columns" | "stack";
  /** Extra content under the Order information grid (the SO's own note, nothing on the project). */
  orderInfoFooter?: ReactNode;
}

export function CustomerBlock({
  mode, value, onChange, lists, project, onPickProject, missing, disabled, lockedKeys, readOnly = false, orderInfoTitle,
  canChangeSalesperson = true, isNew = false, isProjectRequired = false, isCustomerRequired = true, isAddressRequired = true, hideProperty = false, arrangement = "stack", orderInfoFooter, projectSearch,
}: CustomerBlockProps) {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = (patch: Partial<CustomerPropertyValue>) => onChange({ ...value, ...patch });
  const miss = (label: string) => !!missing?.has(label);
  const off = (k: keyof CustomerPropertyValue) => disabled || !!lockedKeys?.has(k);
  const layouts = lists?.layouts ?? [];
  const types = lists?.propertyTypes ?? [];
  const [didChooseOtherLayout, setDidChooseOtherLayout] = useState(false);
  const matchedLayout = layoutFor(value, layouts);
  /* Counts typed under "Others" can equal a listed layout's; the typed name keeps it on "Others". */
  const isTypedName = value.layoutLabel.trim() !== "" && matchedLayout?.label.toLowerCase() !== value.layoutLabel.trim().toLowerCase();
  const pickedLayout = didChooseOtherLayout || isTypedName ? null : matchedLayout;
  const typeOptions = types.filter((t) => t.active || t.label === value.propertyType);
  const typeMissingFromList = value.propertyType && !types.some((t) => t.label === value.propertyType);
  const layoutOptions = layouts.filter((l) => l.active || l.id === pickedLayout?.id);
  const isOtherPicked = !pickedLayout && (didChooseOtherLayout || value.layoutLabel.trim() !== "");

  /* Address: the same locality cascade the sales order uses (scm.my_localities). */
  const loc = useLocalities();
  const rows = useMemo(() => loc.data ?? [], [loc.data]);
  const { cities } = useAddressCascade(rows, value.state, value.city);
  const triple = { state: value.state, city: value.city, postcode: value.postcode };
  const country = (value.state ? countryForState(rows, value.state) : null) ?? (value.country || "Malaysia");
  const mappings = useStateWarehouseMappings();
  const salesLocation = useMemo(() => {
    if (!value.state) return value.salesLocation;
    const hit = (mappings.data?.mappings ?? []).find((m) => m.state === value.state);
    return hit?.warehouse?.code ?? value.salesLocation;
  }, [mappings.data, value.state, value.salesLocation]);
  /* Country and Sales location follow the State, as on the sales order. */
  useEffect(() => {
    if (readOnly) return;
    if (country !== value.country || salesLocation !== value.salesLocation) onChange({ ...value, country, salesLocation });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when what they derive from changes
  }, [country, salesLocation, readOnly]);

  const staff = usePickableStaff({ onlySales: true, include: [value.salespersonId] });
  const staffRows = (staff.data ?? []).filter((s) => s.active || s.id === value.salespersonId);
  const staffName = (sid: string) => {
    const s = staffRows.find((x) => x.id === sid);
    return s ? s.name : sid && project?.salespersonId === sid ? project.salespersonName : "";
  };

  const gaps = mode === "so" && project ? projectGaps(project) : [];
  const projectLabel = project ? `${project.code ?? `#${project.id}`} · ${project.name}` : mode === "project" ? "New project" : "";
  const dates = projectDatesText(project, mode);
  const countsText = value.bedrooms !== "" ? `${value.bedrooms} bed ${value.bathrooms} bath` : "";
  const layoutText = isOtherPicked && value.layoutLabel && countsText ? `${value.layoutLabel} · ${countsText}` : value.layoutLabel || countsText;

  /* Read-only: the same sections, fields, order and labels, as compact rows. */
  if (readOnly) {
    const group = (title: string, rows: ReactNode) => (
      <div className="min-w-0">
        <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-secondary">{title}</div>
        <dl>{rows}</dl>
      </div>
    );
    const where = [value.address1, value.address2, [value.postcode, value.city].filter(Boolean).join(" "), value.state].filter(Boolean).join(", ");
    return (
      <div className="space-y-3">
        {group("Order information", <>
          <Row label="Project">{projectLabel}</Row>
          <Row label="Start date">{dates.startSet ? dates.start : ""}</Row>
          <Row label="End date">{dates.endSet ? dates.end : project ? <span className="text-ink-muted">{dates.end}</span> : ""}</Row>
          <Row label="Building">{[value.building, value.unitNo].filter(Boolean).join(" · ")}</Row>
          {!hideProperty && (
            <>
              <Row label="Property">{value.propertyType}</Row>
              <Row label="Layout">{layoutText}</Row>
              <Row label="Built-up">{value.builtUpSqft ? `${Number(value.builtUpSqft).toLocaleString("en-MY")} sq ft` : ""}</Row>
              {isLanded(value.propertyType) && <Row label="Land area">{value.landAreaSqft ? `${Number(value.landAreaSqft).toLocaleString("en-MY")} sq ft` : ""}</Row>}
              {isLanded(value.propertyType) && <Row label="Land size">{value.landSize}</Row>}
            </>
          )}
        </>)}
        {group("Customer", <>
          <Row label="Name">{value.customerName}</Row>
          <Row label="Phone">{value.customerPhone}</Row>
          <Row label="Email">{value.customerEmail}</Row>
          <Row label="Salesperson">{staffName(value.salespersonId) || project?.salespersonName}</Row>
        </>)}
        {group("Delivery address", <>
          <Row label="Address">{where}</Row>
          <Row label="Country">{value.address1 ? value.country : ""}</Row>
          <Row label="Sales location">{value.salesLocation}</Row>
        </>)}
      </div>
    );
  }

  const customer = (
    <Section title="Customer" fill={arrangement === "columns"}>
      <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2">
        <Cell label="Customer name" required={isCustomerRequired} missing={miss("Customer name")} htmlFor={id("name")}>
          <input id={id("name")} className={cn(input, miss("Customer name") && ring)} value={value.customerName} disabled={off("customerName")}
            placeholder="e.g. Lim Mei Hua" onChange={(e) => set({ customerName: e.target.value })} />
        </Cell>
        <Cell label="Phone">
          <PhoneInput className={input} value={value.customerPhone} onChange={(phone) => set({ customerPhone: phone })} disabled={off("customerPhone")} aria-label="Phone" />
        </Cell>
        <Cell label="Email" htmlFor={id("email")}>
          <input id={id("email")} type="email" className={input} value={value.customerEmail} disabled={off("customerEmail")}
            placeholder="customer@example.com" onChange={(e) => set({ customerEmail: e.target.value })} />
        </Cell>
        <Cell label="Salesperson" htmlFor={id("sales")}>
          <select id={id("sales")} className={selectInput} value={value.salespersonId} disabled={off("salespersonId") || !canChangeSalesperson}
            onChange={(e) => set({ salespersonId: e.target.value })}>
            <option value="">{staff.isLoading ? "Loading..." : "Not set"}</option>
            {value.salespersonId && !staffRows.some((s) => s.id === value.salespersonId) && (
              <option value={value.salespersonId}>{project?.salespersonName || "Former staff"}</option>
            )}
            {staffRows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Cell>
      </div>
    </Section>
  );

  const address = (
    <Section title="Delivery address" fill={arrangement === "columns"}>
      <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2">
        <Cell label={ADDRESS_LINE_1_LABEL} required={isAddressRequired} missing={miss("Address line 1")} className="sm:col-span-2" htmlFor={id("a1")}>
          <input id={id("a1")} className={cn(input, miss("Address line 1") && ring)} value={value.address1} disabled={off("address1")}
            placeholder={ADDRESS_LINE_1_PLACEHOLDER} onChange={(e) => set({ address1: e.target.value })} />
        </Cell>
        <Cell label={ADDRESS_LINE_2_LABEL} required={isNew && isAddressRequired} missing={miss("Address line 2")} className="sm:col-span-2" htmlFor={id("a2")}>
          <input id={id("a2")} className={cn(input, miss("Address line 2") && ring)} value={value.address2} disabled={off("address2")}
            placeholder={ADDRESS_LINE_2_PLACEHOLDER} onChange={(e) => set({ address2: e.target.value })} />
        </Cell>
        <Cell label="State" required={isNew && isAddressRequired} missing={miss("State")}>
          <div className={cn(miss("State") && "rounded-md ring-2 ring-err/30")}>
            <StatePicker value={value.state} selectClassName={input} disabled={off("state")}
              onChange={(next) => onChange({ ...value, ...pickState(next), postcode: value.postcode })} />
          </div>
        </Cell>
        <Cell label="City" required={isNew && isAddressRequired} missing={miss("City")}>
          <div className={cn(miss("City") && "rounded-md ring-2 ring-err/30")}>
            <SearchableSelect className={input} value={value.city} disabled={off("city") || loc.isLoading} ariaLabel="City"
              placeholder={loc.isLoading ? "Loading..." : cityPlaceholder(value.state)}
              options={cities.map((c) => ({ value: c, label: c }))} noMatch={(typed) => <NotOnList kind="city" typed={typed} />}
              onChange={(c) => onChange({ ...value, ...pickCity(rows, triple, c), postcode: value.postcode })} />
          </div>
        </Cell>
        <Cell label="Postcode" required={isNew && isAddressRequired} missing={miss("Postcode")} htmlFor={id("postcode")}>
          <input id={id("postcode")} className={cn(input, miss("Postcode") && ring)} value={value.postcode} disabled={off("postcode")} inputMode="numeric"
            autoComplete="postal-code" placeholder="e.g. 05000" onChange={(e) => set({ postcode: e.target.value })} />
        </Cell>
        <Cell label="Country">
          <ReadOnly>{country}</ReadOnly>
        </Cell>
        <Cell label="Sales location">
          <ReadOnly>{salesLocation || "—"}</ReadOnly>
        </Cell>
      </div>
    </Section>
  );

  const orderInfo = (
    <Section
      title={orderInfoTitle ?? "Order information"}
      note={mode === "so" ? <span className="text-[11px] text-ink-secondary">Shared with the project</span> : undefined}
    >
      <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
        <Cell label="Project" required={isProjectRequired} missing={miss("Project")} className="col-span-2" htmlFor={id("project")}>
          {mode === "so"
            ? <ProjectPicker id={id("project")} value={value.projectId} project={project ?? null} onPick={(p) => onPickProject?.(p)} disabled={off("projectId")} startSearch={projectSearch} />
            : <ReadOnly>{projectLabel}</ReadOnly>}
          {gaps.length > 0 && (
            <p className="mt-1 text-[11px] text-ink-secondary">
              This project has no {gaps.join(", ")} details yet. What you type here will be saved to it.
            </p>
          )}
        </Cell>
        {/* Filled by the system, never typed (migration 0117): created day, and the day the project reached Closed. */}
        <Cell label="Start date"><ReadOnly><span data-testid="reno-start-date" title="The day the project was created">{dates.start}</span></ReadOnly></Cell>
        <Cell label="End date"><ReadOnly><span data-testid="reno-end-date" title="Filled on the day the project reaches Closed">{dates.end}</span></ReadOnly></Cell>
        <Cell label="Building" className="col-span-2" htmlFor={id("building")}>
          <input id={id("building")} className={input} value={value.building} disabled={off("building")} placeholder="e.g. Skyline Residence"
            onChange={(e) => set({ building: e.target.value })} />
        </Cell>
        <Cell label="Unit No." required={!hideProperty && isAddressRequired} missing={miss("Unit")} htmlFor={id("unit")}>
          <input id={id("unit")} className={cn(input, miss("Unit") && ring)} value={value.unitNo} disabled={off("unitNo")} placeholder="A-12-3"
            onChange={(e) => set({ unitNo: e.target.value })} />
        </Cell>
        {!hideProperty && (
          <>
            <Cell label="Property type" required missing={miss("Property type")} htmlFor={id("ptype")}>
              <select id={id("ptype")} className={cn(selectInput, miss("Property type") && ring)} value={value.propertyType} disabled={off("propertyType")}
                onChange={(e) => set({ propertyType: e.target.value })}>
                <option value="">Choose...</option>
                {typeMissingFromList && <option value={value.propertyType}>{value.propertyType}</option>}
                {typeOptions.map((t) => <option key={t.id} value={t.label}>{t.label}{t.active ? "" : " (off)"}</option>)}
              </select>
            </Cell>
            <Cell label="Layout" required missing={miss("Layout")} className="col-span-2" htmlFor={id("layout")}>
              <select id={id("layout")} className={cn(selectInput, miss("Layout") && ring)} disabled={off("layoutLabel")}
                value={isOtherPicked ? OTHER_LAYOUT_VALUE : pickedLayout ? String(pickedLayout.id) : ""}
                onChange={(e) => {
                  const isOther = e.target.value === OTHER_LAYOUT_VALUE;
                  setDidChooseOtherLayout(isOther);
                  onChange(applyLayout(value, isOther ? null : layouts.find((l) => String(l.id) === e.target.value) ?? null));
                }}>
                <option value="">Choose...</option>
                {layoutOptions.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                <option value={OTHER_LAYOUT_VALUE}>Others</option>
              </select>
              {isOtherPicked && (
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <Cell label="Layout name" required missing={miss("Layout")} className="col-span-2" htmlFor={id("layoutname")}>
                    <input id={id("layoutname")} className={cn(input, miss("Layout") && ring)} value={value.layoutLabel} disabled={off("layoutLabel")}
                      placeholder="e.g. Penthouse duplex" onChange={(e) => set({ layoutLabel: e.target.value })} />
                  </Cell>
                  <Cell label="Bedrooms" required missing={miss("Bedrooms")} htmlFor={id("bedrooms")}>
                    <input id={id("bedrooms")} inputMode="text" className={cn(input, miss("Bedrooms") && ring)} value={value.bedrooms}
                      disabled={off("layoutLabel")} placeholder="0" onChange={(e) => set({ bedrooms: cleanBedroomsTyped(e.target.value) })} />
                  </Cell>
                  <Cell label="Bathrooms" required missing={miss("Bathrooms")} htmlFor={id("bathrooms")}>
                    <input id={id("bathrooms")} inputMode="numeric" className={cn(input, miss("Bathrooms") && ring)} value={value.bathrooms}
                      disabled={off("layoutLabel")} placeholder="0" onChange={(e) => set({ bathrooms: e.target.value.replace(/\D/g, "").slice(0, 2) })} />
                  </Cell>
                </div>
              )}
            </Cell>
            <Cell label="Built-up sq ft" missing={miss("Built-up sq ft")} htmlFor={id("sqft")}>
              <input id={id("sqft")} inputMode="decimal" className={cn(input, miss("Built-up sq ft") && ring)} value={value.builtUpSqft}
                disabled={off("builtUpSqft")} placeholder="e.g. 1,100" onChange={(e) => set({ builtUpSqft: e.target.value.replace(/[^\d.,]/g, "") })} />
            </Cell>
            {isLanded(value.propertyType) && (
              <>
                <Cell label="Land area sq ft" required missing={miss("Land area sq ft")} htmlFor={id("landarea")}>
                  <input id={id("landarea")} inputMode="decimal" className={cn(input, miss("Land area sq ft") && ring)} value={value.landAreaSqft}
                    disabled={off("builtUpSqft")} placeholder="e.g. 1,650" onChange={(e) => set({ landAreaSqft: e.target.value.replace(/[^\d.,]/g, "") })} />
                </Cell>
                <Cell label="Land size" required missing={miss("Land size")} htmlFor={id("landsize")}>
                  <input id={id("landsize")} className={cn(input, miss("Land size") && ring)} value={value.landSize}
                    disabled={off("builtUpSqft")} placeholder="e.g. 22 x 75" onChange={(e) => set({ landSize: e.target.value })} />
                </Cell>
              </>
            )}
          </>
        )}
      </div>
      {orderInfoFooter}
    </Section>
  );

  if (arrangement === "columns") {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        {orderInfo}
        <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
          <div className="min-w-0">{customer}</div>
          <div className="min-w-0">{address}</div>
        </div>
      </div>
    );
  }
  return <div className="flex min-w-0 flex-col gap-3">{orderInfo}{customer}{address}</div>;
}
