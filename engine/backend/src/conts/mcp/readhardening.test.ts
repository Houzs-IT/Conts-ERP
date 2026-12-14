// Read hardening (14 Dec 2026): 1 no sign-in-capable link (invitation, password reset, portal, survey, signed URL)
// reaches an AI app through any read or write reply; 2 the per-call rate limit is claimed in one statement before the
// call runs; 3 /register checks its throttle and inserts in one statement. Synthetic data only (ZZTEST).
// 2 is tests/mcpRateLimit.test.ts, 3 tests/mcpOauthRoutes.test.ts; the real-Postgres race for both is
// tests-pg/mcpAtomicLimits.pg.test.ts (skipped without TEST_DATABASE_URL).
import { describe, expect, it } from "vitest";
import { classifyPath, LINK_WITHHELD, redactSecrets, withholdSigninLinks } from "./access";
import { printoutWithoutLinks } from "./documents";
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
      "Call /reset/1 after lunch",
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

  it("a server printout (HTML) has its sign-in links withheld; one without any is returned byte for byte", () => {
    const html = new TextEncoder().encode(`<p>Track your case: <a href="${SITE}/portal/case/${TOKEN}">${SITE}/portal/case/${TOKEN}</a></p>`);
    expect(new TextDecoder().decode(printoutWithoutLinks(html))).toBe(`<p>Track your case: <a href="${LINK_WITHHELD}">${LINK_WITHHELD}</a></p>`);
    const plain = new TextEncoder().encode("<p>ZZTEST case</p>");
    expect(printoutWithoutLinks(plain)).toBe(plain);
  });
});
