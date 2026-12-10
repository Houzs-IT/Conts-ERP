/** An O2 line as the owner's report prints it: the item alone (finance, 10 Dec 2026: "just the item details").
 *  The stored description keeps who paid and the provider for finance; the report drops them:
 *    "Paid by the company, recovered from the owner: SERVICE CHARGE NOV26 (HPV-2611-082)" → "SERVICE CHARGE NOV26"
 *      (the voucher or receipt number too: owners do not know them)
 *    "Water Oct 2026 (Perbadanan Pengurusan Trion @ KL), paid by the owner"             → "Water Oct 2026"
 *    "Electricity Nov 2026 (Tenaga Nasional Berhad): the owner's own part"             → "Electricity Nov 2026"
 *  Anything else (typed by hand) prints as it is. */
export function o2Label(description: string): string {
  const recovered = /^Paid by the company, recovered from the owner:\s*/i;
  if (recovered.test(description.trim())) return description.trim().replace(recovered, '').replace(/\s*\([^()]*\)$/, '').trim();
  let s = description.trim();
  const billed = /(, paid by the owner|: the owner's own part)$/i.test(s);
  if (!billed) return s;
  s = s.replace(/(, paid by the owner|: the owner's own part)$/i, '');
  // The bill's provider, in brackets after "Water Oct 2026" (it may hold brackets of its own).
  const open = s.indexOf(' (');
  if (open > 0) {
    let depth = 0, end = -1;
    for (let i = open + 1; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')' && --depth === 0) { end = i; break; }
    }
    if (end > 0) s = s.slice(0, open) + s.slice(end + 1);
  }
  return s.trim();
}
