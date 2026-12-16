// Pages middleware — attaches an enforced Content-Security-Policy (see CSP_ENFORCED below) and a REPORT-ONLY one to HTML
// document responses across the whole SPA (every route, including deep links),
// without touching the merge-fragile public/_headers file.
//
// Why report-only (audit H6): browsers only REPORT violations to the console,
// they NEVER block, so this cannot break the app. It is the defense-in-depth
// layer under the stored-XSS fixes — even if an XSS ever lands, a tight
// script-src is what stops the session token in localStorage being exfiltrated.
//
// How to graduate it (owner / dev, over ~a week):
//   1. Deploy this and confirm the header appears:
//        curl -sI https://erp.houzscentury.com/ | grep -i content-security-policy
//      (It only decorates text/html responses; assets are untouched.)
//   2. Use the site normally and watch the browser console for
//      "Content-Security-Policy-Report-Only" violation lines.
//   3. Widen the directives below for anything legitimate that reports (a real
//      third-party the app loads), then rename the header from
//      `Content-Security-Policy-Report-Only` to `Content-Security-Policy` to
//      ENFORCE. Only then does it start blocking.
//
// Self-contained types, matching the sibling [[path]].ts — no need to pull
// @cloudflare/workers-types into the frontend devDependencies for one file.

interface PagesContext {
  request: Request;
  next: () => Promise<Response>;
}

// Starting policy: tight where it matters (script-src 'self' — no eval, one hashed inline script),
// realistic where the app needs it (style-src 'unsafe-inline' for React/CSS-in-JS
// runtime styles; img data:/blob: for previews/canvas). connect-src lists the
// same-origin API plus the legacy workers.dev host still referenced in the bundle.
// Tighten these as the report-only run reveals what is actually loaded.
// The hash of the one inline script in index.html (the dark-skin hand-over), so the report-only script-src does not
// report it; functions/cspPolicy.test.ts pins it to that file.
export const INDEX_INLINE_SCRIPT_SHA256 = "sha256-Pw0eGkPZ00LTn2clGDSf32+4ULhz264kCWf0xdhzHOg=";
export const FRAME_ANCESTORS =
  "frame-ancestors 'self' https://erp.theconts.com https://*.theconts-os.pages.dev https://theconts-os.pages.dev";

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' '${INDEX_INLINE_SCRIPT_SHA256}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://conts-scm-engine.invalid",
  // Conts: Property OS shows this app in a frame under its Supply chain menu.
  FRAME_ANCESTORS,
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

// ENFORCED (DC-05, 15 Dec 2026): the part of the policy no page of this app can trip.
//   - frame-ancestors: only Property OS (which shows this app under Supply chain) and this app itself may frame it, so
//     another site can no longer frame a signed-in screen and trick clicks on it.
//   - object-src 'none', base-uri 'self'.
// script-src stays REPORT-ONLY (above): the built app's HEIC photo converter (heic2any) starts a blob: worker and
// compiles code with `new Function`, which an enforced script-src 'self' would block, so iPhone photo uploads would
// break. Enforcing it needs that converter replaced or moved first.
export const CSP_ENFORCED = ["object-src 'none'", "base-uri 'self'", FRAME_ANCESTORS].join("; ");

export const onRequest = async ({ next }: PagesContext): Promise<Response> => {
  const response = await next();
  const contentType = response.headers.get("Content-Type") || "";
  // Only decorate HTML documents — the CSP that matters governs the page, and
  // touching asset responses would be pointless noise.
  if (!contentType.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
  headers.set("Content-Security-Policy", CSP_ENFORCED);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
