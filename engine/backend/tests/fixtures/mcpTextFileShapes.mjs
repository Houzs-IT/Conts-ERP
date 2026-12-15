// Adversarial text files for tests/mcpTextFiles.test.ts: each shape at a given size, with the type and name it is
// stored under. Plain JS so a child Node can build them without the test runner (ZZTEST data only).
const LINK = "https://erp.zztest.invalid/invite/ZZTESTtok3n0123456789";
const enc = (s) => new TextEncoder().encode(s);
const latin1Bytes = (s) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
};
const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const utf16 = (s, le, bom) => {
  const out = new Uint8Array(s.length * 2 + (bom ? 2 : 0));
  let o = 0;
  if (bom) (out[o++] = le ? 0xff : 0xfe), (out[o++] = le ? 0xfe : 0xff);
  for (let i = 0; i < s.length; i++) {
    const u = s.charCodeAt(i);
    out[o++] = le ? u & 0xff : u >> 8;
    out[o++] = le ? u >> 8 : u & 0xff;
  }
  return out;
};
const prose = `Dear ZZTEST, see ${LINK} and /scm/x?y=1 then more words here. `;
const head = "From: zztest@zztest.invalid\r\nSubject: ZZTEST\r\nMIME-Version: 1.0\r\n";
const qpLines = (s) => {
  const e = s.replace(/=/g, "=3D").replace(/\//g, "=2F");
  const out = [];
  for (let i = 0; i < e.length; i += 75) out.push(e.slice(i, i + 75));
  return out.join("=\r\n");
};
const b64Lines = (s) => btoa(s).replace(/.{76}/g, "$&\r\n");

export const SHAPES = {
  utf8Found: (n) => ({ bytes: enc(fill(prose, n)), mimeType: "application/octet-stream", fileName: "zztest.dat" }),
  latin1: (n) => ({ bytes: latin1Bytes(fill(`Caf\xe9 \xa3 ${prose}`, n)), mimeType: "text/plain", fileName: "zztest.txt" }),
  utf16Bom: (n) => ({ bytes: utf16(fill(prose, n / 2 - 1), true, true), mimeType: "application/octet-stream", fileName: "zztest.dat" }),
  utf16Nul: (n) => ({ bytes: utf16(fill(prose, n / 2), false, false), mimeType: "application/octet-stream", fileName: "zztest.dat" }),
  emlQp: (n) => {
    const h = `${head}Content-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n`;
    return { bytes: enc(h + qpLines(fill(prose, Math.floor((n - h.length) / 1.3)))), mimeType: "message/rfc822", fileName: "zztest.eml" };
  },
  emlBase64: (n) => {
    const h = `${head}Content-Type: text/html\r\nContent-Transfer-Encoding: base64\r\n\r\n`;
    return { bytes: enc(h + b64Lines(fill(`<p><a href="${LINK}">x</a></p>`, Math.floor(((n - h.length) * 3) / 4.2)))), mimeType: "application/octet-stream", fileName: "zztest.dat" };
  },
  emlManyParts: (n) => {
    const part = `--zz\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(LINK)}\r\n`;
    const h = `${head}Content-Type: multipart/mixed; boundary=zz\r\n\r\n`;
    return { bytes: enc(h + fill(part, n - h.length - 12) + "\r\n--zz--\r\n"), mimeType: "message/rfc822", fileName: "zztest.eml" };
  },
  emlBoundaryLabels: (n) => {
    const h = `${head}Content-Type: multipart/mixed; boundary=z\r\n\r\n--z\r\nContent-Type: text/plain\r\n\r\n`;
    return { bytes: enc(h + fill("--zz--z-z--zzz\r\n--z-\r\n", n - h.length)), mimeType: "message/rfc822", fileName: "zztest.eml" };
  },
  emlNested: (n) => {
    let s = `Content-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qpLines(fill(prose, Math.floor(n / 2)))}\r\n`;
    for (let i = 0; i < 12; i++) s = `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n${s}--b${i}--\r\n`;
    return { bytes: enc(head + s), mimeType: "message/rfc822", fileName: "zztest.eml" };
  },
  emlNestedFlood: (n) => {
    let open = "";
    for (let i = 0; i < 8; i++) open += `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`;
    return { bytes: enc(head + open + fill("\n--b7", n - head.length - open.length)), mimeType: "message/rfc822", fileName: "zztest.eml" };
  },
  emlHeaderWords: (n) => {
    const w = `=?utf-8?B?${btoa("ZZTEST ")}?= `;
    return { bytes: enc(`${head}Subject: ${fill(w + "\r\n ", n - head.length - 20)}\r\n\r\nhi\r\n`), mimeType: "message/rfc822", fileName: "zztest.eml" };
  },
  icsFolds: (n) => {
    const h = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDESCRIPTION:";
    return { bytes: enc(h + fill(prose, Math.floor((n - h.length - 40) / 1.05)).replace(/.{73}/g, "$&\r\n ") + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"), mimeType: "text/calendar", fileName: "zztest.ics" };
  },
  vcfQpLong: (n) => {
    const h = "BEGIN:VCARD\r\nVERSION:2.1\r\nNOTE;ENCODING=QUOTED-PRINTABLE:";
    return { bytes: enc(h + qpLines(fill(prose, Math.floor((n - h.length) / 1.3))) + "\r\nEND:VCARD\r\n"), mimeType: "text/vcard", fileName: "zztest.vcf" };
  },
  hostLabels: (n) => ({ bytes: enc(`https://${fill("a.", n - 20)}/invite/x`), mimeType: "text/plain", fileName: "zztest.txt" }),
  runEquals: (n) => ({ bytes: enc(fill("=", n)), mimeType: "message/rfc822", fileName: "zztest.eml" }),
  runPercent: (n) => ({ bytes: enc(fill("%25", n)), mimeType: "text/plain", fileName: "zztest.txt" }),
  runDashes: (n) => ({ bytes: enc(`${head}Content-Type: multipart/mixed; boundary=-\r\n\r\n${fill("-", n - 200)}`), mimeType: "message/rfc822", fileName: "zztest.eml" }),
  runNewlines: (n) => ({ bytes: enc(fill("\r\n", n)), mimeType: "message/rfc822", fileName: "zztest.eml" }),
  runEncodedWordStarts: (n) => ({ bytes: enc(`Subject: ${fill("=?", n - 20)}\r\n\r\n`), mimeType: "message/rfc822", fileName: "zztest.eml" }),
  runSlashes: (n) => ({ bytes: enc(fill("/d/", n)), mimeType: "text/plain", fileName: "zztest.txt" }),
  runBackslashSlash: (n) => ({ bytes: enc(fill("\\/", n)), mimeType: "text/plain", fileName: "zztest.txt" }),
  runPlus: (n) => ({ bytes: enc(fill("+/d/", n)), mimeType: "text/plain", fileName: "zztest.txt" }),
  runColonLines: (n) => ({ bytes: enc(`BEGIN:VCARD\r\n${fill("X;ENCODING=QUOTED-PRINTABLE:=\r\n", n - 30)}END:VCARD\r\n`), mimeType: "text/vcard", fileName: "zztest.vcf" }),
};
