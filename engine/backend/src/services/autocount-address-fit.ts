export const AC_ADDRESS_LINE_MAX = 40;
export const AC_ADDRESS_LINES = 4;

export function fitAddressLines(
  lines: ReadonlyArray<string | null>,
): { lines: (string | null)[]; dropped: string | null } {
  const kept = lines.map((l) => (l == null ? null : l));
  if (kept.every((l) => (l ?? '').length <= AC_ADDRESS_LINE_MAX)) {
    return { lines: kept, dropped: null };
  }

  const words: string[] = [];
  for (const l of kept) for (const w of (l ?? '').split(' ')) if (w) words.push(w);

  const out: string[] = [];
  let current = '';
  const flush = () => { if (current) { out.push(current); current = ''; } };
  for (let i = 0; i < words.length; i += 1) {
    let w = words[i] as string;
    while (w.length > AC_ADDRESS_LINE_MAX) {
      flush();
      if (out.length >= AC_ADDRESS_LINES) break;
      out.push(w.slice(0, AC_ADDRESS_LINE_MAX));
      w = w.slice(AC_ADDRESS_LINE_MAX);
    }
    if (out.length >= AC_ADDRESS_LINES && !current) {
      return {
        lines: padLines(out),
        dropped: [w, ...words.slice(i + 1)].join(' ') || null,
      };
    }
    const next = current ? `${current} ${w}` : w;
    if (next.length <= AC_ADDRESS_LINE_MAX) { current = next; continue; }
    flush();
    if (out.length >= AC_ADDRESS_LINES) {
      return { lines: padLines(out), dropped: words.slice(i).join(' ') || null };
    }
    current = w;
  }
  flush();
  return { lines: padLines(out), dropped: null };
}

function padLines(out: readonly string[]): (string | null)[] {
  const four: (string | null)[] = [];
  for (let i = 0; i < AC_ADDRESS_LINES; i += 1) four.push(out[i] ?? null);
  return four;
}

export const tidy = (s: unknown): string | null => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v || null;
};

export function soInvoiceAddress(h: {
  address1?: unknown; address2?: unknown; address3?: unknown; address4?: unknown;
  city?: unknown; postcode?: unknown; customer_state?: unknown;
}): {
    InvAddr1: string | null;
    InvAddr2: string | null;
    InvAddr3: string | null;
    InvAddr4: string | null;
  } {
  const town = [tidy(h.postcode), tidy(h.city)].filter(Boolean).join(' ');
  const { lines } = fitAddressLines([
    tidy(h.address1),
    tidy(h.address2),
    tidy(h.address3) ?? (town || null),
    tidy(h.address4) ?? tidy(h.customer_state),
  ]);
  return {
    InvAddr1: lines[0] ?? null,
    InvAddr2: lines[1] ?? null,
    InvAddr3: lines[2] ?? null,
    InvAddr4: lines[3] ?? null,
  };
}

export function fitSoAddress(
  lines: ReadonlyArray<string | null>,
): { address1: string | null; address2: string | null; address3: string | null; address4: string | null } {
  const { lines: out } = fitAddressLines(lines);
  return {
    address1: out[0] ?? null,
    address2: out[1] ?? null,
    address3: out[2] ?? null,
    address4: out[3] ?? null,
  };
}
