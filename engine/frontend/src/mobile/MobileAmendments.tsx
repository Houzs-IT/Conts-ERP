import { useMemo, useState } from "react";
import { FullPageButton } from "./FullPageButton";
import { useAmendments, type AmendmentRow } from "../vendor/scm/lib/so-amendment-queries";
import {
  AMENDMENT_LIST_CHIPS,
  amendmentBucketLabel,
  simplifiedAmendmentPill,
  type StatusTone,
} from "../vendor/scm/lib/status-pill";
import {
  buildAmendmentQueueRows,
  type AmendmentQueueRow,
} from "../vendor/scm/lib/amendment-queue-rows";
import {
  useCancelRequests,
  viewerCanApprove,
  viewerCanReject,
  viewerCanWithdraw,
  type CancelRequestRow,
} from "../vendor/scm/lib/document-cancel-queries";
import {
  approveButtonLabel,
  approveIsFinal,
  useCancelRequestActions,
} from "../vendor/scm/lib/use-cancel-request-actions";
import { useRefreshApprovalBadges } from "../hooks/useAmendmentApprovals";
import { useAuth as useHouzsAuth } from "../auth/AuthContext";
import { customerRefOf } from "../lib/customer-ref";
import { formatDate } from "../lib/utils";
import { useStaffLookup } from "../hooks/useStaffLookup";
import "./mobile.css";

const STATUS_CHIPS = AMENDMENT_LIST_CHIPS;

const TONE_BADGE_CLASS: Record<StatusTone, string> = {
  neutral: "b-grey",
  info: "b-brand",
  progress: "b-amber",
  success: "b-green",
  danger: "b-red",
  pending: "b-amber",
};

function StatusBadge({ row }: { row: AmendmentQueueRow }) {
  const { label, tone } = simplifiedAmendmentPill(row.bucket);
  return <span className={`badge ${TONE_BADGE_CLASS[tone]}`}>{label}</span>;
}

function ApproverBadge({ row }: { row: AmendmentQueueRow }) {
  return (
    <span className="badge" style={{ background: row.approverTone.bg, color: row.approverTone.fg }} data-approver={row.approverKey}>
      {row.approverLabel}
    </span>
  );
}

const cardBtn: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, padding: "7px 12px", borderRadius: 8,
  border: "1px solid var(--line, #d9d5cd)", background: "var(--card, #fff)", color: "var(--ink, #221f20)",
};
const cardDangerBtn: React.CSSProperties = { ...cardBtn, borderColor: "var(--red, #B8331F)", color: "var(--red, #B8331F)" };

export function MobileAmendments({
  onBack,
  onOpen,
}: {
  onBack: () => void;
  onOpen: (docNo: string) => void;
}) {
  const [chip, setChip] = useState<string>("all");
  const { data, isLoading, error } = useAmendments();
  const cancels = useCancelRequests("all");
  const { actorNameOf } = useStaffLookup();
  const { user, can } = useHouzsAuth();
  const viewer = useMemo(() => ({ userId: user?.id ?? null, can }), [user?.id, can]);
  const refreshBadges = useRefreshApprovalBadges();
  const cancelActions = useCancelRequestActions(refreshBadges);

  const referenceOf = (a: AmendmentRow) => customerRefOf({ ref: a.so_ref, customer_so_no: a.so_customer_so_no });
  const allRows = useMemo<AmendmentQueueRow[]>(
    () => buildAmendmentQueueRows(data?.amendments ?? [], cancels.data?.requests ?? [], referenceOf),
    [data, cancels.data],
  );
  const rows = useMemo<AmendmentQueueRow[]>(
    () => (chip === "all" ? allRows : allRows.filter((r) => r.bucket === chip)),
    [allRows, chip],
  );
  const openCount = useMemo(() => allRows.filter((r) => r.bucket === "REQUESTED").length, [allRows]);

  const body = (r: AmendmentQueueRow) => {
    const a = r.amendment;
    const amdNo = r.kind === "AMENDMENT" && r.numberLabel !== "—" ? r.numberLabel : null;
    const requester = r.requestedByName ?? actorNameOf(r.requestedByStaffId);
    return (
      <>
        <div className="r1">
          <span className="sono tnum">{r.soDocNo}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ApproverBadge row={r} />
            <StatusBadge row={r} />
          </span>
        </div>
        {r.reference && (
          <div className="amdno">
            Ref <span className="tnum">{r.reference}</span>
          </div>
        )}
        {(amdNo || r.reason) && (
          <div className="amdno">
            {amdNo ? <span className="tnum">VO #{amdNo}</span> : null}
            {r.kind === "CANCEL" ? <strong>Cancellation requested</strong> : null}
            {(amdNo || r.kind === "CANCEL") && r.reason ? " · " : ""}
            {r.reason ? `"${r.reason}"` : ""}
          </div>
        )}
        {r.kind === "CANCEL" && <div className="amdno">{r.statusLabel}</div>}
        {a && (a.lane_flag_note ?? "").trim() && (
          <div className="amdno" style={{ color: "var(--amber, #a66a00)" }}>
            Passed here by the other approver: "{a.lane_flag_note}"
          </div>
        )}
        <div className="foot">
          <span>Requested by {requester}</span>
          <span className="tnum">{formatDate(r.createdAt)}</span>
        </div>
      </>
    );
  };

  const cancelCard = (r: AmendmentQueueRow, row: CancelRequestRow) => (
    <div key={r.key} className="amd" style={{ textAlign: "left" }}>
      <div onClick={() => onOpen(row.doc_key)}>{body(r)}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {viewerCanApprove(row, viewer) && (
          <button
            type="button"
            style={approveIsFinal(row) ? cardDangerBtn : cardBtn}
            disabled={cancelActions.busy}
            onClick={() => void cancelActions.approve(row)}
          >{approveButtonLabel(row)}</button>
        )}
        {row.status === "APPROVED" && (
          <button type="button" style={cardDangerBtn} disabled={cancelActions.busy}
            onClick={() => void cancelActions.executeNow(row)}>Cancel now</button>
        )}
        {viewerCanReject(row, viewer) && (
          <button type="button" style={cardBtn} disabled={cancelActions.busy}
            onClick={() => void cancelActions.reject(row)}>Reject</button>
        )}
        {viewerCanWithdraw(row, viewer) && (
          <button type="button" style={cardBtn} disabled={cancelActions.busy}
            onClick={() => void cancelActions.withdraw(row)}>Withdraw</button>
        )}
      </div>
    </div>
  );

  return (
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <button className="back" onClick={onBack}>
            <span className="chev">‹</span> Menu
          </button>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><span className="eyebrow">SO Revision Inbox</span><FullPageButton /></span>
        </div>
        <div className="hdr-row" style={{ marginTop: 2 }}>
          <div className="scr-title">VO</div>
          {openCount > 0 && <span className="badge b-amber">{openCount} to action</span>}
        </div>

        <div className="chips" style={{ marginTop: 11 }}>
          {STATUS_CHIPS.map((s) => (
            <button key={s} onClick={() => setChip(s)} className={chip === s ? "chip on" : "chip"}>
              {amendmentBucketLabel(s)}
            </button>
          ))}
        </div>
      </header>

      <div className="hz-scroll" style={{ flex: 1, overflowY: "auto", padding: 14, paddingBottom: 40 }}>
        {isLoading && (
          <div style={{ textAlign: "center", color: "var(--mut2)", fontSize: 12, padding: "26px 0" }}>Loading…</div>
        )}
        {error && !isLoading && (
          <div style={{ textAlign: "center", color: "var(--red)", fontSize: 12, padding: "26px 0" }}>
            Couldn't load VOs. Pull to try again.
          </div>
        )}

        {!isLoading && !error && (
          <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            {rows.map((r) => (
              r.cancel
                ? cancelCard(r, r.cancel)
                : (
                  <button key={r.key} className="amd" onClick={() => onOpen(r.soDocNo)}>
                    {body(r)}
                  </button>
                )
            ))}
            {rows.length === 0 && (
              <div className="empty">
                <div className="empty-t">
                  {chip === "all" ? "No VOs yet." : `No ${amendmentBucketLabel(chip).toLowerCase()} VOs.`}
                </div>
                <div className="empty-s">Raise one from a processing-locked Sales Order.</div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default MobileAmendments;
