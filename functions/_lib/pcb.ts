/** Tax residency for the year of assessment. NOT the same thing as
 *  nationality: a foreign worker in Malaysia for ≥182 days in the basis year
 *  IS a tax resident, and a Malaysian posted abroad may not be. `nationality`
 *  on `workers` therefore cannot answer this and must not be used to. */
export type TaxResidency = "RESIDENT" | "NON_RESIDENT";

export type PcbCategory =
  | "SINGLE"
  | "MARRIED_SPOUSE_NOT_WORKING"
  | "MARRIED_SPOUSE_WORKING";

/**
 * The per-employee tax declaration. Every field is nullable and `null` means
 * NOT DECLARED — never "the default". There is no safe default: assuming
 * SINGLE over-withholds from a married sole earner, assuming RESIDENT
 * under-withholds from a non-resident by 30% of gross.
 */
export type PcbTaxProfile = {
  residency: TaxResidency | null;
  category: PcbCategory | null;
  /**
   * Annual child relief the employee has declared, in sen. `null` = not
   * declared. `0` is a legitimate declared value (no children).
   *
   * Stored as the RELIEF, not a headcount, because the per-child amount is not
   * a function of the count: LHDN gives RM 2,000 for an ordinary child,
   * RM 8,000 for one aged 18+ in full-time tertiary education, RM 6,000 for a
   * disabled child and RM 14,000 for a disabled child in tertiary education.
   * A count times 2,000 would silently over-withhold from anyone with a child
   * at university. `childReliefSenFor` builds the figure from the four counts.
   */
  childReliefSen: number | null;
};

export type PcbMissingInput =
  | "taxResidency"
  | "taxCategory"
  | "taxChildRelief"
  | "taxSchedule";

export type PcbStatus =
  | "DISABLED"
  | "COMPUTED"
  /** The declaration is incomplete, but the month's pay is low enough that the
   *  withholding is zero under the LEAST-relief profile any resident could
   *  have — so it is zero under every profile. A proven fact, not a default. */
  | "ZERO_PROVEN"
  | "UNKNOWN";

export type PcbOutcome = {
  status: PcbStatus;
  /** Integer sen to withhold. Zero on every status except COMPUTED, where it
   *  may still legitimately be zero. Never a guess. */
  pcbSen: number;
  missing: PcbMissingInput[];
  note: string;
};

// ---------------------------------------------------------------------------
// The schedule. Resident rates as revised by Budget 2023, effective YA 2023.
//
// WARNING: EFFECTIVE-DATED BY YEAR OF ASSESSMENT ON PURPOSE. `resolvePcb` refuses
// (UNKNOWN → the payslip prints "—") for any year outside the declared range
// instead of quietly applying a stale schedule to a year Parliament has
// re-rated. Extending the range is a deliberate act: confirm the schedule for
// the new YA, then move RESIDENT_SCHEDULE_LAST_YA and update the expectations
// in tests/pcb-calculation.test.mjs.
// ---------------------------------------------------------------------------
export const RESIDENT_SCHEDULE_FIRST_YA = 2023;
export const RESIDENT_SCHEDULE_LAST_YA = 2026;

export const RESIDENT_TAX_BANDS: ReadonlyArray<{ fromSen: number; ratePct: number }> = [
  { fromSen: 0, ratePct: 0 },
  { fromSen: 500_000, ratePct: 1 },
  { fromSen: 2_000_000, ratePct: 3 },
  { fromSen: 3_500_000, ratePct: 6 },
  { fromSen: 5_000_000, ratePct: 11 },
  { fromSen: 7_000_000, ratePct: 19 },
  { fromSen: 10_000_000, ratePct: 25 },
  { fromSen: 40_000_000, ratePct: 26 },
  { fromSen: 60_000_000, ratePct: 28 },
  { fromSen: 200_000_000, ratePct: 30 },
];

export const NON_RESIDENT_FLAT_RATE_PCT = 30;

export const INDIVIDUAL_RELIEF_SEN = 900_000;
/** Spouse relief (S) — Category 2 only. RM 4,000. */
export const SPOUSE_RELIEF_SEN = 400_000;
export const EPF_RELIEF_CAP_SEN = 400_000;
export const REBATE_SEN = 40_000;
/** The rebate applies only while chargeable income is at or below RM 35,000. */
export const REBATE_CEILING_SEN = 3_500_000;

export const CHILD_RELIEF_RATES_SEN = {
  ordinary: 200_000,
  tertiary: 800_000,
  disabled: 600_000,
  disabledTertiary: 1_400_000,
} as const;

export function childReliefSenFor(counts: {
  ordinary?: number;
  tertiary?: number;
  disabled?: number;
  disabledTertiary?: number;
}): number {
  const n = (v: number | undefined) => (Number.isFinite(v) && (v as number) > 0 ? Math.floor(v as number) : 0);
  return (
    n(counts.ordinary) * CHILD_RELIEF_RATES_SEN.ordinary +
    n(counts.tertiary) * CHILD_RELIEF_RATES_SEN.tertiary +
    n(counts.disabled) * CHILD_RELIEF_RATES_SEN.disabled +
    n(counts.disabledTertiary) * CHILD_RELIEF_RATES_SEN.disabledTertiary
  );
}

export function residentTaxSen(chargeableSen: number): number {
  const p = Math.max(0, Math.floor(chargeableSen));
  let tax = 0;
  for (let i = 0; i < RESIDENT_TAX_BANDS.length; i++) {
    const lo = RESIDENT_TAX_BANDS[i].fromSen;
    if (p <= lo) break;
    const hi =
      i + 1 < RESIDENT_TAX_BANDS.length
        ? RESIDENT_TAX_BANDS[i + 1].fromSen
        : Number.POSITIVE_INFINITY;
    tax += ((Math.min(p, hi) - lo) * RESIDENT_TAX_BANDS[i].ratePct) / 100;
  }
  return Math.round(tax);
}

export function residentRebateSen(chargeableSen: number, category: PcbCategory): number {
  if (chargeableSen > REBATE_CEILING_SEN) return 0;
  return category === "MARRIED_SPOUSE_NOT_WORKING" ? REBATE_SEN * 2 : REBATE_SEN;
}

export function roundUpTo5Sen(sen: number): number {
  return Math.ceil(sen / 5) * 5;
}

export function projectedChargeableIncomeSen(a: {
  monthIndex: number;
  currentRemunerationSen: number;
  currentEpfSen: number;
  ytdRemunerationSen: number;
  ytdEpfSen: number;
  category: PcbCategory;
  childReliefSen: number;
}): number {
  const n = Math.max(0, 12 - a.monthIndex);
  const remuneration =
    a.ytdRemunerationSen + a.currentRemunerationSen * (1 + n);
  const epfUncapped = a.ytdEpfSen + a.currentEpfSen * (1 + n);
  const epfRelief = Math.min(epfUncapped, EPF_RELIEF_CAP_SEN);
  const spouse = a.category === "MARRIED_SPOUSE_NOT_WORKING" ? SPOUSE_RELIEF_SEN : 0;
  const chargeable =
    remuneration - epfRelief - INDIVIDUAL_RELIEF_SEN - spouse - Math.max(0, a.childReliefSen);
  // Floored to a whole ringgit (100 sen), never negative.
  return Math.max(0, Math.floor(chargeable / 100) * 100);
}

export type ResidentPcbInput = {
  monthIndex: number;
  currentRemunerationSen: number;
  currentEpfSen: number;
  ytdRemunerationSen: number;
  ytdEpfSen: number;
  ytdPcbSen: number;
  ytdZakatSen?: number;
  category: PcbCategory;
  childReliefSen: number;
};

/** The month's PCB for a RESIDENT, in integer sen. Never negative: a projected
 *  over-deduction is refunded on assessment, not clawed back through payroll. */
export function residentPcbSen(a: ResidentPcbInput): number {
  const n = Math.max(0, 12 - a.monthIndex);
  const p = projectedChargeableIncomeSen(a);
  const annualTax = residentTaxSen(p) - residentRebateSen(p, a.category);
  const remaining = annualTax - (a.ytdZakatSen ?? 0) - a.ytdPcbSen;
  if (remaining <= 0) return 0;
  return roundUpTo5Sen(remaining / (n + 1));
}

export function nonResidentPcbSen(currentRemunerationSen: number): number {
  const gross = Math.max(0, currentRemunerationSen);
  return roundUpTo5Sen((gross * NON_RESIDENT_FLAT_RATE_PCT) / 100);
}

export type PcbInput = {
  pcbEnabled: boolean | null | undefined;
  year: number;
  monthIndex: number;
  profile: PcbTaxProfile;
  currentRemunerationSen: number;
  currentEpfSen: number;
  ytdRemunerationSen: number;
  ytdEpfSen: number;
  ytdPcbSen: number;
  ytdZakatSen?: number;
};

const MISSING_NOTE: Record<PcbMissingInput, string> = {
  taxResidency:
    "tax residency (resident / non-resident) has not been recorded for this employee",
  taxCategory:
    "marital category (single / married with non-working spouse / married with working spouse) has not been recorded",
  taxChildRelief: "child relief has not been declared",
  taxSchedule: "no tax schedule is loaded for this year of assessment",
};

function unknown(missing: PcbMissingInput[]): PcbOutcome {
  return {
    status: "UNKNOWN",
    pcbSen: 0,
    missing,
    note:
      "PCB not computed — " +
      missing.map((m) => MISSING_NOTE[m]).join("; ") +
      ". Net pay below does NOT include any tax withholding.",
  };
}

export function scheduleCoversYear(year: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= RESIDENT_SCHEDULE_FIRST_YA &&
    year <= RESIDENT_SCHEDULE_LAST_YA
  );
}

export function resolvePcb(input: PcbInput): PcbOutcome {
  if (input.pcbEnabled === false) {
    return {
      status: "DISABLED",
      pcbSen: 0,
      missing: [],
      note: "Not registered for PCB — no tax is withheld for this employee.",
    };
  }
  if (!scheduleCoversYear(input.year)) {
    return unknown(["taxSchedule"]);
  }

  const residency = input.profile.residency;
  if (residency !== "RESIDENT" && residency !== "NON_RESIDENT") {
    return unknown(["taxResidency"]);
  }

  if (residency === "NON_RESIDENT") {
    return {
      status: "COMPUTED",
      pcbSen: nonResidentPcbSen(input.currentRemunerationSen),
      missing: [],
      note: `Non-resident — flat ${NON_RESIDENT_FLAT_RATE_PCT}% of gross, no reliefs.`,
    };
  }

  const category = input.profile.category;
  const childRelief = input.profile.childReliefSen;
  const categoryKnown =
    category === "SINGLE" ||
    category === "MARRIED_SPOUSE_NOT_WORKING" ||
    category === "MARRIED_SPOUSE_WORKING";
  const childReliefKnown =
    typeof childRelief === "number" && Number.isFinite(childRelief) && childRelief >= 0;

  const base = {
    monthIndex: input.monthIndex,
    currentRemunerationSen: input.currentRemunerationSen,
    currentEpfSen: input.currentEpfSen,
    ytdRemunerationSen: input.ytdRemunerationSen,
    ytdEpfSen: input.ytdEpfSen,
    ytdPcbSen: input.ytdPcbSen,
    ytdZakatSen: input.ytdZakatSen ?? 0,
  };

  if (categoryKnown && childReliefKnown) {
    return {
      status: "COMPUTED",
      pcbSen: residentPcbSen({
        ...base,
        category: category as PcbCategory,
        childReliefSen: childRelief as number,
      }),
      missing: [],
      note: "Resident — LHDN computerised calculation on this month's normal remuneration.",
    };
  }

  const ceilingSen = residentPcbSen({
    ...base,
    category: "SINGLE",
    childReliefSen: 0,
  });
  if (ceilingSen === 0) {
    return {
      status: "ZERO_PROVEN",
      pcbSen: 0,
      missing: [],
      note:
        "No PCB is due at this pay level under any tax profile, so the missing " +
        "declaration cannot change the answer.",
    };
  }

  const missing: PcbMissingInput[] = [];
  if (!categoryKnown) missing.push("taxCategory");
  if (!childReliefKnown) missing.push("taxChildRelief");
  return unknown(missing);
}

export type StoredPcbStatus = PcbStatus | "NOT_RECORDED";

export function normalizeStoredPcbStatus(raw: unknown): StoredPcbStatus {
  const s = String(raw ?? "").toUpperCase();
  return s === "DISABLED" ||
    s === "COMPUTED" ||
    s === "ZERO_PROVEN" ||
    s === "UNKNOWN"
    ? (s as PcbStatus)
    : "NOT_RECORDED";
}

/**
 * May the sen figure beside this status be PRINTED as an amount?
 *
 * Only when something was actually worked out. A zero under DISABLED, UNKNOWN
 * or NOT_RECORDED is a placeholder, and rendering it as "RM 0.00" states that
 * no tax was due — which is exactly the claim this bug was making on every
 * payslip. Those must render "—".
 */
export function pcbHasFigure(status: StoredPcbStatus): boolean {
  return status === "COMPUTED" || status === "ZERO_PROVEN";
}

export const PCB_STATUS_NOTE: Record<StoredPcbStatus, string> = {
  COMPUTED: "PCB withheld under LHDN's monthly deduction schedule.",
  ZERO_PROVEN:
    "No PCB is due at this pay level under any tax profile.",
  DISABLED: "Not registered for PCB — no tax is withheld for this employee.",
  UNKNOWN:
    "PCB could not be computed: this employee's tax residency, marital category or child relief has not been recorded. Net pay does NOT include any tax withholding.",
  NOT_RECORDED:
    "This payslip was generated before PCB was calculated by the system, so no withholding was worked out. Net pay does NOT include any tax withholding.",
};

/**
 * Deliberately NOT implemented, so nobody mistakes silence for coverage:
 *
 *  • ADDITIONAL remuneration (bonus, commission, arrears, director's fee).
 *    LHDN prescribes a separate procedure (compute the year's MTD with and
 *    without the additional payment and withhold the difference). POST
 *    /api/payslips has no bonus field, so no path reaches it today. Anything
 *    that adds one must implement this first, or the bonus month withholds
 *    against the wrong schedule.
 *  • TP1 reliefs beyond child relief (medical, lifestyle, education fees,
 *    SSPN, life insurance premium LP). LHDN's own default when the employee
 *    files no TP1 is zero, which is what this module applies — so an employee
 *    who has filed a TP1 with their employer is currently over-withheld and
 *    recovers it on assessment. Wiring TP1 means storing the declared amounts,
 *    not inferring them.
 *  • Zakat paid through the employer (Z). Passed in as 0; there is no zakat
 *    field on payroll.
 *  • CP38 instalment directives from LHDN — a separate deduction line, not
 *    part of MTD.
 */
export const PCB_NOT_IMPLEMENTED = [
  "additional-remuneration",
  "tp1-reliefs",
  "zakat",
  "cp38",
] as const;
