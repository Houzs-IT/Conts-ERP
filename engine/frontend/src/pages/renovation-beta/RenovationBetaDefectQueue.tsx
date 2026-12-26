/* Projects > Defects (TODO item 17, after Hookka's QC pending queue): every open defect of every renovation project in
   one list, under its project, most overdue first, with the handover checks still open. Tabs: All open, To fix,
   To check (fixed, waiting for someone to check and close), Overdue, No one named. A row opens the project's Defects
   tab, where the ticket is worked as before. "+ Report a problem" asks which project, then opens that project's
   report form (experience walk W2-25: site staff who opened Defects from the menu had no way to report one). */

import { useMemo, useState, type ReactElement } from "react";
import { isString, oneOf, useListMemory } from "../../hooks/useListMemory";
import { Link, useNavigate } from "react-router-dom";
import { CalendarDays, ChevronRight, ClipboardCheck, MapPin, Plus, Search, User } from "lucide-react";
import { useAuth } from "../../auth/AuthContext";
import { useQuery } from "../../hooks/useQuery";
import { BetaLoading } from "./BetaLoading";
import { BetaSkin, WS, WsBadge, WsDialog, WsEmpty, WsFilterPill, WsPageHead, WsStyle, btnStyle, inputStyle, TONE_ALERT, TONE_QUIET, TONE_WAIT } from "./BetaWsUi";
import { boardApi, boardKey, type BetaBoardProject } from "./renovationBetaBoardApi";
import { tradeLabel } from "./betaShared";
import { handoverApi, type QueueDefect } from "./renovationBetaHandoverApi";
import { QUEUE_TABS, inTab, matchesSearch, progressLine, queueByProject, queueDaysLate, queueStage, tabCounts, type QueueTab } from "./renovationBetaHandoverModel";
import { dayMonth, mytDay } from "./renovationBetaModel";
import { BETA } from "./renovationBetaTheme";

const projectHref = (id: number): string => `/renovation/projects/${id}?tab=defects`;
/** The project's Defects tab with its report form open (BetaDefectsTab reads ?report=1). */
export const reportHref = (id: number): string => `${projectHref(id)}&report=1`;

/** The projects a problem can be reported on, newest first, matching every word typed against the name, the
    customer, the building, the unit or the code. Handed-over projects stay: defects are found after handover too. */
type ReportableProject = Pick<BetaBoardProject, "id" | "name" | "customerName" | "building" | "unitNo" | "code">;
export function reportableProjects<P extends ReportableProject>(projects: readonly P[], query: string): P[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = (p: P) => [p.name, p.customerName, p.building, p.unitNo, p.code].filter(Boolean).join(" ").toLowerCase();
  return projects.filter((p) => words.every((w) => text(p).includes(w))).sort((a, b) => b.id - a.id);
}

/** What the queue says when no row shows (walk W2-26). A search kept from an earlier visit is named, with Clear search
    beside it, so an open defect is never hidden behind a bare "Nothing matches". */
export function queueEmptyText(o: { defects: number; checks: number; search: string; tab: QueueTab }): string {
  const typed = o.search.trim();
  if (o.defects === 0 && o.checks === 0) return "No open defects. Everything reported has been closed.";
  const label = QUEUE_TABS.find(([key]) => key === o.tab)?.[1] ?? "this tab";
  if (typed) return o.tab === "all" ? `Nothing matches "${typed}".` : `Nothing in ${label} matches "${typed}".`;
  if (o.defects === 0) return "No open defects.";
  return `None in ${label} right now.`;
}

export function RenovationBetaDefectQueue(): ReactElement {
  return (
    <>
      <BetaSkin />
      <QueueScreen />
    </>
  );
}

function QueueScreen(): ReactElement {
  const q = useQuery(["renovation-beta", "defect-queue"], () => handoverApi.queue(), []);
  const canReport = useAuth().can("projects.write");
  const [picking, setPicking] = useState(false);
  const [tab, setTab] = useListMemory<QueueTab>("defect-queue", "tab", "all", oneOf("all", "to_fix", "check", "overdue", "unassigned"));
  const [search, setSearch] = useListMemory("defect-queue", "search", "", isString);
  const today = mytDay(new Date().toISOString());
  const defects = useMemo(() => q.data?.defects ?? [], [q.data]);
  const counts = useMemo(() => tabCounts(defects, today), [defects, today]);
  const shown = useMemo(() => defects.filter((d) => inTab(d, tab, today) && matchesSearch(d, search)), [defects, tab, search, today]);
  const checks = q.data?.checks ?? [];
  // Open checks show with every tab but To check and Overdue, which are about defects only.
  const showChecks = (tab === "all" || tab === "to_fix") && !search.trim();
  const groups = useMemo(() => queueByProject(shown, showChecks ? checks : [], today), [shown, checks, showChecks, today]);

  return (
    <div className="bws" style={{ display: "flex", flexDirection: "column", gap: 16, width: "100%", minWidth: 0, paddingBottom: 40 }}>
      <WsStyle />
      <WsPageHead
        title="Defects"
        sub={<>Every open defect across projects{counts.overdue > 0 && <span style={{ color: WS.red, fontWeight: 600 }}> · {counts.overdue} overdue</span>}</>}
        right={canReport ? (
          <button type="button" onClick={() => setPicking(true)} style={{ ...btnStyle("teal", "lg"), borderRadius: 10 }}>
            <Plus size={16} aria-hidden="true" />Report a problem
          </button>
        ) : undefined}
      />
      {picking && <ReportProjectPicker onClose={() => setPicking(false)} />}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {QUEUE_TABS.map(([key, label]) => (
          <WsFilterPill key={key} on={tab === key} onClick={() => setTab(key)}>{label}{q.data ? ` · ${counts[key]}` : ""}</WsFilterPill>
        ))}
        <label style={{ position: "relative", flex: "1 1 220px", maxWidth: 360, marginLeft: "auto" }}>
          <span className="sr">Search defects</span>
          <Search size={16} aria-hidden="true" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: BETA.muted }} />
          <input type="search" value={search} placeholder="Project, area, who fixes it" style={{ ...inputStyle, paddingLeft: 32 }} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>

      {q.loading && !q.data ? <BetaLoading label="Loading defects" size="inline" />
        : q.error && !q.data ? (
          <div role="alert" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 14, color: WS.red }}>
            <span>The defects could not be loaded: {q.error}</span>
            <button type="button" onClick={q.reload} style={btnStyle("outline", "sm")}>Retry</button>
          </div>
        )
        : groups.length === 0 ? (
          <WsEmpty>
            {queueEmptyText({ defects: defects.length, checks: checks.length, search, tab })}
            {search.trim() && (defects.length > 0 || checks.length > 0) && (
              <div style={{ marginTop: 10 }}><button type="button" onClick={() => setSearch("")} style={btnStyle("outline", "sm")}>Clear search</button></div>
            )}
          </WsEmpty>
        )
        : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {groups.map((g) => (
              <section key={g.projectId} aria-label={g.label} style={{ background: BETA.surface, border: `1px solid ${BETA.line}`, borderRadius: 12, overflow: "hidden" }}>
                <Link to={projectHref(g.projectId)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", background: WS.panel, color: "inherit", textDecoration: "none" }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 700, overflowWrap: "anywhere" }}>{g.label}</span>
                  {g.defects.length > 0 && <span style={{ fontSize: 13, color: BETA.muted }}>{g.defects.length} open</span>}
                  <ChevronRight size={18} aria-hidden="true" style={{ color: BETA.muted }} />
                </Link>
                {g.check && (
                  <Link to={projectHref(g.projectId)} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 10px", padding: "10px 14px", borderTop: `1px solid ${BETA.line}`, color: "inherit", textDecoration: "none" }}>
                    <ClipboardCheck size={16} aria-hidden="true" style={{ color: BETA.muted }} />
                    <span style={{ fontSize: 14, fontWeight: 600 }}>Handover check open: {g.check.templateName}</span>
                    <span style={{ fontSize: 13, color: BETA.muted }}>{progressLine(g.check)}{g.check.startedAt ? ` · started ${dayMonth(mytDay(g.check.startedAt))}` : ""}</span>
                  </Link>
                )}
                {g.defects.length > 0 && (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {g.defects.map((d) => <li key={d.id} style={{ borderTop: `1px solid ${BETA.line}` }}><DefectRow d={d} today={today} /></li>)}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
    </div>
  );
}

/** "Which project is it on?": a project picked opens its Defects tab with the report form open. */
function ReportProjectPicker({ onClose }: { onClose: () => void }): ReactElement {
  const navigate = useNavigate();
  const board = useQuery(boardKey(), () => boardApi.board(), []);
  const [search, setSearch] = useState("");
  const shown = useMemo(() => reportableProjects(board.data?.projects ?? [], search), [board.data, search]);
  return (
    <WsDialog title="Report a problem" sub="Which project is it on?" onClose={onClose}>
      <label style={{ display: "block", marginBottom: 10 }}>
        <span className="sr">Find the project</span>
        <input type="search" autoFocus value={search} placeholder="Project, customer, building or unit" style={inputStyle} onChange={(e) => setSearch(e.target.value)} />
      </label>
      {board.loading && !board.data ? <BetaLoading label="Loading projects" size="inline" />
        : board.error && !board.data ? <p role="alert" style={{ fontSize: 14, color: WS.red }}>The projects could not be loaded: {board.error}</p>
        : shown.length === 0 ? <WsEmpty>{search.trim() ? "No project matches." : "There are no projects yet."}</WsEmpty>
        : (
          <ul aria-label="Projects" style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: "55vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
            {shown.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => navigate(reportHref(p.id))}
                  style={{ display: "flex", width: "100%", alignItems: "center", gap: 10, padding: "10px 12px", border: `1px solid ${BETA.line}`, borderRadius: 10, background: BETA.surface, color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer" }}>
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{p.name}</span>
                    <span style={{ fontSize: 13, color: BETA.muted, overflowWrap: "anywhere" }}>{[p.customerName, [p.building, p.unitNo].filter(Boolean).join(" "), p.code].filter(Boolean).join(" · ")}</span>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" style={{ color: BETA.muted }} />
                </button>
              </li>
            ))}
          </ul>
        )}
    </WsDialog>
  );
}

function DefectRow({ d, today }: { d: QueueDefect; today: string }): ReactElement {
  const stage = queueStage(d);
  const late = queueDaysLate(d, today);
  const who = [d.assigneeName, tradeLabel(d.trade)].filter(Boolean).join(" · ");
  return (
    <Link to={projectHref(d.projectId)} aria-label={`Open defect: ${d.location ?? "no area"}, ${d.description ?? ""}`}
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 14px", padding: "10px 14px", color: "inherit", textDecoration: "none" }}>
      <span style={{ flex: "2 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: BETA.muted }}><MapPin size={13} aria-hidden="true" />{d.location ?? "No area given"}</span>
        <span style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{d.description ?? "No description"}</span>
      </span>
      <span style={{ flex: "1 1 160px", display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: who ? WS.text2 : WS.amber, fontWeight: who ? 400 : 600 }}>
        <User size={13} aria-hidden="true" />{who || "No one named"}
      </span>
      <span style={{ flex: "1 1 140px", display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: late > 0 ? WS.red : BETA.muted, fontWeight: late > 0 ? 700 : 400 }}>
        <CalendarDays size={13} aria-hidden="true" />
        {stage === "check" ? `Fixed ${d.fixedAt ? dayMonth(mytDay(d.fixedAt)) : ""}` : late > 0 ? `Overdue ${late} day${late === 1 ? "" : "s"}` : d.dueDate ? `Fix by ${dayMonth(d.dueDate)}` : "No fix-by date"}
      </span>
      <WsBadge tone={stage === "check" ? TONE_QUIET : late > 0 ? TONE_ALERT : TONE_WAIT}>{stage === "check" ? "To check" : "To fix"}</WsBadge>
    </Link>
  );
}
