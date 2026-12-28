import type { Env } from "../types";
import { bumpConfigVersion } from "./configCache";

// ── Branding (company identity) ───────────────────────────────
//
// ONE source of truth for the company name / SSM registration no /
// address / phone / email / website / optional logo that used to be
// hardcoded across ~30 files (backend OCR prompts + email + the
// frontend PDF letterheads / shell chrome). The owner edits it in
// Settings; every consumer reads it from here.
//
// Storage: the existing app_settings key/value JSON store (the same
// table the email channel toggles live in) under the single key
// 'branding'. Seeded with the CURRENT hardcoded values by migration
// 0038 so nothing changes visually on rollout — only centralised.
//
// Multi-company (2026-07): each company gets its OWN branding row.
//   · HOUZS keeps the legacy 'branding' key as its canonical row, so every
//     untouched getBranding() caller (and the owner's existing edits) keep
//     working unchanged.
//   · Every other company reads/writes 'branding:<companyCode>' (e.g.
//     'branding:2990', seeded by migration 0094 with the company display
//     name and blank placeholders the owner fills in Settings → Branding).
// Resolution: company row → per-company code default. A non-HOUZS company
// NEVER falls back to the HOUZS row — a missing 2990 row must render 2990's
// name with blank reg/address, not Houzs Century's identity.

export interface Branding {
  companyName: string;
  registrationNo: string;
  address: string;
  postcode: string;
  phone: string;
  email: string;
  website: string;
  logoR2Key: string;
  printLogoR2Key: string;
  // Customer-service contact printed on documents (owner 2026-08-07). Kept
  // SEPARATE from `phone` / `email`, which are the company's headline contacts:
  // the desk a customer should call about a delivery is not the same desk, and
  // Houzs already carried a hardcoded CS number in the ASSR print for exactly
  // this reason. "" = the document simply omits the line.
  //
  // Per company, like everything else in this row — a 2990 delivery order must
  // never print a houzscentury.com address.
  csPhone: string;
  csEmail: string;
  customerPaymentDetails: string;
  debtorPaymentDetails: string;
  debtorInvoiceTerms: string;
}

const BRANDING_KEY = "branding";

export const HOUZS_COMPANY_CODE = "HOUZS";

export function brandingKeyForCompany(companyCode: string): string {
  const code = (companyCode || HOUZS_COMPANY_CODE).trim().toUpperCase();
  return code === HOUZS_COMPANY_CODE ? BRANDING_KEY : `branding:${code}`;
}

export const DEFAULT_BRANDING: Branding = {
  companyName: "The Conts Sdn Bhd",
  registrationNo: "202301027399 (1521322-V)",
  address:
    "E-28-02 Menara SUEZCAP 2, KL Gateway, No.2, Jalan Kerinchi, Gerbang Kerinchi Lestari, 59200 Kuala Lumpur",
  postcode: "59200",
  phone: "+60 17-465 8868",
  email: "help@theconts.com",
  website: "",
  logoR2Key: "",
  printLogoR2Key: "",
  csPhone: "",
  csEmail: "",
  customerPaymentDetails: "",
  debtorPaymentDetails: "",
  debtorInvoiceTerms: "",
};

// Default branding for the 2990 company row. companyName mirrors the
// public.companies master row seeded by migration 0083 ('2990''s Home').
// Registration no / address / phone / email are DELIBERATELY blank — they are
// owner-editable placeholders (Settings → Branding with 2990 active in the
// top-bar company switcher), and the print/PDF letterheads simply omit blank
// lines. They must NOT fall back to Houzs Century's identity.
export const DEFAULT_BRANDING_2990: Branding = {
  companyName: "2990's Home",
  registrationNo: "",
  address: "",
  postcode: "",
  phone: "",
  email: "",
  website: "",
  logoR2Key: "",
  printLogoR2Key: "",
  csPhone: "",
  csEmail: "",
  customerPaymentDetails: "",
  debtorPaymentDetails: "",
  debtorInvoiceTerms: "",
};

/** Compile-time defaults per company code. Unknown codes get a name-only
 *  Branding carrying the code itself so a future third company never renders
 *  another company's identity before its row is seeded. */
export function defaultBrandingForCompany(companyCode: string): Branding {
  const code = (companyCode || HOUZS_COMPANY_CODE).trim().toUpperCase();
  if (code === HOUZS_COMPANY_CODE) return { ...DEFAULT_BRANDING };
  if (code === "2990") return { ...DEFAULT_BRANDING_2990 };
  return { ...DEFAULT_BRANDING_2990, companyName: code };
}

export function shortCompanyName(name: string): string {
  const short = (name || "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*,?\s*(sdn\.?\s*bhd\.?|berhad|bhd\.?)\s*$/i, "")
    .trim();
  return short || name;
}

export function composeBrandingAddress(b: {
  address: string;
  postcode?: string;
}): string {
  const a = (b.address || "").trim();
  const p = (b.postcode || "").trim();
  if (!p || a.includes(p)) return a;
  if (!a) return p;
  return `${a.replace(/[.,\s]+$/, "")}, ${p}`;
}

export function letterheadLogoKey(b: {
  logoR2Key: string;
  printLogoR2Key?: string;
}): string {
  return (b.printLogoR2Key || "").trim() || (b.logoR2Key || "").trim();
}

export function brandingAddressLines(address: string): string[] {
  const a = (address || "").trim();
  if (!a) return [];
  const parts = a.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 1) return [a];
  const split = Math.max(1, Math.ceil(parts.length / 2));
  const line1 = parts.slice(0, split).join(", ") + ",";
  const line2 = parts.slice(split).join(", ") + (a.endsWith(".") ? "." : "");
  return [line1, line2];
}

function normalize(raw: unknown, defaults: Branding = DEFAULT_BRANDING): Branding {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, fallback: string): string =>
    typeof v === "string" ? v : fallback;
  return {
    companyName: str(r.companyName, defaults.companyName),
    registrationNo: str(r.registrationNo, defaults.registrationNo),
    address: str(r.address, defaults.address),
    postcode: str(r.postcode, ""),
    phone: str(r.phone, defaults.phone),
    email: str(r.email, defaults.email),
    website: str(r.website, defaults.website),
    logoR2Key: str(r.logoR2Key, defaults.logoR2Key),
    printLogoR2Key: str(r.printLogoR2Key, ""),
    // Rows written before these existed have no key → "" (the line is omitted,
    // never inherited from another company's default).
    csPhone: str(r.csPhone, ""),
    csEmail: str(r.csEmail, ""),
    customerPaymentDetails: str(r.customerPaymentDetails, ""),
    debtorPaymentDetails: str(r.debtorPaymentDetails, ""),
    debtorInvoiceTerms: str(r.debtorInvoiceTerms, ""),
  };
}

export async function getBranding(env: Env): Promise<Branding> {
  return getBrandingForCompany(env, HOUZS_COMPANY_CODE);
}

let companyCodeCache: { at: number; byId: Map<number, string>; codes: Set<string> } | null = null;
const COMPANY_CODE_TTL_MS = 5 * 60 * 1000;

export async function resolveCompanyCode(
  env: Env,
  company: number | string | null | undefined,
): Promise<string> {
  if (company === null || company === undefined || company === "") {
    return HOUZS_COMPANY_CODE;
  }
  const raw = String(company).trim();
  if (raw === "") return HOUZS_COMPANY_CODE;
  const upper = raw.toUpperCase();
  try {
    if (!companyCodeCache || Date.now() - companyCodeCache.at > COMPANY_CODE_TTL_MS) {
      const res = await env.DB.prepare(`SELECT id, code FROM companies`).all<{
        id: number | string;
        code: string;
      }>();
      const byId = new Map<number, string>();
      const codes = new Set<string>();
      for (const r of res.results ?? []) {
        const code = String(r.code).toUpperCase();
        byId.set(Number(r.id), code);
        codes.add(code);
      }
      companyCodeCache = { at: Date.now(), byId, codes };
    }
    if (companyCodeCache.codes.has(upper)) return upper;
    const id = Number(raw);
    if (Number.isFinite(id) && id > 0) {
      return companyCodeCache.byId.get(id) ?? HOUZS_COMPANY_CODE;
    }
    return /^\d+$/.test(raw) ? HOUZS_COMPANY_CODE : upper;
  } catch {
    return /^\d+$/.test(raw) ? HOUZS_COMPANY_CODE : upper;
  }
}

export async function getBrandingForCompany(
  env: Env,
  company: number | string | null | undefined,
): Promise<Branding> {
  const code = await resolveCompanyCode(env, company);
  const defaults = defaultBrandingForCompany(code);
  try {
    const row = await env.DB.prepare(
      `SELECT value FROM app_settings WHERE key = ?`,
    )
      .bind(brandingKeyForCompany(code))
      .first<{ value: string }>();
    if (!row?.value) return defaults;
    return normalize(JSON.parse(row.value), defaults);
  } catch {
    return defaults;
  }
}

export async function setBrandingForCompany(
  env: Env,
  company: number | string | null | undefined,
  branding: Branding,
  updatedBy: number | null,
): Promise<void> {
  const code = await resolveCompanyCode(env, company);
  const json = JSON.stringify(branding);
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, datetime('now'), ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = datetime('now'),
       updated_by = excluded.updated_by`,
  )
    .bind(brandingKeyForCompany(code), json, updatedBy ?? null)
    .run();
  await bumpConfigVersion(env, "branding");
}

export async function setBranding(
  env: Env,
  branding: Branding,
  updatedBy: number | null,
): Promise<void> {
  return setBrandingForCompany(env, HOUZS_COMPANY_CODE, branding, updatedBy);
}
