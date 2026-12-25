import { mayRun } from '../../lib/areaAccess';
import { Modal } from '../../components/Modal';
import type { SessionUser } from '../../lib/types';
import { type ReactNode } from 'react';
import { cx } from '../../lib/design-tokens';
import { useApi } from '../../lib/useApi';
import { Select as UiSelect } from '../../components/Select';
import type { UnitReadiness, TaskState, BookingChannel, ReservationState } from '../../lib/types';
import { BED_SIZES, type RevenueModel, type ContractCode, type UnitPurpose } from '../../lib/revenueModel';
import type { OwnerAddress } from '../owners/shared';
import type { PnlRow } from './PnlTable';
import { PLACEHOLDER_OWNER } from '../../../functions/_lib/hostplatformImport';
import { BUILT_IN_BANKS } from '../../../functions/_lib/bankList';

// Matched by name, as functions/_lib/placeholderOwner.ts does.
export const isPlaceholderOwner = (name: string | null | undefined): boolean => (name ?? '').toLowerCase() === PLACEHOLDER_OWNER.toLowerCase();

/** The bank codes the sample data uses. The screens pick from the list kept on Owners > Banks (src/lib/banks.ts). */
export const BANKS = BUILT_IN_BANKS.map(b => b.code);
export const STATES = ['Kuala Lumpur', 'Selangor', 'Penang', 'Johor', 'Melaka', 'Perak', 'Negeri Sembilan'];
export const PACKAGES = ['Package A', 'Package B', 'Package C', 'Package D'];
export const TERMS = ['Long term', 'Short term'];
export const SPLITS = ['Not set', 'Profit share', 'GRR — guaranteed rent'];

/** Who may edit unit master data, contracts, lettings and channels: Full on Units. Those handlers gate on session.manage,
 *  which for a desk person in Units (not a management-only area) means Full. */
export const mayEditUnits = (user: SessionUser | null | undefined): boolean => mayRun(user, 'properties');
/** Where a unit's payout goes is owner payout work, so it follows the Owners area, not Units. */
export const mayChoosePayAccount = (user: SessionUser | null | undefined): boolean => mayRun(user, 'owners');

export const LAYOUTS = [
  ['studio', 'Studio'], ['1_bedroom', '1 bedroom'], ['2_bedroom', '2 bedroom'], ['3_bedroom', '3 bedroom'], ['4_plus_bedroom', '4+ bedroom'],
  ['duplex', 'Duplex'], ['dual_key', 'Dual key'], ['penthouse', 'Penthouse'], ['other', 'Other'],
] as const;
/** A unit Type key. Staff add their own since 0161 (GET /api/unit-layout-types); LAYOUTS is the list before that. */
export type LayoutType = string;
export const layoutLabel = (t: string | null | undefined) => LAYOUTS.find(([k]) => k === t)?.[1] ?? null;

export interface LayoutTypeOption { key: string; label: string; sortOrder: number; isActive: boolean }
export interface LayoutTypesPayload { ready: boolean; mayEdit: boolean; data: LayoutTypeOption[] }
const LAYOUT_TYPES_FALLBACK: LayoutTypesPayload = {
  ready: false, mayEdit: false, data: LAYOUTS.map(([key, label], n) => ({ key, label, sortOrder: (n + 1) * 10, isActive: true })),
};
/** The unit Type list, hidden types too (a unit may still have one). */
export const useLayoutTypes = (on = true) => useApi<LayoutTypesPayload>(on ? '/unit-layout-types' : null, LAYOUT_TYPES_FALLBACK);
/** The bed size list (King, Queen, ...), same shape as the Type list; staff keep it on Unit settings since 0210. */
export type BedSizesPayload = LayoutTypesPayload;
const BED_SIZES_FALLBACK: BedSizesPayload = {
  ready: false, mayEdit: false, data: BED_SIZES.map(({ value, label }, n) => ({ key: value, label, sortOrder: (n + 1) * 10, isActive: true })),
};
export const useBedSizes = (on = true) => useApi<BedSizesPayload>(on ? '/unit-bed-sizes' : null, BED_SIZES_FALLBACK);
/** The layout a unit with this many bedrooms most likely has, to pre-fill an empty Layout type. */
export const layoutFromBedrooms = (n: number | null | undefined): LayoutType | null =>
  n == null ? null : n <= 0 ? 'studio' : n === 1 ? '1_bedroom' : n === 2 ? '2_bedroom' : n === 3 ? '3_bedroom' : '4_plus_bedroom';

export const cap = (s: string) => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

/* ---- GET /api/properties: the tree and the editable unit master data ---- */
export interface Expense { id: string; category: string; amount: number; note: string }
export type GuaranteePeriod = 'month' | 'year';
export interface Unit {
  id: string; buildingId: string; parentUnitId: string | null;
  listingName: string; unitCode: string; state: string; address: string;
  /** The owner, picked from the owner profiles. The name, masked IC and bank fields are read-only here: they are edited on
   *  the owner's page, and the unit endpoints refuse them. */
  ownerId?: string;
  ownerName: string; ic: string; bankName: string; bankAccount: string; accountHolder: string;
  pkg: string; term: string; split: string; splitValue: number | null; guaranteePeriod: GuaranteePeriod;
  /** The revenue model (0093) and its short terms ("Share 75/20/5"); terms only for roles that see money. Read-only here. */
  revenueModel?: RevenueModel; termsLabel?: string | null;
  bedrooms?: number; bathrooms?: number; sizeSqft?: number | null;
  /** Migration 0123. null: not set yet (the form proposes one from the bedrooms). */
  layoutType?: LayoutType | null;
  /** Migration 0125: what the unit is for (only rental units are on the channels), who uses it, beds, car park bays.
   *  The labels ("1 King · 2 Single", "2 bays: L2-105, L2-106") come from the server and are never sent back. */
  purpose?: UnitPurpose; usedBy?: string | null;
  beds?: Bed[]; bedsLabel?: string; parkingBays?: Bay[]; parkingLabel?: string;
  /** The contract's short code (PS, PS GRR, WH, ...); null with no contract record. Read-only here. */
  contractCode?: ContractCode | null;
  /** Sen. Present only for roles that see money; saved through PUT /api/rates, not the unit PATCH. */
  baseRate?: number;
  /** Sen. The standard clean's price (0 or null: not set). Money roles only; saved from the Financials tab. */
  cleaningPrice?: number | null;
  deepCleaningPrice?: number | null;
  /** Sen. What the owner pays each time a Pass key job on the unit is marked done (null: nothing). Money roles only;
   *  saved from the Financials tab's Costs card. */
  passKeyFee?: number | null;
  /** The old "Recurring monthly costs" list. Only its cleaning row was ever used (as the cleaning price); kept for reference. */
  expenses: Expense[];
  contract: {
    feePct: number; startedOn: string; renewsOn: string; documents: { id: string; name: string }[];
    /** Package D's monthly minimum, sen, from the contract (read-only). Only for roles that see money. */
    minimumGuarantee?: number; minimumGuaranteeAnnual?: number | null; guaranteeStartsOn?: string | null; guaranteeEndsOn?: string | null;
  };
}
export interface Bed { size: string; quantity: number }
export interface Bay { id?: string; lotNumber: string; level: string | null; note: string | null }
export interface Building {
  id: string; name: string;
  /** As stored; the edit form saves it back, so it never carries the postcode. */
  city: string; postcode?: string | null; state: string;
  /** Migration 0161: the building's card alone opens the lobby, lift and car park. */
  fullAccessCard?: boolean;
  needsPassKey?: boolean;
}
/** The building's area as shown: "Imbi, 55100". Display only, never saved. */
export const buildingArea = (b: Pick<Building, 'city' | 'postcode'>) => [b.city, b.postcode].filter(Boolean).join(', ');
export interface PropertiesPayload { buildings: Building[]; units: Unit[]; generatedAt: string }

/* ---- GET /api/units/detail: the record for one unit ---- */
export interface UnitDetail {
  unit: {
    id: string; unitNumber: string; channexLinked?: boolean; propertyName: string; addressLine: string;
    city: string; state: string; postcode: string | null;
    readiness: UnitReadiness; bedrooms: number; bathrooms: number; maxGuests: number;
    sizeSqft: number | null; isListed: boolean; fittedOutAt: string | null;
    channels: BookingChannel[];
    /** phone and address only for the roles that manage owners; address needs migration 0110. */
    owner: { id: string; name: string; email: string | null; phone?: string | null; address?: OwnerAddress | null };
    contract: { id?: string | null; managementFeePct: number; startsOn: string; renewsOn: string | null } | null;
    revenueModel?: RevenueModel; revenueModelLabel?: string; termsLabel?: string;
    baseRate?: number;
    purpose?: UnitPurpose; usedBy?: string | null; contractCode?: ContractCode | null;
    /** The owner's extra bank account this unit is paid to; null: the owner's main account. */
    bankAccountId?: string | null;
  };
  performance: {
    period: string; occupancy: number; occupiedNights: number; adr: number;
    revpar: number; rating: number | null; reviewCount: number;
    revenue?: number; gross?: number;
  };
  pnl?: PnlRow[];
  /** The company's side of the unit this month (what it keeps or pays, costs others paid). Money roles only. */
  companyPnl?: PnlRow[];
  stays: { id: string; guestName: string | null; channel: BookingChannel; state: ReservationState; checkIn: string; checkOut: string; guestsCount: number; externalRef: string | null; grossBookingValue?: number; blockReason?: string | null }[];
  tasks: { id: string; title: string; kind: string; state: TaskState; dueAt: string | null; completedAt: string | null; assigneeName: string | null }[];
  /** Every open maintenance job on the unit; maintenance below lists the latest 12 only. */
  openMaintenanceCount?: number;
  maintenance: { id: string; title: string; detail: string | null; state: TaskState; vendorName: string | null; ownerApprovalRequired: boolean; blocksUnit: boolean; chargeTo: string; reportedAt: string; resolvedAt: string | null; quotedAmount?: number | null; finalAmount?: number | null }[];
  inventory: { id: string; name: string; quantity: string; condition: string; suppliedInHouse: boolean; installedOn: string | null; lastChecked: string | null; purchaseCost?: number | null }[];
  documents: { id: string; name: string; kind: string; sizeLabel: string; updatedAt: string }[];
  /** The unit's cover photo (functions/api/units/detail.ts). */
  coverPhotoId?: string | null;
  activity: { actorLabel: string; action: string; source: string; occurredAt: string }[];
  generatedAt: string;
}

/** GET /api/units — only the readiness is used here, to colour the tree. */
export interface RosterRow { id: string; readiness: UnitReadiness }

/* ---- small building blocks ---- */
export function SectionHead({ children, noMargin }: { children: ReactNode; noMargin?: boolean }) {
  return <div className={cx('text-caption font-semibold uppercase tracking-[0.06em] text-muted-ink', noMargin ? 'm-0' : 'mt-1 mb-[14px]')}>{children}</div>;
}
export function Grid3({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4 mb-[22px]">{children}</div>;
}
/** A row of short number boxes (bedrooms, bathrooms, size): each keeps the width of its own `Labeled` `className`
 *  instead of a third of the form, so a 1 or 2 digit value does not sit in a 300px box. */
export function NumberRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-start gap-3 mb-[22px]">{children}</div>;
}
export function Labeled({ label, help, span2, className, children }: { label: string; help?: string; span2?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cx('flex flex-col gap-1.5 min-w-0', span2 && 'sm:[grid-column:span_2]', className)}>
      <span className="text-meta font-medium text-muted-ink">{label}</span>
      {children}
      {help && <span className="text-caption text-muted-ink">{help}</span>}
    </div>
  );
}
/** The form's labelled dropdown: the shared Select at form height, its label read out (the field label sits above it). */
export function Select({ value, onChange, options, disabled, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; disabled?: boolean; label?: string }) {
  return <UiSelect size="md" label={label ?? ''} value={value} onChange={onChange} options={options} disabled={disabled} className="w-full" />;
}
/** A value shown in the place of a field, for data that is set somewhere else. */
export function ReadOnly({ children }: { children: ReactNode }) {
  return <div className="h-[var(--control-height)] flex items-center px-3 text-copy text-muted-ink bg-muted border border-solid border-line rounded-control overflow-hidden whitespace-nowrap text-ellipsis">{children}</div>;
}

export function CentreModal({ title, sub, onClose, footer, children }: { title: string; sub?: string; onClose: () => void; footer: ReactNode; children: ReactNode }) {
  return <Modal title={title} sub={sub} onClose={onClose} footer={footer}>{children}</Modal>;
}
