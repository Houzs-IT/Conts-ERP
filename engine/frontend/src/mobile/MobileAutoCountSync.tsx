import { useCallback, useState } from "react";
import {
  AC_COUNTS_PARTIAL_LINE,
  AC_DEFAULT_STATE,
  AC_DOC_TYPES,
  AC_EARLIER_SENDS_NOTE,
  AC_FILTER_STATES,
  AC_FILTER_STATE_LABEL,
  AC_LOAD_FAILED_LINE,
  AC_NOT_ASKED_NOTE,
  AC_ONLY_REPLACED_LINE,
  AC_REPLACED_GROUP_NOTE,
  AC_REPLACED_NOTE,
  AC_SEND_AGAIN_BUSY_LABEL,
  AC_SEND_NOW_LABEL,
  AC_SEND_NOW_BUSY_LABEL,
  AC_RELINK_LABEL,
  AC_RELINK_BUSY_LABEL,
  AC_SEND_AGAIN_LABEL,
  AC_TECHNICAL_LABEL,
  acDocTypePlural,
  acDocTypeCounts,
  acEarlierSendsHeading,
  acEmptyLine,
  acGroupByDocument,
  acGroupsOfType,
  acHeadline,
  acListCountLine,
  acListTitle,
  acReplacedHeading,
  acRowDetail,
  acRowStandsAt,
  acSplitReplaced,
  acStateCount,
  acStateLabel,
  acStateTone,
  useAcExpandedRows,
  useAcReplacedGroup,
  useAcRequeue,
  useAcSendHistory,
  useAutoCountOutbox,
  type AcDocGroup,
  type AcDocType,
  type AcFilterState,
  type AcOutboxRow,
  type AcRequeueNote,
  type AcSaid,
  type AcTone,
} from "../lib/autocountOutbox";
import {
  acDocCanArchive,
  acListTotal,
  acDocCanRestore,
  AC_ARCHIVE_LABEL,
  AC_ARCHIVE_BUSY_LABEL,
  AC_RESTORE_LABEL,
  AC_RESTORE_BUSY_LABEL,
  AC_ARCHIVED_TAB_NOTE,
} from "../lib/autocountArchive";
import {
  AC_BOOK_DIFFERENT_FLAG,
  AC_DATE_RANGES,
  AC_DATE_RANGE_LABEL,
  AC_DEFAULT_DATE_RANGE,
  AC_DEFAULT_SORT,
  AC_SORT_LABEL,
  acBookDifferentNote,
  acBookNumber,
  acGroupsInRange,
  acRegisterItems,
  acShowingLine,
  acSortGroups,
  type AcDateRange,
  type AcRegisterItem,
  type AcSort,
} from "../lib/autocountRegister";
import { MobileVirtualList } from "./MobileVirtualList";
import "./mobile.css";

const TONE_COLOR: Record<AcTone, { fg: string; bg: string }> = {
  good: { fg: "var(--green)", bg: "var(--green-bg)" },
  bad: { fg: "var(--red)", bg: "var(--red-bg)" },
  wait: { fg: "var(--amber)", bg: "var(--amber-bg)" },
  muted: { fg: "var(--mut)", bg: "var(--bg)" },
};

function StateBadge({ state }: { state: string }) {
  const c = TONE_COLOR[acStateTone(state)];
  return (
    <span
      style={{
        background: c.bg, color: c.fg, fontSize: 10.5, fontWeight: 800,
        borderRadius: 999, padding: "2px 8px", whiteSpace: "nowrap",
      }}
    >
      {acStateLabel(state)}
    </span>
  );
}

function CountChip(
  { label, count, on, onClick }: { label: string; count: number; on: boolean; onClick: () => void },
) {
  return (
    <button onClick={onClick} className={on ? "chip on" : "chip"} aria-pressed={on}>
      {label}
      <span
        style={{
          marginLeft: 6, fontSize: 10, fontWeight: 800, fontVariantNumeric: "tabular-nums",
          borderRadius: 999, padding: "1px 5px",
          background: on ? "rgba(255,255,255,.35)" : "var(--bg)",
          color: "inherit",
        }}
      >
        {count}
      </span>
    </button>
  );
}

function TechnicalNote({ text }: { text: string }) {
  return (
    <details
      data-ac-technical=""
      style={{ marginTop: 6, border: "1px dashed var(--line)", borderRadius: 7, padding: "5px 8px", background: "var(--bg)" }}
    >
      <summary style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: "var(--mut)" }}>
        {AC_TECHNICAL_LABEL}
      </summary>
      <div style={{ marginTop: 4, fontSize: 10.5, lineHeight: 1.45, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "ui-monospace, monospace", color: "var(--mut)" }}>
        {text}
      </div>
    </details>
  );
}

function WhatWasSaid({ said }: { said: AcSaid }) {
  return (
    <div style={{ marginTop: 8, paddingTop: 7, borderTop: "1px dashed var(--line)" }}>
      <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: "var(--mut)" }}>
        {said.label}
      </span>
      {said.notAsked && (
        <span style={{ marginLeft: 6, fontSize: 11, color: "var(--mut)" }}>{AC_NOT_ASKED_NOTE}</span>
      )}
      {said.silent && (
        <span style={{ marginLeft: 6, fontSize: 11, fontStyle: "italic", color: "var(--mut)" }}>Nothing came back with it.</span>
      )}
      {said.said !== null && (
        <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.45, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "ui-monospace, monospace", color: "var(--ink2)" }}>
          {said.said}
        </div>
      )}
      {said.technical !== null && <TechnicalNote text={said.technical} />}
    </div>
  );
}

function EarlierSends({ sends, maxAttempts }: { sends: AcOutboxRow[]; maxAttempts: number }) {
  return (
    <div style={{ padding: "8px 10px", background: "var(--bg)", borderTop: "1px solid var(--line)" }}>
      <p style={{ margin: "0 0 6px", fontSize: 11, lineHeight: 1.5, color: "var(--mut)" }}>
        {AC_EARLIER_SENDS_NOTE}
      </p>
      {sends.map((s) => (
        <div
          key={s.id}
          data-ac-send=""
          style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 5 }}
        >
          <StateBadge state={s.state} />
          <span
            style={{
              minWidth: 0, flex: 1, fontSize: 10.5, color: "var(--mut2)",
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            }}
          >
            {acRowStandsAt(s, maxAttempts)}
          </span>
        </div>
      ))}
    </div>
  );
}

function BookMismatch({ docNo, acDocNo }: { docNo: string; acDocNo: string }) {
  return (
    <div
      data-ac-book-flag=""
      style={{
        marginTop: 5, borderRadius: 8, padding: "5px 8px",
        background: "var(--amber-bg)", border: "1px solid var(--amber)",
        fontSize: 10.5, lineHeight: 1.45, color: "var(--amber)",
      }}
    >
      <b style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase" }}>
        {AC_BOOK_DIFFERENT_FLAG}
      </b>
      <span style={{ color: "var(--ink2)" }}>{` — ${acBookDifferentNote(docNo, acDocNo)}`}</span>
    </div>
  );
}

function DaySeparator({ label }: { label: string }) {
  return (
    <div data-ac-day="" style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 2px 0" }}>
      <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--mut)" }}>
        {label}
      </span>
      <span aria-hidden style={{ flex: 1, height: 1, background: "var(--line)" }} />
    </div>
  );
}

function OutboxCard(
  { group, maxAttempts, sending, note, open, onToggle, historyOpen, onToggleHistory, onSendAgain, onSendNow, onRelink, onArchive, onRestore }: {
    group: AcDocGroup;
    maxAttempts: number;
    sending: boolean;
    note: AcRequeueNote | undefined;
    open: boolean;
    onToggle: () => void;
    historyOpen: boolean;
    onToggleHistory: () => void;
    onSendAgain: () => void;
    onSendNow: () => void;
    onRelink: () => void;
    onArchive: () => void;
    onRestore: () => void;
  },
) {
  const row = group.current;
  const tone = acStateTone(row.state);
  const c = TONE_COLOR[tone];
  const detail = acRowDetail(row, note?.clearsReason === true);
  const book = acBookNumber(row);

  return (
    <div
      data-ac-row=""
      className="card"
      style={{
        border: `1px solid ${row.needs_attention ? "#e6cccc" : "var(--line-card)"}`,
        borderLeft: `3px solid ${c.fg}`,
      }}
    >
      <div style={{ padding: "7px 10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <StateBadge state={row.state} />
          <b style={{ fontSize: 12.5, color: "var(--ink)", fontFamily: "ui-monospace, monospace", whiteSpace: "nowrap" }}>
            {row.doc_no}
          </b>
          {row.can_requeue && (
            <button
              onClick={onSendAgain}
              disabled={sending}
              style={{
                marginLeft: "auto", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                borderRadius: 7, padding: "3px 8px", cursor: sending ? "default" : "pointer",
                border: "1px solid var(--brand)", background: "var(--brand-bg)", color: "var(--brand-d)",
                whiteSpace: "nowrap",
              }}
            >
              {sending ? AC_SEND_AGAIN_BUSY_LABEL : AC_SEND_AGAIN_LABEL}
            </button>
          )}
          {row.can_send_now && (
            <button
              onClick={onSendNow}
              disabled={sending}
              style={{
                marginLeft: "auto", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                borderRadius: 7, padding: "3px 8px", cursor: sending ? "default" : "pointer",
                border: "1px solid var(--brand)", background: "var(--brand-bg)", color: "var(--brand-d)",
                whiteSpace: "nowrap",
              }}
            >
              {sending ? AC_SEND_NOW_BUSY_LABEL : AC_SEND_NOW_LABEL}
            </button>
          )}
          {row.reason_kind === 'keyless-line' && (
            <button
              onClick={onRelink}
              disabled={sending}
              style={{
                marginLeft: "auto", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                borderRadius: 7, padding: "3px 8px", cursor: sending ? "default" : "pointer",
                border: "1px solid var(--brand)", background: "var(--brand-bg)", color: "var(--brand-d)",
                whiteSpace: "nowrap",
              }}
            >
              {sending ? AC_RELINK_BUSY_LABEL : AC_RELINK_LABEL}
            </button>
          )}
          {acDocCanArchive(group) && (
            <button
              onClick={onArchive}
              disabled={sending}
              style={{
                marginLeft: "auto", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                borderRadius: 7, padding: "3px 8px", cursor: sending ? "default" : "pointer",
                border: "1px solid var(--brd)", background: "var(--srf2)", color: "var(--mut)",
                whiteSpace: "nowrap",
              }}
            >
              {sending ? AC_ARCHIVE_BUSY_LABEL : AC_ARCHIVE_LABEL}
            </button>
          )}
          {acDocCanRestore(group) && (
            <button
              onClick={onRestore}
              disabled={sending}
              style={{
                marginLeft: "auto", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                borderRadius: 7, padding: "3px 8px", cursor: sending ? "default" : "pointer",
                border: "1px solid var(--brd)", background: "var(--srf2)", color: "var(--mut)",
                whiteSpace: "nowrap",
              }}
            >
              {sending ? AC_RESTORE_BUSY_LABEL : AC_RESTORE_LABEL}
            </button>
          )}
        </div>
        <div
          style={{
            fontSize: 10.5, color: "var(--mut2)", marginTop: 2,
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
          }}
        >
          {acRowStandsAt(row, maxAttempts)}
        </div>
        {book.flagged && book.number !== null && (
          <BookMismatch docNo={row.doc_no} acDocNo={book.number} />
        )}
      </div>

      {detail.line !== null && (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          style={{
            display: "flex", alignItems: "center", gap: 5, width: "100%", textAlign: "left",
            fontFamily: "inherit", fontSize: 11.5, fontWeight: 700, color: c.fg, background: c.bg,
            border: "none", borderTop: "1px solid var(--line)", padding: "6px 10px", cursor: "pointer",
          }}
        >
          <span
            aria-hidden
            className="chev"
            style={{
              flex: "none", lineHeight: 1, display: "inline-block",
              transform: open ? "rotate(90deg)" : undefined,
            }}
          >
            ›
          </span>
          <span style={{ minWidth: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {detail.line}
          </span>
        </button>
      )}

      {open && detail.expandable && (
        <div style={{ padding: "8px 10px", background: c.bg, borderTop: "1px solid var(--line)" }}>
          {detail.copy && (
            <>
              <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.5, color: "var(--mut)" }}>
                {detail.copy.explain}
              </p>
              <p style={{ margin: "6px 0 0", fontSize: 11.5, lineHeight: 1.5, color: "var(--ink2)" }}>
                <b style={{ fontSize: 10, letterSpacing: 0.5, textTransform: "uppercase", color: c.fg, marginRight: 6 }}>
                  To fix
                </b>
                {detail.copy.toFix}
              </p>
            </>
          )}
          {detail.showRequeuedNote && (
            <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.5, color: "var(--mut)" }}>
              {AC_REPLACED_NOTE}
            </p>
          )}
          {detail.said && <WhatWasSaid said={detail.said} />}
        </div>
      )}

      {group.earlier.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={onToggleHistory}
            style={{
              display: "flex", alignItems: "center", gap: 5, width: "100%", textAlign: "left",
              fontFamily: "inherit", fontSize: 11, fontWeight: 700, color: "var(--mut)",
              background: "transparent", border: "none", borderTop: "1px solid var(--line)",
              padding: "6px 10px", cursor: "pointer",
            }}
          >
            <span
              aria-hidden
              className="chev"
              style={{
                flex: "none", lineHeight: 1, display: "inline-block",
                transform: historyOpen ? "rotate(90deg)" : undefined,
              }}
            >
              ›
            </span>
            {acEarlierSendsHeading(group.earlier.length)}
          </button>
          {historyOpen && <EarlierSends sends={group.earlier} maxAttempts={maxAttempts} />}
        </>
      )}

      {note && (
        <div
          style={{
            fontSize: 11.5, lineHeight: 1.45, padding: "8px 10px",
            background: TONE_COLOR[note.tone].bg, color: TONE_COLOR[note.tone].fg,
            borderTop: "1px solid var(--line)", fontWeight: 600,
          }}
        >
          {note.text}
          {note.todo && (
            <div style={{ marginTop: 5, fontWeight: 400, color: "var(--ink2)" }}>
              <b style={{ fontSize: 10, letterSpacing: 0.5, textTransform: "uppercase", color: TONE_COLOR[note.tone].fg, marginRight: 6 }}>
                To do
              </b>
              {note.todo}
            </div>
          )}
          {note.ancestors.length > 0 && (
            <div style={{ marginTop: 5, fontWeight: 400, color: "var(--ink2)" }}>
              <b style={{ fontSize: 10, letterSpacing: 0.5, textTransform: "uppercase", color: TONE_COLOR[note.tone].fg }}>
                Sent first
              </b>
              {note.ancestors.map((line) => (
                <div key={line} style={{ marginTop: 2 }}>{line}</div>
              ))}
            </div>
          )}
          {note.quote && (
            <div style={{ marginTop: 4, fontWeight: 400, fontFamily: "ui-monospace, monospace", color: "var(--ink2)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {note.quote}
            </div>
          )}
          {note.quoteTechnical && <TechnicalNote text={note.quoteTechnical} />}
        </div>
      )}
    </div>
  );
}

export function MobileAutoCountSync({ onBack }: { onBack: () => void }) {
  const [state, setState] = useState<AcFilterState>(AC_DEFAULT_STATE);
  const [docType, setDocType] = useState<AcDocType | "">("");
  const [docNo, setDocNo] = useState("");
  const [range, setRange] = useState<AcDateRange>(AC_DEFAULT_DATE_RANGE);
  const [sort, setSort] = useState<AcSort>(AC_DEFAULT_SORT);

  const q = useAutoCountOutbox({ state, docNo });
  const d = q.data;
  const reload = q.reload;
  const requeue = useAcRequeue(useCallback(() => { reload(); }, [reload]));
  const expanded = useAcExpandedRows();
  const sendHistory = useAcSendHistory();
  const history = useAcReplacedGroup();
  const headline = acHeadline(d);
  const maxAttempts = d?.meta.max_attempts ?? 6;
  const loaded = acGroupByDocument(d?.rows ?? []);
  const typeCounts = acDocTypeCounts(loaded);
  const groups = acGroupsInRange(acGroupsOfType(loaded, docType), range);
  const split = acSplitReplaced(groups);
  const live = acSortGroups(split.live, sort);
  const items = acRegisterItems(live);

  const renderCard = (g: AcDocGroup) => (
    <OutboxCard
      group={g}
      maxAttempts={maxAttempts}
      sending={requeue.sendingId === g.current.id}
      note={requeue.notes[g.current.id]}
      open={expanded.isOpen(g.current)}
      onToggle={() => expanded.toggle(g.current)}
      historyOpen={sendHistory.isOpen(g)}
      onToggleHistory={() => sendHistory.toggle(g)}
      onSendAgain={() => void requeue.sendAgain(g.current.id)}
      onSendNow={() => void requeue.sendNow(g.current.id)}
      onRelink={() => void requeue.relink(g.current.id, g.current.doc_type, g.current.doc_no)}
      onArchive={() => void requeue.archiveDoc(g.current.id, g.current.doc_type, g.current.doc_no)}
      onRestore={() => void requeue.restoreDoc(g.current.id, g.current.doc_type, g.current.doc_no)}
    />
  );

  return (
    <div className="hz-m" style={{ position: "relative", display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <div>
            <button onClick={onBack} className="back" style={{ marginBottom: 4 }}>
              <span className="chev">‹</span> Back
            </button>
            <div className="eyebrow">System</div>
            <div className="scr-title">AutoCount Sync</div>
          </div>
        </div>

        <div className="chips" style={{ marginTop: 11 }}>
          {AC_FILTER_STATES.map((s) => (
            <CountChip
              key={s}
              label={AC_FILTER_STATE_LABEL[s]}
              count={acStateCount(d ?? null, s)}
              on={state === s}
              onClick={() => setState(s)}
            />
          ))}
        </div>
        <div className="chips" style={{ marginTop: 7 }}>
          <CountChip
            label="Every type"
            count={typeCounts.all}
            on={docType === ""}
            onClick={() => setDocType("")}
          />
          {AC_DOC_TYPES.map((t) => (
            <CountChip
              key={t}
              label={acDocTypePlural(t)}
              count={typeCounts[t]}
              on={docType === t}
              onClick={() => setDocType(t)}
            />
          ))}
        </div>
        <div className="chips" style={{ marginTop: 7 }}>
          {AC_DATE_RANGES.map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={range === r ? "chip on" : "chip"}
              aria-pressed={range === r}
            >
              {AC_DATE_RANGE_LABEL[r]}
            </button>
          ))}
        </div>
      </header>

      <div className="scroll hz-scroll" style={{ padding: 14, paddingBottom: 40 }}>
        <div
          style={{
            fontSize: 12, fontWeight: 700, lineHeight: 1.45, borderRadius: 11, padding: "10px 12px",
            marginBottom: 11, color: TONE_COLOR[headline.tone].fg, background: TONE_COLOR[headline.tone].bg,
            border: "1px solid var(--line)",
          }}
        >
          {headline.text}
        </div>

        {q.error && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, background: "var(--red-bg)", border: "1px solid #e6cccc", borderRadius: 12, padding: "11px 13px", marginBottom: 11 }}>
            <span style={{ fontSize: 12, color: "var(--red)", fontWeight: 600 }}>
              {AC_LOAD_FAILED_LINE}
              <span style={{ display: "block", marginTop: 3, fontWeight: 400, fontSize: 10.5, fontFamily: "ui-monospace, monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {q.error}
              </span>
            </span>
            <button
              onClick={() => q.reload()}
              style={{ border: "none", background: "transparent", color: "var(--red)", fontFamily: "inherit", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
            >
              Retry
            </button>
          </div>
        )}

        {!d && q.loading && (
          <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="card"><div className="card-b ph" style={{ height: 96, borderRadius: 14 }} /></div>
            ))}
          </div>
        )}

        {d && (
          <>

            <input
              value={docNo}
              onChange={(e) => setDocNo(e.target.value)}
              placeholder="Find a document number"
              aria-label="Find a document number"
              style={{ width: "100%", marginBottom: 11, fontFamily: "inherit", fontSize: 12, borderRadius: 9, border: "1px solid var(--line)", padding: "8px 10px", background: "var(--card)", color: "var(--ink)" }}
            />

            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
              <b style={{ fontSize: 13, color: "var(--ink)" }}>{acListTitle(state, docType)}</b>
              <span style={{ fontSize: 10.5, color: "var(--mut)", fontVariantNumeric: "tabular-nums" }}>
                {acListCountLine(groups.length, acListTotal(d, state))}
              </span>
            </div>

            {state === "archived" && (
              <p style={{ fontSize: 11.5, color: "var(--mut)", margin: "0 0 8px", lineHeight: 1.45 }}>
                {AC_ARCHIVED_TAB_NOTE}
              </p>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
              <button
                onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}
                style={{
                  fontFamily: "inherit", fontSize: 11, fontWeight: 700, cursor: "pointer",
                  border: "1px solid var(--line)", borderRadius: 8, padding: "3px 9px",
                  background: "var(--card)", color: "var(--mut)",
                }}
              >
                {AC_SORT_LABEL[sort]}
              </button>
            </div>

            {(d.truncated || !d.counts_complete) && (
              <div style={{ fontSize: 11, color: "var(--amber)", background: "var(--amber-bg)", borderRadius: 9, padding: "8px 10px", marginBottom: 11 }}>
                {d.truncated && (
                  <p style={{ margin: 0 }}>
                    Only the most recent documents are shown. The status counts still cover every
                    one; the type counts cover what is on screen.
                  </p>
                )}
                {!d.counts_complete && (
                  <p style={{ margin: d.truncated ? "5px 0 0" : 0 }}>{AC_COUNTS_PARTIAL_LINE}</p>
                )}
              </div>
            )}

            {groups.length === 0 ? (
              <div style={{ textAlign: "center", padding: "34px 12px", fontSize: 12, color: "var(--mut)" }}>
                {acEmptyLine(d, state)}
              </div>
            ) : split.live.length === 0 ? (
              <div style={{ textAlign: "center", padding: "34px 12px", fontSize: 12, color: "var(--mut)" }}>
                {AC_ONLY_REPLACED_LINE}
              </div>
            ) : (
              <>
                <MobileVirtualList
                  items={items}
                  getKey={(i) => i.key}
                  gap={8}
                  estimateHeight={62}
                  ariaLabel={`${live.length} loaded documents. Only visible cards are mounted; scroll to browse this loaded set.`}
                  renderItem={(i: AcRegisterItem) => (
                    i.kind === "day" ? <DaySeparator label={i.label} /> : renderCard(i.group)
                  )}
                />
                <div
                  style={{
                    marginTop: 10, fontSize: 10.5, color: "var(--mut)",
                    display: "flex", justifyContent: "space-between", gap: 10,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <span>{acShowingLine(live.length, acListTotal(d, state))}</span>
                </div>
              </>
            )}

            {split.replaced.length > 0 && (
              <div style={{ marginTop: 11, border: "1px dashed var(--line)", borderRadius: 11, background: "var(--card)" }}>
                <button
                  type="button"
                  aria-expanded={history.open}
                  onClick={history.toggle}
                  style={{
                    display: "flex", alignItems: "center", gap: 6, width: "100%", textAlign: "left",
                    fontFamily: "inherit", fontSize: 11.5, fontWeight: 700, color: "var(--mut)",
                    background: "transparent", border: "none", padding: "9px 11px", cursor: "pointer",
                  }}
                >
                  <span
                    aria-hidden
                    className="chev"
                    style={{
                      flex: "none", lineHeight: 1, display: "inline-block",
                      transform: history.open ? "rotate(90deg)" : undefined,
                    }}
                  >
                    ›
                  </span>
                  {acReplacedHeading(split.replaced.length)}
                </button>
                {history.open && (
                  <div style={{ borderTop: "1px solid var(--line)", padding: "9px 11px" }}>
                    <p style={{ margin: "0 0 8px", fontSize: 11, lineHeight: 1.5, color: "var(--mut)" }}>
                      {AC_REPLACED_GROUP_NOTE}
                    </p>
                    <MobileVirtualList
                      items={split.replaced}
                      getKey={(g) => g.key}
                      gap={8}
                      estimateHeight={62}
                      ariaLabel={`${split.replaced.length} replaced documents, kept as a record.`}
                      renderItem={renderCard}
                    />
                  </div>
                )}
              </div>
            )}

          </>
        )}
      </div>
    </div>
  );
}

export default MobileAutoCountSync;
