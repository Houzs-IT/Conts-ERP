import { useRef, useState, type ReactElement } from "react";
import { FileText, Paperclip } from "lucide-react";
import { useQuery } from "../../hooks/useQuery";
import { errorText } from "../projects/renovation/renovationModel";
import { WS, WsBadge, WsBtn, WsDialog, WsField, type WsBtnKind, TONE_ALERT, TONE_DONE, TONE_QUIET, TONE_WAIT, cardStyle, textareaStyle } from "./BetaWsUi";
import { useGuarded, type BetaTabProps } from "./betaShared";
import { useIsPhone } from "./BetaCalParts";
import { designApi, type AmendmentRequest, type DesignRemark } from "./renovationBetaApi";
import { diff, ds, ord, pausedDaysLeft, stage, type BoardModel, type DesignProject, type Kind } from "./renovationBetaBoard";
import { dayMonth, type DesignKind } from "./renovationBetaModel";
import { BETA, TONES } from "./renovationBetaTheme";

const REMARK_FILES_MAX = 4;
const REMARK_FILE_MAX_BYTES = 20 * 1024 * 1024;
const kindOf = (kind: DesignKind): Kind => (kind === "3d" ? "3" : "2");
const daysWord = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;

export function BetaDesignPanel({ p, kind }: { p: BetaTabProps; kind: DesignKind }): ReactElement {
  const { m, p: project } = p.board;
  const track = project.design[kindOf(kind)];
  return (
    <section aria-label={`${kind.toUpperCase()} clock and remarks`} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <ClockCard p={p} kind={kind} />
      {track.pendingRequests > 0 && <RequestBanner p={p} kind={kind} canDecide={m.canOverride} />}
      <RemarksCard p={p} kind={kind} count={track.remarks} />
    </section>
  );
}

export function canSkipDesign(m: BoardModel, project: DesignProject, stageKey: Kind): boolean {
  return m.canOverride && !project.design[stageKey].skipped && stage(m, project, stageKey).st !== "ok";
}

export function SkipDesignDialog({ projectId, kind, onClose, onSkipped }: { projectId: number; kind: DesignKind; onClose: () => void; onSkipped: (text: string) => void }): ReactElement {
  const label = kind.toUpperCase();
  return (
    <ReasonDialog
      actionKind="danger"
      title={`Skip ${label}`}
      sub={`${label} is marked done without the client.${kind === "2d" ? " This also ticks shop drawings signed." : ""} There is no undo.`}
      action={`Skip ${label}`}
      onClose={onClose}
      onSave={async (reason) => {
        await designApi.skip(projectId, kind, reason);
        onSkipped(`${label} marked done without the client`);
      }}
    />
  );
}

function ClockCard({ p, kind }: { p: BetaTabProps; kind: DesignKind }): ReactElement {
  const { m, p: project } = p.board;
  const stageKey = kindOf(kind);
  const progress = stage(m, project, stageKey);
  const track = project.design[stageKey];
  const [skipping, setSkipping] = useState(false);
  const label = kind.toUpperCase();
  let badge: ReactElement;
  let line: string;
  let used = 0;
  let total = 1;
  if (track.skipped) {
    badge = <WsBadge tone={TONE_QUIET}>Skipped {dayMonth(track.skipped)}</WsBadge>;
    line = "Marked done without the client";
  } else if (progress.st === "ok") {
    badge = <WsBadge tone={TONE_DONE}>Approved</WsBadge>;
    line = "Client approval is final";
  } else if (progress.st === "none") {
    badge = <WsBadge tone={TONE_QUIET}>Not started</WsBadge>;
    line = `${daysWord(m.sop[stageKey])} once started`;
  } else {
    const round = progress.r.n ? `${ord(progress.r.n)} amendment` : `${label} drawing`;
    total = progress.r.days;
    if (progress.st === "work") {
      const left = diff(progress.due, m.today);
      used = total - left;
      badge = <WsBadge tone={left < 0 ? TONE_ALERT : TONE_WAIT}>{left < 0 ? `Overdue ${daysWord(-left)}` : `${left} of ${daysWord(total)} left`}</WsBadge>;
      line = `${round} · started ${ds(progress.r.s)} · due ${ds(progress.due)}`;
    } else {
      const left = pausedDaysLeft(progress.r) ?? 0;
      used = total - left;
      badge = <WsBadge tone={TONE_WAIT}>{left < 0 ? `Paused · was ${daysWord(-left)} over` : `Paused · ${left} of ${daysWord(total)} left`}</WsBadge>;
      line = `${round} · started ${ds(progress.r.s)} · in ${progress.r.done ? ds(progress.r.done) : ""} · clock stopped while the client looks`;
    }
  }
  const pct = Math.min(100, Math.max(0, Math.round((used / Math.max(1, total)) * 100)));
  const canSkip = canSkipDesign(m, project, stageKey);
  return (
    <div style={{ ...cardStyle, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 700 }}>{label} clock</span>
        {badge}
      </div>
      {(progress.st === "work" || progress.st === "wait") && !track.skipped && (
        <div aria-hidden="true" style={{ height: 6, borderRadius: 3, background: WS.chip, overflow: "hidden" }}>
          <div style={{ width: `${pct}%`, height: "100%", background: progress.st === "work" && pct >= 100 ? WS.red : WS.amber }} />
        </div>
      )}
      <div style={{ fontSize: 13, color: BETA.muted, overflowWrap: "anywhere" }}>{line}</div>
      {canSkip && (
        <div><WsBtn size="lg" kind="outline" onClick={() => setSkipping(true)}>Skip {label}</WsBtn></div>
      )}
      {skipping && (
        <SkipDesignDialog projectId={p.projectId} kind={kind} onClose={() => setSkipping(false)} onSkipped={(text) => { setSkipping(false); p.onDone(text); }} />
      )}
    </div>
  );
}

function RequestBanner({ p, kind, canDecide }: { p: BetaTabProps; kind: DesignKind; canDecide: boolean }): ReactElement | null {
  const requestsQuery = useQuery(["renovation-beta", "amendment-requests", p.projectId], () => designApi.requests(p.projectId), [p.projectId]);
  const guard = useGuarded();
  const [rejecting, setRejecting] = useState<AmendmentRequest | null>(null);
  const waiting = (requestsQuery.data?.requests ?? []).filter((request) => request.kind === kind);
  if (waiting.length === 0) return null;
  const approve = (request: AmendmentRequest): Promise<void> => guard.run(async () => {
    try {
      await designApi.approveRequest(request.id);
      requestsQuery.reload();
      p.onDone("Amendment approved and opened");
    } catch (error) {
      p.onError(errorText(error));
    }
  });
  return (
    <div role="status" style={{ border: `1px solid ${TONES.amber.line}`, background: TONES.amber.soft, borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      {waiting.map((request) => (
        <div key={request.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontWeight: 700 }}>Amendment request waiting</div>
          <div style={{ fontSize: 14, overflowWrap: "anywhere" }}>{request.note}</div>
          <div style={{ fontSize: 12, color: BETA.muted }}>Asked by {request.createdByName ?? "someone"} · client asked {dayMonth(request.notedOn)}</div>
          {canDecide ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <WsBtn size="lg" kind="confirm" disabled={guard.busy} onClick={() => void approve(request)}>Approve</WsBtn>
              <WsBtn size="lg" kind="danger" disabled={guard.busy} onClick={() => setRejecting(request)}>Reject</WsBtn>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: BETA.muted }}>Waiting for a higher role to approve.</div>
          )}
        </div>
      ))}
      {rejecting && (
        <ReasonDialog
          title="Reject amendment request"
          sub={rejecting.note}
          action="Reject"
          onClose={() => setRejecting(null)}
          onSave={async (reason) => {
            await designApi.rejectRequest(rejecting.id, reason);
            setRejecting(null);
            requestsQuery.reload();
            p.onDone("Amendment request rejected");
          }}
        />
      )}
    </div>
  );
}

function ReasonDialog({ title, sub, action, actionKind = "teal", onClose, onSave }: {
  title: string; sub: string; action: string; actionKind?: WsBtnKind; onClose: () => void; onSave: (reason: string) => Promise<void>;
}): ReactElement {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const guard = useGuarded();
  const save = (): Promise<void> => guard.run(async () => {
    if (!reason.trim()) { setError("Give the reason."); return; }
    try {
      await onSave(reason.trim());
    } catch (error) {
      setError(errorText(error));
    }
  });
  return (
    <WsDialog
      title={title}
      sub={sub}
      onClose={onClose}
      footer={<><WsBtn onClick={onClose} disabled={guard.busy}>Cancel</WsBtn><WsBtn kind={actionKind} disabled={guard.busy} onClick={() => void save()}>{guard.busy ? "Saving..." : action}</WsBtn></>}
    >
      <WsField label="Reason"><textarea style={textareaStyle} rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></WsField>
      {error && <p role="alert" style={{ fontSize: 13, color: WS.red }}>{error}</p>}
    </WsDialog>
  );
}

function RemarksCard({ p, kind, count }: { p: BetaTabProps; kind: DesignKind; count: number }): ReactElement {
  const isPhone = useIsPhone();
  const [open, setOpen] = useState(false);
  const title = `${kind.toUpperCase()} remarks`;
  if (isPhone) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} style={{ ...cardStyle, minHeight: 48, paddingLeft: 16, paddingRight: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, font: "inherit", color: BETA.ink, cursor: "pointer" }}>
          <span style={{ fontWeight: 700 }}>{title}</span>
          <WsBadge tone={TONE_QUIET}>{count}</WsBadge>
        </button>
        {open && <WsDialog title={title} sub="Internal. Clients never see these." onClose={() => setOpen(false)}><Remarks p={p} kind={kind} /></WsDialog>}
      </>
    );
  }
  return (
    <div style={{ ...cardStyle, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 700 }}>{title} · {count}</span>
        <span style={{ fontSize: 12, color: BETA.muted }}>Internal. Clients never see these.</span>
      </div>
      <Remarks p={p} kind={kind} />
    </div>
  );
}

function Remarks({ p, kind }: { p: BetaTabProps; kind: DesignKind }): ReactElement {
  const remarksQuery = useQuery(["renovation-beta", "design-remarks", p.projectId, kind], () => designApi.remarks(p.projectId, kind), [p.projectId, kind]);
  const remarks = remarksQuery.data?.remarks ?? [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {p.canWrite && <RemarkForm p={p} kind={kind} onSaved={remarksQuery.reload} />}
      {remarksQuery.error && <p role="alert" style={{ fontSize: 13, color: WS.red }}>Remarks could not be read. {errorText(remarksQuery.error)}</p>}
      {!remarksQuery.error && remarks.length === 0 && <p style={{ fontSize: 13, color: BETA.muted }}>{remarksQuery.loading ? "Loading..." : "No remarks yet."}</p>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
        {remarks.map((remark) => <RemarkRow key={remark.id} remark={remark} onError={p.onError} />)}
      </ul>
    </div>
  );
}

function RemarkRow({ remark, onError }: { remark: DesignRemark; onError: (t: string) => void }): ReactElement {
  const when = new Date(remark.createdAt);
  const stamp = Number.isNaN(when.getTime()) ? "" : when.toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <li style={{ borderTop: `1px solid ${BETA.lineSoft}`, padding: "10px 0", display: "flex", flexDirection: "column", gap: 4 }}>
      {remark.source !== "remark" && <span style={{ fontSize: 11, color: BETA.muted, fontWeight: 600 }}>Auto</span>}
      <span style={{ fontSize: 14, overflowWrap: "anywhere", whiteSpace: "pre-line" }}>{remark.body}</span>
      {remark.files.length > 0 && (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {remark.files.map((pdf) => (
            <button
              key={pdf.id}
              type="button"
              onClick={() => void designApi.downloadRemarkFile(pdf).catch((error: unknown) => onError(`The PDF could not be opened: ${errorText(error)}`))}
              style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6, padding: "0 12px", borderRadius: 10, border: `1px solid ${BETA.line}`, background: WS.tealSoft, color: BETA.accentInk, font: "inherit", fontSize: 13, cursor: "pointer", maxWidth: "100%" }}
            >
              <FileText size={14} aria-hidden="true" /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pdf.name}</span>
            </button>
          ))}
        </span>
      )}
      <span style={{ fontSize: 12, color: BETA.muted }}>{remark.byName ?? "System"}{stamp ? ` · ${stamp}` : ""}</span>
    </li>
  );
}

function RemarkForm({ p, kind, onSaved }: { p: BetaTabProps; kind: DesignKind; onSaved: () => void }): ReactElement {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const guard = useGuarded();
  const pick = (list: FileList | null): void => {
    const picked = [...files, ...Array.from(list ?? [])];
    const wrong = picked.find((pdf) => pdf.type !== "application/pdf" || pdf.size > REMARK_FILE_MAX_BYTES);
    if (wrong) setError(`${wrong.name}: only PDFs up to 20 MB.`);
    else if (picked.length > REMARK_FILES_MAX) setError(`Attach up to ${REMARK_FILES_MAX} PDFs.`);
    else { setError(null); setFiles(picked); }
    if (picker.current) picker.current.value = "";
  };
  const save = (): Promise<void> => guard.run(async () => {
    if (!text.trim() && files.length === 0) { setError("Write a remark or attach a PDF."); return; }
    try {
      await designApi.addRemark(p.projectId, kind, text.trim(), files);
      setText("");
      setFiles([]);
      setError(null);
      onSaved();
      p.onDone("Remark added");
    } catch (error) {
      setError(errorText(error));
    }
  });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <textarea aria-label="Write a remark" placeholder="Write a remark" style={textareaStyle} rows={2} maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} />
      {files.length > 0 && (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {files.map((pdf, index) => (
            <button key={`${pdf.name}-${index}`} type="button" aria-label={`Remove ${pdf.name}`} onClick={() => setFiles(files.filter((_, otherIndex) => otherIndex !== index))}
              style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6, padding: "0 12px", borderRadius: 10, border: `1px solid ${BETA.line}`, background: BETA.surface, color: BETA.ink, font: "inherit", fontSize: 13, cursor: "pointer" }}>
              <FileText size={14} aria-hidden="true" />{pdf.name} ×
            </button>
          ))}
        </span>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input ref={picker} type="file" accept="application/pdf" multiple hidden onChange={(event) => pick(event.target.files)} />
        <WsBtn size="lg" disabled={guard.busy} onClick={() => picker.current?.click()}><Paperclip size={15} aria-hidden="true" />PDF</WsBtn>
        <WsBtn size="lg" kind="teal" disabled={guard.busy} onClick={() => void save()}>{guard.busy ? "Saving..." : "Add remark"}</WsBtn>
      </div>
      {error && <p role="alert" style={{ fontSize: 13, color: WS.red }}>{error}</p>}
    </div>
  );
}
