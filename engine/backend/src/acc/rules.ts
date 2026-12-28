// ----------------------------------------------------------------------------
// acc/rules — THE posting rules table.
//
// One table of "which action books which entry". If a document type is not in
// this table, nothing in the system may write it to the ledger. (Requirements
// brief §2.1: a rules table you can read at a glance, one posting gate, and a
// mandatory automated test per auto-posting document type.)
//
//  action                    | entry                                   | source_type | reversal
//  --------------------------+-----------------------------------------+-------------+-----------------
//  Sales invoice issued      | Dr AR             / Cr SALES            | SI          | SI_REVERSAL
//  Purchase invoice posted   | Dr INVENTORY      / Cr AP               | PI          | PI_REVERSAL
//  Payment voucher posted    | Dr expense lines  / Cr bank/AP (header) | PV          | PV_REVERSAL
//  Manual journal (JV)       | operator-entered lines                  | MANUAL      | MANUAL_REVERSAL
//  SO payment collected      | Dr CASH/BANK/transit / Cr AR            | SOPAY       | SOPAY_REVERSAL
//  SI payment collected      | Dr CASH/BANK/transit / Cr AR            | SIPAY       | SIPAY_REVERSAL
//  Daily cash close          | Dr/Cr OVER_SHORT      / Cr/Dr CASH      | CASHUP      | (none — correct by JV)
//  Acquirer settlement conf. | Dr fee                / Cr transit      | SETTLE      | SETTLE_REVERSAL
//  Statement-level charge    | Dr fee                / Cr transit      | SETTLEADJ   | SETTLEADJ_REVERSAL
//  Acquirer payout received  | Dr bank               / Cr transit      | SETTLEBANK  | SETTLEBANK_REVERSAL
//
//  Customer-payment debit side, by the sales panel's own method model:
//    cash, transfer       -> the bank finance confirmed it onto (Conts, SOP 4.2:
//                            the poster passes the receipt's channel account,
//                            else BANK_DEFAULT); with no bank given, the old
//                            defaults: cash -> CASH role, transfer -> BANK_DEFAULT
//    merchant/installment -> the acquirer's transit account (scm.acc_acquirers),
//                            falling back to the TRANSIT_EDC role when the
//                            acquirer is unmapped - loudly, never silently
//  Credit side is always AR: invoices post the receivable in full, receipts
//  relieve it, and the AR control = invoices minus receipts stays one rule.
//  (Deposits collected before any invoice sit as a debtor credit balance -
//  the CUSTOMER_DEPOSITS refinement is reserved, deliberately not wired.)
//
// Account codes are resolved through ROLES (scm.acc_account_roles, per
// company), never hardcoded at a call site. The historical literals stay as
// the fallback so a missing/unreadable roles row cannot silently stop the
// books — it books exactly what the system booked before roles existed.
// ----------------------------------------------------------------------------

import { accMastersCompanyId } from './masters-company';
import type { StockBucket } from '../scm/lib/stock-bucket';

export type AccountRole =
  | 'AR' | 'AR_OTHER' | 'SALES' | 'INVENTORY' | 'AP' | 'AP_OTHER'
  | 'CASH' | 'BANK_DEFAULT' | 'TRANSIT_EDC' | 'TRANSIT_ONLINE' | 'CUSTOMER_DEPOSITS' | 'OVER_SHORT'
  /* The bank money is PAID FROM by default (a voucher's Paid From, a supplier
     payment, a refund) — apart from BANK_DEFAULT, the bank money is received
     INTO (Houzs 5596706af, owner 2026-11-04: receive in one bank, pay from
     another). Unset, it is BANK_DEFAULT (resolveRoles). */
  | 'BANK_PAY_DEFAULT'
  | 'CLOSING_STOCK'
  /* The three closing stocks by warehouse bucket (owner 2026-09-21: closing
     stock - customer / display / service): each bucket's stock, opening and
     closing account — children of 330-0000 / 600-0000 / 620-0000. */
  | 'INVENTORY_CUSTOMER' | 'INVENTORY_DISPLAY' | 'INVENTORY_SERVICE'
  | 'OPENING_STOCK_CUSTOMER' | 'OPENING_STOCK_DISPLAY' | 'OPENING_STOCK_SERVICE'
  | 'CLOSING_STOCK_CUSTOMER' | 'CLOSING_STOCK_DISPLAY' | 'CLOSING_STOCK_SERVICE'
  /* Where a credit note's lines land when the note names no account
     (docs/bugs/0827): a customer's return, a supplier's return. */
  | 'SALES_RETURNS' | 'PURCHASE_RETURNS'
  /* A deposit invoice's credit side (docs/bugs/0828): money received before
     the final invoice is a sale the day it arrives — the owner's e-invoice
     reading, 2026-09-12 — booked on the DEPOSIT PAY BY CUSTOMER sales
     account, never on the deposit LIABILITY (CUSTOMER_DEPOSITS above). */
  | 'DEPOSIT_INCOME'
  /* Conts: the petty cash every department's float is paid from and every
     checked receipt is credited to (SOP 6; design 2026-10-28 §4.5). */
  | 'PETTY_CASH';

/* Fallback = the accountant's own AutoCount codes (migration 0344; owner
   decision 2026-09-02: 迁到 AutoCount 码). Every company carries these codes,
   so a company whose roles rows are missing or unreadable still books onto
   real accounts. 326/327 are the ERP-extension clearing codes parked in
   AutoCount's free gap — the settlement layer's own accounts. */
export const DEFAULT_ROLE_CODES: Record<AccountRole, string> = {
  AR: '300-0000',                // ACCOUNT RECEIVEABLE
  AR_OTHER: '305-0000',          // OTHER DEBTOR (the Other Debtors module's control)
  SALES: '500-0000',             // Sales Revenue (template; refined by the chart import)
  INVENTORY: '330-0000',         // STOCK
  AP: '400-0000',                // ACCOUNT PAYABLE
  AP_OTHER: '405-0000',          // OTHER CREDITOS (the accountant's spelling)
  CASH: '320-0000',              // CASH IN HAND
  BANK_DEFAULT: '310-0010',      // CASH AT BANK - MAYBANK
  BANK_PAY_DEFAULT: '310-0010',  // resolveRoles: the company's BANK_DEFAULT when unset
  TRANSIT_EDC: '326-0000',       // CARD MACHINE CLEARING (EDC)
  TRANSIT_ONLINE: '327-0000',    // ONLINE PAYMENT CLEARING (FPX/E-WALLET)
  CUSTOMER_DEPOSITS: '400-0001', // DEPOSIT (under ACCOUNT PAYABLE)
  OVER_SHORT: '946-0000',        // Cash Over/Short (ERP extension)
  CLOSING_STOCK: '620-0000',     // STOCKS AT THE END OF YEAR (month-close P&L leg, the one-account shape before 2026-09-21)
  INVENTORY_CUSTOMER: '330-0001',      // STOCK - CUSTOMER
  INVENTORY_DISPLAY: '330-0002',       // STOCK - DISPLAY
  INVENTORY_SERVICE: '330-0003',       // STOCK - SERVICE
  OPENING_STOCK_CUSTOMER: '600-0001',  // STOCKS AT THE BEGINNING OF YEAR - CUSTOMER (the month's opening)
  OPENING_STOCK_DISPLAY: '600-0002',   // STOCKS AT THE BEGINNING OF YEAR - DISPLAY
  OPENING_STOCK_SERVICE: '600-0003',   // STOCKS AT THE BEGINNING OF YEAR - SERVICE
  CLOSING_STOCK_CUSTOMER: '620-0001',  // STOCKS AT THE END OF YEAR - CUSTOMER
  CLOSING_STOCK_DISPLAY: '620-0002',   // STOCKS AT THE END OF YEAR - DISPLAY
  CLOSING_STOCK_SERVICE: '620-0003',   // STOCKS AT THE END OF YEAR - SERVICE
  SALES_RETURNS: '510-0000',     // RETURN INWARDS (a customer credit note's default line)
  PURCHASE_RETURNS: '612-0000',  // PURCHASES RETURN (a supplier credit note's default line)
  DEPOSIT_INCOME: '509-0000',    // DEPOSIT PAY BY CUSTOMER (a deposit invoice's credit side)
  PETTY_CASH: '320-0000',        // CASH IN HAND until finance names the petty cash account in Ledger setup
};

/** The accounts each closing-stock bucket books on (acc/stock-close.ts). */
export const STOCK_BUCKET_ROLES: Record<StockBucket, { inventory: AccountRole; opening: AccountRole; closing: AccountRole }> = {
  customer: { inventory: 'INVENTORY_CUSTOMER', opening: 'OPENING_STOCK_CUSTOMER', closing: 'CLOSING_STOCK_CUSTOMER' },
  display: { inventory: 'INVENTORY_DISPLAY', opening: 'OPENING_STOCK_DISPLAY', closing: 'CLOSING_STOCK_DISPLAY' },
  service: { inventory: 'INVENTORY_SERVICE', opening: 'OPENING_STOCK_SERVICE', closing: 'CLOSING_STOCK_SERVICE' },
};

/* Control accounts (brief §2.4): system-maintained, and a MANUAL journal may
   not touch them — the engine enforces this. AR and AP today; the
   settlement-in-transit roles join in phase 2. */
export const CONTROL_ROLES: AccountRole[] = ['AR', 'AR_OTHER', 'AP', 'AP_OTHER'];

/** Which AP control a supplier's paper belongs to. 405-x supplier codes are
    AutoCount's OTHER CREDITORS — their bills and payments land on AP_OTHER
    (405-0000), everyone else on AP (400-0000). The owner's call, 2026-09-03,
    with the split's blast radius on the table: the supplier LIST and every
    screen stay exactly as they are; only the GL landing follows the code.
    ONE home for the prefix — the PV page mirrors the pick for display, and
    the server validates against THIS. */
export const apControlRole = (supplierCode: string | null | undefined): 'AP' | 'AP_OTHER' =>
  supplierCode != null && supplierCode.startsWith('405-') ? 'AP_OTHER' : 'AP';

/** The payables control a supplier posts to (Conts, finance phase 1.5): the control its record names
    (scm.suppliers.control_account, from the AutoCount import or Suppliers), else the 405- rule above. */
export const apControlOf = (roles: RoleCodes, supplier: { code: string | null; control_account?: string | null }): string =>
  supplier.control_account || roles[apControlRole(supplier.code)];

/** source_type of the contra entry that voids a given source_type. */
export const REVERSAL_SOURCE: Record<string, string> = {
  SI: 'SI_REVERSAL',
  PI: 'PI_REVERSAL',
  API: 'API_REVERSAL',
  PV: 'PV_REVERSAL',
  MANUAL: 'MANUAL_REVERSAL',
  SOPAY: 'SOPAY_REVERSAL',
  SIPAY: 'SIPAY_REVERSAL',
  SETTLE: 'SETTLE_REVERSAL',
  SETTLEADJ: 'SETTLEADJ_REVERSAL',
  SETTLEMOVE: 'SETTLEMOVE_REVERSAL',
  SETTLECHARGE: 'SETTLECHARGE_REVERSAL',
  ODB: 'ODB_REVERSAL',
  ODR: 'ODR_REVERSAL',
  CN: 'CN_REVERSAL',
  DN: 'DN_REVERSAL',
  SCN: 'SCN_REVERSAL',
  RCT: 'RCT_REVERSAL',
  DI: 'DI_REVERSAL',
  OPENING: 'OPENING_REVERSAL',
};

export type RoleCodes = Record<AccountRole, string>;

/**
 * Resolve the account code for each role for one company.
 *
 * Fail-open BY DESIGN, unlike the engine's idempotency reads: a blip here (or
 * a company with no roles rows yet) falls back to DEFAULT_ROLE_CODES, which
 * are the exact literals every historical posting used — so the worst case of
 * a failed read is "books like yesterday", never "books nothing" and never
 * "books differently". The engine still validates the resolved code against
 * the chart before writing.
 */
export async function resolveRoles(sb: any, companyId: number | null): Promise<RoleCodes> {
  const codes: RoleCodes = { ...DEFAULT_ROLE_CODES };
  const { data, error } = await sb
    .from('acc_account_roles')
    .select('role, account_code')
    .eq('company_id', accMastersCompanyId(companyId, 'resolveRoles'));
  if (error) {
    /* eslint-disable-next-line no-console */
    console.error('[acc/rules] roles read failed — using default codes:', error.message);
    return codes;
  }
  const rows = (data ?? []) as Array<{ role: string; account_code: string }>;
  for (const r of rows) {
    if (r.role in codes && r.account_code) codes[r.role as AccountRole] = r.account_code;
  }
  if (!rows.some((r) => r.role === 'BANK_PAY_DEFAULT' && r.account_code)) codes.BANK_PAY_DEFAULT = codes.BANK_DEFAULT;
  return codes;
}

/* ── Line builders — the rules table above, as code ────────────────────────── */

/** Conts (finance phase 1, spec 3.5): which side of the business a ledger line belongs to. A line that names none
    is Supply chain, the side the engine's own postings come from (the column's default, migration 0134). */
export const DEPARTMENTS = ['rental', 'supply', 'shared'] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const DEFAULT_DEPARTMENT: Department = 'supply';
export const isDepartment = (v: unknown): v is Department => (DEPARTMENTS as readonly unknown[]).includes(v);

/** A report's ?department= (Conts, spec 3.5): a department, null when absent (the whole company), false when unknown. */
export function departmentQuery(raw: string | undefined | null): Department | null | false {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  return isDepartment(v) ? v : false;
}
export const BAD_DEPARTMENT = { error: 'bad_department', message: 'The department must be rental, supply or shared.' };

/** The money side of a voucher or receipt, split the way its other lines are: one amount per department, in the order
    each first appears (a line naming none is Supply chain). Each department's books then balance on their own. */
export function splitByDepartment(legs: ReadonlyArray<{ department?: Department | null; sen: number }>): Array<{ department: Department; sen: number }> {
  const out = new Map<Department, number>();
  for (const l of legs) {
    const d = l.department ?? DEFAULT_DEPARTMENT;
    out.set(d, (out.get(d) ?? 0) + l.sen);
  }
  return [...out].map(([department, sen]) => ({ department, sen }));
}

/** The departments a settlement (a supplier payment, a debtor receipt) falls in: each settled bill's amount spread
    over its lines' departments in proportion, in whole sen (the sen left over to the largest fractions, earliest
    first), and whatever it pays beyond its bills — an advance, a stock purchase invoice — in Supply chain. Each
    department's control then nets out as its bills are paid. */
export function settlementDepartments(
  totalSen: number,
  bills: ReadonlyArray<{ sen: number; lines: ReadonlyArray<{ department?: Department | null; sen: number }> }>,
): Array<{ department: Department; sen: number }> {
  const parts: Array<{ department?: Department | null; sen: number }> = [];
  let settled = 0;
  for (const bill of bills) {
    const lineTotal = bill.lines.reduce((s, l) => s + l.sen, 0);
    settled += bill.sen;
    if (lineTotal <= 0) { parts.push({ department: DEFAULT_DEPARTMENT, sen: bill.sen }); continue; }
    const exact = bill.lines.map((l) => (bill.sen * l.sen) / lineTotal);
    const shares = exact.map(Math.floor);
    let left = bill.sen - shares.reduce((s, n) => s + n, 0);
    const byFraction = exact.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.i - b.i);
    for (const { i } of byFraction) { if (left <= 0) break; shares[i] += 1; left -= 1; }
    bill.lines.forEach((l, i) => parts.push({ department: l.department, sen: shares[i] }));
  }
  if (totalSen - settled !== 0) parts.push({ department: DEFAULT_DEPARTMENT, sen: totalSen - settled });
  return splitByDepartment(parts).filter((p) => p.sen !== 0);
}

/** The showrooms and warehouses a renovation team uses, each with that team, and the Rental (general) team; read by
    conts/own-use.ts. What such a unit costs is that team's (chew agreed, 22 Dec 2026). */
export type OwnUse = { teamOf: ReadonlyMap<string, string>; rentalGeneral: string | null };
export const NO_OWN_USE: OwnUse = { teamOf: new Map(), rentalGeneral: null };
type LineTags<D = Department> = { department?: D | null; unitId?: string | null; subDepartmentId?: string | null };

/** The tags a Rental line takes because a renovation team uses its unit, else null: also for a line on a team somebody
    chose (Maintenance, Cleaning…), which stays there. */
export function usersTags(l: LineTags<string>, own: OwnUse): { department: 'supply'; subDepartmentId: string } | null {
  const team = l.unitId ? own.teamOf.get(l.unitId) : undefined;
  const general = l.department === 'rental' && (l.subDepartmentId == null || l.subDepartmentId === own.rentalGeneral);
  return team && general ? { department: 'supply', subDepartmentId: team } : null;
}

/** A document line's tags as the ledger keeps them. Its unit only on a Rental line (chew 2 Nov 2026), and on one that
    goes to the team that uses the unit: the document keeps Rental and the unit, as it was typed. */
export function bookedTags(l: LineTags, own: OwnUse): { department: Department; unitId: string | null; subDepartmentId: string | null } {
  const department = l.department ?? DEFAULT_DEPARTMENT;
  return { department, unitId: department === 'rental' ? l.unitId ?? null : null, subDepartmentId: l.subDepartmentId ?? null, ...usersTags(l, own) };
}

export type RuleLine = {
  accountCode: string;
  debitSen: number;
  creditSen: number;
  partyType?: string | null;
  partyCode?: string | null;
  partyName?: string | null;
  notes?: string | null;
  department?: Department | null;
  /** The project a cost line belongs to (public.projects id): the renovation completion % reads booked cost by it. */
  projectId?: number | null;
  /** The Rental unit a cost line was paid for (public.conts_units id; finance only, never charged to the owner): the
      Rental costs by unit report reads it (chew 2 Nov 2026). */
  unitId?: string | null;
  /** The line's sub-department (scm.acc_sub_departments id; SOP 1.1, chew 4 Nov 2026): cost lines, the revenue of an
      inhouse renovation contract and cleaning billed to an outside client — null reads as its department's built-in row. */
  subDepartmentId?: string | null;
};

/** Sales invoice issued (docs/bugs/0829): Dr AR for the invoice total, the
    customer as party / Cr one line per PRODUCT GROUP to that group's own
    sales account (scm.acc_item_group_accounts.sales_account — 2990 keeps
    SALES OF SOFA / BEDDING / DINING / … as separate leaves and its 500-0000
    is inactive). The credits arrive in MYR sen already summing EXACTLY to the
    total (acc/item-group-split owns the rounding remainder), the mirror of
    piLines below.
    Conts: a group may name the department and sub-department its income belongs
    to (cleaning billed to an outside client: Rental's Cleaning); none is Supply
    chain, as before. The customer is debited per department (one line when the
    invoice has one), so each balances. */
export function siLines(
  roles: RoleCodes,
  si: { invoice_number: string; debtor_code: string | null; debtor_name: string | null },
  groupCredits: Array<{ groupCode: string; accountCode: string; myrSen: number; department?: Department | null; subDepartmentId?: string | null }>,
): RuleLine[] {
  const receivable = splitByDepartment(groupCredits.map((g) => ({ department: g.department, sen: g.myrSen }))).filter((p) => p.sen !== 0);
  return [
    ...receivable.map((p) => ({
      accountCode: roles.AR,
      debitSen: p.sen,
      creditSen: 0,
      partyType: 'CUSTOMER',
      partyCode: si.debtor_code,
      partyName: si.debtor_name,
      notes: `AR for ${si.invoice_number}`,
      department: p.department,
    })),
    ...groupCredits.map((g) => ({
      accountCode: g.accountCode,
      debitSen: 0,
      creditSen: g.myrSen,
      partyType: null,
      partyCode: null,
      partyName: null,
      notes: `Sales — ${g.groupCode} on ${si.invoice_number}`,
      department: g.department ?? DEFAULT_DEPARTMENT,
      subDepartmentId: g.subDepartmentId ?? null,
    })),
  ];
}

/**
 * Purchase invoice posted, the AutoCount periodic shape (GL redesign item 2,
 * owner 2026-09-05: ledger 只根据 invoice 认 — Dr purchase, Cr supplier):
 * one debit per PRODUCT GROUP on the invoice, each to that group's own
 * purchase account (scm.acc_item_group_accounts), credited to the supplier's
 * AP control — AP for trade creditors, AP_OTHER for 405-x (apControlRole).
 *
 * Inventory (330-0000) is deliberately NOT here any more: stock value reaches
 * the GL as the month-end adjustment (item 4), not per document. The debits
 * arrive already in MYR sen and already summing EXACTLY to the credit — the
 * caller owns FX and the rounding remainder, because only it knows the
 * header total the entry must reconcile to.
 */
/* ── Credit and debit notes (docs/bugs/0827) ──────────────────────────────
   Three documents, one shape: the party's control on one side, the note's
   own lines on the other. Amounts arrive in MYR sen and already sum to the
   header total — the caller owns that. */
export type NoteLine = { accountCode: string; amountSen: number; description: string | null };
/* control_account: a supplier's own payables control (apControlOf); customers leave it out. */
export type NoteParty = { code: string | null; name: string | null; control_account?: string | null };

/** Customer credit note posted: Dr each line's account (RETURN INWARDS by
    default) / Cr AR, party the customer — the customer owes that much less. */
export function creditNoteLines(roles: RoleCodes, note: { note_number: string }, party: NoteParty, lines: NoteLine[]): RuleLine[] {
  const totalSen = lines.reduce((s, l) => s + l.amountSen, 0);
  return [
    ...lines.map((l) => ({
      accountCode: l.accountCode, debitSen: l.amountSen, creditSen: 0,
      partyType: null, partyCode: null, partyName: null,
      notes: l.description ?? `Credit note ${note.note_number}`,
    })),
    {
      accountCode: roles.AR, debitSen: 0, creditSen: totalSen,
      partyType: 'CUSTOMER', partyCode: party.code, partyName: party.name,
      notes: `Credit note ${note.note_number}`,
    },
  ];
}

/** Customer debit note posted: Dr AR, party the customer / Cr each line's
    account — the customer owes that much more. */
export function debitNoteLines(roles: RoleCodes, note: { note_number: string }, party: NoteParty, lines: NoteLine[]): RuleLine[] {
  const totalSen = lines.reduce((s, l) => s + l.amountSen, 0);
  return [
    {
      accountCode: roles.AR, debitSen: totalSen, creditSen: 0,
      partyType: 'CUSTOMER', partyCode: party.code, partyName: party.name,
      notes: `Debit note ${note.note_number}`,
    },
    ...lines.map((l) => ({
      accountCode: l.accountCode, debitSen: 0, creditSen: l.amountSen,
      partyType: null, partyCode: null, partyName: null,
      notes: l.description ?? `Debit note ${note.note_number}`,
    })),
  ];
}

/** Supplier credit note posted: Dr the supplier's AP control (400 or 405 by
    the supplier's code, the PI's and the PV's split) / Cr each line's account
    (PURCHASES RETURN by default) — we owe that supplier that much less. */
/** `projectId`: the project of the purchase invoice the note gives back on; its cost legs carry it, so the project's
    booked cost comes down. */
export function supplierCreditNoteLines(roles: RoleCodes, note: { note_number: string }, supplier: NoteParty, lines: NoteLine[], projectId: number | null = null): RuleLine[] {
  const totalSen = lines.reduce((s, l) => s + l.amountSen, 0);
  return [
    {
      accountCode: apControlOf(roles, supplier), debitSen: totalSen, creditSen: 0,
      partyType: 'SUPPLIER', partyCode: supplier.code, partyName: supplier.name,
      notes: `Supplier credit note ${note.note_number}`,
    },
    ...lines.map((l) => ({
      accountCode: l.accountCode, debitSen: 0, creditSen: l.amountSen,
      partyType: null, partyCode: null, partyName: null,
      notes: l.description ?? `Supplier credit note ${note.note_number}`,
      projectId,
    })),
  ];
}

/** AP invoice posted (the non-stock supplier bill — AutoCount's A/P Invoice;
    owner 2026-09-06: other creditor 的 invoice 放过去,不影响 operation 那边的
    purchase invoice): Dr each line's OWN account (rent, service, whatever the
    line says) / Cr the supplier's AP control — 400 or 405 by the supplier's
    code, the same split the PI and the PV use. Amounts arrive in MYR sen. */
export function apInvoiceLines(
  roles: RoleCodes,
  inv: { invoice_number: string },
  supplier: { code: string | null; name: string | null; control_account?: string | null },
  debits: Array<{ accountCode: string; myrSen: number; description: string | null; department?: Department | null; projectId?: number | null; unitId?: string | null; subDepartmentId?: string | null }>,
  own: OwnUse = NO_OWN_USE,
): RuleLine[] {
  const costs = debits.map((d) => ({
    accountCode: d.accountCode,
    debitSen: d.myrSen,
    creditSen: 0,
    partyType: null,
    partyCode: null,
    partyName: null,
    notes: d.description ?? `AP invoice ${inv.invoice_number}`,
    projectId: d.projectId ?? null,
    // A Rental line's unit, as on a voucher (pvLines): the bill's line names it (from its payment request), and
    // the ledger keeps it (chew, 4 Dec 2026: the General Ledger shows each line's unit).
    ...bookedTags(d, own),
  }));
  return [
    ...costs,
    // Conts: the supplier's AP is credited per department (one line when the bill has one), so each balances.
    ...splitByDepartment(costs.map((l) => ({ department: l.department, sen: l.debitSen }))).map((part) => ({
      accountCode: apControlOf(roles, supplier),
      debitSen: 0,
      creditSen: part.sen,
      partyType: 'SUPPLIER',
      partyCode: supplier.code,
      partyName: supplier.name,
      notes: `AP invoice ${inv.invoice_number}`,
      department: part.department,
    })),
  ];
}

export function piLines(
  roles: RoleCodes,
  pi: { invoice_number: string },
  supplier: { code: string | null; name: string | null; control_account?: string | null },
  /** `projectId`: the project this part of the cost was bought for (the invoice's PO, or GRN). */
  groupDebits: Array<{ groupCode: string; accountCode: string; myrSen: number; projectId?: number | null }>,
): RuleLine[] {
  const totalSen = groupDebits.reduce((s, g) => s + g.myrSen, 0);
  return [
    ...groupDebits.map((g) => ({
      accountCode: g.accountCode,
      debitSen: g.myrSen,
      creditSen: 0,
      partyType: null,
      partyCode: null,
      partyName: null,
      notes: `Purchases — ${g.groupCode} on ${pi.invoice_number}`,
      projectId: g.projectId ?? null,
    })),
    {
      accountCode: apControlOf(roles, supplier),
      debitSen: 0,
      creditSen: totalSen,
      partyType: 'SUPPLIER',
      partyCode: supplier.code ?? null,
      partyName: supplier.name ?? null,
      notes: `AP for ${pi.invoice_number}`,
    },
  ];
}

/**
 * Payment voucher posted: Dr each voucher line's expense account, Cr the
 * header's bank/cash/AP account for the sum of the (already-rounded) Dr legs —
 * so the entry balances exactly regardless of per-line FX rounding.
 */
export function pvLines(
  /** `owner_month`: it pays owners, a unit a line (Conts, conts/owner-payments.ts). */
  pv: { pv_number: string; payee_name: string; credit_account_code: string; owner_month?: string | null },
  debitLegs: Array<{ description: string | null; debit_account_code: string; myrSen: number; department?: Department | null; project_id?: number | null; unit_id?: string | null; sub_department_id?: string | null }>,
  supplier: { code: string | null; name: string | null; control_account?: string | null },
  /** The supplier's own AP control (a supplier payment): the Dr leg on it IS
      the supplier's sub-ledger, so it carries the party the way the invoice
      side's Cr leg does — owner 2026-09-06, AutoCount in hand: the payment
      must read Dr 405-H001 / Cr bank. null (an expense voucher) stamps none. */
  apControlCode: string | null = null,
  own: OwnUse = NO_OWN_USE,
): RuleLine[] {
  const debits = debitLegs.map((l) => {
    const onControl = apControlCode != null && l.debit_account_code === apControlCode && !!supplier.code;
    return {
      accountCode: l.debit_account_code,
      debitSen: l.myrSen,
      creditSen: 0,
      partyType: onControl ? 'SUPPLIER' : null,
      partyCode: onControl ? supplier.code : null,
      partyName: onControl ? (supplier.name ?? pv.payee_name) : null,
      notes: `${l.description ?? 'Payment'} — ${pv.pv_number}`,
      // A direct expense keeps its line's project; settling a bill carries none (the bill booked the cost).
      projectId: onControl ? null : (l.project_id ?? null),
      // Its unit the same way. Paying owners settles each unit's own debt, so there the control keeps it, as the bill's
      // side has it. And its sub-department (SOP 1.1): the cost's; a leg settling bills carries none (the bill's lines do).
      ...bookedTags({
        department: l.department, unitId: onControl && !pv.owner_month ? null : l.unit_id, subDepartmentId: onControl ? null : l.sub_department_id,
      }, own),
    };
  });
  const lines: RuleLine[] = [...debits];
  // Conts: the bank is credited per department (one line when the voucher has one department, as before).
  for (const part of splitByDepartment(debits.map((l) => ({ department: l.department, sen: l.debitSen })))) {
    lines.push({
      accountCode: pv.credit_account_code,
      debitSen: 0,
      creditSen: part.sen,
      partyType: supplier.code ? 'SUPPLIER' : null,
      partyCode: supplier.code ?? null,
      partyName: supplier.name ?? pv.payee_name,
      notes: `Payment to ${pv.payee_name} — ${pv.pv_number}`,
      department: part.department,
    });
  }
  return lines;
}

/**
 * Customer refund posted (a CUSTOMER_REFUND payment voucher, owner 2026-09-07):
 * the mirror of customerPaymentLines — Dr AR for that customer (undoing the
 * Cr AR their payment booked), Cr the money account the refund leaves from.
 * The party rides BOTH legs the way a supplier payment's does: the AR leg is
 * the sub-ledger, the money leg names who was paid.
 */
export function customerRefundLines(
  pv: { pv_number: string; payee_name: string; credit_account_code: string; refund_source_doc_no: string | null },
  arControlCode: string,
  customer: { code: string | null; name: string | null },
  amountSen: number,
): RuleLine[] {
  const party = { partyType: 'CUSTOMER', partyCode: customer.code ?? null, partyName: customer.name ?? pv.payee_name };
  const doc = pv.refund_source_doc_no ?? 'the customer';
  return [
    { accountCode: arControlCode, debitSen: amountSen, creditSen: 0, ...party, notes: `Refund on ${doc} — ${pv.pv_number}` },
    { accountCode: pv.credit_account_code, debitSen: 0, creditSen: amountSen, ...party, notes: `Refund to ${pv.payee_name} — ${pv.pv_number}` },
  ];
}

/**
 * Customer payment collected (SO or SI panel): Dr the account the money landed
 * in, Cr AR. The debit account follows the sales panel's own 3-method model —
 * see the rules table above.
 */
/** Deposit invoice issued (docs/bugs/0828): Dr AR with the customer as party
    / Cr DEPOSIT PAY BY CUSTOMER. The payment it answers has already booked
    Dr money / Cr AR (customerPaymentLines below), so the customer's
    sub-ledger nets to nothing and the deposit stands as a sale — the
    e-invoice reading the owner asked for. At the final invoice a credit
    note per deposit invoice books the mirror. */
export function depositInvoiceLines(
  roles: RoleCodes,
  p: { diNumber: string; docNo: string; customerCode?: string | null; customerName?: string | null },
  amountSen: number,
): RuleLine[] {
  return [
    {
      accountCode: roles.AR,
      debitSen: amountSen,
      creditSen: 0,
      partyType: 'CUSTOMER',
      partyCode: p.customerCode ?? null,
      partyName: p.customerName ?? null,
      notes: `Deposit invoice ${p.diNumber} — ${p.docNo}`,
    },
    {
      accountCode: roles.DEPOSIT_INCOME,
      debitSen: 0,
      creditSen: amountSen,
      partyType: null,
      partyCode: null,
      partyName: null,
      notes: `Deposit received on ${p.docNo}`,
    },
  ];
}

export function customerPaymentLines(
  roles: RoleCodes,
  p: {
    method: string;
    docNo: string;
    transitAccountCode?: string | null; // resolved acquirer transit, when mapped
    /* The bank finance confirmed a cash or transfer payment onto (its receipt's
       channel account); cash and transfer both land there when given. */
    moneyAccountCode?: string | null;
    customerCode?: string | null;
    customerName?: string | null;
    /* Conts: the departments the invoice's own customer lines sit in, adding up
       to the payment (settlementDepartments); none given is Supply chain. */
    departments?: ReadonlyArray<{ department: Department; sen: number }>;
  },
  amountSen: number,
): RuleLine[] {
  const banked = p.method === 'cash' || p.method === 'transfer';
  const debitAccount =
    banked && p.moneyAccountCode ? p.moneyAccountCode
    : p.method === 'cash' ? roles.CASH
    : p.method === 'transfer' ? roles.BANK_DEFAULT
    : (p.transitAccountCode || roles.TRANSIT_EDC);
  const parts = p.departments?.length ? p.departments : [{ department: DEFAULT_DEPARTMENT, sen: amountSen }];
  return [
    ...parts.map((part) => ({
      accountCode: debitAccount,
      debitSen: part.sen,
      creditSen: 0,
      partyType: null,
      partyCode: null,
      partyName: null,
      notes: `Payment received (${p.method}) — ${p.docNo}`,
      department: part.department,
    })),
    ...parts.map((part) => ({
      accountCode: roles.AR,
      debitSen: 0,
      creditSen: part.sen,
      partyType: 'CUSTOMER',
      partyCode: p.customerCode ?? null,
      partyName: p.customerName ?? null,
      notes: `Settles ${p.docNo}`,
      department: part.department,
    })),
  ];
}

/**
 * Money moved from a cancelled order to a new one (owner 2026-09-15; docs/bugs/
 * 0927) — no money moves in the bank, so no money account moves in the books:
 *
 *     Dr AR (the cancelled order's customer)   the amount   releases the credit
 *         Cr AR (the new order's customer)     the amount   the new order is paid
 *
 * The same customer on both sides nets to nothing on the control and still
 * writes the trail — which order the money left and which it reached.
 */
export function orderMoneyTransferLines(
  roles: RoleCodes,
  p: {
    fromDocNo: string;
    toDocNo: string;
    /* control: the customer's own control (Conts); absent → the AR rule. */
    from: { code: string | null; name: string | null; control?: string | null };
    to: { code: string | null; name: string | null; control?: string | null };
  },
  amountSen: number,
): RuleLine[] {
  return [
    {
      accountCode: p.from.control || roles.AR,
      debitSen: amountSen,
      creditSen: 0,
      partyType: 'CUSTOMER',
      partyCode: p.from.code ?? null,
      partyName: p.from.name ?? null,
      notes: `Money on ${p.fromDocNo} moved to ${p.toDocNo}`,
    },
    {
      accountCode: p.to.control || roles.AR,
      debitSen: 0,
      creditSen: amountSen,
      partyType: 'CUSTOMER',
      partyCode: p.to.code ?? null,
      partyName: p.to.name ?? null,
      notes: `Settles ${p.toDocNo} with money from ${p.fromDocNo}`,
    },
  ];
}

/**
 * Acquirer settlement confirmed (brief §3.5 layer 3) — THE entry 系统3 never
 * wrote, which is why card fees never reached its P&L:
 *
 *     Dr Merchant charges          fee   (what the acquirer kept — an EXPENSE)
 *         Cr Settlement-in-transit fee
 *
 * ONLY the fee. Reconciling the card machine proves what was sold and what it
 * cost; it does NOT prove the money arrived, and every acquirer pays days later
 * (owner, 2026-08-17: "全部卡机都是隔几天收到的"). What remains in in-transit
 * after this is the NET the acquirer still owes — the true answer — and
 * settlementReceiptLines clears it when the bank actually pays.
 *
 * A NEGATIVE fee (a rebate on a refund line) mirrors both sides.
 *
 * Fee SST: booked whole here. Splitting it into expense + input tax is phase
 * 5's job (the brief's tax work) and is deliberately NOT faked with a
 * hardcoded rate.
 */
/**
 * A charge the STATEMENT makes that belongs to no transaction on it.
 *
 * AEON's subvention fee is the case that forced this: its transaction line nets
 * 5,928.00 and the statement pays 5,673.84, keeping 254.16 that no line
 * explains. It is a merchant charge like any other (owner, 2026-08-17 — the
 * report comes off Pine Labs), so it goes to the same account the per-line fees
 * do, and it comes out of the SAME place they do: what the acquirer still owes.
 *
 *     Dr Merchant charges  254.16
 *         Cr Settlement-in-transit  254.16
 *
 * A NEGATIVE adjustment (the statement paid more than its lines come to — a
 * rebate) books the other way round, for the same reason.
 */
export function statementChargeLines(
  accounts: { transitAccountCode: string; feeAccountCode: string },
  s: { acquirerCode: string; statementDate: string; adjustmentSen: number },
): RuleLine[] {
  const amount = Math.abs(s.adjustmentSen);
  const isCharge = s.adjustmentSen > 0;
  const tag = `${s.acquirerCode} statement ${s.statementDate}`;
  return [
    {
      accountCode: accounts.feeAccountCode,
      debitSen: isCharge ? amount : 0,
      creditSen: isCharge ? 0 : amount,
      notes: `${isCharge ? 'Charge on the statement' : 'Rebate on the statement'}, not on any transaction — ${tag}`,
    },
    {
      accountCode: accounts.transitAccountCode,
      debitSen: isCharge ? 0 : amount,
      creditSen: isCharge ? amount : 0,
      notes: `${isCharge ? 'Never coming' : 'Extra due'} — ${tag}`,
    },
  ];
}

/**
 * THE MONEY ARRIVES. One entry per payout, dated by the bank.
 *
 * The second half of the two-step the owner asked for: reconciling the card
 * machine says WHAT was sold and what it cost; this says the money is actually
 * in the account. Until it posts, the batch's net sits in settlement-in-transit
 * — which is not a gap in the books, it is the true answer to "how much do the
 * acquirers still owe me".
 *
 *     Dr Bank                      5,673.84
 *         Cr Settlement-in-transit 5,673.84
 */
export function settlementReceiptLines(
  accounts: { bankAccountCode: string; transitAccountCode: string },
  s: { acquirerCode: string; receivedOn: string; amountSen: number },
): RuleLine[] {
  const amount = Math.abs(s.amountSen);
  const refund = s.amountSen < 0;
  const tag = `${s.acquirerCode} payout received ${s.receivedOn}`;
  return [
    {
      accountCode: accounts.bankAccountCode,
      debitSen: refund ? 0 : amount,
      creditSen: refund ? amount : 0,
      notes: `Into the bank — ${tag}`,
    },
    {
      accountCode: accounts.transitAccountCode,
      debitSen: refund ? amount : 0,
      creditSen: refund ? 0 : amount,
      notes: `Clears in-transit — ${tag}`,
    },
  ];
}

export function settlementLines(
  accounts: { feeAccountCode: string; transitAccountCode: string },
  s: { acquirerCode: string; txnDate: string; ref: string | null; feeSen: number },
): RuleLine[] {
  const fee = Math.abs(s.feeSen);
  const refund = s.feeSen < 0;
  const tag = `${s.acquirerCode} settlement ${s.txnDate}${s.ref ? ` ref ${s.ref}` : ''}`;
  return [
    {
      accountCode: accounts.feeAccountCode,
      debitSen: refund ? 0 : fee,
      creditSen: refund ? fee : 0,
      notes: `Acquirer fee — ${tag}`,
    },
    {
      accountCode: accounts.transitAccountCode,
      debitSen: refund ? fee : 0,
      creditSen: refund ? 0 : fee,
      notes: `Fee is no longer receivable — ${tag}`,
    },
  ];
}

/**
 * Card money keyed in WITHOUT a bank was booked to the GENERIC clearing
 * account (326-0000, 未标银行) because nobody could say whose it was. The
 * merchant's own statement has now named it, so the money moves onto that
 * merchant's clearing account on the day the statement did — and the payout
 * clears it from the same account the fee left (owner 2026-09-07/08: 我想要
 * 拆账户 … match 了就不见). The generic account reads zero once every untagged
 * payment has been matched.
 *
 *     Dr Clearing — PBB            3,365.00
 *         Cr Clearing (generic)    3,365.00
 */
export function clearingMoveLines(
  accounts: { fromCode: string; toCode: string },
  s: { acquirerCode: string; txnDate: string; ref: string | null; amountSen: number },
): RuleLine[] {
  return clearingMoveLinesFrom(accounts.toCode, [{ code: accounts.fromCode, amountSen: s.amountSen }], s);
}

/**
 * The same move from SEVERAL clearing accounts at once (docs/bugs/0940): a
 * payment keyed under the wrong bank sits on THAT bank's clearing account, not
 * the generic one, and one statement line may cover payments keyed three
 * different ways. One entry, one debit on the merchant's own account, one
 * credit per account the money is leaving.
 *
 *     Dr Clearing — HLB            6,605.00
 *         Cr Clearing — PBB        3,240.00   (keyed as PBB)
 *         Cr Clearing (generic)    3,365.00   (keyed without a bank)
 */
export function clearingMoveLinesFrom(
  toCode: string,
  from: Array<{ code: string; amountSen: number }>,
  s: { acquirerCode: string; txnDate: string; ref: string | null },
): RuleLine[] {
  const tag = `${s.acquirerCode} settlement ${s.txnDate}${s.ref ? ` ref ${s.ref}` : ''}`;
  const sources = from.filter((f) => Math.abs(f.amountSen) > 0);
  const total = sources.reduce((sum, f) => sum + Math.abs(f.amountSen), 0);
  return [
    {
      accountCode: toCode,
      debitSen: total,
      creditSen: 0,
      notes: `Named by the merchant's statement — ${tag}`,
    },
    ...sources.map((f) => ({
      accountCode: f.code,
      debitSen: 0,
      creditSen: Math.abs(f.amountSen),
      notes: `Out of clearing ${f.code} — ${tag}`,
    })),
  ];
}
