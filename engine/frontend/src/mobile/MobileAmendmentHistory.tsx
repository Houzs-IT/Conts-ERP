import type { ReactElement, ReactNode } from "react";
import { fmtDateTime } from "@2990s/shared";
import { useStaffLookup } from "../hooks/useStaffLookup";
import { TonedPill } from "../vendor/scm/components/StatusPill";
import type { AmendmentHistoryRow } from "../vendor/scm/lib/amendment-history-rows";

const MISSING_VALUE = "-";

const cardStyle = {
  display: "flex",
  flexDirection: "column",
  gap: 3,
  width: "100%",
  minHeight: 44,
  padding: "9px 12px",
  textAlign: "left",
  fontFamily: "inherit",
  background: "var(--card)",
  border: "1px solid var(--line2)",
  borderRadius: 10,
} as const;

function AmendmentCard({ onOpen, children }: { onOpen?: () => void; children: ReactNode }): ReactElement {
  if (!onOpen) return <div style={cardStyle}>{children}</div>;
  return <button type="button" style={{ ...cardStyle, cursor: "pointer" }} onClick={onOpen}>{children}</button>;
}

const ellipsisStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

const messageStyle = { padding: "11px 13px", fontSize: 11.5 } as const;

export function MobileAmendmentHistory({
  rows,
  isLoading,
  error,
  onOpen,
}: {
  rows: readonly AmendmentHistoryRow[];
  isLoading: boolean;
  error: unknown;
  onOpen?: (row: AmendmentHistoryRow) => void;
}): ReactElement {
  const { actorNameOf } = useStaffLookup();
  const hasRows = rows.length > 0 && !isLoading && !error;

  return (
    <div className="card" style={{ marginTop: 13 }}>
      <div className="card-h">
        <span className="card-t">Amendments</span>
        {hasRows && <span className="card-sub">{rows.length}</span>}
      </div>
      {isLoading && <div style={{ ...messageStyle, color: "var(--mut2)" }}>Loading amendments…</div>}
      {!isLoading && !!error && (
        <div role="alert" style={{ ...messageStyle, color: "var(--red)", fontWeight: 600 }}>
          Could not load amendments. Reload the page to try again.
        </div>
      )}
      {!isLoading && !error && rows.length === 0 && (
        <div style={{ ...messageStyle, color: "var(--mut2)" }}>No amendments on this order.</div>
      )}
      {hasRows && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 13px" }}>
          {rows.map((row) => (
            <AmendmentCard key={row.id} onOpen={onOpen ? () => onOpen(row) : undefined}>
              <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ ...ellipsisStyle, fontSize: 13, fontWeight: 800, color: "var(--ink)" }}>
                  #{row.amendmentNo}
                  {row.context ? ` · ${row.context}` : ""}
                </span>
                <TonedPill label={row.statusLabel} tone={row.statusTone} />
              </span>
              <span style={{ ...ellipsisStyle, fontSize: 12, color: "var(--ink)" }}>{row.reason ?? MISSING_VALUE}</span>
              <span style={{ fontSize: 11.5, color: "var(--mut)" }}>
                {actorNameOf(row.requestedByStaffId, MISSING_VALUE)} · {row.raisedAt ? fmtDateTime(row.raisedAt) : MISSING_VALUE}
              </span>
            </AmendmentCard>
          ))}
        </div>
      )}
    </div>
  );
}
