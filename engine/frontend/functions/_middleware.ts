// Pages middleware — attaches an enforced Content-Security-Policy (CSP_ENFORCED below) and a REPORT-ONLY one to HTML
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
  /** DEMO_COPY is set on the store review copy's screens site only. */
  env?: { DEMO_COPY?: string };
}

// The no-login pages (src/routing/appSurface.ts). The review copy opens none of them: it says what it is instead.
const DEMO_NO_LOGIN = /^\/(d|c|b|cpo|portal|track|survey|reset|invite)(\/|$)/;
export const DEMO_MARK = '<meta name="conts-demo-copy" content="1">';
export const DEMO_NOTICE = "This is a demo copy with invented data. Links for customers, drivers and suppliers do not open here.";

const demoPage = () =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Demo copy</title></head><body style="font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem"><h1>Demo copy</h1><p>${DEMO_NOTICE}</p></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "Content-Security-Policy": CSP_ENFORCED } },
  );

// Starting policy: tight where it matters (script-src 'self' — no eval, one hashed inline script),
// realistic where the app needs it (style-src 'unsafe-inline' for React/CSS-in-JS
// runtime styles; img data:/blob: for previews/canvas). connect-src lists the
// same-origin API plus the legacy workers.dev host still referenced in the bundle.
// Tighten these as the report-only run reveals what is actually loaded.
// The hash of the one inline script in index.html (the dark-skin hand-over), so the report-only script-src does not
// report it; functions/cspPolicy.test.ts pins it to that file.
export const INDEX_INLINE_SCRIPT_SHA256 = "sha256-Pw0eGkPZ00LTn2clGDSf32+4ULhz264kCWf0xdhzHOg=";
// Who may show this app inside a frame: itself, and the main site, which shows it under Supply chain, on each address
// the main site answers on (theconts.com, dreamcrafter.my, its Pages project and previews).
export const FRAME_ANCESTORS =
  "frame-ancestors 'self' https://theconts.com https://*.theconts.com https://dreamcrafter.my https://*.dreamcrafter.my https://theconts-os.pages.dev https://*.theconts-os.pages.dev";

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' '${INDEX_INLINE_SCRIPT_SHA256}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://conts-scm-engine.invalid",
  FRAME_ANCESTORS,
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

// ENFORCED: the part of the policy no page of this app can trip. script-src stays report-only above, because the built
// app's iPhone photo converter (heic2any) starts a blob: worker and compiles code, which an enforced one would block.
export const CSP_ENFORCED = ["object-src 'none'", "base-uri 'self'", FRAME_ANCESTORS].join("; ");

export const onRequest = async ({ request, next, env }: PagesContext): Promise<Response> => {
  const demo = !!env?.DEMO_COPY;
  if (demo && DEMO_NO_LOGIN.test(new URL(request.url).pathname)) return demoPage();
  const response = await next();
  const contentType = response.headers.get("Content-Type") || "";
  // Only decorate HTML documents — the CSP that matters governs the page, and
  // touching asset responses would be pointless noise.
  if (!contentType.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
  headers.set("Content-Security-Policy", CSP_ENFORCED);
  let body: BodyInit | null = response.body;
  if (demo && body) {
    body = (await response.text()).replace("<head>", `<head>${DEMO_MARK}`);
    headers.delete("content-length");
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
