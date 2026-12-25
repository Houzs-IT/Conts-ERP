// Read hardening (14 Dec 2026): 1 no sign-in-capable link (invitation, password reset, portal, survey, signed URL)
// reaches an AI app through any read or write reply; 2 the per-call rate limit is claimed in one statement before the
// call runs; 3 /register checks its throttle and inserts in one statement. Synthetic data only (ZZTEST).
// 2 is tests/mcpRateLimit.test.ts, 3 tests/mcpOauthRoutes.test.ts; the real-Postgres race for both is
// tests-pg/mcpAtomicLimits.pg.test.ts (skipped without TEST_DATABASE_URL).
import { describe, expect, it } from "vitest";
import { classifyPath, LINK_WITHHELD, redactSecrets, withholdSigninLinks } from "./access";
import { filePart } from "./file-parts";
import { fenceRefusal } from "./fence";
import { COPY_SCAN_CODE_REFUSED, servePdfCopy, type PdfCopyStore } from "./pdf-copies";
import { MCP_INSTRUCTIONS, MCP_TOOLS, readThrough, withholdLinksInText } from "./routes";
import { portalLink } from "./shape";
import { writeReplyForModel } from "./write-conts/adapter";
import { WRITE_CATALOG } from "./write-conts/catalog.generated";

const TOKEN = "ZZTESTzztest0123456789abcdefghijklmnopqrstu"; // 43 characters, like the engine's generateToken()
const SITE = "https://erp.zztest.invalid";

describe("1: sign-in-capable links never reach the AI app", () => {
  it("the pending invitations list is not readable at all, nor the routes that mint a scan token or a signed URL", () => {
    for (const p of ["/api/users/invitations", "/api/users/invitations/", "/api/users/invitations/7", "/api/users/invitations?x=1"]) {
      expect(classifyPath(p).ok, p).toBe(false);
    }
    for (const p of ["/api/scm/delivery-orders-mfg/12/scan-token", "/api/scm/trips/3/scan-token", "/api/scm/mfg-sales-orders/SO-1/items/9/photos/abc.jpg/signed", "/api/scm/mfg-purchase-orders/4/items/9/photos/k/signed"]) {
      expect(classifyPath(p).ok, p).toBe(false);
    }
    expect(classifyPath("/api/users").ok).toBe(true);
    expect(classifyPath("/api/users/7/activity").ok).toBe(true);
  });

  it("link fields are removed by name (invite, reset, magic, verify, accept, portal, signed...)", () => {
    const row = {
      id: 7, email: "zztest@example.invalid",
      invite_url: `${SITE}/invite/${TOKEN}`, invite_link: "x", invitationUrl: "x", reset_url: "x", resetLink: "x", magic_link: "x",
      verify_url: "x", verification_link: "x", accept_url: "x", signup_link: "x", login_url: "x", activation_link: "x",
      portal_url: "x", customerPortalLink: "x", signedUrl: "x", scan_url: "x", share_link: "x", survey_url: "x",
    };
    const { value, removed } = redactSecrets({ invitations: [row] });
    expect(value).toEqual({ invitations: [{ id: 7, email: "zztest@example.invalid" }] });
    expect(removed.has("invite_url")).toBe(true);
    expect(removed.has("signedUrl")).toBe(true);
  });

  it("a sign-in-capable link inside any other field's text is withheld, the rest of the text kept", () => {
    const cases: Array<[string, string]> = [
      [`Invite sent: ${SITE}/invite/${TOKEN} (expires Friday)`, `Invite sent: ${LINK_WITHHELD} (expires Friday)`],
      [`/invite/${TOKEN}`, LINK_WITHHELD],
      [`Reset here ${SITE}/reset/${TOKEN}`, `Reset here ${LINK_WITHHELD}`],
      [`${SITE}/reset-password?email=zztest`, LINK_WITHHELD],
      [`go to ${SITE}/accept-invite`, `go to ${LINK_WITHHELD}`],
      [`${SITE}/portal/case/${TOKEN}`, LINK_WITHHELD],
      [`${SITE}/portal/supplier/${TOKEN}`, LINK_WITHHELD],
      [`Survey ${SITE}/survey/${TOKEN}`, `Survey ${LINK_WITHHELD}`],
      [`${SITE}/login?token=abc`, LINK_WITHHELD],
      [`${SITE}/x?a=1&invite_token=abc`, LINK_WITHHELD],
      [`https://r2.zztest.invalid/so-items/a.jpg?X-Amz-Credential=k&X-Amz-Signature=s`, LINK_WITHHELD],
      [`${SITE}/magic-link?u=1`, LINK_WITHHELD],
    ];
    for (const [input, want] of cases) expect(withholdSigninLinks(input), input).toBe(want);
    const { value } = redactSecrets({ rows: [{ note: `Sent ${SITE}/invite/${TOKEN}`, link: `${SITE}/invite/${TOKEN}`, nested: { deep: [`${SITE}/reset/${TOKEN}`] } }] });
    expect(JSON.stringify(value)).not.toContain(TOKEN);
    expect(value).toEqual({ rows: [{ note: `Sent ${LINK_WITHHELD}`, link: LINK_WITHHELD, nested: { deep: [LINK_WITHHELD] } }] });
  });

  it("ordinary links, engine paths and the connector's own text are left alone", () => {
    const keep = [
      `${SITE}/scm/sales-orders?engine=%2Fscm%2Fmfg-sales-orders%2FSO-2612-011`,
      portalLink(SITE, "/scm/mfg-sales-orders/TC-SO-2612-006"),
      "/api/users/invitations/:id/resend",
      "/api/users/invitations/12345",
      "/api/scm/products?code=SOFA-01&page=2",
      "R&D / site visit 3/4",
      "https://www.zztest.invalid/catalogue/invite-only-range",
      "Lot 3/B/2, Jalan ZZTEST 4/D/1",
      "/api/scm/trips/7/d/1",
      "/api/portal/case/comments",
    ];
    for (const s of keep) expect(withholdSigninLinks(s), s).toBe(s);
    // Every engine route path in the write catalog (and its read route) is a route, not a link: kept.
    const catalog = JSON.stringify(WRITE_CATALOG);
    expect(withholdSigninLinks(catalog) === catalog).toBe(true);
    expect(withholdSigninLinks("/api/users/:id/reset-password")).toBe("/api/users/:id/reset-password");
    expect(withholdSigninLinks(MCP_INSTRUCTIONS)).toBe(MCP_INSTRUCTIONS);
    const tools = JSON.stringify(MCP_TOOLS);
    expect(withholdSigninLinks(tools)).toBe(tools);
  });

  it("a read through the connector (erp_get, fetch, search, all_pages, get_document, write before-reads) comes back without them", async () => {
    const get = async () =>
      new Response(JSON.stringify({ data: [{ id: 1, name: "ZZTEST Person", invite_url: `${SITE}/invite/${TOKEN}`, remarks: `invited: ${SITE}/invite/${TOKEN}` }] }), { status: 200, headers: { "content-type": "application/json" } });
    const r = await readThrough(get, async () => null, "/api/users", undefined);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    if (r.ok) expect(r.removed).toContain("invite_url");
    const blocked = await readThrough(get, async () => null, "/api/users/invitations", undefined);
    expect(blocked).toMatchObject({ ok: false, status: 400, note: "blocked path" });
  });

  it("every tool's text gets a last pass, wherever the link came from (a file name, a route's message, a stored before)", () => {
    const json = JSON.stringify({ files: [{ name: `scan ${SITE}/invite/${TOKEN}.pdf` }], message: `see\n${SITE}/reset/${TOKEN}` });
    const r = withholdLinksInText({ content: [{ type: "text", text: json }] });
    const t = (r.content[0] as { text: string }).text;
    expect(t).not.toContain(TOKEN);
    expect(() => JSON.parse(t)).not.toThrow();
    expect(JSON.parse(t).message).toBe(`see\n${LINK_WITHHELD}`);
  });

  it("a write's reply carrying a sign-in link by any name is status and id only", () => {
    expect(writeReplyForModel(201, { id: 9, link: `${SITE}/invite/${TOKEN}` })).toMatchObject({ status: 201, id: 9 });
    expect(JSON.stringify(writeReplyForModel(201, { id: 9, link: `${SITE}/invite/${TOKEN}` }))).not.toContain(TOKEN);
    expect(JSON.stringify(writeReplyForModel(200, { id: 9, path: `/portal/case/${TOKEN}` }))).not.toContain(TOKEN);
    expect(writeReplyForModel(200, { id: 9, status: "ok" })).toEqual({ id: 9, status: "ok" });
  });

  it("a text-like file (a server printout, an attachment) has its links withheld before it is cut into parts; others untouched", async () => {
    const html = new TextEncoder().encode(`<p>Track your case: <a href="${SITE}/portal/case/${TOKEN}">${SITE}/portal/case/${TOKEN}</a></p>`);
    const sent = await filePart({ bytes: html, fileName: "zztest-printout.html", mimeType: "text/html", uriKind: "service_case", uriId: "1", part: 1, callFor: () => "" });
    expect(sent.ok).toBe(true);
    if (sent.ok && sent.item.type === "resource") {
      expect(Buffer.from(sent.item.resource.blob, "base64").toString()).toBe(`<p>Track your case: <a href="${LINK_WITHHELD}">${LINK_WITHHELD}</a></p>`);
    }
    const csv = new TextEncoder().encode(`name,link\nZZTEST,${SITE}/cpo/${TOKEN}\n`);
    const c = await filePart({ bytes: csv, fileName: "zztest.csv", mimeType: "application/octet-stream", uriKind: "x", uriId: "1", part: 1, callFor: () => "" });
    if (c.ok && c.item.type === "resource") expect(Buffer.from(c.item.resource.blob, "base64").toString()).not.toContain(TOKEN);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new TextEncoder().encode(`/invite/${TOKEN}`)]);
    const p = await filePart({ bytes: png, fileName: "zztest.png", mimeType: "image/png", uriKind: "x", uriId: "1", part: 1, callFor: () => "" });
    if (p.ok && p.item.type === "image") expect(Buffer.from(p.item.data, "base64")).toEqual(Buffer.from(png));
    const r = withholdLinksInText({ content: [{ type: "resource", resource: { uri: `file:///x/${SITE}/invite/${TOKEN}`, mimeType: "text/plain", blob: "" } }] });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});

describe("review of #1712, must-fix 2: every public token link the engine serves, in every form", () => {
  const short = "a1B2c3D4e5"; // a 10-character delivery-order token: no minimum length
  const links = [
    `${SITE}/invite/${short}`, `${SITE}/reset/${short}`, `${SITE}/survey/${short}`, `${SITE}/cpo/${short}`,
    `${SITE}/portal/case/${short}`, `${SITE}/portal/case/ZZTEST-ASSR-0001/${short}`, `${SITE}/portal/supplier/${short}`,
    `${SITE}/d/${short}`, `${SITE}/d/${TOKEN}`, `${SITE}/c/${short}`, `${SITE}/b/${short}`, `${SITE}/track/${short}`,
    `/d/${short}`, `/portal/case/ZZTEST-ASSR-0001/${short}`,
    `/api/public/do-scan/${short}`, `/api/public/do-scan/${short}/advance`, `/api/public/contractor-calendar/${short}`,
    `/api/public/brand-calendar/${short}`, `/api/public/beta-client/${short}`, `/api/survey/${short}`, `/api/auth/invite/${short}`, `/api/auth/reset/${short}`,
  ];
  it("each is withheld, plain", () => {
    for (const l of links) {
      const out = withholdSigninLinks(`see ${l} today`);
      expect(out, l).toBe(`see ${LINK_WITHHELD} today`);
    }
  });
  it("each is withheld percent-encoded (once, twice, three times, as in a wa.me ?text=) and JSON-escaped", () => {
    for (const l of links) {
      const once = `https://wa.me/60123456789?text=${encodeURIComponent(`Your link: ${l}`)}`;
      const twice = encodeURIComponent(encodeURIComponent(l));
      const thrice = encodeURIComponent(twice);
      const escaped = l.replace(/\//g, "\\/");
      for (const form of [once, twice, thrice, escaped]) {
        const out = withholdSigninLinks(`see ${form} today`);
        expect(out, form).toBe(`see ${LINK_WITHHELD} today`);
        expect(out).not.toContain(short);
      }
    }
  });
  it("JSON text stays JSON when an escaped link is withheld", () => {
    const text = JSON.stringify({ note: "a" }).replace('"a"', `"see https:\\/\\/erp.zztest.invalid\\/d\\/${short}"`);
    const out = withholdSigninLinks(text);
    expect(out).not.toContain(short);
    expect(() => JSON.parse(out)).not.toThrow();
  });
});

describe("review of #1712, must-fix 1: a path is checked as the router will see it", () => {
  it("dot segments, empty segments, escapes and odd characters are refused, in any case", () => {
    for (const p of [
      "/api/./mail-center/threads", "/api/./Mail-Center/threads", "/API/./mail-center", "/api/.//mail-center", "/api/mail-center/.", "/api/scm/.",
      "/api/x/../mail-center", "/api/%2e/mail-center", "/api/scm;x=1/mail-center", "/api/scm/a b", "/api/scm\\x", "/api/scm/\u00e9",
      "/api/MAIL-CENTER/threads", "/api/Users/Invitations", "/api/scm/trips/3/Scan-Token",
    ]) {
      expect(classifyPath(p).ok, p).toBe(false);
    }
    expect(classifyPath("/api/scm/mfg-sales-orders/TC-SO-2612-006_R1").ok).toBe(true);
  });
  it("the fence refuses a connector call that lands on a blocked path, and outside calls anywhere but the front door", () => {
    // What the router sees after new Request() resolved "/api/./mail-center/threads":
    const landed = new URL("https://erp.zztest.invalid/api/./mail-center/threads").pathname;
    expect(landed).toBe("/api/mail-center/threads");
    expect(fenceRefusal(landed, "dcmcp_zztest", "x")).not.toBeNull();
    expect(fenceRefusal("/api/auth/me", "dcmcp_zztest", "x")).not.toBeNull();
    expect(fenceRefusal("/api/scm/mfg-sales-orders", "dcmcp_zztest", "x")).toBeNull();
    expect(fenceRefusal("/api/mcp", "dcmcp_zztest", undefined)).toBeNull();
    expect(fenceRefusal("/.well-known/oauth-protected-resource", "dcmcp_zztest", undefined)).toBeNull();
    expect(fenceRefusal("/api/public/do-scan/abc", "dcmcp_zztest", undefined)).not.toBeNull();
    expect(fenceRefusal("/api/mail-center/threads", "ordinary-session", undefined)).toBeNull();
  });
  it("every write the catalog may offer lands on a path the fence lets through", () => {
    for (const e of WRITE_CATALOG) {
      if (e.tier === "excluded") continue;
      const p = e.path.replace(/:[^/]+/g, "x");
      expect(classifyPath(p).ok, p).toBe(true);
    }
  });
});

describe("review of #1712, should-fix 3: a delivery order's PDF (driver scan code) is never sent", () => {
  it("servePdfCopy refuses it before reading any bytes", async () => {
    let read = false;
    const store: PdfCopyStore = { put: async () => undefined, meta: async () => { read = true; return null; }, bytes: async () => null };
    const r = await servePdfCopy({
      store,
      open: async () => ({ ok: true, kind: "delivery_order", number: "TC-DO-2612-001", version: null }),
      number: "TC-DO-2612-001",
      sight: { finance: true, productCost: true },
      allowedCompanyIds: null,
    });
    expect(r).toEqual({ ok: false, status: 403, reason: COPY_SCAN_CODE_REFUSED });
    expect(read).toBe(false);
  });
});
