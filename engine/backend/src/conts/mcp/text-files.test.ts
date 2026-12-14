// Text files found by content, mail and calendar files (review of #1718): ./text-files.ts.
import { describe, expect, it } from "vitest";
import { LINK_WITHHELD, withholdSigninLinks } from "./access";
import { filePart, withoutSigninLinks } from "./file-parts";
import { base64Decode, isTextLike, latin1, latin1Bytes, qpDecode } from "./text-files";

const SITE = "https://erp.zztest.invalid";
const TOKEN = "ZZTESTtok3n0123456789";
const LINK = `${SITE}/invite/${TOKEN}`;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const utf8 = (b: Uint8Array): string => new TextDecoder().decode(b);

/** The scrubbed bytes as one character per byte (mail and Latin-1 are compared byte for byte). */
function scrub(bytes: Uint8Array, mime = "application/octet-stream", name = "zztest.bin"): string {
  const r = withoutSigninLinks(bytes, mime, name);
  if (typeof r === "string") throw new Error(r);
  return latin1(r);
}

const b64 = (s: string): string => btoa(latin1(enc(s)));

describe("text found by content", () => {
  it("names and types that are text", () => {
    for (const n of ["a.eml", "a.ics", "a.vcf", "a.rtf", "a.yaml", "a.yml", "a.js", "a.css", "a.tsv", "a.log", "a.mht"]) expect(isTextLike("application/octet-stream", n)).toBe(true);
    for (const m of ["message/rfc822", "text/calendar", "application/rtf", "application/x-yaml", "application/javascript"]) expect(isTextLike(m, "x")).toBe(true);
    expect(isTextLike("application/octet-stream", "a.bin")).toBe(false);
  });

  it("UTF-8 under a binary type or name is scrubbed", () => {
    expect(scrub(enc(`note ${LINK} end`))).toBe(`note ${LINK_WITHHELD} end`);
  });

  it("UTF-16 by its byte-order mark or its NUL pattern is scrubbed and stays UTF-16", () => {
    const le = (s: string, bom: boolean): Uint8Array => {
      const out = new Uint8Array((s.length + (bom ? 1 : 0)) * 2);
      let o = 0;
      if (bom) (out[o++] = 0xff), (out[o++] = 0xfe);
      for (let i = 0; i < s.length; i++) (out[o++] = s.charCodeAt(i) & 0xff), (out[o++] = s.charCodeAt(i) >> 8);
      return out;
    };
    const be = (s: string): Uint8Array => {
      const out = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) (out[2 * i] = s.charCodeAt(i) >> 8), (out[2 * i + 1] = s.charCodeAt(i) & 0xff);
      return out;
    };
    const text = `Dear ZZTEST, accept: ${LINK} thanks`;
    const want = `Dear ZZTEST, accept: ${LINK_WITHHELD} thanks`;
    expect(scrub(le(text, true))).toBe(latin1(le(want, true)));
    expect(scrub(le(text, false))).toBe(latin1(le(want, false)));
    expect(scrub(be(text))).toBe(latin1(be(want)));
  });

  it("Latin-1 is scrubbed one byte per character and every other byte comes back as it was", () => {
    const bytes = latin1Bytes(`Caf\xe9 ZZTEST \xa3100 ${LINK} na\xefve\r\n`);
    expect(scrub(bytes, "text/plain", "zztest.txt")).toBe(`Caf\xe9 ZZTEST \xa3100 ${LINK_WITHHELD} na\xefve\r\n`);
  });

  it("ZIP, PNG, JPEG, OLE, gzip and PDF are never text, whatever they are called", () => {
    const tail = enc(` ${LINK} `);
    for (const sig of [
      [0x50, 0x4b, 0x03, 0x04],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      [0xff, 0xd8, 0xff, 0xe0],
      [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
      [0x1f, 0x8b, 0x08],
      [...enc("%PDF-1.7")],
    ]) {
      const bytes = new Uint8Array([...sig, ...tail]);
      expect(withoutSigninLinks(bytes, "text/plain", "zztest.txt")).toBe(bytes);
    }
  });

  it("bytes with NULs that are not UTF-16 are not text unless the type says so", () => {
    const bytes = new Uint8Array([1, 0, 0, 7, 0, 0, 0, 3, ...enc(LINK)]);
    expect(withoutSigninLinks(bytes, "application/octet-stream", "zztest.bin")).toBe(bytes);
  });

  it("a found text file over 2 MB is refused, not sent", async () => {
    const r = await filePart({ bytes: enc("x".repeat(2 * 1024 * 1024 + 1)), fileName: "zztest.dat", mimeType: "application/octet-stream", uriKind: "x", uriId: "1", part: 1, callFor: () => "" });
    expect(r.ok).toBe(false);
  });
});

describe("percent-encoding four times", () => {
  it("a word still encoded after three rounds is withheld; three rounds still find a link; one round of %20 is kept", () => {
    const four = encodeURIComponent(encodeURIComponent(encodeURIComponent(encodeURIComponent("/x y"))));
    expect(withholdSigninLinks(`a ${four} b`)).toBe(`a ${LINK_WITHHELD} b`);
    const three = encodeURIComponent(encodeURIComponent(encodeURIComponent(LINK)));
    expect(withholdSigninLinks(`a ${three} b`)).toBe(`a ${LINK_WITHHELD} b`);
    expect(withholdSigninLinks("see /scm/a?q=ZZTEST%20Sdn%20Bhd ok")).toBe("see /scm/a?q=ZZTEST%20Sdn%20Bhd ok");
  });
});

describe("mail", () => {
  const head = "From: ZZTEST <zztest@zztest.invalid>\r\nSubject: hello\r\nMIME-Version: 1.0\r\n";

  it("a quoted-printable body is decoded (soft breaks too), checked, and comes back decoded", () => {
    const qp = `Accept: ${SITE}/inv=\r\nite/${TOKEN.slice(0, 6)}=\r\n${TOKEN.slice(6)} =3D done\r\n`;
    const mail = `${head}Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qp}`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    expect(out).not.toContain(TOKEN.slice(6));
    expect(out).toContain(`Accept: ${LINK_WITHHELD} = done`);
    expect(out).toContain("Content-Transfer-Encoding: 8bit");
    expect(out).not.toMatch(/quoted-printable/i);
  });

  it("a base64 text part is decoded leniently (junk, URL-safe, '=' mid-stream), checked, and comes back decoded", () => {
    const html = `<a href="${LINK}">join</a>`;
    const raw = b64(html);
    const messy = `${raw.slice(0, 10)}*\r\n${raw.slice(10).replace(/\+/g, "-").replace(/\//g, "_")}`;
    const mail = `${head}Content-Type: multipart/mixed; boundary="zz"\r\n\r\npre\r\n--zz\r\nContent-Type: text/html\r\nContent-Transfer-Encoding: base64\r\n\r\n${messy}\r\n--zz--\r\n`;
    const out = scrub(enc(mail), "application/octet-stream", "zztest.dat");
    expect(out).toContain(`<a href="${LINK_WITHHELD}">join</a>`);
    expect(out).not.toMatch(/base64/i);
    expect(base64Decode(`${b64("ab")}${b64("cd")}`)).toBe("abcd");
  });

  it("a part that will not decode, an unknown encoding and UTF-7 are withheld; an encoded body never goes out", () => {
    for (const [cte, body, charset] of [
      ["base64", "QUJD\r\nR", "utf-8"],
      ["x-uuencode", "begin 644 zz\r\n", "utf-8"],
      ["7bit", "+AC8-invite+AC8-ZZTEST", "utf-7"],
    ]) {
      const mail = `${head}Content-Type: text/plain; charset=${charset}\r\nContent-Transfer-Encoding: ${cte}\r\n\r\n${body}\r\n`;
      const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
      expect(out).toContain("withheld");
      expect(out).not.toContain(body.trim());
    }
  });

  it("a binary attachment goes out as fresh base64 of exactly the bytes checked", () => {
    const png = latin1(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 255]));
    const mail = `${head}Content-Type: multipart/mixed; boundary=zz\r\n\r\n--zz\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(png).replace(/=+$/, "")}*\r\n--zz--\r\n`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    const body = /base64\r\n\r\n([^]*?)\r\n--zz--/.exec(out)?.[1] ?? "";
    expect(base64Decode(body)).toBe(png);
    expect(body).not.toContain("*");
  });

  it("encoded header words that hide a link (alone or split across words) withhold the field", () => {
    const half = Math.floor(LINK.length / 2);
    for (const subject of [`=?utf-8?B?${b64(LINK)}?=`, `=?utf-8?B?${b64(LINK.slice(0, half))}?=\r\n =?utf-8?Q?${LINK.slice(half).replace(/=/g, "=3D")}?=`]) {
      const out = scrub(enc(`From: zztest@zztest.invalid\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\n\r\nhi\r\n`), "message/rfc822", "zztest.eml");
      expect(out).toContain(`Subject: ${LINK_WITHHELD}\r\n`);
      expect(out).toContain("From: zztest@zztest.invalid\r\n");
    }
  });

  it("a forwarded message inside a multipart is opened too, and nesting past the cap is withheld", () => {
    const inner = `Subject: fwd\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(`go ${LINK}`)}\r\n`;
    const mail = `${head}Content-Type: multipart/mixed; boundary=zz\r\n\r\n--zz\r\nContent-Type: message/rfc822\r\n\r\n${inner}--zz--\r\n`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    expect(out).toContain(`go ${LINK_WITHHELD}`);
    let deep = `Content-Type: text/plain\r\n\r\nhello\r\n`;
    for (let i = 0; i < 12; i++) deep = `Content-Type: message/rfc822\r\n\r\n${deep}`;
    expect(scrub(enc(`${head}${deep}`), "message/rfc822", "zztest.eml")).toContain("withheld");
  });

  it("qpDecode keeps a stray '=' and decodes either case", () => {
    expect(qpDecode("a=3db=zz=\nc")).toBe("a=b=zzc");
  });
});

describe("calendars and contact cards", () => {
  it("a link folded across lines is found after unfolding", () => {
    const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:ZZTEST site visit\r\nDESCRIPTION:Join ${LINK.slice(0, 20)}\r\n ${LINK.slice(20, 40)}\r\n\t${LINK.slice(40)} today\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const out = scrub(enc(ics), "text/calendar", "zztest.ics");
    expect(out).toContain(`DESCRIPTION:Join ${LINK_WITHHELD} today\r\n`);
    expect(out).not.toContain(TOKEN);
  });

  it("a quoted-printable or base64 card value that hides a link is withheld", () => {
    const qpValue = `${LINK.slice(0, 25)}=\r\n${LINK.slice(25)}`.replace(/\//g, "=2F");
    const vcf = `BEGIN:VCARD\r\nVERSION:2.1\r\nN:ZZTEST;Person\r\nNOTE;ENCODING=QUOTED-PRINTABLE:${qpValue}\r\nX-LINK;ENCODING=B:${b64(LINK)}\r\nEND:VCARD\r\n`;
    const out = scrub(enc(vcf), "application/octet-stream", "zztest.vcf");
    expect(out).toContain(`NOTE;ENCODING=QUOTED-PRINTABLE:${LINK_WITHHELD}\r\n`);
    expect(out).toContain(`X-LINK;ENCODING=B:${LINK_WITHHELD}\r\n`);
    expect(out).toContain("N:ZZTEST;Person\r\n");
  });
});

describe("nothing to change", () => {
  it("returns the very same bytes", () => {
    const bytes = enc("ZZTEST plain notes, /scm/sales-orders/1 and 50% off.\n");
    expect(withoutSigninLinks(bytes, "text/plain", "zztest.txt")).toBe(bytes);
    expect(utf8(bytes)).toContain("ZZTEST");
  });
});
