import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtSenPlain } from "../vendor/shared/format";
import { useChoice } from "../vendor/scm/components/ChoiceDialog";

export type PettyOptions = {
  departments: { id: string; name: string; kind: string; side: string }[];
  staff: { id: string; name: string; departmentId: string | null }[];
  banks: { code: string; name: string }[];
  expenseAccounts: { code: string; name: string }[];
  writeOffAccounts: { code: string; name: string }[];
  floatAccounts: { code: string; name: string; floatId: string | null }[];
};
export const usePettyOptions = (enabled = true) => useQuery({
  queryKey: ["petty-options"], queryFn: () => authedFetch<PettyOptions>("/accounting/petty-cash/options"), staleTime: 120_000, enabled,
});

export function Money({ sen, strong }: { sen: number; strong?: boolean }) {
  return (
    <span className={sen < 0 ? "text-err" : undefined} style={{ fontVariantNumeric: "tabular-nums", fontWeight: strong ? 600 : undefined, whiteSpace: "nowrap" }}>
      {sen < 0 ? "−" : ""}RM {fmtSenPlain(Math.abs(sen))}
    </span>
  );
}

export function FileButtons({ files, open, compact = false }: { files: { id: string; fileName: string; mime: string; officialDoc?: boolean }[]; open: (fileId: string, mime: string) => Promise<string>; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (files.length === 0) return <span className="text-ink-muted">—</span>;
  const shown = compact && !all ? files.slice(0, 1) : files;
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: compact && !all ? "nowrap" : "wrap", whiteSpace: "nowrap" }}>
      {compact && !all && files.length > 1 && (
        <button type="button" title={`Show all ${files.length} files`} onClick={(e) => { e.stopPropagation(); setAll(true); }}
          className="order-last rounded border border-border bg-surface-2 px-2 py-0.5 text-xs text-ink-secondary hover:border-primary">+{files.length - 1}</button>
      )}
      {shown.map((f, i) => (
        <button key={f.id} type="button" title={f.officialDoc ? `${f.fileName} (formal invoice)` : f.fileName} disabled={busy === f.id}
          className="rounded border border-border bg-surface px-2 py-0.5 text-xs hover:border-primary"
          onClick={async (e) => {
            e.stopPropagation();
            setBusy(f.id);
            try { window.open(await open(f.id, f.mime), "_blank", "noopener"); } finally { setBusy(null); }
          }}>
          {f.officialDoc ? "Formal invoice" : f.mime === "application/pdf" ? "PDF" : "Photo"} {files.length > 1 ? i + 1 : ""}
        </button>
      ))}
    </span>
  );
}

export function useChooseBank() {
  const choose = useChoice();
  return async (banks: { code: string; name: string }[], title: string, body?: string) => {
    if (banks.length === 0) return null;
    return choose({ title, body, options: banks.map((b) => ({ value: b.code, label: `${b.code} ${b.name}` })) });
  };
}

export const thisMonth = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
