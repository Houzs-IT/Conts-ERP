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

  it("ZIP, PNG, JPEG, OLE, gzip and PDF are binary under a type that is not text", () => {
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
      expect(withoutSigninLinks(bytes, "application/octet-stream", "zztest.bin")).toBe(bytes);
    }
  });

  it("text whose type or name says text is scrubbed even when it starts like a PDF or gzip (review of #1721)", () => {
    expect(scrub(enc(`%PDF-1.7 ${LINK}`), "text/plain", "zztest.dat")).toBe(`%PDF-1.7 ${LINK_WITHHELD}`);
    expect(scrub(latin1Bytes(`\x1f\x8b ${LINK}`), "application/octet-stream", "zztest.txt")).toBe(`\x1f\x8b ${LINK_WITHHELD}`);
  });

  it("a type that says nothing, with no real signature, is checked even with NULs; one with a link is refused, not rewritten", async () => {
    const bytes = new Uint8Array([0, ...enc(` ${LINK} `), 0, 7]);
    expect(withoutSigninLinks(bytes, "application/octet-stream", "zztest.bin")).toBe("binary-link");
    expect(withoutSigninLinks(bytes, "", "zztest")).toBe("binary-link");
    const clean = new Uint8Array([0, ...enc(" ZZTEST notes "), 0, 7]);
    expect(withoutSigninLinks(clean, "application/octet-stream", "zztest.bin")).toBe(clean);
    // An ASCII signature (GIF8...) counts only with bytes that are not text after it.
    expect(scrub(enc(`GIF89a ${LINK}`), "application/octet-stream", "zztest.dat")).toBe(`GIF89a ${LINK_WITHHELD}`);
  });

  it("a known binary type or name with NULs is left as it is", () => {
    const bytes = new Uint8Array([1, 0, 0, 7, 0, 0, 0, 3, ...enc(LINK)]);
    expect(withoutSigninLinks(bytes, "video/mp4", "zztest.mp4")).toBe(bytes);
    expect(withoutSigninLinks(bytes, "application/octet-stream", "zztest.mov")).toBe(bytes);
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

describe("review of #1721", () => {
  const head = "From: zztest@zztest.invalid\r\nMIME-Version: 1.0\r\n";
  const u16le = (t: string): string => [...t].map((c) => c + "\0").join("");

  it("1: an encoded header word in UTF-16, UTF-32, UCS-2 or EBCDIC withholds its field", () => {
    for (const cs of ["utf-16le", "UTF-16", "utf-32", "ucs-2", "unicode-1-1-utf-7", "cp037"]) {
      const out = scrub(enc(`${head}Subject: =?${cs}?B?${btoa(u16le(LINK))}?=\r\n\r\nhi\r\n`), "message/rfc822", "zztest.eml");
      expect(out, cs).toContain(`Subject: ${LINK_WITHHELD}\r\n`);
    }
    const ok = scrub(enc(`${head}Subject: =?iso-8859-1?Q?Caf=E9_ZZTEST?=\r\n\r\nhi\r\n`), "message/rfc822", "zztest.eml");
    expect(ok).toContain("Subject: =?iso-8859-1?Q?Caf=E9_ZZTEST?=");
  });

  it("2: vCard 2.1 bare QUOTED-PRINTABLE, BASE64 and B parameters are decoded and checked", () => {
    const qp = [...LINK].map((c) => `=${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`).join("");
    for (const line of [`NOTE;QUOTED-PRINTABLE:${qp}`, `NOTE;CHARSET=UTF-8;QUOTED-PRINTABLE:${qp}`, `NOTE;BASE64:${btoa(LINK)}`, `NOTE;B:${btoa(LINK)}`]) {
      const vcf = `BEGIN:VCARD\r\nVERSION:2.1\r\nN:ZZTEST\r\n${line}\r\nEND:VCARD\r\n`;
      const out = scrub(enc(vcf), "text/x-vcard", "zztest.vcf");
      expect(out, line).toContain(`:${LINK_WITHHELD}\r\n`);
      expect(out).not.toContain(qp);
    }
  });

  it("3: a decoded part whose text would start an enclosing boundary (and so a part of its own) is withheld", () => {
    const injected = `hello\r\n--outer\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${LINK.replace(/\//g, "=2F")}\r\n`;
    const mail = `${head}Content-Type: multipart/mixed; boundary=outer\r\n\r\n--outer\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(injected)}\r\n--outer--\r\n`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    expect(out).toContain("withheld");
    expect(out).not.toContain("=2F");
    expect(out.match(/^--outer/gm)).toHaveLength(2);
  });

  it("4: two Content-Type or two Content-Transfer-Encoding fields withhold the entity", () => {
    for (const twice of [
      "Content-Type: text/plain\r\nContent-Transfer-Encoding: 7bit\r\nContent-Transfer-Encoding: base64\r\n",
      "Content-Type: text/plain\r\nContent-Type: application/octet-stream\r\n",
    ]) {
      const out = scrub(enc(`${head}${twice}\r\n${btoa(LINK)}\r\n`), "message/rfc822", "zztest.eml");
      expect(out).toContain("withheld");
      expect(out).not.toContain(btoa(LINK));
    }
  });

  it("6: a root link after a written-out line break or tab (calendar text, JSON) is withheld", () => {
    expect(withholdSigninLinks("DESCRIPTION:Scan here:\\n/d/ZZTESTtok01")).toBe(`DESCRIPTION:Scan here:\\n${LINK_WITHHELD}`);
    expect(withholdSigninLinks(JSON.stringify({ note: "Scan here:\n/d/ZZTESTtok01\tand\t/c/ZZTESTcal01" }))).toBe(`{"note":"Scan here:\\n${LINK_WITHHELD}\\tand\\t${LINK_WITHHELD}"}`);
    const ics = `BEGIN:VCALENDAR\r\nDESCRIPTION:Scan here:\\n/d/ZZTESTtok01\r\nEND:VCALENDAR\r\n`;
    expect(scrub(enc(ics), "text/calendar", "zztest.ics")).toContain(`Scan here:\\n${LINK_WITHHELD}\r\n`);
    // A word that merely ends in n, r or t still glues: "plan/d/1" is not a link.
    expect(withholdSigninLinks("plan/d/1 and part/c/2")).toBe("plan/d/1 and part/c/2");
  });
});

describe("review of #1721, round 2", () => {
  const head = "From: zztest@zztest.invalid\r\nMIME-Version: 1.0\r\n";
  const send = (bytes: Uint8Array, mimeType: string, fileName: string) => filePart({ bytes, mimeType, fileName, uriKind: "zztest", uriId: "1", part: 1, callFor: () => "" });

  it("1a: an upper-case \\N (also split across a calendar fold) starts a line", () => {
    expect(withholdSigninLinks("Scan here:\\N/d/ZZTESTtok01")).toBe(`Scan here:\\N${LINK_WITHHELD}`);
    const ics = "BEGIN:VCALENDAR\r\nDESCRIPTION:Scan here:\\\r\n N/d/ZZTESTtok01\r\nEND:VCALENDAR\r\n";
    expect(scrub(enc(ics), "text/calendar", "zztest.ics")).not.toContain("ZZTESTtok");
  });

  it("1b: \\uXXXX escapes are decoded before matching", () => {
    const u = (t: string): string => t.replace(/[/:]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`);
    expect(withholdSigninLinks(`see ${u(LINK)} ok`)).toBe(`see ${LINK_WITHHELD} ok`);
    expect(withholdSigninLinks('{"note":"Scan\\u000a/d/ZZTESTtok01"}')).not.toContain("ZZTESTtok");
    expect(withholdSigninLinks("C:\\\\Users\\\\zztest\\\\notes.txt")).toBe("C:\\\\Users\\\\zztest\\\\notes.txt");
  });

  it("1c: HTML character references are decoded before matching", () => {
    for (const spelled of [
      LINK.replace(/\//g, "&#x2F;"),
      LINK.replace(/\//g, "&#47;"),
      LINK.replace(/\//g, "&sol;").replace(":", "&colon;"),
      "/d&#47ZZTESTtok01",
    ]) {
      expect(withholdSigninLinks(`<p>${spelled}</p>`), spelled).not.toContain("ZZTEST");
    }
    expect(withholdSigninLinks('<a href="/scm/a?b=1&amp;c=2">Tom &amp; Jerry</a>')).toBe('<a href="/scm/a?b=1&amp;c=2">Tom &amp; Jerry</a>');
  });

  it("2a: header names with spaces before the colon, and folded header values, are read", () => {
    for (const cte of ["Content-Transfer-Encoding : base64", "Content-Transfer-Encoding:\r\n base64", "Content-Transfer-Encoding\t:\r\n\tbase64"]) {
      const out = scrub(enc(`${head}Content-Type : text/plain\r\n${cte}\r\n\r\n${btoa(`go ${LINK}`)}\r\n`), "message/rfc822", "zztest.eml");
      expect(out, cte).toContain(`go ${LINK_WITHHELD}`);
      expect(out).not.toContain(btoa(`go ${LINK}`));
    }
  });

  it("2b: an mbox of one message is read as mail; one of several is refused", async () => {
    const msg = `${head}Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(`go ${LINK}`)}\r\n`;
    const one = scrub(enc(`From zztest@zztest.invalid Mon Dec 14 10:00:00 2026\r\n${msg}`), "application/octet-stream", "zztest.dat");
    expect(one).toContain(`go ${LINK_WITHHELD}`);
    const two = await send(enc(`From a Mon Dec 14 2026\r\n${msg}\r\nFrom b Mon Dec 14 2026\r\n${msg}`), "application/mbox", "zztest.mbox");
    expect(two).toMatchObject({ ok: false, status: 422 });
    expect(JSON.stringify(two)).toContain("mailbox of several messages");
  });

  it("3: an unknown binary holding a link is refused (422), never rewritten; over 2 MB it is not called a text file", async () => {
    const bin = new Uint8Array([0, 1, 2, 0, ...enc(` ${LINK} `), 0, 255]);
    const r = await send(bin, "application/octet-stream", "zztest.bin");
    expect(r).toMatchObject({ ok: false, status: 422 });
    expect(JSON.stringify(r)).toContain("not text but holds a sign-in link");
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big[1] = 200;
    const b = await send(big, "application/octet-stream", "zztest.bin");
    expect(b).toMatchObject({ ok: false, status: 413 });
    expect(JSON.stringify(b)).not.toContain("text file");
    expect(JSON.stringify(b)).toContain("no known type");
  });

  it("NIT: NULs and no view: UTF-32 and a mail part in utf-32 are checked with the NULs taken out", () => {
    const u32 = (t: string): Uint8Array => new Uint8Array([...t].flatMap((c) => [c.charCodeAt(0), 0, 0, 0]));
    expect(withoutSigninLinks(u32(`note ${LINK}`), "application/octet-stream", "zztest.dat")).toBe("binary-link");
    expect(withoutSigninLinks(u32(`note ${LINK}`), "text/plain", "zztest.txt")).toBe("unreadable");
    const part = latin1(u32(`go ${LINK}`));
    const mail = `${head}Content-Type: text/plain; charset=utf-32\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(part)}\r\n`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    expect(out).toContain("withheld");
    expect(out).not.toContain(btoa(part));
  });

  it('NIT: vCard ENCODING="BASE64" (quoted) is decoded and checked', () => {
    const vcf = `BEGIN:VCARD\r\nVERSION:3.0\r\nN:ZZTEST\r\nNOTE;ENCODING="BASE64":${btoa(LINK)}\r\nEND:VCARD\r\n`;
    expect(scrub(enc(vcf), "text/vcard", "zztest.vcf")).toContain(`NOTE;ENCODING="BASE64":${LINK_WITHHELD}\r\n`);
  });

  it("NIT: mail with lone-CR line breaks keeps its body and decodes it", () => {
    const mail = `From: zztest@zztest.invalid\rMIME-Version: 1.0\rContent-Type: text/plain\rContent-Transfer-Encoding: base64\r\r${btoa(`go ${LINK}`)}\r`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    expect(out).toContain(`go ${LINK_WITHHELD}`);
    expect(out).toContain("From: zztest@zztest.invalid");
  });
});

describe("review of #1721, round 3", () => {
  const head = "From: zztest@zztest.invalid\r\nMIME-Version: 1.0\r\n";
  const u16le = (t: string): number[] => [...t].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]);
  const u32le = (t: string): number[] => [...t].flatMap((c) => [c.charCodeAt(0), 0, 0, 0]);

  it("1: UTF-32 LE with its byte-order mark is checked (as text/plain, octet-stream, and a utf-32 mail part)", () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0, 0, ...u32le(`note ${LINK}`)]);
    expect(withoutSigninLinks(bytes, "text/plain", "zztest.txt")).toBe("unreadable");
    expect(withoutSigninLinks(bytes, "application/octet-stream", "zztest.dat")).toBe("binary-link");
    const part = latin1(bytes);
    const out = scrub(enc(`${head}Content-Type: text/plain; charset=utf-32\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(part)}\r\n`), "message/rfc822", "zztest.eml");
    expect(out).toContain("withheld");
    expect(out).not.toContain(btoa(part));
  });

  it("2: NULs past the first 8 KB are checked too (UTF-16 after 9000 bytes of ASCII)", () => {
    const bytes = new Uint8Array([...enc(`${"a".repeat(9000)}\n`), ...u16le(`go ${LINK}`)]);
    expect(withoutSigninLinks(bytes, "text/plain", "zztest.txt")).toBe("unreadable");
    expect(withoutSigninLinks(bytes, "application/octet-stream", "zztest.dat")).toBe("binary-link");
  });

  it("3: long words with escapes of other characters (Python ensure_ascii Chinese, RTF) are kept; ASCII escapes are not", () => {
    const chinese = "\\u6211\\u4eec".repeat(1900);
    expect(chinese.length).toBeGreaterThan(8 * 1024);
    expect(withholdSigninLinks(`{"note":"${chinese}"}`)).toBe(`{"note":"${chinese}"}`);
    const rtf = "\\'e9\\'e8\\'ea".repeat(1000);
    expect(withholdSigninLinks(`x ${rtf} y`)).toBe(`x ${rtf} y`);
    const ents = "&#25105;&#20204;".repeat(700);
    expect(withholdSigninLinks(`x ${ents} y`)).toBe(`x ${ents} y`);
    for (const hidden of ["\\u002f", "\\x2f", "&#47;", "&#x2f;"]) {
      expect(withholdSigninLinks(`x ${"a".repeat(9000)}${hidden}d y`), hidden).toBe(`x ${LINK_WITHHELD} y`);
    }
  });

  it("4: mail of more than MAX_MAIL_PARTS parts is refused whole (8-level nesting then a flood of boundary lines)", async () => {
    let open = "";
    for (let i = 0; i < 8; i++) open += `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`;
    const mail = enc(head + open + "\n--b7".repeat(200_000));
    expect(withoutSigninLinks(mail, "message/rfc822", "zztest.eml")).toBe("too-many-parts");
    const r = await filePart({ bytes: mail, mimeType: "message/rfc822", fileName: "zztest.eml", uriKind: "zztest", uriId: "1", part: 1, callFor: () => "" });
    expect(r).toMatchObject({ ok: false, status: 422 });
  });

  it("5: mail is found after a UTF-8 mark or blank lines, and past 8 KB of headers, under any name", () => {
    const body = `Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(`go ${LINK}`)}\r\n`;
    for (const [label, mail] of [
      ["mark", `\xef\xbb\xbf${head}${body}`],
      ["blank lines", `\r\n\r\n${head}${body}`],
      ["long headers", `${head}${"X-Zztest-Trace: ".concat("a".repeat(70), "\r\n").repeat(200)}${body}`],
    ]) {
      const out = scrub(latin1Bytes(mail), "application/octet-stream", "zztest.dat");
      expect(out, label).toContain(`go ${LINK_WITHHELD}`);
      expect(out, label).not.toContain(btoa(`go ${LINK}`));
    }
  });

  it("6: links split by <wbr>, soft hyphens and zero-width characters are withheld", () => {
    for (const split of [
      `${SITE}/<wbr>invite/<wbr>${TOKEN}`,
      `${SITE}/in&shy;vite/${TOKEN}`,
      `${SITE}/in&#8203;vite/${TOKEN}`,
      `${SITE}/in​vite/${TOKEN}`,
      `${SITE}/in‌vite/${TOKEN}`,
      `${SITE}/in‍vite/${TOKEN}`,
      `${SITE}/in⁠vite/${TOKEN}`,
      `${SITE}/in­vite/${TOKEN}`,
    ]) {
      expect(withholdSigninLinks(`<p>Join: ${split} now</p>`), JSON.stringify(split)).not.toContain(TOKEN);
    }
    expect(withholdSigninLinks("<p>long­word /scm/x</p>")).toBe("<p>long­word /scm/x</p>");
  });

  it("NIT: more undecoded forms are decoded", () => {
    for (const form of [
      LINK.replace(/\//g, "\\u{2F}"),
      LINK.replace(/\//g, "\\2f "),
      LINK.replace(/\//g, "\\00002f"),
      LINK.replace(/\//g, "\\57"),
      LINK.replace(/\//g, "&#00000047;"),
      LINK.replace(/\//g, "%u002F"),
      `\\invite\\${TOKEN}`,
      `//invite//${TOKEN}`,
      LINK.replace(/\//g, "／"),
    ]) {
      expect(withholdSigninLinks(`x ${form} y`), form).not.toContain(TOKEN);
    }
  });

  it("NIT: \\f \\v \\b written out start a line before a root link", () => {
    for (const e of ["\\f", "\\v", "\\b"]) expect(withholdSigninLinks(`Scan:${e}/d/ZZTESTtok123`), e).not.toContain("ZZTESTtok123");
  });

  it("NIT: two boundary parameters withhold the entity", () => {
    const mail = `${head}Content-Type: multipart/mixed; boundary=a; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(LINK)}\r\n--b--\r\n`;
    const out = scrub(enc(mail), "message/rfc822", "zztest.eml");
    expect(out).toContain("withheld");
    expect(out).not.toContain(btoa(LINK));
  });

  it("NIT: a quoted colon in a card parameter does not hide a base64 value; lone-CR and BEGIN-less calendars are unfolded", () => {
    const vcf = `BEGIN:VCARD\r\nNOTE;X-A="a:b";ENCODING=b:${btoa(LINK)}\r\nEND:VCARD\r\n`;
    expect(scrub(enc(vcf), "text/vcard", "zztest.vcf")).not.toContain(btoa(LINK));
    const cr = `BEGIN:VCALENDAR\rDESCRIPTION:${LINK.slice(0, 30)}\r ${LINK.slice(30)}\rEND:VCALENDAR\r`;
    expect(scrub(enc(cr), "text/calendar", "zztest.ics")).not.toContain(TOKEN);
    const bare = `DESCRIPTION:${LINK.slice(0, 30)}\r\n ${LINK.slice(30)}\r\n`;
    expect(scrub(enc(bare), "text/plain", "zztest.txt")).not.toContain(TOKEN);
  });

  it("NIT: text data: URIs are decoded (body and vCard 4)", () => {
    const uri = `data:text/html;base64,${btoa(`<a href="${LINK}">x</a>`)}`;
    expect(withholdSigninLinks(`<iframe src="${uri}"></iframe>`)).not.toContain(btoa(`<a href="${LINK}">x</a>`));
    expect(scrub(enc(`BEGIN:VCARD\r\nVERSION:4.0\r\nNOTE:${uri}\r\nEND:VCARD\r\n`), "text/vcard", "zztest.vcf")).not.toContain("base64,");
  });

  it("NIT: no false positives on base64 font data with +/d/ or on addresses like Jalan /B/2 and Unit /d/12A", () => {
    const font = `"${"QUJD+/d/xyzABCDEFGH0123/c/abcdefgh9+".repeat(400)}"`;
    expect(withholdSigninLinks(font)).toBe(font);
    expect(withholdSigninLinks("Lot 3, Jalan /B/2, Unit /d/12A, Taman ZZTEST")).toBe("Lot 3, Jalan /B/2, Unit /d/12A, Taman ZZTEST");
    expect(withholdSigninLinks(`${SITE}/d/12A`)).toBe(LINK_WITHHELD);
  });
});

describe("review of #1721, round 4", () => {
  const head = "From: ZZTEST Sender <zztest@zztest.invalid>\r\nSubject: ZZTEST\r\nMIME-Version: 1.0\r\n";

  it("M1: CSS escapes ended by a space are joined without one callback per escape", () => {
    expect(withholdSigninLinks(`go ${SITE}\\2f invite\\2f ${TOKEN}`)).not.toContain(TOKEN);
    expect(withholdSigninLinks(`go ${SITE}\\2f​ invite\\2f ${TOKEN}`)).not.toContain(TOKEN);
    const many = "\\2f a".repeat(200_000);
    expect(typeof withholdSigninLinks(many)).toBe("string");
    expect(withholdSigninLinks("a \\2f b")).toBe("a \\2f b");
  });

  it("S1: an octal escape followed by a hex letter is read both ways", () => {
    for (const s of [`${SITE}\\57reset\\57abcdef0123456789xyz`, `${SITE}\\057reset\\057abcdef0123456789xyz`, `${SITE}\\57invite\\57${TOKEN}`]) {
      expect(withholdSigninLinks(`see ${s}`), s).toBe(`see ${LINK_WITHHELD}`);
    }
    expect(withholdSigninLinks("price \\57a and \\057abc")).toBe("price \\57a and \\057abc");
  });

  it("S2: more invisible characters and their references are taken out", () => {
    const marks = ["﻿", "‎", "‏", "᠎", "⁡", "⁢", "⁣", "⁤", "͏", "&zwnj;", "&zwj;", "&ZeroWidthSpace;", "&NoBreak;", "&#8206;", "&#x200F;", "&#x2063;", "&#847;"];
    for (const mark of marks) {
      expect(withholdSigninLinks(`go ${SITE}/in${mark}vite/${TOKEN} now`), JSON.stringify(mark)).toBe(`go ${LINK_WITHHELD} now`);
    }
    expect(withholdSigninLinks("﻿plain text")).toBe("﻿plain text");
    expect(withholdSigninLinks(`﻿go ${SITE}/in‎vite/${TOKEN}`)).toBe(`﻿go ${LINK_WITHHELD}`);
  });

  it("S3: a bare host or //host before a root link is a link without a scheme", () => {
    for (const s of ["erp.zztest.invalid/d/0123456789", "//erp.zztest.invalid/d/0123456789", "zztest.com/b/ZZTEST0123456789abcdefghijklmnopqr", "erp.zztest.invalid:8443/c/ZZTEST0123456789abcdefghijklmnopqr"]) {
      expect(withholdSigninLinks(`Scan ${s} today`), s).not.toContain("0123456789");
    }
    expect(withholdSigninLinks("v1.2/d/0123456789")).toBe("v1.2/d/0123456789");
    for (const code of ["`${hhmm}:[0-5]\\\\d\\\\.\\\\d{${args.precision}}`", "/\\bsemver\\b/i.test(process.env.NODE_DEBUG)"]) {
      expect(withholdSigninLinks(code), code).toBe(code);
    }
  });

  it("N3: a path-only one-letter link needs a token of 10 or more characters", () => {
    expect(withholdSigninLinks("Lot /c/ABCDEFGH, Taman ZZTEST")).toBe("Lot /c/ABCDEFGH, Taman ZZTEST");
    expect(withholdSigninLinks("Scan /d/ZZTEST0123")).toBe(`Scan ${LINK_WITHHELD}`);
  });

  it("N2: mail after lines of spaces, in UTF-16, and with no blank line in 256 KB", () => {
    const body = `${head}Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(`go ${LINK}`)}\r\n`;
    expect(scrub(enc(` \t\r\n  \r\n${body}`), "application/octet-stream", "zztest.txt")).not.toContain("invite");
    for (const big of [false, true]) {
      const s = `﻿${body}`;
      const wide = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) {
        wide[i * 2 + (big ? 1 : 0)] = s.charCodeAt(i) & 0xff;
        wide[i * 2 + (big ? 0 : 1)] = s.charCodeAt(i) >> 8;
      }
      const out = withoutSigninLinks(wide, "message/rfc822", "zztest.eml");
      if (typeof out === "string") throw new Error(out);
      const text = new TextDecoder(big ? "utf-16be" : "utf-16le").decode(out);
      expect(text.startsWith("From: ZZTEST"), String(big)).toBe(true);
      expect(text).not.toContain(btoa(`go ${LINK}`));
    }
    const plain = `﻿${head}Subject: ZZTEST\r\n\r\nhello\r\n`;
    const le = new Uint8Array(plain.length * 2);
    for (let i = 0; i < plain.length; i++) le[i * 2] = plain.charCodeAt(i) & 0xff;
    le[1] = 0xfe;
    expect(withoutSigninLinks(le, "message/rfc822", "zztest.eml")).toBe(le);
    const noBlank = `${head}X-ZZTEST: ${"a".repeat(300 * 1024)}\r\nContent-Type: text/plain\r\n${btoa(`go ${LINK}`)}\r\n`;
    expect(withoutSigninLinks(enc(noBlank), "message/rfc822", "zztest.eml")).toBe("unreadable");
  });
});

describe("follow-up to #1721", () => {
  const head = "From: ZZTEST Sender <zztest@zztest.invalid>\r\nSubject: ZZTEST\r\nMIME-Version: 1.0\r\n";

  it("1: every default-ignorable character, U+FFF9-FFFB and their references are taken out", () => {
    const marks = [
      "\ufe00", "\ufe0f", "\u{e0001}", "\u{e0041}", "\u{e007f}", "\u115f", "\u1160", "\u3164", "\uffa0", "\u061c",
      "\u202a", "\u202e", "\u2066", "\u2069", "\u180b", "\u180d", "\u{1d173}", "\ufff9", "\ufffb",
      "&shy", "&#xFE0F;", "&#65024;", "&#917505;", "&#x115f;", "&#x202E;", "&#8297;", "&NegativeThinSpace;", "&InvisibleTimes;",
    ];
    for (const mark of marks) {
      expect(withholdSigninLinks(`go ${SITE}/in${mark}vite/${TOKEN} now`), JSON.stringify(mark)).toBe(`go ${LINK_WITHHELD} now`);
    }
    expect(withholdSigninLinks(`<p>${SITE}/in&#47;vite</p>`)).toBe(`<p>${SITE}/in&#47;vite</p>`);
  });

  it("2: only the word that hides a link changes", () => {
    expect(withholdSigninLinks(`C:\\temp\\abc def\\ ${SITE}/invite/${TOKEN}`)).toBe(`C:\\temp\\abc def\\ ${LINK_WITHHELD}`);
    const around = "Hi \u{1f469}\u200d\u{1f4bb} \u200fZZTEST\u200e \u2066ZZTEST\u2069 \\2f a";
    expect(withholdSigninLinks(`${around} go ${SITE}/in\u200bvite/${TOKEN} ${around}`)).toBe(`${around} go ${LINK_WITHHELD} ${around}`);
    expect(withholdSigninLinks("x\\57invite\\57abc rest")).toMatch(/ rest$/);
    expect(withholdSigninLinks(`${SITE}\\57invite\\57${TOKEN}\\2f rest`)).toBe(`${LINK_WITHHELD} rest`);
    // Joined only across the CSS space: the joined word goes.
    expect(withholdSigninLinks(`go ${SITE}\\2f invite\\2f ${TOKEN} rest`)).toBe(`go ${LINK_WITHHELD} rest`);
    expect(withholdSigninLinks(`\ufeffgo ${SITE}/in\u200evite/${TOKEN}`)).toBe(`\ufeffgo ${LINK_WITHHELD}`);
  });

  it("3a: a bare host by IP, localhost, [::1], a trailing dot or punycode counts", () => {
    for (const host of ["192.168.1.10:8080", "localhost:3000", "[::1]:8080", "erp.zztest.com.", "erp.zztest.xn--p1ai", "//10.0.0.5"]) {
      expect(withholdSigninLinks(`Scan ${host}/d/ZZTEST0123 now`), host).not.toContain("ZZTEST0123");
    }
  });

  it("3b: script property chains and regular expressions are not links", () => {
    for (const code of ["window.innerWidth/d/2", "if (/\\d/.test(valueZZTEST)) x()", "/\\d/.test(ZZTEST_value)"]) {
      expect(withholdSigninLinks(code), code).toBe(code);
    }
    expect(withholdSigninLinks("Scan /d/ZZTEST0123")).toBe(`Scan ${LINK_WITHHELD}`);
  });

  it("3c: the 256 KB header rule is only for text that starts like mail", () => {
    const log = `Level: info\r\nStatus: ok\r\n${"Key: value\r\n".repeat(30_000)}`;
    expect(log.length).toBeGreaterThan(256 * 1024);
    expect(scrub(enc(log), "application/octet-stream", "zztest.log")).toBe(log);
    expect(scrub(enc(`${log}go ${LINK}\r\n`), "application/octet-stream", "zztest.log")).not.toContain(TOKEN);
    const mail = `${head}${"X-ZZTEST: value\r\n".repeat(20_000)}`;
    expect(withoutSigninLinks(enc(mail), "message/rfc822", "zztest.eml")).toBe("unreadable");
  });

  it("3d: a line of only spaces ends mail headers when finding, refusing and reading mail", () => {
    const body = `${head}Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n \t\r\n${btoa(`go ${LINK}`)}\r\n`;
    expect(scrub(enc(body), "application/octet-stream", "zztest.txt")).not.toContain(btoa(`go ${LINK}`));
    expect(scrub(enc(body), "message/rfc822", "zztest.eml")).not.toContain(btoa(`go ${LINK}`));
  });
});

describe("follow-up to #1721, review", () => {
  const head = "From: ZZTEST Sender <zztest@zztest.invalid>\r\nSubject: ZZTEST\r\nMIME-Version: 1.0\r\n";

  it("1: a bare host in any case counts, also hidden or folded", () => {
    const tok = "ABCDEFGHJK";
    for (const host of ["Erp.zztest.my", "erp.zztest.Com", "ERP.ZZTEST.COM", "u:p@Erp.Zztest.com"]) {
      expect(withholdSigninLinks(`Scan ${host}/d/${tok} now`), host).not.toContain(tok);
    }
    expect(withholdSigninLinks("Erp.Zztest.com/track/abc")).not.toContain("track");
    for (const hidden of [`Erp.zztest.my/d\u200b/${tok}`, `Erp.zztest.my/d<wbr>/${tok}`, `Erp.zztest.my&#47;d&#47;${tok}`, `Erp.zztest.my%2Fd%2F${tok}`, `Erp.zztest.my\\/d\\/${tok}`]) {
      expect(withholdSigninLinks(`Scan ${hidden} now`), hidden).not.toContain(tok);
    }
    const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDESCRIPTION:Scan Erp.Zztest.my/d/\r\n ${tok}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    expect(scrub(enc(ics), "text/calendar", "zztest.ics")).not.toContain(tok);
    expect(withholdSigninLinks("window.innerWidth/d/2")).toBe("window.innerWidth/d/2");
  });

  it("2: mail headers padded past 256 KB are refused whatever header comes first", () => {
    const pad = "X-Pad: ZZTEST\r\n".repeat(20_000);
    for (const first of ["Content-Type: text/plain\r\n", "MIME-Version: 1.0\r\n", "Content-Transfer-Encoding: base64\r\n", "Date: Mon, 14 Dec 2026 10:00:00 +0800\r\n", "X-ZZTEST: 1\r\n"]) {
      for (const cte of ["base64", "quoted-printable"]) {
        const body = cte === "base64" ? btoa(`go ${LINK}`) : `go ${LINK.replace(/\//g, "=2F")}`;
        const mail = `${first}${pad}Content-Transfer-Encoding: ${cte}\r\n\r\n${body}\r\n`;
        for (const [mime, name] of [["message/rfc822", "zztest.eml"], ["text/plain", "zztest.txt"], ["application/octet-stream", "zztest.txt"]]) {
          const out = withoutSigninLinks(enc(mail), mime, name);
          expect(typeof out === "string" ? out : latin1(out), `${first} ${cte} ${name}`).not.toContain(body);
        }
      }
    }
    const log = `Level: info\r\nNote: Content-Transfer-Encoding: base64\r\n${"Key: value\r\n".repeat(30_000)}`;
    expect(scrub(enc(log), "application/octet-stream", "zztest.log")).toBe(log);
    expect(head).toContain("From:");
  });

  it("3: any top-level domain, and labels with _, count", () => {
    for (const host of ["erp.zztest.design", "erp.zztest.studio", "zztest.construction", "zztest.furniture", "erp_1.zztest.com"]) {
      expect(withholdSigninLinks(`Scan ${host}/d/ABCDEFGHJK now`), host).not.toContain("ABCDEFGHJK");
    }
  });
});

describe("follow-up to #1721, re-review", () => {
  it("MUST-FIX: MIME headers after an unknown first header, padded past 256 KB, are refused", () => {
    const pad = "X-Pad: ZZTEST\n".repeat(22_000);
    for (const first of ["Foo: bar", "Thread-Topic: ZZTEST", "Importance: high", "Content-Language: en-US"]) {
      for (const cte of ["base64", "quoted-printable"]) {
        for (const eol of ["\r\n", "\n", "\r"]) {
          for (const bom of ["", "\ufeff"]) {
            const body = cte === "base64" ? btoa(`go ${LINK}`) : `go ${LINK.replace(/\//g, "=2F")}`;
            const mail = `${bom}${first}\nMIME-Version: 1.0\nContent-Type: text/plain\n${pad}Content-Transfer-Encoding: ${cte}\n\n${body}\n`.replace(/\n/g, eol);
            for (const [mime, name] of [["message/rfc822", "zztest.eml"], ["text/plain", "zztest.txt"], ["", "zztest"]]) {
              const out = withoutSigninLinks(enc(mail), mime, name);
              expect(typeof out === "string" ? out : latin1(out), `${first} ${cte} ${JSON.stringify(eol)} ${bom.length} ${name}`).not.toContain(body);
            }
          }
        }
      }
    }
  });

  it("SHOULD-FIX: a top-level domain in any mix of case counts", () => {
    for (const host of ["erp.zztest.coM", "Erp.Zztest.cOm", "erp.zztest.cOM", "erp.zztest.COm", "erp.zztest.CoM", "erp.zztest.coM.", "erp.zztest.cOm:8443", "erp.zztest.com.mY"]) {
      expect(withholdSigninLinks(`Scan ${host}/d/ABCDEFGHJK now`), host).not.toContain("ABCDEFGHJK");
    }
    expect(withholdSigninLinks("Erp.Zztest.cOm/track/abc")).not.toContain("track");
    expect(withholdSigninLinks("Erp.Zztest.cOm/d\u200b/ABCDEFGHJK")).not.toContain("ABCDEFGHJK");
  });
});

describe("follow-up to #1721, third review", () => {
  const pad = "X-Pad: ZZTEST\r\n".repeat(20_000);
  const body = btoa(`go ${LINK}`);
  const mail = `Foo: bar\r\n${pad}MIME-Version: 1.0\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}\r\n`;
  const utf16 = (s: string): Uint8Array => {
    const b = new Uint8Array(2 + s.length * 2);
    b[0] = 0xff;
    b[1] = 0xfe;
    for (let i = 0; i < s.length; i++) b[2 + i * 2] = s.charCodeAt(i);
    return b;
  };

  it("declared mail with no blank line in 256 KB is refused, also in UTF-16", () => {
    expect(withoutSigninLinks(enc(mail), "message/rfc822", "zztest.eml")).toBe("unreadable");
    expect(withoutSigninLinks(enc(mail), "application/octet-stream", "zztest.eml")).toBe("unreadable");
    expect(withoutSigninLinks(utf16(mail), "message/rfc822", "zztest.eml")).toBe("unreadable");
    const plain = `Foo: bar\r\n${pad}Note: ZZTEST\r\n`;
    expect(withoutSigninLinks(enc(plain), "message/rfc822", "zztest.eml")).toBe("unreadable");
  });

  it("the same text as .txt or untyped is refused when MIME-Version or an encoding comes after 256 KB", () => {
    for (const [mime, name] of [["text/plain", "zztest.txt"], ["", "zztest"], ["application/octet-stream", "zztest.bin"]]) {
      for (const text of [mail, mail.replace(/\r\n/g, "\n"), mail.replace(/\r\n/g, "\r"), mail.replace("MIME-Version: 1.0\r\nContent-Type: text/plain\r\n", ""), mail.replace("Content-Transfer-Encoding: base64\r\n", "").replace("Content-Type", "X-Type")]) {
        const out = withoutSigninLinks(enc(text), mime, name);
        expect(typeof out === "string" ? out : latin1(out), name).not.toContain(body);
      }
    }
    const log = `Foo: bar\r\n${pad}Note: ZZTEST go ${LINK}\r\n`;
    expect(scrub(enc(log), "text/plain", "zztest.txt")).toBe(log.replace(LINK, LINK_WITHHELD));
  });
});
