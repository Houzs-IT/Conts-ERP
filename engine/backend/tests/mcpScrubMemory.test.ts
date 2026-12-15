// Link scrub memory fix (14 Dec 2026): the link scrub of a reply's text and of a text-like file stays within a Worker's
// memory under the shapes that used to run it out of heap (a JSON-escaped or percent-encoded word megabytes long, text
// dense with links, an HTML page). Each case runs in a child Node with a capped heap, as the Worker would: before the
// fix, every shape at 15 MB (and most at 5 MB) died there with "JavaScript heap out of memory".
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { filePart, TEXT_SCRUB_MAX_BYTES } from "../src/conts/mcp/file-parts";
import { DECODE_WORD_MAX, LINK_WITHHELD, withholdSigninLinks } from "../src/conts/mcp/access";

const backend = path.resolve(__dirname, "..");
const here = path.join(backend, "src/conts/mcp");

/** One adversarial shape: a unit repeated to the size asked for. */
const SHAPES: Record<string, string> = {
  prose: "Lorem ipsum, see https://erp.zztest.invalid/invite/ZZTESTabcdefghijkl and /scm/x?y=1 then more words. ",
  escapedWord: "a\\/",
  escapedSpaced: "a\\/b ",
  percentWord: "%2525252F",
  denseLinks: "/d/ZZTESTtok1 ",
  // CSS escapes ended by a space, half a million of them in 2 MB (review of #1721, round 4).
  cssSpaced: "\\2f ",
  cssSpacedWord: "\\2f a",
  wordCssSpaced: "a\\2f ",
  cssSpacedInvisible: "x\\2f\u200b ",
  // Words glued by <wbr>, numeric references read one by one, tag characters (follow-up to #1721).
  wbrGlued: "/d<wbr>",
  numericRefs: "&#47;a&#8203;",
  tagChars: "/\u{e0041}",
  html: '<p>Tom &amp; Jerry &lt;b&gt; &#47;x&#47; <a href="/scm/a?b=1&amp;c=2">x</a></p>\n',
};

/** Runs `body` in a child Node with an old-space cap of `heapMb`; it has `access`, `fp` and `make(shape, bytes)`. */
function inChild(heapMb: number, body: string): { status: number | null; out: string } {
  const code = `
    const load = async (f) => { const m = await import(f); return m.default ?? m; };
    const access = await load(${JSON.stringify(path.join(here, "access.ts"))});
    const fp = await load(${JSON.stringify(path.join(here, "file-parts.ts"))});
    const SHAPES = ${JSON.stringify(SHAPES)};
    const make = (shape, bytes) => SHAPES[shape].repeat(Math.ceil(bytes / SHAPES[shape].length)).slice(0, bytes);
    ${body}
  `;
  const r = spawnSync(process.execPath, [`--max-old-space-size=${heapMb}`, "--import", "tsx", "--input-type=module", "-e", code], { cwd: backend, encoding: "utf8", timeout: 120_000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}`.slice(-2000) };
}

describe("link scrub memory", () => {
  it.each(Object.keys(SHAPES))("scrubs 5 MB and 15 MB of %s in reply text under a 120 MB heap", (shape) => {
    const r = inChild(120, `
      for (const mb of [5, 15]) {
        const s = make(${JSON.stringify(shape)}, mb * 1024 * 1024);
        const out = access.withholdSigninLinks(s);
        if (typeof out !== "string") throw new Error("no string");
      }
      console.log("done");
    `);
    expect(r.out).toContain("done");
    expect(r.status).toBe(0);
  }, 120_000);

  it.each(Object.keys(SHAPES))("sends a cap-sized %s file (scrub, base64 and reply) under a 48 MB heap", (shape) => {
    const r = inChild(48, `
      const bytes = new TextEncoder().encode(make(${JSON.stringify(shape)}, fp.TEXT_SCRUB_MAX_BYTES)).subarray(0, fp.TEXT_SCRUB_MAX_BYTES);
      const sent = await fp.filePart({ bytes, fileName: "zztest.html", mimeType: "text/html", uriKind: "zztest", uriId: "1", part: 1, callFor: () => "" });
      if (!sent.ok) throw new Error(sent.message);
      const reply = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [sent.item] } });
      console.log("done", reply.length > 0);
    `);
    expect(r.out).toContain("done true");
    expect(r.status).toBe(0);
  }, 120_000);
});

describe("link scrub limits", () => {
  it("refuses a text-like file over the cap, never sends it unchecked", async () => {
    const bytes = new TextEncoder().encode("x".repeat(TEXT_SCRUB_MAX_BYTES + 1));
    const r = await filePart({ bytes, fileName: "zztest notes.txt", mimeType: "text/plain", uriKind: "zztest", uriId: "1", part: 1, callFor: () => "" });
    expect(r).toEqual({ ok: false, status: 413, message: "zztest-notes.txt is 2.0 MB; this text file is too large to check for links, so it is not sent. Open it in Dream Crafter ERP." });
  });

  it("still sends a non-text file over the cap untouched", async () => {
    const bytes = new Uint8Array(TEXT_SCRUB_MAX_BYTES + 1);
    const r = await filePart({ bytes, fileName: "zztest.png", mimeType: "image/png", uriKind: "zztest", uriId: "1", part: 1, callFor: () => "" });
    expect(r.ok).toBe(true);
  });

  it("withholds a word over DECODE_WORD_MAX whole when it is escaped or encoded at all", () => {
    const pad = "a".repeat(DECODE_WORD_MAX);
    for (const hidden of [`${pad}%252Finvite%252FZZTEST`, `${pad}https:\\/\\/x`, `${pad}%2Fd%2FZZTEST`, `${pad}?t=Hi+https://x.invalid/d/ZZTEST`, `${pad}%69nvite`]) {
      expect(withholdSigninLinks(`before ${hidden} after`)).toBe(`before ${LINK_WITHHELD} after`);
    }
  });

  it("decodes a word up to DECODE_WORD_MAX and keeps it when it hides nothing", () => {
    const word = `${"a".repeat(DECODE_WORD_MAX - 40)}%2Fscm%2Fsales-orders%3Fq%3DZZTEST`;
    expect(word.length).toBeLessThanOrEqual(DECODE_WORD_MAX);
    expect(withholdSigninLinks(`x ${word} y`)).toBe(`x ${word} y`);
    const hiding = `${"a".repeat(DECODE_WORD_MAX - 40)}%2Finvite%2FZZTESTabcdef`;
    expect(withholdSigninLinks(`x ${hiding} y`)).toBe(`x ${LINK_WITHHELD} y`);
  });

  it("returns the very same string when nothing changes", () => {
    const s = "Sales order SO-2612-011 for ZZTEST Sdn Bhd, see /scm/sales-orders/1?tab=items and 50% off.";
    expect(withholdSigninLinks(s)).toBe(s);
  });

  it("keeps the text between links as it was, with links dense enough to be flattened in chunks", () => {
    const s = Array.from({ length: 10_000 }, (_, i) => `n${i} /d/ZZTESTtok${i}`).join(" ");
    const want = Array.from({ length: 10_000 }, (_, i) => `n${i} ${LINK_WITHHELD}`).join(" ");
    expect(withholdSigninLinks(s)).toBe(want);
  });
});
