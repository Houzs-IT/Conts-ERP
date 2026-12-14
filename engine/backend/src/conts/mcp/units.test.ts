import { describe, expect, it } from "vitest";
import { CONTS_AREAS } from "../access";
import { classifyPath, redactMoney, redactSecrets } from "./access";
import { ALL_PAGES_MAX_ROWS, joinedReply, pagingOf, readAllPages, type PageRead } from "./all-pages";
import { fileIdOf, parseFileId, pickDocumentHit, runGetDocument, runGetFile, type DocRead, type FetchedFile, type GetDocumentDeps, type GetDocumentReply } from "./documents";
import { FILE_MAX_BYTES, PART_MAX_BYTES } from "./file-parts";
import { rateDecision, RATE_PER_DAY, RATE_PER_MINUTE } from "./ratelimit";
import { consentRefusal } from "./routes";
import { parseFetchId, portalLink, searchResults } from "./shape";
import { validRedirectUri, validVerifier } from "./store";

describe("paths the connector may read", () => {
  it("refuses sign-in, the connector itself, the sign-on door and the mail", () => {
    for (const p of ["/api/auth/me", "/api/mcp/oauth/token", "/api/conts-sso", "/api/conts-search", "/api/mail-center/threads", "/api/claims-forward/x"]) {
      expect(classifyPath(p).ok).toBe(false);
    }
  });
  it("refuses a path outside /api and path tricks", () => {
    expect(classifyPath("/health").ok).toBe(false);
    expect(classifyPath("/api/scm/../auth/me").ok).toBe(false);
  });
  it("allows an ordinary engine list and the person's record search", () => {
    expect(classifyPath("/api/scm/mfg-sales-orders")).toEqual({ ok: true, path: "/api/scm/mfg-sales-orders" });
    expect(classifyPath("/api/record-search").ok).toBe(true);
  });
});

describe("what is stripped from a reply", () => {
  it("credentials always", () => {
    const { value, removed } = redactSecrets({ name: "A", password_hash: "x", nested: [{ r2_key: "k", ok: 1 }] });
    expect(value).toEqual({ name: "A", nested: [{ ok: 1 }] });
    expect([...removed].sort()).toEqual(["password_hash", "r2_key"]);
  });
  it("cost and margin unless the person may see them", () => {
    const row = { item: "SOFA", unit_cost_sen: 100, margin_pct: 30, price_sen: 200 };
    expect(redactMoney(row, { finance: false, productCost: false }).value).toEqual({ item: "SOFA", price_sen: 200 });
    expect(redactMoney(row, { finance: true, productCost: true }).value).toEqual(row);
  });
});

describe("erp_get all_pages", () => {
  it("reads page after page and stops at the row cap, saying where to continue", async () => {
    const read = async (page: number): Promise<PageRead> => ({ ok: true, value: { rows: Array.from({ length: 500 }, (_, i) => ({ n: (page - 1) * 500 + i })), total: 10_000 } });
    const r = await readAllPages(read, pagingOf({}));
    if (!r.ok) throw new Error("expected ok");
    expect(r.rows).toHaveLength(ALL_PAGES_MAX_ROWS);
    expect(joinedReply(r).allPages).toMatchObject({ continueWith: { page: ALL_PAGES_MAX_ROWS / 500 + 1 } });
  });
});

describe("get_document: exact match only", () => {
  const body = {
    hits: [
      { kind: "sales_order", id: "SO-2612-0110", label: "SO-2612-0110", sub: "Tan" },
      { kind: "sales_order", id: "SO-2612-011", label: "SO-2612-011", sub: "Lee" },
    ],
  };
  it("takes the hit whose number is exactly the one asked for, case and spaces ignored", () => {
    expect(pickDocumentHit(body, " so-2612-011 ").hit?.id).toBe("SO-2612-011");
  });
  it("never takes a near miss; offers candidates instead", () => {
    const r = pickDocumentHit(body, "SO-2612-01");
    expect(r.hit).toBeNull();
    expect(r.candidates).toHaveLength(2);
  });
});

type Store = { read: Record<string, DocRead>; raw: Record<string, unknown>; files: Record<string, FetchedFile>; printouts?: Record<string, FetchedFile> };

const PORTAL = "https://erp.dreamcrafter.my";

function deps(s: Store, fetched: string[] = []): GetDocumentDeps {
  return {
    link: (p) => portalLink(PORTAL, p),
    read: async (path, query) => s.read[query ? `${path}?${JSON.stringify(query)}` : path] ?? { ok: false, status: 404, message: "Dream Crafter ERP answered: Not found", note: "" },
    readRaw: async (path) => ({ status: path in s.raw ? 200 : 404, value: s.raw[path] ?? null }),
    printout: async (path) => {
      fetched.push(path);
      return s.printouts?.[path] ?? { status: 404, contentType: "", body: new Uint8Array() };
    },
    fetchFile: async (path) => {
      fetched.push(path);
      return s.files[path] ?? { status: 404, contentType: "", body: new Uint8Array() };
    },
  };
}

/** The reply as the AI app receives it, checked for any address that hands out the file (a download, a signed URL). */
const noFileLink = (r: GetDocumentReply): void => {
  const all = JSON.stringify(r);
  expect(all).not.toMatch(/download|signed|X-Amz|[?&](sig|token|expires)=/i);
  for (const u of all.match(/https?:\/\/[^"\s]+/g) ?? []) expect(u.startsWith(`${PORTAL}/`)).toBe(true);
};

const search = (q: string) => `/api/record-search?${JSON.stringify({ q, limit: 51 })}`;
const SO = "/api/scm/mfg-sales-orders/SO-2612-011";
const soStore = (fileBytes: number, mime = "image/jpeg"): Store => ({
  read: {
    [search("SO-2612-011")]: { ok: true, status: 200, value: { hits: [{ kind: "sales_order", id: "SO-2612-011", label: "SO-2612-011", path: "/scm/sales-orders/SO-2612-011" }] } },
    [SO]: { ok: true, status: 200, value: { doc_no: "SO-2612-011", status: "CONFIRMED", so_date: "2026-12-01", customer_name: "Lee", items: [{ item_code: "SOFA", qty: 2 }] } },
    [`${SO}/attachments`]: {
      ok: true,
      status: 200,
      value: {
        files: [{ id: "f7", name: "customer quotation.jpg", mime, size: fileBytes }],
        lines: [{ id: 1, lineNo: 1, sku: "SOFA", files: [{ id: "f8", name: "fabric.jpg", mime: "image/jpeg", size: 10, from: "Quotation Q-1" }] }],
      },
    },
  },
  raw: {},
  files: { [`${SO}/attachments/f7`]: { status: 200, contentType: mime, body: new Uint8Array(fileBytes) } },
});

describe("get_document lists files; get_file serves only a listed one", () => {
  it("returns the key data, the page on Property OS and the LIST of files (document and line), never their bytes", async () => {
    const fetched: string[] = [];
    const r = await runGetDocument(deps(soStore(2048), fetched), "SO-2612-011", true, undefined);
    expect(r.isError).toBe(false);
    expect(r.attached).toHaveLength(0);
    expect(fetched).toHaveLength(0);
    const out = JSON.parse(r.text) as { page: string; files: unknown[]; pdf: { returned: boolean } };
    expect(out.page).toBe(`${PORTAL}/sales/orders?engine=%2Fscm%2Fsales-orders%2FSO-2612-011`);
    expect(out.files).toEqual([
      { fileId: "sales_order:SO-2612-011:att/f7", name: "customer quotation.jpg", mimeType: "image/jpeg", sizeKB: 2 },
      { fileId: "sales_order:SO-2612-011:att/f8", name: "fabric.jpg", on: "line 1 SOFA, from Quotation Q-1", mimeType: "image/jpeg", sizeKB: 1 },
    ]);
    expect(out.pdf.returned).toBe(false);
    expect(JSON.stringify(out.pdf)).toContain("no printed copy of it is kept");
  });

  it("serves a listed image as the image itself, no link", async () => {
    const r = await runGetFile(deps(soStore(2048)), "sales_order:SO-2612-011:att/f7", undefined);
    expect(r.isError).toBe(false);
    expect(r.attached).toEqual([{ type: "image", mimeType: "image/jpeg", data: expect.any(String) as string }]);
    expect(JSON.parse(r.text)).toMatchObject({ fileName: "customer-quotation.jpg", mimeType: "image/jpeg", size: 2048, parts: 1, part: 1 });
    noFileLink(r);
  });

  it("serves a PDF as a resource carrying its bytes under a dreamcrafter-file uri", async () => {
    const r = await runGetFile(deps(soStore(4096, "application/pdf")), "sales_order:SO-2612-011:att/f7", undefined);
    expect(r.attached[0]).toMatchObject({ type: "resource", resource: { uri: "dreamcrafter-file://sales_order/SO-2612-011/customer-quotation.jpg", mimeType: "application/pdf" } });
    noFileLink(r);
  });

  it("over 10 MB: part 1 of N, and the call for the next part", async () => {
    const r = await runGetFile(deps(soStore(PART_MAX_BYTES + 5, "video/mp4")), "sales_order:SO-2612-011:att/f7", undefined);
    expect(JSON.parse(r.text)).toMatchObject({ parts: 2, part: 1, partName: "customer-quotation.jpg.part1of2", next: 'Part 1 of 2. Next: get_file {id: "sales_order:SO-2612-011:att/f7", part: 2}.' });
    expect(r.attached[0]).toMatchObject({ type: "resource", resource: { mimeType: "application/octet-stream" } });
    const last = await runGetFile(deps(soStore(PART_MAX_BYTES + 5, "video/mp4")), "sales_order:SO-2612-011:att/f7", 2);
    expect(JSON.parse(last.text)).toMatchObject({ part: 2, partSize: 5 });
    expect((await runGetFile(deps(soStore(2048)), "sales_order:SO-2612-011:att/f7", 0)).status).toBe(400);
  });

  it("over 100 MB: names the file and its size, sends nothing", async () => {
    const r = await runGetFile(deps(soStore(FILE_MAX_BYTES + 1)), "sales_order:SO-2612-011:att/f7", undefined);
    expect(r).toMatchObject({ isError: true, status: 413, attached: [] });
    expect(r.text).toContain("customer-quotation.jpg is 100.0 MB");
  });

  it("refuses an id that is not on the record's list, without reading it", async () => {
    const fetched: string[] = [];
    const r = await runGetFile(deps(soStore(2048), fetched), "sales_order:SO-2612-011:att/f9", undefined);
    expect(r).toMatchObject({ isError: true, status: 404, note: "not listed" });
    expect(fetched).toHaveLength(0);
  });

  it("a refused file stays refused: the record's 403 passes through and nothing is read", async () => {
    const s = soStore(2048);
    s.read[SO] = { ok: false, status: 403, message: "Not available to your role", note: "no permission" };
    const fetched: string[] = [];
    const r = await runGetFile(deps(s, fetched), "sales_order:SO-2612-011:att/f7", undefined);
    expect(r).toMatchObject({ isError: true, status: 403 });
    expect(fetched).toHaveLength(0);
  });

  it("a file route that refuses the person is not served", async () => {
    const s = soStore(2048);
    s.files[`${SO}/attachments/f7`] = { status: 403, contentType: "application/json", body: new Uint8Array() };
    const r = await runGetFile(deps(s), "sales_order:SO-2612-011:att/f7", undefined);
    expect(r).toMatchObject({ isError: true, status: 403, attached: [] });
  });

  it("a fileId carries its owning record", () => {
    expect(parseFileId(fileIdOf("project", "42", "doc/quotation/9/f1"))).toEqual({ kind: "project", id: "42", key: "doc/quotation/9/f1" });
    expect(parseFileId("file/7")).toBeNull();
  });
});

const PROJECT = "/api/renovation/42";
const POD = "/api/renovation/42/pod/print";
const projectStore = (print: FetchedFile): Store => ({
  read: {
    [search("DC-PRJ-42")]: { ok: true, status: 200, value: { hits: [{ kind: "project", id: "42", label: "DC-PRJ-42", path: "/renovation/projects/42" }] } },
    [PROJECT]: { ok: true, status: 200, value: { project: { code: "DC-PRJ-42", status: "IN_PROGRESS" } } },
    [`${PROJECT}/document-files`]: {
      ok: true,
      status: 200,
      value: { documents: [{ type: "quotation", label: "Quotation", id: 9, no: "Q-2612-009", files: [{ id: "f1", name: "site plan.pdf", mime: "application/pdf", size: 3000 }], lines: [] }] },
    },
  },
  raw: {},
  files: { "/api/renovation/42/document-files/quotation/9/f1": { status: 200, contentType: "application/pdf", body: new Uint8Array(3000) } },
  printouts: { [POD]: print },
});
const html = (n: number): FetchedFile => ({ status: 200, contentType: "text/html; charset=utf-8", body: new TextEncoder().encode("<!doctype html><p>note</p>".padEnd(n, " ")) });

describe("a renovation project: its documents' files, and the server's printout as the file itself", () => {
  it("lists every file on the project's documents and attaches the delivery and completion note", async () => {
    const r = await runGetDocument(deps(projectStore(html(500))), "DC-PRJ-42", true, undefined);
    expect(r.isError).toBe(false);
    expect(r.attached).toEqual([{ type: "resource", resource: { uri: "dreamcrafter-file://project/42/project-42-printout.html", mimeType: "text/html", blob: expect.any(String) as string } }]);
    const out = JSON.parse(r.text) as { files: unknown[]; page: string };
    expect(out.files).toEqual([{ fileId: "project:42:doc/quotation/9/f1", name: "site plan.pdf", on: "Quotation Q-2612-009", mimeType: "application/pdf", sizeKB: 3 }]);
    expect(out.page).toBe(`${PORTAL}/projects/list?engine=%2Frenovation%2Fprojects%2F42`);
    noFileLink(r);
  });

  it("get_file serves a project document's file through the project's own file route", async () => {
    const r = await runGetFile(deps(projectStore(html(10))), "project:42:doc/quotation/9/f1", undefined);
    expect(r.attached[0]).toMatchObject({ type: "resource", resource: { uri: "dreamcrafter-file://project/42/site-plan.pdf", mimeType: "application/pdf" } });
  });

  it("a refused printout attaches nothing and says to open the page", async () => {
    const r = await runGetDocument(deps(projectStore({ status: 403, contentType: "application/json", body: new Uint8Array() })), "DC-PRJ-42", false, undefined);
    expect(r.attached).toEqual([]);
    expect(JSON.parse(r.text).pdf).toMatchObject({ serverPdf: false });
  });
});

describe("search and fetch ids", () => {
  it("search hits become ids fetch understands, linked through Property OS", () => {
    const out = searchResults({ hits: [{ kind: "quotation", id: "77", label: "Q-2612-077", sub: "Tan", path: "/scm/renovation/quotations/77" }] }, (p) => portalLink(PORTAL, p), PORTAL);
    expect(out[0]).toMatchObject({ id: "quotation:77", title: "Quotation: Q-2612-077", url: `${PORTAL}/sales/quotations?engine=%2Fscm%2Frenovation%2Fquotations%2F77` });
    expect(parseFetchId(out[0].id)).toEqual({ kind: "quotation", rowId: "77" });
    expect(parseFetchId("../etc:x")).toBeNull();
  });
  it("a screen with no Property OS menu links to Property OS itself", () => {
    expect(portalLink(PORTAL, "/somewhere/else")).toBe(`${PORTAL}/`);
  });
});

const levels = (first: "none" | "view") => Object.fromEntries(CONTS_AREAS.map((a, i) => [a, i === 0 ? first : "none"]));

describe("who may connect", () => {
  it("refuses a Permissions chart that opens no part of the supply chain", () => {
    expect(consentRefusal(levels("none"), null)).toContain("opens no part");
    expect(consentRefusal({}, null)).toContain("opens no part");
    expect(consentRefusal("not levels", null)).toContain("opens no part");
  });
  it("refuses an engine account that is switched off", () => {
    expect(consentRefusal(levels("view"), { id: 1, name: "A", email: "a@x", status: "disabled" })).toContain("switched off");
  });
  it("lets in a person whose chart opens something, new or active", () => {
    expect(consentRefusal(levels("view"), null)).toBeNull();
    expect(consentRefusal(levels("view"), { id: 1, name: "A", email: "a@x", status: "active" })).toBeNull();
  });
});

describe("sign-in checks", () => {
  it("redirect addresses: Claude's and ChatGPT's own https hosts, or loopback (security review 12, RFC 8252)", () => {
    expect(validRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(validRedirectUri("http://localhost:6274/cb")).toBe(true);
    expect(validRedirectUri("http://evil.test/cb")).toBe(false);
    expect(validRedirectUri("https://a.test/cb#frag")).toBe(false);
  });
  it("PKCE verifiers are 43-128 characters", () => {
    expect(validVerifier("a".repeat(43))).toBe(true);
    expect(validVerifier("a".repeat(42))).toBe(false);
  });
  it("rate limit: 60 a minute, 3,000 a day", () => {
    expect(rateDecision({ minute: RATE_PER_MINUTE - 1, day: 10 })).toBeNull();
    expect(rateDecision({ minute: RATE_PER_MINUTE, day: 10 })).toContain("Too many");
    expect(rateDecision({ minute: 0, day: RATE_PER_DAY })).toContain("Daily limit");
  });
});
