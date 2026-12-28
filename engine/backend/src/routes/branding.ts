import { Hono } from "hono";
import type { Env } from "../types";
import { requirePermission } from "../middleware/auth";
import {
  getBrandingForCompany,
  setBrandingForCompany,
  brandingKeyForCompany,
  resolveCompanyCode,
  type Branding,
} from "../services/branding";
import {
  CONFIG_CACHE_TTL_SECONDS,
  configCacheKeyUrl,
  configCacheMatch,
  configCachePut,
  configCacheVersion,
  toClientResponse,
} from "../services/configCache";
import { audit } from "../services/audit";
import { canonicalizeSinglePhone } from "../scm/shared/phone";

const app = new Hono<{ Bindings: Env }>();

app.get("/", async (c) => {
  const companyCode = await resolveCompanyCode(c.env, c.get("companyCode"));

  // Shared PER-COMPANY read cache. The company code is resolved FIRST and is
  // a REQUIRED segment of the synthetic key, so key and payload derive from
  // the one same value — company A's entry can never answer company B. A
  // null version (KV unbound / erroring) bypasses caching entirely; the
  // family version is bumped by setBrandingForCompany on every write.
  const version = await configCacheVersion(c.env, "branding");
  const keyUrl =
    version == null
      ? null
      : configCacheKeyUrl(
          new URL(c.req.url).origin,
          "branding",
          `co=${encodeURIComponent(companyCode)}`,
          version,
        );
  if (keyUrl) {
    const hit = await configCacheMatch(keyUrl);
    if (hit) return toClientResponse(hit);
  }

  const branding = await getBrandingForCompany(c.env, companyCode);
  const body = JSON.stringify({ branding, companyCode });
  if (keyUrl) {
    await configCachePut(keyUrl, body, CONFIG_CACHE_TTL_SECONDS.branding);
  }
  return c.body(body, 200, {
    "content-type": "application/json",
    "x-config-cache": keyUrl ? "miss" : "bypass",
  });
});

app.put("/", requirePermission("settings.manage"), async (c) => {
  const user = c.get("user");
  let body: Partial<Branding>;
  try {
    body = await c.req.json<Partial<Branding>>();
  } catch {
    return c.json({ error: "We couldn't save those changes. Please try again." }, 400);
  }

  const companyCode = await resolveCompanyCode(c.env, c.get("companyCode"));
  const current = await getBrandingForCompany(c.env, companyCode);
  const str = (v: unknown, fallback: string): string =>
    typeof v === "string" ? v.trim() : fallback;
  const next: Branding = {
    companyName: str(body.companyName, current.companyName),
    registrationNo: str(body.registrationNo, current.registrationNo),
    address: str(body.address, current.address),
    postcode: str(body.postcode, current.postcode),
    phone: canonicalizeSinglePhone(str(body.phone, current.phone)),
    email: str(body.email, current.email),
    website: str(body.website, current.website),
    logoR2Key: str(body.logoR2Key, current.logoR2Key),
    printLogoR2Key: str(body.printLogoR2Key, current.printLogoR2Key),
    csPhone: canonicalizeSinglePhone(str(body.csPhone, current.csPhone)),
    csEmail: str(body.csEmail, current.csEmail),
    customerPaymentDetails: str(body.customerPaymentDetails, current.customerPaymentDetails),
    debtorPaymentDetails: str(body.debtorPaymentDetails, current.debtorPaymentDetails),
    debtorInvoiceTerms: str(body.debtorInvoiceTerms, current.debtorInvoiceTerms),
  };
  if (next.companyName === "") {
    return c.json({ error: "companyName is required" }, 400);
  }

  await setBrandingForCompany(c.env, companyCode, next, user?.id ?? null);
  await audit(c, {
    action: "settings.branding",
    entityType: "app_setting",
    entityId: brandingKeyForCompany(companyCode),
    summary: `Company branding updated (${companyCode})`,
    meta: { companyName: next.companyName, companyCode },
  });
  return c.json({ branding: next, companyCode });
});

const LOGO_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
};
const LOGO_MAX_BYTES = 1 * 1024 * 1024;

type LogoVariant = "app" | "print";
const variantOf = (raw: string | undefined): LogoVariant =>
  (raw || "").trim().toLowerCase() === "print" ? "print" : "app";
const logoFieldOf = (v: LogoVariant): "logoR2Key" | "printLogoR2Key" =>
  v === "print" ? "printLogoR2Key" : "logoR2Key";

app.post("/logo", requirePermission("settings.manage"), async (c) => {
  const user = c.get("user");
  const variant = variantOf(c.req.query("variant"));
  const field = logoFieldOf(variant);
  const contentType = (c.req.header("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = LOGO_TYPES[contentType];
  if (!ext) {
    return c.json({ error: "Logo must be a PNG or JPG image" }, 415);
  }
  const buf = await c.req.arrayBuffer();
  if (!buf.byteLength) return c.json({ error: "Empty body" }, 400);
  if (buf.byteLength > LOGO_MAX_BYTES) {
    return c.json({ error: "Logo must be under 1 MB" }, 413);
  }

  const companyCode = await resolveCompanyCode(c.env, c.get("companyCode"));
  const slug = variant === "print" ? "print-logo" : "logo";
  const key = `branding/${companyCode.toLowerCase()}-${slug}-${Date.now()}.${ext}`;
  await c.env.POD_BUCKET.put(key, buf, { httpMetadata: { contentType } });

  const current = await getBrandingForCompany(c.env, companyCode);
  const prevKey = current[field];
  const next: Branding = { ...current, [field]: key };
  await setBrandingForCompany(c.env, companyCode, next, user?.id ?? null);
  if (prevKey && prevKey !== key && prevKey !== next.logoR2Key && prevKey !== next.printLogoR2Key) {
    try { await c.env.POD_BUCKET.delete(prevKey); } catch { /* orphan is fine */ }
  }

  await audit(c, {
    action: "settings.branding",
    entityType: "app_setting",
    entityId: brandingKeyForCompany(companyCode),
    summary: `Company ${variant === "print" ? "print " : ""}logo uploaded (${companyCode})`,
    meta: { variant, [field]: key, bytes: buf.byteLength, companyCode },
  });
  return c.json({ ok: true, branding: next, companyCode });
});

app.get("/logo", async (c) => {
  const field = logoFieldOf(variantOf(c.req.query("variant")));
  const companyCode = await resolveCompanyCode(c.env, c.get("companyCode"));
  const branding = await getBrandingForCompany(c.env, companyCode);
  if (!branding[field]) return c.json({ error: "No logo uploaded" }, 404);
  const obj = await c.env.POD_BUCKET.get(branding[field]);
  if (!obj) return c.json({ error: "Logo missing" }, 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("cache-control", "private, max-age=300");
  /* This URL's answer depends on WHO is asking, and that arrives in a header.
     Without this, a cache is entitled to hand company B the copy it stored for
     company A — which is exactly what a browser did to the PDF letterhead.
     Callers also put the R2 key in the query string, so the URL alone is
     already unique per company; this makes the response correct for any cache
     that sees it, not only for callers that remember to. */
  headers.set("vary", "X-Company-Id");
  /* Name the company these bytes belong to. The client memoises the letterhead
     logo by R2 key alone, which cannot tell it WHOSE image arrived: if the
     active company and the branding it was resolved from ever disagree, one
     company's mark gets filed under another's key and prints on that company's
     documents until the tab is reloaded. With this header the client can refuse
     a mismatch and fall back to a text-only letterhead — a missing logo is a
     bad document, another company's logo is the wrong one. */
  headers.set("x-company-code", companyCode);
  return new Response(obj.body, { headers });
});

app.delete("/logo", requirePermission("settings.manage"), async (c) => {
  const user = c.get("user");
  const variant = variantOf(c.req.query("variant"));
  const field = logoFieldOf(variant);
  const companyCode = await resolveCompanyCode(c.env, c.get("companyCode"));
  const current = await getBrandingForCompany(c.env, companyCode);
  const prevKey = current[field];
  const cleared: Branding = { ...current, [field]: "" };
  if (prevKey) {
    await setBrandingForCompany(c.env, companyCode, cleared, user?.id ?? null);
    if (prevKey !== cleared.logoR2Key && prevKey !== cleared.printLogoR2Key) {
      try { await c.env.POD_BUCKET.delete(prevKey); } catch { /* orphan is fine */ }
    }
  }
  await audit(c, {
    action: "settings.branding",
    entityType: "app_setting",
    entityId: brandingKeyForCompany(companyCode),
    summary: `Company ${variant === "print" ? "print " : ""}logo removed (${companyCode})`,
    meta: { variant, [field]: prevKey, companyCode },
  });
  return c.json({ ok: true, branding: cleared, companyCode });
});

export default app;
