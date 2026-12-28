import {
  consumeCorrelated,
  correlateError,
  correlatedFetch,
  requestIdFromResponse,
} from "./requestCorrelation";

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
  /** Customer-service phone printed on documents ("" = the line is omitted).
   *  SEPARATE from `phone`: the desk a customer calls about a delivery is not
   *  the company's headline number. Per company — a 2990 delivery order must
   *  never print a Houzs contact. */
  csPhone: string;
  csEmail: string;
  customerPaymentDetails: string;
  debtorPaymentDetails: string;
  debtorInvoiceTerms: string;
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

/** 2990 company defaults — mirrors the backend's DEFAULT_BRANDING_2990 and
 *  migration 0094 seed. Blank fields are owner-editable placeholders; they
 *  must STAY blank (letterheads omit blank lines), never snap to a Houzs
 *  literal. */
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

export function defaultBrandingForCompany(companyCode?: string | null): Branding {
  const code = (companyCode ?? "").trim().toUpperCase();
  if (code === "2990") return { ...DEFAULT_BRANDING_2990 };
  return { ...DEFAULT_BRANDING };
}

export const HOUZS_COMPANY_CODE = "HOUZS";

export function hostDefaultCompanyCode(): string {
  try {
    return window.location.hostname.toLowerCase().includes("2990")
      ? "2990"
      : HOUZS_COMPANY_CODE;
  } catch {
    return HOUZS_COMPANY_CODE;
  }
}

export function shortCompanyName(name: string): string {
  const short = (name || "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*,?\s*(sdn\.?\s*bhd\.?|berhad|bhd\.?)\s*$/i, "")
    .trim();
  return short || name;
}

export function normalizeBranding(
  raw: unknown,
  defaults: Branding = DEFAULT_BRANDING,
): Branding {
  const r = (raw ?? {}) as Record<string, unknown>;
  const pick = (camel: string, snake: string, fallback: string): string => {
    const v = (r[camel] ?? r[snake]) as unknown;
    const s = v == null ? "" : String(v).trim();
    return s || fallback;
  };
  return {
    companyName: pick("companyName", "company_name", defaults.companyName),
    registrationNo: pick("registrationNo", "registration_no", defaults.registrationNo),
    address: pick("address", "address", defaults.address),
    postcode: pick("postcode", "postcode", ""),
    phone: pick("phone", "phone", defaults.phone),
    email: pick("email", "email", defaults.email),
    website: ((r.website ?? r.web_site) as string | undefined)?.toString().trim() ?? "",
    logoR2Key: ((r.logoR2Key ?? r.logo_r2_key) as string | undefined)?.toString().trim() ?? "",
    printLogoR2Key:
      ((r.printLogoR2Key ?? r.print_logo_r2_key) as string | undefined)?.toString().trim() ?? "",
    csPhone: ((r.csPhone ?? r.cs_phone) as string | undefined)?.toString().trim() ?? "",
    csEmail: ((r.csEmail ?? r.cs_email) as string | undefined)?.toString().trim() ?? "",
    customerPaymentDetails: ((r.customerPaymentDetails ?? r.customer_payment_details) as string | undefined)?.toString().trim() ?? "",
    debtorPaymentDetails: ((r.debtorPaymentDetails ?? r.debtor_payment_details) as string | undefined)?.toString().trim() ?? "",
    debtorInvoiceTerms: ((r.debtorInvoiceTerms ?? r.debtor_invoice_terms) as string | undefined)?.toString().trim() ?? "",
  };
}

export function composeCompanyAddress(b: {
  address: string;
  postcode?: string;
}): string {
  const a = (b.address || "").trim();
  const p = (b.postcode || "").trim();
  if (!p || a.includes(p)) return a;
  if (!a) return p;
  return `${a.replace(/[.,\s]+$/, "")}, ${p}`;
}

let brandingCache: Branding = defaultBrandingForCompany(hostDefaultCompanyCode());

let brandingCompanyCodeCache: string = hostDefaultCompanyCode();

export function setBrandingCache(b: Branding, companyCode?: string): void {
  brandingCache = b;
  if (companyCode) brandingCompanyCodeCache = companyCode.trim().toUpperCase();
}

export function getBrandingCache(): Branding {
  return brandingCache;
}

export function getBrandingCompanyCode(): string {
  return brandingCompanyCodeCache;
}

export interface BrandingLogo {
  key: string;
  /** The company code these bytes were served for. The R2 key alone cannot say
   *  WHOSE image this is, and a letterhead that prints another company's mark is
   *  worse than one that prints none. */
  company?: string;
  dataUrl: string;
  format: "PNG" | "JPEG";
  width: number;
  height: number;
}

let logoCache: BrandingLogo | null = null;
let logoInflight: Promise<void> | null = null;
let logoFailedKey: string | null = null;

export function letterheadLogoKey(b: {
  logoR2Key: string;
  printLogoR2Key?: string;
}): string {
  return (b.printLogoR2Key || "").trim() || (b.logoR2Key || "").trim();
}

export function getBrandingLogoCache(): BrandingLogo | null {
  const key = letterheadLogoKey(brandingCache);
  if (!key) return null;
  if (!logoCache || logoCache.key !== key) return null;
  // A memo entry stamped with a DIFFERENT company is refused outright rather
  // than drawn: the letterhead falls back to text-only, which is a poorer
  // document but still this company's document.
  if (logoCache.company && logoCache.company !== brandingCompanyCodeCache) return null;
  return logoCache;
}

export function clearBrandingLogoCache(): void {
  logoCache = null;
  logoInflight = null;
  logoFailedKey = null;
}

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsDataURL(blob);
  });

export const LETTERHEAD_MAX_PX = { width: 480, height: 192 } as const;

export function letterheadScale(width: number, height: number): number {
  if (!width || !height) return 1;
  return Math.min(
    1,
    LETTERHEAD_MAX_PX.width / width,
    LETTERHEAD_MAX_PX.height / height,
  );
}

async function fitLogoForLetterhead(
  dataUrl: string,
  width: number,
  height: number,
  isPng: boolean,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const scale = letterheadScale(width, height);
  if (scale >= 1) return { dataUrl, width, height };
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode failed"));
      el.src = dataUrl;
    });
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { dataUrl, width, height };
    ctx.drawImage(img, 0, 0, w, h);
    const out = canvas.toDataURL(isPng ? "image/png" : "image/jpeg", 0.92);
    if (!out || !out.startsWith("data:image/")) return { dataUrl, width, height };
    return { dataUrl: out, width: w, height: h };
  } catch {
    return { dataUrl, width, height };
  }
}

const dataUrlDimensions = (dataUrl: string): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("image decode failed"));
    img.src = dataUrl;
  });

export async function ensureBrandingLogoLoaded(): Promise<void> {
  const key = letterheadLogoKey(brandingCache);
  const usingPrintSlot = key !== "" && key === (brandingCache.printLogoR2Key || "").trim();
  // Captured up front: whatever the request returns must belong to the company
  // whose branding produced this key, not to whichever company happens to be
  // active by the time the bytes land.
  const expectedCompany = brandingCompanyCodeCache;
  if (!key) return;
  if (logoCache && logoCache.key === key) return;
  if (logoFailedKey === key) return;
  if (logoInflight) return logoInflight;

  logoInflight = (async () => {
    try {
      const { api, tokenStore } = await import("../api/client");
      const { companyHeader } = await import("./activeCompany");
      const token = tokenStore.get();
      // X-Company-Id rides along (like every api/client call) so the backend
      // serves the ACTIVE company's logo — without it a 2990 session on the
      // Houzs hostname would cache Houzs's logo under 2990's key.
      /* The R2 KEY is in the URL, not just the company header. Two companies
         asked for the same `/api/branding/logo?variant=print` and were told
         apart only by X-Company-Id — but a browser caches by URL, and the
         response carried `max-age=300` with no Vary. So opening a 2990 document
         and then a Houzs one inside five minutes printed 2990's logo on the
         Houzs letterhead, while the app chrome (which has always passed ?k=)
         stayed correct. The key is per company AND per upload, so it is both
         the isolation and the cache-buster. */
      const params = new URLSearchParams({ k: key });
      if (usingPrintSlot) params.set("variant", "print");
      const res = await correlatedFetch(
        `${api.baseUrl}/api/branding/logo?${params.toString()}`,
        {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...companyHeader(),
          },
        },
      );
      if (!res.ok) throw correlateError(new Error(`logo fetch ${res.status}`), requestIdFromResponse(res));
      /* The server names the company it served (routes/branding.ts). A mismatch
         means the active company moved under this fetch, and caching the bytes
         would print one company's mark on another's documents for the rest of
         the session — so it fails instead, and the letterhead goes text-only.
         A null header (an older worker, or a proxy that dropped it) is NOT
         treated as a mismatch: the guard tightens the failure mode, it must not
         invent one. */
      const servedCompany = res.headers.get("x-company-code");
      if (servedCompany && servedCompany.toUpperCase() !== expectedCompany.toUpperCase()) {
        throw new Error(`logo served for ${servedCompany}, expected ${expectedCompany}`);
      }
      const { dataUrl, width, height, contentType } = await consumeCorrelated(res, async () => {
        const blob = await res.blob();
        const raw = await blobToDataUrl(blob);
        const natural = await dataUrlDimensions(raw);
        if (!natural.width || !natural.height) throw new Error("logo has no dimensions");
        const isPng = blob.type === "image/png" || raw.startsWith("data:image/png");
        const fitted = await fitLogoForLetterhead(raw, natural.width, natural.height, isPng);
        return { ...fitted, contentType: isPng ? "image/png" : blob.type };
      });
      const format: BrandingLogo["format"] =
        contentType === "image/png" || dataUrl.startsWith("data:image/png") ? "PNG" : "JPEG";
      logoCache = { key, company: expectedCompany, dataUrl, format, width, height };
      logoFailedKey = null;
    } catch {
      logoFailedKey = key;
    } finally {
      logoInflight = null;
    }
  })();
  return logoInflight;
}

const brandLogoCache = new Map<string, BrandingLogo>();
const brandLogoInflight = new Map<string, Promise<void>>();
const brandLogoFailed = new Set<string>();

export function getBrandLogoCache(key: string | null | undefined): BrandingLogo | null {
  if (!key) return null;
  return brandLogoCache.get(key) ?? null;
}

export function clearBrandLogoCache(): void {
  brandLogoCache.clear();
  brandLogoInflight.clear();
  brandLogoFailed.clear();
}

export async function ensureBrandLogoLoaded(key: string | null | undefined): Promise<void> {
  if (!key) return;
  if (brandLogoCache.has(key)) return;
  if (brandLogoFailed.has(key)) return;
  const inflight = brandLogoInflight.get(key);
  if (inflight) return inflight;

  const p = (async () => {
    try {
      const { api, tokenStore } = await import("../api/client");
      const token = tokenStore.get();
      const res = await correlatedFetch(
        `${api.baseUrl}/api/projects/brands/logo?key=${encodeURIComponent(key)}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      );
      if (!res.ok) throw correlateError(new Error(`brand logo fetch ${res.status}`), requestIdFromResponse(res));
      const { dataUrl, width, height, contentType } = await consumeCorrelated(res, async () => {
        const blob = await res.blob();
        const raw = await blobToDataUrl(blob);
        const natural = await dataUrlDimensions(raw);
        if (!natural.width || !natural.height) throw new Error("logo has no dimensions");
        const isPng = blob.type === "image/png" || raw.startsWith("data:image/png");
        const fitted = await fitLogoForLetterhead(raw, natural.width, natural.height, isPng);
        return { ...fitted, contentType: isPng ? "image/png" : blob.type };
      });
      const format: BrandingLogo["format"] =
        contentType === "image/png" || dataUrl.startsWith("data:image/png") ? "PNG" : "JPEG";
      brandLogoCache.set(key, { key, dataUrl, format, width, height });
    } catch {
      brandLogoFailed.add(key);
    } finally {
      brandLogoInflight.delete(key);
    }
  })();
  brandLogoInflight.set(key, p);
  return p;
}
