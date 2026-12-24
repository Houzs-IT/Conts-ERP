import {
  CONVERT_LABEL, CONVERTED_METHOD, useAddedConvertSources, useConvertSources, useOrdersWithMoney,
  type ConvertPick, type ConvertSource,
} from "../vendor/scm/lib/so-money-queries";
import { fmtSen } from "../vendor/shared/format";

export type MobileConvertPrefill = { copyFrom: string; picks: ConvertPick[] };

type Opt = { value: string; label: string };

export const withConvertOption = (opts: readonly Opt[], offer: boolean): Opt[] =>
  offer && !opts.some((o) => o.value === CONVERT_LABEL) ? [...opts, { value: CONVERT_LABEL, label: CONVERT_LABEL }] : [...opts];

/** The body a converted row posts — the server fixes the paid day and the
    collector from the cancelled order's own payment, so nothing else is sent. */
export const convertedBody = (convertedFromDocNo: string, amountSen: number): Record<string, unknown> =>
  ({ method: CONVERTED_METHOD, convertedFromDocNo: convertedFromDocNo || null, amountSen });

export const rmInput = (sen: number): string => (sen / 100).toFixed(2);

export function useMobileConvertSources(p: { docNo?: string | null; phone?: string | null }): ConvertSource[] {
  const phone = (p.phone ?? "").trim();
  const saved = useConvertSources(p.docNo ?? null);
  const byPhone = useOrdersWithMoney(phone || null, !p.docNo && phone.length >= 6);
  return p.docNo ? saved.data?.sources ?? [] : byPhone.data?.orders ?? [];
}

export function ConvertSourceField({ sources: listed, value, onChange }: {
  sources: ConvertSource[];
  value: string;
  onChange: (docNo: string, remainingSen: number) => void;
}) {
  const picker = useAddedConvertSources(listed);
  const sources = picker.sources;
  const opts = value && !sources.some((s) => s.docNo === value) ? [{ docNo: value, remainingSen: 0, movableSen: 0, keepSen: 0 } as ConvertSource, ...sources] : sources;
  const addAnother = async () => { const src = await picker.add(); if (src) onChange(src.docNo, src.movableSen); };
  return (
    <div className="fld">
      <span className="fld-l">Order the money comes from</span>
      <select className="fld-i" value={value} aria-label="Cancelled order"
        onChange={(e) => { const s = opts.find((o) => o.docNo === e.target.value); onChange(e.target.value, s?.movableSen ?? 0); }}>
        <option value="">— Order the money comes from —</option>
        {opts.map((s) => <option key={s.docNo} value={s.docNo}>{s.docNo} · {fmtSen(s.movableSen)} {s.keepSen > 0 ? 'can move' : 'left'}</option>)}
      </select>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
        <input className="fld-i" value={picker.more} onChange={(e) => picker.setMore(e.target.value)} placeholder="Another order, e.g. TC-SO-2607-024" aria-label="Another order"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addAnother(); } }} />
        <button type="button" className="btn" disabled={picker.busy} onClick={() => void addAnother()}>Add</button>
      </div>
      {picker.note && <div style={{ fontSize: 10.5, color: 'var(--c-danger, #a33)', marginTop: 3 }}>{picker.note}</div>}
      <div style={{ fontSize: 10.5, color: "var(--mut2)", marginTop: 3 }}>
        Money already paid on that order moves here — its paid date and collector stay as they were.
      </div>
    </div>
  );
}
