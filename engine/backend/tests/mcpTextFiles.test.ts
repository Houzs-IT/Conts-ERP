// Text files found by content, mail and calendar files (review of #1718): every adversarial shape at the 2 MB cap goes
// through filePart (detect, decode, scrub, write back, base64, reply JSON) in a child Node under a 48 MB heap, in
// time that grows linearly with the input (0.5 MB against 2 MB), and a fuzz of mail, card and percent-encoded text
// never throws and never lets a plain link through. ZZTEST data only.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { withoutSigninLinks } from "../src/conts/mcp/file-parts";
import { latin1 } from "../src/conts/mcp/text-files";
import { SHAPES } from "./fixtures/mcpTextFileShapes.mjs";

const backend = path.resolve(__dirname, "..");
const filePartsTs = path.join(backend, "src/conts/mcp/file-parts.ts");
const shapesMjs = path.join(backend, "tests/fixtures/mcpTextFileShapes.mjs");

// Mail of more than 1,000 parts, and mail headers with no blank line in their first 256 KB, are refused. ("====..."
// named .eml has no mail headers: it is read as text.)
const REFUSED = new Set(["emlManyParts", "emlBoundaryLabels", "emlNestedFlood", "emlHeaderWords", "runEncodedWordStarts"]);

type Timing = { shape: string; ok: boolean; small: number; big: number };

function runShape(shape: string): { status: number | null; out: string; timing: Timing | null } {
  const code = `
    const m = await import(${JSON.stringify(filePartsTs)});
    const fp = m.default ?? m;
    const { SHAPES } = await import(${JSON.stringify(shapesMjs)});
    const time = async (n) => {
      const f = SHAPES[${JSON.stringify(shape)}](n);
      const t = performance.now();
      const sent = await fp.filePart({ ...f, uriKind: "zztest", uriId: "1", part: 1, callFor: () => "" });
      const reply = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [sent.ok ? sent.item : { type: "text", text: sent.message }] } });
      if (!reply.length) throw new Error("empty");
      return { ms: performance.now() - t, ok: sent.ok };
    };
    const cap = fp.TEXT_SCRUB_MAX_BYTES - 64;
    const small = await time(cap / 4);
    const big = await time(cap);
    console.log("TIMING " + JSON.stringify({ shape: ${JSON.stringify(shape)}, ok: big.ok, small: small.ms, big: big.ms }));
  `;
  const r = spawnSync(process.execPath, ["--max-old-space-size=48", "--import", "tsx", "--input-type=module", "-e", code], { cwd: backend, encoding: "utf8", timeout: 120_000 });
  const out = `${r.stdout}${r.stderr}`;
  const line = /TIMING (.*)/.exec(out)?.[1];
  return { status: r.status, out: out.slice(-2000), timing: line ? (JSON.parse(line) as Timing) : null };
}

describe("text file scrub at the 2 MB cap", () => {
  it.each(Object.keys(SHAPES))("%s: under a 48 MB heap, linear time", (shape) => {
    const r = runShape(shape);
    expect(r.out).toContain("TIMING");
    expect(r.status).toBe(0);
    const t = r.timing;
    expect(t).not.toBeNull();
    if (!t) return;
    // Mail of more than MAX_MAIL_PARTS parts is refused whole (review of #1721); every other shape is sent.
    expect(t.ok).toBe(!REFUSED.has(shape));
    expect(t.big).toBeLessThan(15_000);
    // Four times the input: linear is about 4x; quadratic would be 16x. Only judged when the big run is long enough
    // to measure.
    if (t.big > 400) expect(t.big / Math.max(t.small, 1)).toBeLessThan(10);
  }, 120_000);
});

/** A small deterministic random source, so a failure can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const TOKEN = "ZZTESTfuzzTok3n";
const LINK = `https://erp.zztest.invalid/invite/${TOKEN}`;
const PIECES = [
  "\r\n", "\n", "\r\n ", "\r\n\t", " ", "--zz", "--zz--", "--z", "Content-Type: multipart/mixed; boundary=zz", "Content-Type: message/rfc822",
  "Content-Type: text/plain; charset=utf-7", "Content-Type: text/html; charset=utf-16", "Content-Transfer-Encoding: base64",
  "Content-Transfer-Encoding: quoted-printable", "Content-Transfer-Encoding: x-weird", "Subject: ", "=?utf-8?B?", "=?utf-8?Q?", "?=", "=",
  "=\r\n", "=2F", "%25", "%2F", "%", "\\/", "+", "/d/", "/c/", "BEGIN:VCARD", "BEGIN:VCALENDAR", ";ENCODING=QUOTED-PRINTABLE:", ";ENCODING=B:",
  "QUJD", "aHR0cHM6Ly8", "a.", "https://", "?token=", "\0", "\xff\xfe", "\xe9", "MIME-Version: 1.0",
];

describe("fuzz", () => {
  it("random mail, cards and encodings never throw, end quickly and never let a plain link through", () => {
    const next = rng(20261214);
    const started = performance.now();
    const types: [string, string][] = [["message/rfc822", "zztest.eml"], ["application/octet-stream", "zztest.dat"], ["text/calendar", "zztest.ics"], ["text/vcard", "zztest.vcf"], ["text/plain", "zztest.txt"]];
    for (let round = 0; round < 400; round++) {
      const parts: string[] = [];
      const len = 20 + Math.floor(next() * 400);
      for (let i = 0; i < len; i++) parts.push(next() < 0.04 ? ` ${LINK} ` : PIECES[Math.floor(next() * PIECES.length)]);
      const s = parts.join("");
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff;
      const [mime, name] = types[round % types.length];
      const r = withoutSigninLinks(bytes, mime, name);
      if (typeof r === "string") continue;
      // Binary bytes are sent as they were; text never carries the link in the clear.
      if (r !== bytes || mime !== "application/octet-stream") expect(latin1(r), `round ${round} (${mime})`).not.toContain(TOKEN);
    }
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});
