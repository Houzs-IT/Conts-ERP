import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { MODULE_CONFIGS } from "./MobileModuleList";
import "./mobile.css";

const HIT_ID_FIELD = { products: "code", members: "id" } as const;

type SearchedModuleKey = keyof typeof HIT_ID_FIELD;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function fetchSearchedRow(
  moduleKey: SearchedModuleKey,
  recordId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const { endpoint, core, listKey = moduleKey } = MODULE_CONFIGS[moduleKey];
  const payload = core
    ? await api.get<unknown>(endpoint)
    : await authedFetch<unknown>(`${endpoint}?search=${encodeURIComponent(recordId)}`, { signal });
  const rows = isRecord(payload) ? payload[listKey] : undefined;
  if (!Array.isArray(rows)) throw new Error("Unexpected list response");
  return rows.filter(isRecord).find((row) => String(row[HIT_ID_FIELD[moduleKey]]) === recordId) ?? null;
}

export function MobileSearchedRecord({ moduleKey, recordId, title, onBack, children }: {
  moduleKey: SearchedModuleKey;
  recordId: string;
  title: string;
  onBack: () => void;
  children: (row: Record<string, unknown>) => ReactNode;
}): ReactNode {
  const { data: searchedRow, isPending, isFetching, refetch } = useQuery({
    queryKey: ["mobile-module", "record", moduleKey, recordId],
    queryFn: ({ signal }) => fetchSearchedRow(moduleKey, recordId, signal),
    staleTime: 30_000,
  });

  if (searchedRow) return children(searchedRow);

  return (
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <button className="back" onClick={onBack} style={{ minHeight: 44 }}>
          <span className="chev">{"‹"}</span> Back
        </button>
        <div className="scr-title" style={{ overflowWrap: "anywhere" }}>{title}</div>
      </header>
      <div className="hz-scroll" style={{ flex: 1, overflowY: "auto", padding: 14 }}>
        {isPending || (isFetching && searchedRow === undefined) ? (
          <div style={{ textAlign: "center", color: "var(--mut2)", fontSize: 12, padding: "26px 0" }}>Loading…</div>
        ) : searchedRow === null ? (
          <div style={{ textAlign: "center", color: "var(--mut2)", fontSize: 12, padding: "26px 0" }}>Couldn't find this record.</div>
        ) : (
          <>
            <div style={{ textAlign: "center", color: "var(--red)", fontSize: 12, padding: "26px 0" }}>Couldn't load this record.</div>
            <button type="button" className="btn-ghost" onClick={() => void refetch()}>Retry</button>
          </>
        )}
      </div>
    </div>
  );
}
