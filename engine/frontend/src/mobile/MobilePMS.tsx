import { rmFromText } from "../lib/money";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { formatPhone } from "../vendor/shared/phone";
import { MobileVirtualList } from "./MobileVirtualList";
import { MobileGantt } from "./MobileGantt";
import { MediaLightbox, type MediaItem } from "../components/MediaLightbox";
import { SearchProgress } from "../components/SearchProgress";
import { SearchScopeHint } from "../components/SearchScopeHint";
import { useSearchResultTransition } from "../hooks/useServerSearch";
import { booleanPreference, useIdentityPreference } from "../hooks/useIdentityPreference";
import { useAuth } from "../auth/AuthContext";
import { isSalesNonDirector, isSalesDirectorUser, canLogSalesEntry, canCreateEvent } from "../auth/salesAccess";
import { NewProjectSheet } from "./MobileNewProject";
import { capability } from "../auth/capabilities";
import { roleLabelAdmitsRole } from "../auth/roleLabelAdmits";
import { readProjectAccess, projectAccessUnresolved, holdsChecklistApproval } from "../auth/projectAccess";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { useNotify } from "../vendor/scm/components/NotifyDialog";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { formatCurrency, formatDate, todayInAppTz } from "../lib/utils";
import { pmsStageLabel, pmsStageVariant, type PmsStageVariant } from "../vendor/scm/lib/pms-status";
import { ledgerCategoryLabel } from "../vendor/scm/lib/pms-ledger-categories";
import { isReviewableTitle } from "../vendor/scm/lib/pms-reviewable-titles";
import { PROJECT_STATUS_OPTIONS, paymentPillOptions } from "../vendor/scm/lib/pms-project-status";
import "./mobile.css";
import { fmtTime } from "../vendor/shared/format";
import { DateField } from "../vendor/scm/components/DateField";
import { EditProjectSheet } from "./MobileEditProjectSheet";
import { DefectActionsCtx, DefectFileActions, type AttachmentAction } from "./MobilePmsDefectActions";
import { PlanFileChips } from "./MobilePmsPlanFileChips";
import { floorPlanTileVisible } from "./MobilePmsFloorPlanTiles";
import { SoloSafeName, useCanSeeSoloOrganizer, isSoloMasked, shownProjectName } from "../pages/projects/SoloSafeName";

type ProjectListRow = {
  id: number;
  code: string;
  name: string;
  stage: string | null;
  status: string | null;
  brand: string | null;
  start_date: string | null;
  end_date: string | null;
  state: string | null;
  venue: string | null;
  booth_no: string | null;
  event_type_name: string | null;
  progress_pct?: number | null;
  pic_name: string | null;
  active_section_name?: string | null;
  sections_total?: number;
  sections_complete?: number;
  sales_tasks_total?: number;
  sales_tasks_done?: number;
};

type ListResponse = {
  data?: ProjectListRow[];
  projects?: ProjectListRow[];
  rows?: ProjectListRow[];
  total?: number;
};

type ChecklistItem = {
  id: number;
  seq: number;
  title: string;
  role_label: string | null;
  due_date: string | null;
  status: string | null;
  section_id: number | null;
  owner_name?: string | null;
  required_perm?: string | null;
  pill_kind?: string | null;
  pill_value?: string | null;
  review_status?: string | null;
  notes?: string | null;
};

type TaskAttachment = {
  id: number;
  item_id: number;
  r2_key: string;
  file_name: string | null;
  mime_type: string | null;
  uploader_name?: string | null;
  uploaded_at?: string | null;
  archived_at?: string | null;
  caption?: string | null;
};

type TasklistSection = {
  id: number;
  name: string;
  sort_order: number;
};

type SectionProgress = {
  id: number;
  name: string;
  sort_order: number;
  total: number;
  done: number;
  na: number;
  complete: number;
};

type SalesAttendee = {
  sales_rep_id: number;
  rep_code: string | null;
  rep_name: string | null;
  user_name: string | null;
};

type PhasePhoto = {
  id: number;
  phase: "setup" | "dismantle" | string;
  r2_key: string | null;
  caption: string | null;
  uploaded_by_name?: string | null;
  uploaded_at?: string | null;
};

type ProjectDetail = {
  project: {
    id: number;
    code: string;
    name: string;
    stage: string | null;
    status: string | null;
    brand: string | null;
    start_date: string | null;
    end_date: string | null;
    state: string | null;
    venue: string | null;
    venue_address?: string | null;
    booth_no: string | null;
    organizer?: string | null;
    event_type_name?: string | null;
    duration_days?: number | null;
    pic_id?: number | null;
    pic_name?: string | null;
    pic_phone?: string | null;
    payment_status?: string | null;
    archived_at?: string | null;
    setup_start_at?: string | null;
    dismantle_start_at?: string | null;
    setup_driver_user_id?: number | null;
    dismantle_driver_user_id?: number | null;
    setup_lorry_id?: number | null;
    dismantle_lorry_id?: number | null;
    setup_driver_name?: string | null;
    dismantle_driver_name?: string | null;
    setup_lorry_plate?: string | null;
    dismantle_lorry_plate?: string | null;
    setup_crew?: string | null;
    dismantle_crew?: string | null;
  };
  stock_transfers?: StockTransfer[];
  finance: {
    rental: number | null;
    contractor_cost: number | null;
    license_fee: number | null;
    misc_cost: number | null;
    deposit_refund: number | null;
    total_sales: number | null;
  } | null;
  finance_lines?: FinanceLine[];
  checklist?: ChecklistItem[];
  checklist_attachments?: TaskAttachment[];
  sections?: TasklistSection[];
  section_progress?: SectionProgress[];
  sales_attendees?: SalesAttendee[];
  attachments?: ProjectAttachment[];
  _access?: {
    level?: string;
    pms?: { canFinancial?: boolean; canEdit?: boolean; canPayment?: boolean; canSetupDismantle?: boolean; role?: string };
  };
};

type StockTransfer = {
  id: number;
  direction?: string | null;
  confirmed?: number | boolean | null;
  confirmed_at?: string | null;
  confirmedAt?: string | null;
  created_by_name?: string | null;
  createdByName?: string | null;
  confirmed_by_name?: string | null;
  confirmedByName?: string | null;
  transferred_at?: string | null;
  transferredAt?: string | null;
  record_r2_key?: string | null;
  recordR2Key?: string | null;
  file_name?: string | null;
  fileName?: string | null;
};

type FinanceLine = {
  id: number;
  kind: string;
  category: string;
  description?: string | null;
  amount: number;
  occurred_at?: string | null;
  occurredAt?: string | null;
  r2_key?: string | null;
  r2Key?: string | null;
  file_name?: string | null;
  fileName?: string | null;
  created_by_name?: string | null;
  createdByName?: string | null;
  auto_source?: string | null;
  autoSource?: string | null;
  source?: string | null;
  source_id?: number | null;
};

type ProjectAttachment = {
  id: number;
  category?: string | null;
  r2_key?: string | null;
  r2Key?: string | null;
  file_name?: string | null;
  fileName?: string | null;
  mime_type?: string | null;
  mimeType?: string | null;
  uploader_name?: string | null;
  uploaderName?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
};

type Lorry = { id: number; plate: string | null; type?: string | null; is_internal?: boolean | null };

type PicUser = { id: number; name: string | null; email: string };
type SalesRepOption = { id: number; code: string | null; name: string | null };
type FleetStaff = { id: number; name: string | null; role_name: string | null; phone?: string | null; company_phone?: string | null; companyPhone?: string | null };

type NotifyFn = (o: { title: string; body?: ReactNode; tone?: "info" | "error" }) => Promise<void>;
type ConfirmFn = (o: { title: string; body?: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }) => Promise<boolean>;
type PromptFn = (o: { title: string; body?: ReactNode; defaultValue?: string; placeholder?: string; confirmLabel?: string; validate?: (v: string) => string | null }) => Promise<string | null>;
type SetBusy = Dispatch<SetStateAction<boolean>>;

function pick<T>(...vals: (T | null | undefined)[]): T | null {
  for (const v of vals) if (v != null) return v;
  return null;
}

const dm = (d: string | null | undefined) => formatDate(d);
const dOnly = (d: string | null | undefined) => dm(d);
const tOnly = (d: string | null | undefined) => {
  const m = d ? /T(\d{2}:\d{2})/.exec(d) : null;
  return m ? m[1] : fmtTime(d);
};
const uploaderCredit = (photo: PhasePhoto | undefined) => {
  if (!photo) return "Not uploaded yet";
  const who = photo.uploaded_by_name?.trim();
  const when = photo.uploaded_at ? `${dm(photo.uploaded_at)} ${tOnly(photo.uploaded_at)}` : null;
  return ["Uploaded by " + (who || "crew"), when].filter(Boolean).join(" · ");
};

const FALLBACK_PIPELINE = [
  "Confirmed",
  "Setup",
  "Floorplan",
  "3D",
  "Stocks Transfer",
  "Setup/Dismantle",
  "Filled Floorplan",
  "Event Complete",
  "Done",
];

const STAGE_TO_INDEX: Record<string, number> = {
  draft: 1,
  setup: 2,
  live: 6,
  dismantle: 5,
  completed: 8,
};

export function MobilePMS({ onBack, initialProjectId }: { onBack?: () => void; initialProjectId?: number }) {
  const [openId, setOpenId] = useState<number | null>(initialProjectId ?? null);
  const [direct, setDirect] = useState<boolean>(initialProjectId != null);

  if (openId != null) {
    return <ProjectDetailView id={openId} onBack={() => (direct ? onBack?.() : setOpenId(null))} />;
  }
  return <ProjectListView onOpen={(id) => { setDirect(false); setOpenId(id); }} onBack={onBack} />;
}

type StageVariant = PmsStageVariant;
const stageLabel = pmsStageLabel;
const stageVariant = pmsStageVariant;

const STAGE_TINT: Record<StageVariant, { bg: string; fg: string }> = {
  neutral: { bg: "#eef0ec", fg: "#767b6e" },
  open: { bg: "#f6efd9", fg: "#6e4d12" },
  "in-progress": { bg: "#e2f0e9", fg: "#2f8a5b" },
  closed: { bg: "#eef0ec", fg: "#767b6e" },
  error: { bg: "#f7e7e5", fg: "#a13a34" },
};

const STAGE_FILTERS: [string, string][] = [
  ["all", "All"],
  ["draft", "Draft"],
  ["setup", "Setup"],
  ["live", "Live"],
  ["dismantle", "Dismantle"],
  ["completed", "Completed"],
];

const PMS_PAGE_SIZE = 30;

function ProjectListView({ onOpen, onBack }: { onOpen: (id: number) => void; onBack?: () => void }) {
  const { can, user } = useAuth();
  const salesList = isSalesNonDirector(user);
  const [q, setQ] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const tickOnly = can("projects.checklist.tick") && !can("projects.write");
  const [assignedOnly, setAssignedOnly] = useState<boolean | null>(null);
  const showAssigned = tickOnly && (assignedOnly ?? true);
  const [myPendingOn, setMyPendingOn] = useIdentityPreference("projects:myPending", false, booleanPreference);
  const [creating, setCreating] = useState(false);
  const notify = useNotify();
  const _pos = (user?.position_name ?? "").trim();
  const _dept = (user?.department_name ?? "").trim();
  const _isDirector = !!user?.permissions?.includes("*") || /\b(super admin|sales director|finance manager)\b/i.test(_pos);
  const _isCrew = /\b(driver|helper)\b/i.test(_pos) || /storekeeper/i.test(_pos) || /^warehouse crew/i.test(_pos);
  const _isSalesExec = (/sales/i.test(_dept) || /^sales/i.test(_pos)) && !_isDirector;
  const restrictedCohort = _isCrew || _isSalesExec;
  const visibleStageFilters = restrictedCohort
    ? STAGE_FILTERS.filter(([k]) => k === "setup" || k === "dismantle")
    : STAGE_FILTERS;
  const myEventsOn = tickOnly ? showAssigned : true;
  const [debouncedQ, setDebouncedQ] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const buildParams = (page: number): string => {
    const p = new URLSearchParams();
    p.set("page", String(page));
    p.set("per_page", String(PMS_PAGE_SIZE));
    if (stageFilter !== "all") {
      if (restrictedCohort && (stageFilter === "setup" || stageFilter === "dismantle")) {
        p.set("phase", stageFilter);
      } else {
        p.set("stage", stageFilter);
      }
    }
    if (debouncedQ) p.set("search", debouncedQ);
    if (showAssigned) p.set("assigned_to_me", "1");
    if (myPendingOn) p.set("my_pending", "1");
    return p.toString();
  };
  const {
    data, isLoading, isFetching, isPlaceholderData, error,
    fetchNextPage, hasNextPage, isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ["mobile-pms-list-paged", stageFilter, debouncedQ, showAssigned, myPendingOn],
    queryFn: ({ pageParam, signal }) => api.get<ListResponse>(`/api/projects?${buildParams(pageParam)}`, { signal }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + (p.data?.length ?? p.projects?.length ?? p.rows?.length ?? 0), 0);
      return loaded < (last.total ?? 0) ? pages.length + 1 : undefined;
    },
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const rows = useMemo(
    () => data?.pages.flatMap((p) => p.data ?? p.projects ?? p.rows ?? []) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.total ?? 0;
  const searchTransition = useSearchResultTransition({
    inputTerm: q,
    requestTerm: debouncedQ,
    isFetching,
    isPlaceholderData,
    hasData: data !== undefined,
    hasError: Boolean(error),
  });
  const visibleRows = searchTransition.resultsAreStale ? [] : rows;

  useEffect(() => {
    const target = sentinelRef.current;
    if (!target || !hasNextPage) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { root: scrollRef.current, rootMargin: "0px 0px 600px 0px" },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, rows.length]);

  return (
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {onBack && (
              <span onClick={onBack} role="button" aria-label="Back" style={{ fontSize: 22, lineHeight: 1, color: "var(--brand)", cursor: "pointer" }}>‹</span>
            )}
            <div>
              <div className="eyebrow">PMS</div>
              <div className="scr-title">Projects</div>
            </div>
          </div>
          {canCreateEvent(user) && (
            <button
              className="tinybtn"
              style={{ marginLeft: "auto", background: "var(--brand)", borderColor: "var(--brand)", color: "#fff", fontWeight: 700 }}
              onClick={() => setCreating(true)}
            >
              + New
            </button>
          )}
        </div>
        <div className="hdr-row" style={{ marginTop: 11 }}>
          <div className="searchbar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9aa093" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search project · venue" />
          </div>
          <SearchProgress active={searchTransition.isSearching} label="Searching…" />
        </div>
        <SearchScopeHint scope="server" searching={searchTransition.isSearching} countPending={isLoading || isPlaceholderData || Boolean(error) || searchTransition.resultsAreStale} resultCount={totalCount} term={q} className="mt-1 px-1" />
        <div className="chips" style={{ marginTop: 11 }}>
          <button
            onClick={() => setMyPendingOn(!myPendingOn)}
            className={myPendingOn ? "chip on" : "chip"}
          >
            My pending
          </button>
          {(tickOnly || restrictedCohort) && (
            <button
              onClick={() => { if (tickOnly) setAssignedOnly(!showAssigned); }}
              className={myEventsOn ? "chip on" : "chip"}
              style={myEventsOn ? undefined : { borderColor: "#bcdcd7", color: "#16695f" }}
            >
              My events
            </button>
          )}
          {visibleStageFilters.map(([k, label]) => (
            <button key={k} onClick={() => setStageFilter(k)} className={stageFilter === k ? "chip on" : "chip"}>{label}</button>
          ))}
        </div>
      </header>

      <div ref={scrollRef} className="scroll" style={{ padding: 14, paddingBottom: 120 }}>

        {isLoading && <div style={{ textAlign: "center", color: "#9aa093", fontSize: 12, padding: "26px 0" }}>Loading…</div>}
        {error && <div style={{ textAlign: "center", color: "#b23a3a", fontSize: 12, padding: "26px 0" }}>Couldn't load projects. Pull to try again.</div>}
        {!isLoading && !error && myPendingOn && rows.length === 0 && (
          <div style={{ textAlign: "center", padding: "26px 0" }}>
            <div style={{ color: "#9aa093", fontSize: 12 }}>Nothing pending on your side.</div>
            <button className="tinybtn" style={{ marginTop: 10 }} onClick={() => setMyPendingOn(false)}>Show all events</button>
          </div>
        )}
        {!isLoading && !error && !myPendingOn && showAssigned && rows.length === 0 && (
          <div style={{ textAlign: "center", padding: "26px 0" }}>
            <div style={{ color: "#9aa093", fontSize: 12 }}>No events assigned to you{stageFilter !== "all" || debouncedQ ? " match these filters" : " yet"}.</div>
            <button className="tinybtn" style={{ marginTop: 10 }} onClick={() => setAssignedOnly(false)}>Show all events</button>
          </div>
        )}
        {!isLoading && !error && (
          <>
            {visibleRows.length > 0 && (
              <MobileVirtualList
                items={visibleRows}
                getKey={(r) => r.id}
                estimateHeight={108}
                renderItem={(r) => {
              const s = (r.stage ?? "").toLowerCase();
              const dimmed = s === "cancelled" || s === "closed";
              const where = r.venue || r.state || null;
              const dates = [dm(r.start_date), dm(r.end_date)].join(" – ");
              return (
                <div key={r.id} onClick={() => onOpen(r.id)} className="card" style={{ cursor: "pointer", ...(dimmed ? { opacity: 0.55, filter: "grayscale(.5)" } : null) }}>
                  <div className="card-b" style={{ padding: "12px 13px" }}>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 800, color: "var(--ink)", lineHeight: 1.3 }}><SoloSafeName p={r} /></span>
                      {salesList ? (
                        (r.sales_tasks_total ?? 0) > 0 ? (
                          <span
                            className="spill"
                            style={{ flex: "none", background: STAGE_TINT.open.bg, color: STAGE_TINT.open.fg, border: "none" }}
                            title={`Your tasks · ${r.sales_tasks_done ?? 0}/${r.sales_tasks_total} done`}
                          >
                            MY TASKS <span style={{ opacity: 0.6 }}>{r.sales_tasks_done ?? 0}/{r.sales_tasks_total}</span>
                          </span>
                        ) : (
                          <StageBadge stage={r.stage} />
                        )
                      ) : (
                        <SectionStageBadge row={r} />
                      )}
                    </div>
                    {(r.brand || where) && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                        {r.brand && <ListChip>{r.brand}</ListChip>}
                        {where && <ListChip>{where}</ListChip>}
                      </div>
                    )}
                    {!!(r as any).my_pending_titles && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                        {String((r as any).my_pending_titles).split("|").map((t: string) => (
                          <span key={t} className="rbadge" style={{ background: "#fdf1e3", color: "#a16a2e" }}>
                            ⏳ {t}
                          </span>
                        ))}
                      </div>
                    )}
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, paddingTop: 8, borderTop: "1px solid #f0f1ed" }}>
                      <span className="tnum" style={{ flex: 1, minWidth: 0, fontSize: 11, color: "var(--mut)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {dates}{r.pic_name ? <> · PIC <b style={{ color: "#414539" }}>{r.pic_name}</b></> : ""}
                      </span>
                      {salesList
                        ? (r.sales_tasks_total ?? 0) > 0 && (
                            <MiniProgress pct={(100 * (r.sales_tasks_done ?? 0)) / (r.sales_tasks_total as number)} />
                          )
                        : typeof r.progress_pct === "number" && <MiniProgress pct={r.progress_pct} />}
                    </div>
                  </div>
                </div>
              );
                }}
              />
            )}
            {visibleRows.length > 0 && hasNextPage && (
              <div ref={sentinelRef} aria-hidden style={{ height: 1 }} />
            )}
            {visibleRows.length > 0 && isFetchingNextPage && (
              <div style={{ textAlign: "center", padding: "14px 0 2px", fontSize: 11.5, color: "#9aa093" }}>Loading more…</div>
            )}
            {!visibleRows.length && !searchTransition.isSearching && (
              <div className="empty">
                <div className="empty-t">No projects</div>
                <div className="empty-s">No projects match this filter.</div>
              </div>
            )}
          </>
        )}
      </div>
      {creating && (
        <NewProjectSheet
          notify={notify}
          onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); onOpen(id); }}
        />
      )}
    </div>
  );
}

function ProjectDetailView({ id, onBack }: { id: number; onBack: () => void }) {
  const { pageAccess, can, user } = useAuth();
  const salesAccess = pageAccess("sales");
  const canLogSale = canLogSalesEntry(salesAccess);
  const canWrite = can("projects.write");
  const canManage = can("projects.manage");
  const canTick = canWrite || can("projects.checklist.tick");

  const qc = useQueryClient();
  const confirm = useConfirm();
  const notify = useNotify();
  const prompt = usePrompt();
  const [busy, setBusy] = useState(false);
  const [metaExpanded, setMetaExpanded] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ["mobile-pms-detail", id],
    queryFn: () => api.get<ProjectDetail>(`/api/projects/${id}`),
    staleTime: 15_000,
  });

  // THE server's decision for this user × project, read fail-closed. One reader,
  // shared with the desktop Projects.tsx (auth/projectAccess) — desktop and
  // mobile are one logic layer. Resolved up here so it can gate the FETCHES
  // below, not just the rendering: "off" means the query never fires.
  //
  // `data == null` (still loading) resolves to all-denied, which is the same
  // answer the old code gave and is what keeps the phase-photos fetch from
  // firing before we know.
  const access = readProjectAccess(data);
  const accessUnresolved = projectAccessUnresolved(data);

  // Setup & Dismantle section (crew editor + phase photos) is section-gated by
  // the PMS role (owner 2026-07-15): hidden from every non-director Sales user,
  // even the project's own PIC — single logic layer with the desktop
  // Projects.tsx gate. The backend strips the crew + document rows either way.
  // Computed up here so it can also gate the phase-photos fetch below (off, not
  // hide — no fetch when the section is hidden).
  //
  // Reads the ONE fail-closed reader (auth/projectAccess) — desktop and mobile
  // share that logic layer. The `(data._access?.level ?? "full") === "full"`
  // fallback is gone: it made a MISSING permission payload mean full access.
  const canSetupDismantle = access.canSetupDismantle;

  const { data: photoData } = useQuery({
    queryKey: ["mobile-pms-phase-photos", id],
    queryFn: () => api.get<{ photos: PhasePhoto[] }>(`/api/projects/${id}/phase-photos`),
    staleTime: 15_000,
    retry: false,
  });
  const photos = photoData?.photos ?? [];

  const picUsersQ = useQuery({
    queryKey: ["mobile-pms-pic-users"],
    queryFn: () => api.get<{ users: PicUser[] }>(`/api/users?department=${encodeURIComponent("Sales")}`),
    staleTime: 5 * 60_000,
    enabled: canWrite,
    retry: false,
  });
  const picUsers = picUsersQ.data?.users ?? [];

  const salesRepsQ = useQuery({
    queryKey: ["mobile-pms-sales-reps"],
    queryFn: () => api.get<{ data: SalesRepOption[] }>(`/api/projects/sales-rep-options`),
    staleTime: 5 * 60_000,
    enabled: canWrite,
    retry: false,
  });
  const salesReps = salesRepsQ.data?.data ?? [];

  const fleetQ = useQuery({
    queryKey: ["mobile-pms-fleet"],
    queryFn: () => api.get<{ data: FleetStaff[] }>(`/api/fleet/staff`),
    staleTime: 5 * 60_000,
    enabled: canWrite && canSetupDismantle,
    retry: false,
  });
  const drivers = useMemo(
    () => (fleetQ.data?.data ?? []).filter((s) => (s.role_name ?? "").toLowerCase() === "driver"),
    [fleetQ.data],
  );

  const lorriesQ = useQuery({
    queryKey: ["mobile-pms-lorries"],
    queryFn: () => api.get<{ lorries: Lorry[] }>(`/api/scm/lorries`),
    staleTime: 5 * 60_000,
    enabled: canWrite && canSetupDismantle,
    retry: false,
  });
  const lorries = lorriesQ.data?.lorries ?? [];

  useEffect(() => {
    api.post(`/api/projects/${id}/read`).catch(() => {});
  }, [id]);

  const reload = () => {
    void qc.invalidateQueries({ queryKey: ["mobile-pms-detail", id] });
    void qc.invalidateQueries({ queryKey: ["mobile-pms-list-paged"] });
  };
  const reloadPhotos = () => qc.invalidateQueries({ queryKey: ["mobile-pms-phase-photos", id] });

  // Two-stage defect triage (owner 2026-08-07; state split 2026-08-11):
  // canReview = THIS project's state reviewer — Nancy (Ops Exec role) for the
  // region states, Shukor (Storekeeper Supervisor position) for the rest;
  // admin always. canPurchase = purchaser (Sim/Farra) / BD / admin closes an
  // escalated (Replace) defect. Mirrors desktop.
  const defectActionsValue = useMemo(
    () => ({
      actions: (((data as any)?.checklist_attachment_actions ?? []) as AttachmentAction[]),
      canReview: (() => {
        if (!user) return false;
        const perms = user.permissions ?? [];
        if (perms.includes("*") || perms.includes("projects.manage")) return true;
        const region = new Set(["pulau pinang", "kelantan", "terengganu", "perak"]);
        const inRegion = region.has(((data as any)?.project?.state ?? "").trim().toLowerCase());
        const isShukor = user.capabilities ? user.capabilities["org.defect.reviewer"] === true : /^storekeeper supervisor$/i.test((user.position_name ?? "").trim());
        const isNancy = /^ops exec$/i.test((user.role_name ?? "").trim());
        return (isShukor && !inRegion) || (isNancy && inRegion);
      })(),
      canPurchase:
        !!user &&
        (user.permissions?.includes("*") ||
          user.permissions?.includes("projects.manage") ||
          /purchaser|bd/i.test(user.role_name ?? "")),
      reload,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, user],
  );

  const patchProject = async (body: Record<string, unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      const res = await api.patch<{ shifted_tasks?: number; delta_days?: number }>(`/api/projects/${id}`, body);
      reload();
      if (res?.shifted_tasks && res.shifted_tasks > 0) {
        const days = res.delta_days ?? 0;
        await notify({
          title: "Saved",
          body: `Shifted ${res.shifted_tasks} task${res.shifted_tasks === 1 ? "" : "s"} ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ${days > 0 ? "forward" : "back"}.`,
        });
      }
      return true;
    } catch (e) {
      await notify({ title: "Save failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const p = data?.project; const soloMasked = isSoloMasked(p ?? { name: "" }, useCanSeeSoloOrganizer()); // solo organizer: BD/Owner/weisiang only (owner 2026-09-18)
  const archived = !!p?.archived_at;
  // Show finance only when the server says canFinancial AND it actually returned
  // the finance block (it strips it server-side for a role whose PMS position
  // lacks FINANCIAL). Gating follows the real backend permission — no in-screen
  // view-as switcher (removed to match v4).
  //
  // The `pms ? … : canSeeFinance` fallback is gone. `canSeeFinance` is the PAGE
  // matrix level, a different question from the PMS FINANCIAL section, so an
  // unresolved payload used to answer the finance question with the page answer.
  const financeVisible = access.canFinancial && !!data?.finance;
  const _pos = (user?.position_name ?? "").trim();
  const _dept = (user?.department_name ?? "").trim();
  const _roleName = (user?.role_name ?? "").trim();
  const isOwnerAdmin = !!user?.permissions?.includes("*");
  /* The DIRECTOR term is now the backend's own answer (`org.director` =
     pmsAccess.isDirectorUser, resolved on /auth/me), not a local regex.

     It WAS /\b(Super Admin|Sales Director|Finance Manager)\b/i — the exact
     word-boundary test that pmsAccess.ts and auth/salesAccess.ts both replaced
     with an exact-name Set, and for a documented reason: position names are
     owner-editable free text, so a \b substring match turns a RENAME into a
     privilege grant. "Assistant to Sales Director" or "Deputy Finance Manager"
     inherited management visibility here — the last copy of a hole that had been
     closed everywhere else. `org.director` also folds in the `*` wildcard
     (isDirectorUser checks it), so isOwnerAdmin is subsumed; it is kept in the
     OR below only because `seeAllTasks` reads it separately.

     NO LIVE DELTA: over every position in the prod snapshot the old regex and
     the exact-name set agree, so this narrows nothing that exists today — it
     removes the way a future rename could widen it. */
  const isDirectorPos = capability(user, "org.director");
  const isMgt = isOwnerAdmin || isDirectorPos || /^management$/i.test(_dept);
  const isBD = /bd\s*exec|business\s*develop/i.test(_roleName);
  const isDriverCrew = /\b(Driver|Helper)\b/i.test(_pos);
  const isStorekeeper = /storekeeper/i.test(_pos) || /^warehouse crew/i.test(_pos);
  const isLogistic = /logistic/i.test(_pos);
  // Purchasers are matched by POSITION OR ROLE — the live purchasers (Farra,
  // Sim) hold the Purchaser ROLE on an "Operation Executive" position, so a
  // position-only test missed the actual purchasing staff (owner 2026-07-23).
  const isPurchaser = /purchas|procurement/i.test(_pos) || /purchas/i.test(_roleName);
  const isSalesStaff = /sales/i.test(_dept) || /^sales/i.test(_pos);
  const seeAllTasks = isOwnerAdmin || isMgt || isBD;
  const isSalesExecMgr = isSalesStaff && !isMgt;
  const cohort5 = isDriverCrew || isStorekeeper || isSalesExecMgr;
  // Sales-section visibility — mirror the desktop split (Projects.tsx:9914-9918):
  // the Sales panel is gated on sales VIEW access (page-access OR sales-staff OR
  // director), NOT on canFinancial. The desktop renders ProjectSalesEntriesSection
  // outside the finance gate for exactly this reason — a non-financial salesperson
  // (isSalesExecMgr) HOLDS the log-sale action but has canFinancial=false, so
  // nesting it under the finance gate lost the action for the person who owns it.
  const canViewSales = salesAccess !== "none" || isSalesStaff || isDirectorPos;
  const cohortMgmt = isMgt || isBD;
  const isPurchaserView = isPurchaser && !cohortMgmt && !cohort5;
  const cohortOps = !cohort5 && !cohortMgmt && !isSalesStaff && !isPurchaserView;
  const isWeisiangDev = user?.id === 4;
  const isKingsley = user?.id === 44;
  const isFinanceRole = /finance/i.test(_roleName) || /^finance manager$/i.test(_pos);
  const isSalesDirectorPos = /^sales\s*director$/i.test(_pos);
  const canBdEdit = isOwnerAdmin || isBD || isWeisiangDev;
  const canContractEdit = canBdEdit || isKingsley;
  // P&L: edit for owner/BD/weisiang/finance; VIEW-ONLY for sales directors;
  // hidden from everyone else (server already strips finance data for
  // non-director callers via access.canFinancial).
  const financeRoleAllowed = isOwnerAdmin || isBD || isWeisiangDev || isFinanceRole || isSalesDirectorPos;
  const financeCanEdit = isOwnerAdmin || isBD || isWeisiangDev || isFinanceRole;
  const cohortHiddenSection = (name: string) =>
    /payment|closeout|booth layout|setup\s*&?\s*dismantle documents|expo map/i.test(name);
  const sectionNameById = new Map((data?.sections ?? []).map((s) => [s.id, s.name] as const));
  const sdSectionIds = new Set(
    (data?.sections ?? []).filter((s) => /setup\s*&?\s*dismantle/i.test(s.name)).map((s) => s.id)
  );
  const itemHidden = (it: ChecklistItem): boolean => {
    const title = (it.title ?? "").trim().toLowerCase();
    const label = (it.role_label ?? "").trim().toUpperCase();
    if (/^filled\s*floor\s*plan/.test(title)) return true;
    if (cohort5 && cohortHiddenSection(sectionNameById.get(it.section_id ?? -1) ?? "")) {
      if (!(isSalesExecMgr && label === "SALES PIC")) return true;
    }
    if (title.startsWith("license") || title.startsWith("stamp duty")) return !seeAllTasks;
    if (title.startsWith("weekend")) return isDriverCrew || isLogistic || isPurchaser;
    // Setup & Dismantle documents → each role sees only its own part.
    if (it.section_id != null && sdSectionIds.has(it.section_id)) {
      if (seeAllTasks) return false;
      if (isDriverCrew || isStorekeeper) return !label.includes("DRIVER");
      if (isPurchaser) return label !== "PURCHASER";
      if (isLogistic) return !(label.includes("SALES PIC") || label.includes("DRIVER"));
      if (isSalesStaff) return !label.includes("SALES PIC");
      return false;
    }
    return false;
  };
  const visibleChecklist = (data?.checklist ?? []).filter((it) => !itemHidden(it));
  const crewPlanView = isDriverCrew || isStorekeeper;
  const hidePlanTiles = cohortOps || isPurchaserView;

  // ── Owner 2026-07-23 card respec — tile sets for the two new cohorts ──
  // Ops/office: view & download only (no Contract/Payment cards, no License /
  // Weekend Activity / Stamp Duty); purchasers keep edit on their two docs.
  const opsOperationTiles: DocTile[] = [
    { label: "Permit", match: /permit/i, readOnly: true },
    { label: "Decoration", match: /^deco/i, readOnly: true, remarkWithFiles: true },
  ];
  const opsSdTiles: DocTile[] = [
    { label: "Setup Image (Driver)", match: /^setup image/i, driverOnly: true, readOnly: true },
    { label: "Setup Image (Sales PIC)", match: /^setup image/i, salesPicOnly: true, readOnly: true },
    { label: "Defect Item Setup", match: /^defect (list|item) setup/i, readOnly: true },
    { label: "Defect Item Dismantle", match: /^defect (list|item) dismantle/i, readOnly: true },
    { label: "Event Complete Image", match: /^event complete image/i, readOnly: true },
    { label: "Dismantle Image", match: /^dismantle image/i, readOnly: true },
  ];
  const purchaserSdTiles: DocTile[] = [
    { label: "Defect Item Setup", match: /^defect (list|item) setup/i, readOnly: true },
    { label: "Defect Item Dismantle", match: /^defect (list|item) dismantle/i, readOnly: true },
    { label: "Exchange List", match: /^exchange list/i },
    { label: "Stock In Transfer Record", match: /^stock in transfer/i },
  ];
  const mgmtContractTiles: DocTile[] = [
    { label: "Agreement / Quotation", match: /^agreement/i, readOnly: !canContractEdit, fullWidth: true },
  ];
  const mgmtOperationTiles: DocTile[] = [
    ...(canBdEdit ? [{ label: "License", match: /^license/i }] : []),
    ...(isSalesDirectorPos ? [] : [{ label: "Stamp Duty", match: /^stamp duty/i, readOnly: !canBdEdit }]),
    { label: "Permit", match: /permit/i, readOnly: !canBdEdit, fullWidth: true, mediaH: 108 },
    { label: "Weekend Activity", match: /^weekend/i, remarkTile: true, readOnly: !canBdEdit },
    { label: "Decoration", match: /^deco/i, readOnly: !canBdEdit, remarkWithFiles: true },
  ];
  const mgmtPaymentTiles: DocTile[] = [
    { label: "Rental Payment", match: /^rental payment/i, readOnly: !canBdEdit },
    { label: "Security Deposit", match: /^security deposit/i, readOnly: !canBdEdit },
  ];
  const mgmtSdTiles: DocTile[] = [
    { label: "Setup Image (Driver)", match: /^setup image/i, driverOnly: true, readOnly: !canBdEdit },
    { label: "Setup Image (Sales PIC)", match: /^setup image/i, salesPicOnly: true, readOnly: !canBdEdit },
    { label: "Defect Item Setup", match: /^defect (list|item) setup/i, readOnly: !canBdEdit },
    { label: "Defect Item Dismantle", match: /^defect (list|item) dismantle/i, readOnly: !canBdEdit },
    { label: "Exchange List", match: /^exchange list/i, readOnly: !canBdEdit },
    { label: "Event Complete Image", match: /^event complete image/i, readOnly: !canBdEdit },
    { label: "Dismantle Image", match: /^dismantle image/i, readOnly: !canBdEdit },
    { label: "Stock In Transfer Record", match: /^stock in transfer/i, readOnly: !canBdEdit },
  ];
  // Owner 2026-07-18: PIC assignment AND Sales-Attending assignment are open to
  // EVERYONE holding projects.write EXCEPT the Sales Director — same single
  // logic layer as the desktop ProjectTeamSection (canAssignPeople). This
  // SUPERSEDES the old director/logistics (pms.canEdit) + own-PIC gates on these
  // two pickers. Sales Director matched by EXACT normalised name
  // (isSalesDirectorUser), never a \b substring, so a free-text rename can't
  // drift the block. Backend re-enforces the same rule (PATCH pic_id +
  // POST/DELETE sales-attendees); this is UX/defence-in-depth only.
  // Owner 2026-07-21: the Sales-Director assignment block is reversed (backend
  // gates already open) — projects.write is enough to assign PIC + attending.
  const canAssignPeople = canWrite;
  const canEditTeam = canAssignPeople;
  const canEditAttending = canAssignPeople;
  const picPhone = formatPhone(p?.pic_phone);

  return (
    <DefectActionsCtx.Provider value={defectActionsValue}>
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr" style={{ background: "var(--ink-dark)", borderBottom: "none" }}>
        <div className="hdr-row" style={{ marginBottom: 10, gap: 7 }}>
          <button className="back" onClick={onBack} aria-label="Back to list" style={{ color: "#d8a85a" }}>
            <span className="chev">‹</span> Projects
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            {p && canManage && (
              <button
                className="tinybtn"
                disabled={busy}
                style={{ background: "rgba(255,255,255,.08)", borderColor: "rgba(231,234,228,.18)", color: "#e7eae4" }}
                onClick={async () => {
                  if (archived) {
                    setBusy(true);
                    try {
                      await api.post(`/api/projects/${id}/unarchive`);
                      reload();
                    } catch (e) {
                      await notify({ title: "Restore failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
                    } finally { setBusy(false); }
                    return;
                  }
                  if (!(await confirm({ title: "Archive this project?", confirmLabel: "Archive", danger: true }))) return;
                  setBusy(true);
                  try {
                    await api.post(`/api/projects/${id}/archive`);
                    reload();
                  } catch (e) {
                    await notify({ title: "Archive failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
                  } finally { setBusy(false); }
                }}
              >
                {archived ? "Restore" : "Archive"}
              </button>
            )}
            {/* Owner 2026-07-20: project-level edits (status + Edit here)
                require the PMS EDIT section — sales roles (pms.canEdit=false)
                get the read-only badge instead. The status is the ONE control an
                archived project withholds, as on the desktop (docs/bugs/0893). */}
            {p && canWrite && access.canEdit && !archived && (
              <select
                value={p.status ?? ""}
                disabled={busy}
                onChange={(e) => { void patchProject({ status: e.target.value }); }}
                className="tinybtn"
                style={{ background: "rgba(216,168,90,.16)", borderColor: "rgba(216,168,90,.4)", color: "#d8a85a" }}
                aria-label="Change status"
              >
                {PROJECT_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            )}
            {p && canWrite && access.canEdit && (
              <button
                className="tinybtn"
                disabled={busy}
                aria-label="Edit project"
                style={{ background: "rgba(255,255,255,.08)", borderColor: "rgba(231,234,228,.18)", color: "#e7eae4" }}
                onClick={() => { if (!busy) setEditOpen(true); }}
              >
                Edit
              </button>
            )}
          </div>
        </div>
        {p && (
          <div style={{ marginTop: 8 }}>
            <StageBadge stage={p.stage} lower />
          </div>
        )}
        <div style={{ fontSize: 16, fontWeight: 800, color: "#fff", lineHeight: 1.3, marginTop: 7 }}><SoloSafeName p={p} format={titleCaseName} /></div>
        {p && (
          <div className="money" style={{ fontSize: 12.5, fontWeight: 700, color: "#e7eae4", marginTop: 5 }}>
            {dm(p.start_date)} – {dm(p.end_date)}
            {p.booth_no ? (
              <>
                <span style={{ color: "#5c6156", fontWeight: 400, margin: "0 7px" }}>|</span>
                Booth {p.booth_no}
              </>
            ) : null}
          </div>
        )}
        <div
          role="button"
          aria-label="Project code"
          aria-expanded={metaExpanded}
          onClick={() => setMetaExpanded((v) => !v)}
          style={{
            fontSize: 11.5, color: "#8c968a", marginTop: 5,
            ...(metaExpanded
              ? { whiteSpace: "normal" as const, wordBreak: "break-all" as const }
              : { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const }),
          }}
        >
          {p?.code || "—"}
        </div>
      </header>

      {p && canWrite && access.canEdit && editOpen && (
        <EditProjectSheet
          project={p}
          busy={busy}
          hideNameOrganizer={soloMasked}
          onClose={() => setEditOpen(false)}
          onSave={patchProject}
        />
      )}

      <div className="scroll" style={{ padding: 14, paddingBottom: 120 }}>
        {isLoading && <div style={{ textAlign: "center", color: "#9aa093", fontSize: 12, padding: "26px 0" }}>Loading…</div>}
        {error && <div style={{ textAlign: "center", color: "#b23a3a", fontSize: 12, padding: "26px 0" }}>Couldn't load this project.</div>}

        {!isLoading && !error && data && p && (
          <>
            {accessUnresolved && (
              <div
                role="alert"
                style={{
                  border: "1px solid #b23a3a", borderRadius: 8, padding: "10px 12px",
                  marginBottom: 12, fontSize: 12, lineHeight: 1.45, color: "#b23a3a",
                  background: "rgba(178,58,58,0.06)",
                }}
              >
                We couldn't load your permissions for this project, so some sections
                are hidden. This is a system problem, not a restriction on your
                account — please reload, and tell IT if it persists.
              </div>
            )}

            {!cohort5 && !isOwnerAdmin && !cohortMgmt && !cohortOps && !isPurchaserView && <StagePipeline stage={p.stage} sections={data.section_progress} />}

            <details className="pacc" open>
              <summary>
                <span className="psec-t">Team</span>
                <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
              </summary>
              <div className="pbody">
                {canEditTeam ? (
                  <>
                    <label className="fld" style={{ marginBottom: picPhone ? 4 : 10 }}>
                      <span className="fld-l">PIC</span>
                      <select
                        className="fld-i"
                        style={{ fontWeight: p.pic_id != null ? 700 : 400 }}
                        disabled={busy}
                        value={p.pic_id ?? ""}
                        onChange={(e) => { const v = e.target.value; void patchProject({ pic_id: v ? parseInt(v, 10) : null }); }}
                      >
                        <option value="">— unassigned —</option>
                        {p.pic_id != null && p.pic_name && !picUsers.some((u) => u.id === p.pic_id) && (
                          <option value={p.pic_id}>{p.pic_name} (not included)</option>
                        )}
                        {picUsers.map((u) => (
                          <option key={u.id} value={u.id}>{u.name || u.email}</option>
                        ))}
                      </select>
                    </label>
                    {picPhone && (
                      <a href={`tel:${(p.pic_phone || "").replace(/[^\d+]/g, "")}`} style={{ display: "block", marginBottom: 10, fontSize: 13, fontWeight: 600, color: "#6b6f63", textDecoration: "none" }}>
                        📞 {picPhone}
                      </a>
                    )}
                  </>
                ) : (
                  <div className="pgrid2" style={{ marginBottom: 10 }}>
                    <div style={{ gridColumn: "1 / -1" }}>
                      <div className="pkv-l">PIC</div>
                      <div className="pkv-v">
                        {p.pic_name || "—"}
                        {picPhone && <span style={{ color: "#6b6f63", fontWeight: 600 }}> · {picPhone}</span>}
                      </div>
                    </div>
                  </div>
                )}
                <SalesAttending
                  projectId={id}
                  attendees={data.sales_attendees ?? []}
                  options={salesReps}
                  canWrite={canEditAttending}
                  busy={busy}
                  setBusy={setBusy}
                  notify={notify}
                  confirm={confirm}
                  reload={reload}
                />
              </div>
            </details>

            {!isSalesExecMgr && !(isDriverCrew || isStorekeeper) && !cohortOps && !cohortMgmt && !isPurchaserView && <TasklistSectionView
              sections={data.sections}
              items={visibleChecklist}
              progress={data.section_progress}
              attachments={data.checklist_attachments}
              projectStart={p.start_date}
              projectEnd={p.end_date}
              canTick={canTick}
              can={can}
              busy={busy}
              setBusy={setBusy}
              notify={notify}
              prompt={prompt}
              projectId={id}
              reload={reload}
            />}

            {cohort5 && !isPurchaserView && (
              <SetupDismantle
                projectId={id}
                project={p}
                photos={photos}
                drivers={drivers}
                lorries={lorries}
                canWrite={canWrite && access.canEdit}
                canPhoto={(isDriverCrew || isStorekeeper)}
                canScheduleView={isLogistic || canBdEdit}
                canScheduleEdit={canBdEdit}
                busy={busy}
                setBusy={setBusy}
                patchProject={patchProject}
                notify={notify}
                reloadPhotos={reloadPhotos}
                confirm={confirm}
                prompt={prompt}
              />
            )}

            {isSalesStaff && !isMgt && (
              <SalesDocsCard
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy}
                setBusy={setBusy}
                notify={notify}
                prompt={prompt}
                confirm={confirm}
                reload={reload}
              />
            )}

            {(isDriverCrew || isStorekeeper) && (
              <SalesDocsCard
                tiles={defectActionsValue.canReview
                  ? CREW_DOC_TILES.filter((t) => !/^defect/i.test(t.label))
                  : CREW_DOC_TILES}
                title="Event documents"
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy}
                setBusy={setBusy}
                notify={notify}
                prompt={prompt}
                confirm={confirm}
                reload={reload}
              />
            )}

            {defectActionsValue.canReview && (
              <SalesDocsCard
                tiles={DEFECT_REVIEW_TILES}
                title="Defect list"
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
              />
            )}

            {isPurchaserView && (
              <SalesDocsCard
                tiles={purchaserSdTiles}
                title="Setup & Dismantle documents"
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
              />
            )}

            {cohortMgmt && (
              <>
                {canContractEdit && (
                  <SalesDocsCard
                    tiles={mgmtContractTiles}
                    showRoleTags
                    title="Contract"
                    checklist={data.checklist}
                    attachments={data.checklist_attachments}
                    canTick={canTick}
                    busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
                  />
                )}
                {/* Owner 2026-07-28: the PAYMENT card is hidden from the Sales
                    Director view (sales staff never see it either). */}
                {!isSalesDirectorPos && (
                  <SalesDocsCard
                    tiles={mgmtPaymentTiles}
                    showRoleTags
                    title="Payment"
                    checklist={data.checklist}
                    attachments={data.checklist_attachments}
                    canTick={canTick}
                    busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
                  />
                )}
                <SalesDocsCard
                  tiles={mgmtOperationTiles}
                  showRoleTags
                  title="Operation"
                  checklist={data.checklist}
                  attachments={data.checklist_attachments}
                  canTick={canTick}
                  busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
                />
              </>
            )}
            {cohortOps && (
              <SalesDocsCard
                tiles={opsOperationTiles}
                title="Operation"
                showRoleTags={isLogistic}
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
              />
            )}

            {!cohort5 && (
              <SetupDismantle
                projectId={id}
                project={p}
                photos={photos}
                drivers={drivers}
                lorries={lorries}
                canWrite={canWrite && access.canEdit}
                canPhoto={(isDriverCrew || isStorekeeper)}
                canScheduleView={isLogistic || canBdEdit}
                canScheduleEdit={canBdEdit}
                busy={busy}
                setBusy={setBusy}
                patchProject={patchProject}
                notify={notify}
                reloadPhotos={reloadPhotos}
                confirm={confirm}
                prompt={prompt}
              />
            )}

            {cohortOps && (
              <SalesDocsCard
                tiles={opsSdTiles}
                title="Setup & Dismantle documents"
                showRoleTags={isLogistic}
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
              />
            )}
            {cohortMgmt && (
              <SalesDocsCard
                tiles={mgmtSdTiles}
                showRoleTags
                title="Setup & Dismantle documents"
                checklist={data.checklist}
                attachments={data.checklist_attachments}
                canTick={canTick}
                busy={busy} setBusy={setBusy} notify={notify} prompt={prompt} confirm={confirm} reload={reload}
              />
            )}

            <FloorPlans
              projectId={id}
              stockTransfers={data.stock_transfers}
              attachments={data.attachments}
              checklist={data.checklist}
              checklistAttachments={data.checklist_attachments}
              canWrite={canWrite}
              crewPlanView={crewPlanView}
              hidePlanTiles={hidePlanTiles}
              canStockEdit={isPurchaserView && canTick}
              confirm={confirm}
              busy={busy}
              setBusy={setBusy}
              notify={notify}
              reload={reload}
            />

            {canViewSales && !isPurchaserView && (
              <SalesPanel
                projectId={id}
                incomeLines={data.finance_lines}
                canLogSale={canLogSale}
                busy={busy}
                setBusy={setBusy}
                prompt={prompt}
                notify={notify}
                reload={reload}
              />
            )}

            {financeVisible && financeRoleAllowed && (
              <FinancialSnapshot
                finance={data.finance!}
                lines={data.finance_lines}
                canWrite={canWrite && financeCanEdit}
                busy={busy}
                setBusy={setBusy}
                notify={notify}
                projectId={id}
                reload={reload}
              />
            )}
          </>
        )}
      </div>
    </div>
    </DefectActionsCtx.Provider>
  );
}

function SalesAttending({
  projectId, attendees, options, canWrite, busy, setBusy, notify, confirm, reload,
}: {
  projectId: number;
  attendees: SalesAttendee[];
  options: SalesRepOption[];
  canWrite: boolean;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  confirm: ConfirmFn;
  reload: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [picks, setPicks] = useState<Set<number>>(new Set());
  const present = new Set(attendees.map((a) => a.sales_rep_id));
  const available = options.filter((o) => !present.has(o.id));

  const toggle = (id: number) =>
    setPicks((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const addSelected = async () => {
    if (!picks.size) return;
    setBusy(true);
    try {
      for (const repId of picks) {
        await api.post(`/api/projects/${projectId}/sales-attendees`, { sales_rep_id: repId });
      }
      setPicks(new Set());
      setAdding(false);
      reload();
    } catch (e) {
      await notify({ title: "Failed to add", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: SalesAttendee) => {
    const label = a.rep_name || a.user_name || `Rep #${a.sales_rep_id}`;
    if (!(await confirm({ title: "Remove from attendance?", body: `${label} will no longer be listed as attending.`, confirmLabel: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.del(`/api/projects/${projectId}/sales-attendees/${a.sales_rep_id}`);
      reload();
    } catch (e) {
      await notify({ title: "Failed to remove", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "10px 0 6px" }}>
        <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#9aa093" }}>Sales attending</span>
        {canWrite && !adding && available.length > 0 && (
          <button className="tinybtn" style={{ marginLeft: "auto" }} disabled={busy} onClick={() => setAdding(true)}>+ Add</button>
        )}
      </div>
      {adding && (
        <div style={{ marginBottom: 8 }}>
          <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #e3e6e0", borderRadius: 10 }}>
            {available.length === 0 && (
              <div style={{ fontSize: 12, color: "#9aa093", padding: "9px 11px" }}>Everyone is already attending.</div>
            )}
            {available.map((o, i) => (
              <label
                key={o.id}
                style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 11px", borderTop: i === 0 ? "none" : "1px solid #eceee9", cursor: busy ? "default" : "pointer" }}
              >
                <input type="checkbox" checked={picks.has(o.id)} disabled={busy} onChange={() => toggle(o.id)} />
                <span className="money" style={{ fontSize: 10, color: "#9aa093" }}>{o.code || "—"}</span>
                <span style={{ fontSize: 13 }}>{o.name || `#${o.id}`}</span>
              </label>
            ))}
          </div>
          <div style={{ display: "flex", gap: 7, marginTop: 7 }}>
            <button
              className="tinybtn"
              style={{ background: "#16695f", borderColor: "#16695f", color: "#fff" }}
              disabled={busy || picks.size === 0}
              onClick={addSelected}
            >
              Add selected{picks.size ? ` (${picks.size})` : ""}
            </button>
            <button className="tinybtn" disabled={busy} onClick={() => { setAdding(false); setPicks(new Set()); }}>Cancel</button>
          </div>
        </div>
      )}
      {attendees.length === 0 && <div style={{ fontSize: 12, color: "#9aa093" }}>None assigned.</div>}
      {attendees.length > 0 && (
        <div style={{ border: "1px solid #e3e6e0", borderRadius: 10, overflow: "hidden" }}>
          {attendees.map((s, i) => (
            <div key={s.sales_rep_id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 11px", borderTop: i === 0 ? "none" : "1px solid #eceee9" }}>
              <span className="money" style={{ fontSize: 10, color: "#9aa093" }}>{s.rep_code || "—"}</span>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: "#11140f", flex: 1, minWidth: 0 }}>{s.rep_name || s.user_name || "—"}</span>
              {canWrite && (
                <button aria-label="Remove" className="tinybtn" disabled={busy} style={{ padding: "3px 7px", color: "#a13a34", fontWeight: 700 }} onClick={() => remove(s)}>×</button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function SalesPanel({
  projectId, incomeLines, canLogSale, busy, setBusy, prompt, notify, reload,
}: {
  projectId: number;
  incomeLines?: FinanceLine[];
  canLogSale: boolean;
  busy: boolean;
  setBusy: SetBusy;
  prompt: PromptFn;
  notify: NotifyFn;
  reload: () => void;
}) {
  const logSale = async () => {
    const amtStr = await prompt({
      title: "Sale amount (RM)",
      placeholder: "0.00",
      validate: (v) => { const n = rmFromText(v); return Number.isFinite(n) && n > 0 ? null : "Enter a positive number."; },
    });
    if (amtStr == null) return;
    const ref = await prompt({ title: "Reference no. (optional)", placeholder: "e.g. INV-123" });
    if (ref == null) return;
    const today = todayInAppTz();
    setBusy(true);
    try {
      await api.post(`/api/sales/entries`, {
        project_id: projectId,
        quick_log: true,
        amount: rmFromText(amtStr),
        ref_no: ref.trim() || null,
        occurred_at: today,
      });
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const income = (incomeLines ?? []).filter((l) => (l.kind ?? "").toLowerCase() === "income");

  return (
    <details className="pacc" open>
      <summary>
        <span className="psec-t">Sales</span>
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
      </summary>
      <div className="pbody">
        <div style={{ display: "flex", alignItems: "center", margin: "0 0 6px" }}>
          <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#9aa093" }}>Sales entries</span>
          {canLogSale && <button className="tinybtn" style={{ marginLeft: "auto", color: "#16695f", borderColor: "#bcdcd7" }} disabled={busy} onClick={logSale}>+ Log sale</button>}
        </div>
        {income.length === 0 ? (
          <div style={{ fontSize: 12, color: "#9aa093" }}>No sales recorded.</div>
        ) : (
          <div style={{ border: "1px solid #eceee9", borderRadius: 10, overflow: "hidden" }}>
            {income.map((line, i) => (
              <div key={`${line.source ?? "l"}-${line.id}`} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 12px", borderTop: i === 0 ? "none" : "1px solid #eceee9", flexWrap: "wrap" }}>
                <span style={{ flex: 1, minWidth: 90, fontSize: 12, color: "#414539" }}>{line.description || ledgerCategoryLabel(line.category || "sales")}</span>
                <span className="money" style={{ fontSize: 12, fontWeight: 700, color: "#2f8a5b" }}>{formatCurrency(line.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

function StagePipeline({ stage, sections }: { stage: string | null; sections?: SectionProgress[] }) {
  type Step = { label: string; sub: string | null; state: "done" | "current" | "todo" };
  let steps: Step[];

  if (sections && sections.length) {
    const ordered = [...sections].sort((a, b) => a.sort_order - b.sort_order);
    const firstOpen = ordered.findIndex((s) => !s.complete);
    steps = ordered.map((s, i) => ({
      label: s.name,
      sub: s.total > 0 ? `${s.done}/${s.total}` : null,
      state: s.complete ? "done" : i === firstOpen ? "current" : "todo",
    }));
  } else {
    const reached = STAGE_TO_INDEX[(stage ?? "").toLowerCase()] ?? 0;
    steps = FALLBACK_PIPELINE.map((label, i) => ({
      label,
      sub: null,
      state: i < reached ? "done" : i === reached ? "current" : "todo",
    }));
  }

  const dotStyle = (state: Step["state"]): React.CSSProperties =>
    state === "done"
      ? { background: "#2f8a5b", color: "#fff" }
      : state === "current"
        ? { background: "#cf9a2e", color: "#fff" }
        : { background: "#fff", border: "2px solid #d6d9d2", color: "#9aa093" };

  return (
    <div className="card"><div className="card-b">
      <div className="fld-l" style={{ marginBottom: 8 }}>Pipeline</div>
      <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "0 2px 8px" }}>
        {([["#2f8a5b", "Done"], ["#cf9a2e", "Pending"], ["#b23a3a", "Overdue"]] as const).map(([c, t]) => (
          <div key={t} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: c }} />
            <span style={{ fontSize: 10, color: "#414539" }}>{t}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 2, overflowX: "auto", padding: "4px 2px 6px" }}>
        {steps.map((st, i) => (
          <div key={`${st.label}-${i}`} className="pstage">
            <span className="pdot" style={dotStyle(st.state)}>{i + 1}</span>
            <span style={{ fontSize: 9, fontWeight: st.state === "todo" ? 400 : 700, color: st.state === "todo" ? "#767b6e" : "#11140f", lineHeight: 1.1 }}>{st.label}</span>
            {st.sub && <span style={{ fontSize: 8, color: "#9aa093" }}>{st.sub}</span>}
          </div>
        ))}
      </div>
    </div></div>
  );
}

const ROLE_COLOR: Record<string, string> = {
  BD: "#7a5c86",
  PURCHASER: "#a16a2e",
  DRIVER: "#2a6f9e",
  "SALES PIC": "#16695f",
  SALES: "#16695f",
  LOGISTIC: "#2f8a5b",
  "SALES PIC & DRIVER": "#16695f",
};
const roleColor = (label: string) => ROLE_COLOR[label.toUpperCase()] ?? "#767b6e";
const ROLE_ACRONYMS = new Set(["BD", "PIC", "PO", "DO", "PPE", "3D", "2D"]);
const formatRoleLabel = (label: string): string =>
  label
    .trim()
    .split(/\s+/)
    .map((w) => (ROLE_ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
const roleLabelParts = (label: string): string[] =>
  label.split("&").map((s) => s.trim()).filter(Boolean);

const NEXT_STATUS: Record<string, "pending" | "done" | "na"> = {
  pending: "done",
  done: "na",
  na: "pending",
  blocked: "done",
};

function TasklistSectionView({
  projectId, sections, items, progress, attachments, projectStart, projectEnd, canTick, can, busy, setBusy, notify, prompt, reload,
}: {
  projectId: number;
  sections?: TasklistSection[];
  items?: ChecklistItem[];
  progress?: SectionProgress[];
  attachments?: TaskAttachment[];
  projectStart: string | null;
  projectEnd: string | null;
  canTick: boolean;
  can: (perm: string) => boolean;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  prompt: PromptFn;
  reload: () => void;
}) {
  const list = items ?? [];
  const secs = sections ?? [];

  const attachBySection = useMemo(() => {
    const m = new Map<number, TaskAttachment[]>();
    for (const a of attachments ?? []) {
      if (a.archived_at) continue;
      const arr = m.get(a.item_id) ?? [];
      arr.push(a);
      m.set(a.item_id, arr);
    }
    return m;
  }, [attachments]);
  const bySection = useMemo(() => {
    const m = new Map<number, ChecklistItem[]>();
    for (const it of list) {
      const key = it.section_id ?? 0;
      const arr = m.get(key) ?? [];
      arr.push(it);
      m.set(key, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.seq - b.seq);
    return m;
  }, [list]);

  const orderedSecs = [...secs].sort((a, b) => a.sort_order - b.sort_order);
  const progressById = new Map((progress ?? []).map((p) => [p.id, p]));

  const [view, setView] = useState<"list" | "gantt">("list");
  const [flashId, setFlashId] = useState<number | null>(null);
  useEffect(() => {
    if (flashId == null || view !== "list") return;
    const el = document.getElementById(`pms-task-${flashId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = setTimeout(() => setFlashId(null), 1600);
    return () => clearTimeout(t);
  }, [flashId, view]);
  const openTask = (taskId: number) => { setView("list"); setFlashId(taskId); };

  const renderRows = (rows: ChecklistItem[]) =>
    rows.map((it) => (
      <div
        key={it.id}
        id={`pms-task-${it.id}`}
        style={flashId === it.id ? { outline: "2px solid #16695f", outlineOffset: 2, borderRadius: 8 } : undefined}
      >
        <TaskRow
          item={it}
          attachments={attachBySection.get(it.id) ?? []}
          canTick={canTick}
          can={can}
          busy={busy}
          setBusy={setBusy}
          notify={notify}
          prompt={prompt}
          reload={reload}
        />
      </div>
    ));

  const totalTasks = list.length;

  return (
    <details className="pacc" open>
      <summary>
        <span className="psec-t">{`Tasklist${totalTasks ? ` (${totalTasks})` : ""}`}</span>
        <span style={{ marginLeft: "auto", fontSize: 10, color: "#9aa093" }}>{view === "gantt" ? "Timeline" : "List · Section"}</span>
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
      </summary>
      <div className="pbody">
        <div className="seg" style={{ marginBottom: 12 }}>
          <button className={view === "list" ? "on" : ""} onClick={() => setView("list")}>List</button>
          <button className={view === "gantt" ? "on" : ""} onClick={() => setView("gantt")}>Gantt</button>
        </div>
        {view === "gantt" ? (
          <MobileGantt
            projectStart={projectStart}
            projectEnd={projectEnd}
            sections={orderedSecs}
            sectionProgress={progress ?? []}
            tasks={list}
            onTaskClick={openTask}
          />
        ) : (
          <>
            {totalTasks === 0 && !orderedSecs.length && <div style={{ fontSize: 12, color: "#9aa093" }}>No tasks yet.</div>}
            {orderedSecs.map((sec) => {
              const rows = bySection.get(sec.id) ?? [];
              if (rows.length === 0) return null;
              const prog = progressById.get(sec.id);
              return (
                <div key={sec.id} style={{ marginTop: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0 2px" }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: "#11140f" }}>{(sec.name || "").replace(/\s+documents$/i, "")}</span>
                    {prog && <span style={{ marginLeft: "auto", fontSize: 10, fontWeight: 700, color: "#9aa093" }}>{prog.done}/{prog.total}</span>}
                  </div>
                  {renderRows(rows)}
                </div>
              );
            })}
            {(() => {
              const rows = bySection.get(0) ?? [];
              if (!rows.length) return null;
              return (
                <div style={{ marginTop: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0 2px" }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: "#11140f" }}>Uncategorised</span>
                  </div>
                  {renderRows(rows)}
                </div>
              );
            })()}
          </>
        )}
      </div>
    </details>
  );
}

const REMARK_UNSAVED = { fontSize: 11, color: "#B8331F", paddingLeft: 2, paddingTop: 2 } as const;

export function AttachRemark({ att, canEdit }: { att: TaskAttachment; canEdit: boolean }) {
  const [cap, setCap] = useState(att.caption ?? "");
  const [saved, setSaved] = useState(att.caption ?? "");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    const v = cap.trim();
    if (v === saved.trim()) return;
    setSaving(true); setFailed(false);
    try {
      await api.patch(`/api/projects/checklist/attachments/${att.id}`, { caption: v });
      setSaved(v);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  if (!canEdit) {
    return cap.trim() ? (
      <div style={{ fontSize: 11.5, color: "#6b6f63", paddingLeft: 2, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
        <b style={{ color: "#8c968a" }}>Remark:</b> {cap}
      </div>
    ) : null;
  }
  return (
    <>
      <textarea
        className="fld-i"
        value={cap}
        disabled={saving}
        rows={2}
        onChange={(e) => { setCap(e.target.value); setFailed(false); }}
        onBlur={() => void save()}
        placeholder="Add remark…"
        style={{ fontSize: 12, padding: "5px 8px", resize: "vertical", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
      />
      {failed && <div style={REMARK_UNSAVED}>Not saved. Tap out of the box to try again.</div>}
    </>
  );
}

export function ItemRemark({ it, canEdit }: { it: ChecklistItem; canEdit: boolean }) {
  const [val, setVal] = useState(it.notes ?? "");
  const [saved, setSaved] = useState(it.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    const v = val.trim();
    if (v === saved.trim()) return;
    setSaving(true); setFailed(false);
    try {
      await api.patch(`/api/projects/checklist/${it.id}`, { notes: v });
      setSaved(v);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  if (!canEdit) {
    return (it.notes ?? "").trim() ? (
      <div style={{ padding: "0 0 8px 24px", fontSize: 11.5, color: "#6b6f63", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
        <b style={{ color: "#8c968a" }}>Remark:</b> {it.notes}
      </div>
    ) : null;
  }
  return (
    <div style={{ padding: "0 0 8px 24px" }}>
      <textarea
        className="fld-i"
        value={val}
        disabled={saving}
        rows={2}
        onChange={(e) => { setVal(e.target.value); setFailed(false); }}
        onBlur={() => void save()}
        placeholder="Add remark…"
        style={{ fontSize: 12, padding: "6px 9px", resize: "vertical", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
      />
      {failed && <div style={REMARK_UNSAVED}>Not saved. Tap out of the box to try again.</div>}
    </div>
  );
}

function TaskRow({
  item: it, attachments, canTick, can, busy, setBusy, notify, prompt, reload,
}: {
  item: ChecklistItem;
  attachments: TaskAttachment[];
  canTick: boolean;
  can: (perm: string) => boolean;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  prompt: PromptFn;
  reload: () => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const { user } = useAuth();
  const confirm = useConfirm();
  const [viewIdx, setViewIdx] = useState<number | null>(null);
  const files = attachments.filter((a) => !a.archived_at);
  const status = (it.status ?? "").toLowerCase();
  const done = status === "done";
  const na = status === "na";
  const c = it.role_label ? roleColor(it.role_label) : null;
  // A row the caller can't tick because it needs a specific permission.
  // Approval keys are EXPLICIT-only (owner matrix 2026-07-21) — `*` holders
  // are not automatically approvers; see auth/projectAccess.ts.
  const permBlocked =
    !!it.required_perm && !holdsChecklistApproval(user?.permissions, it.required_perm);
  // Attach button: full-write users get it on every task; tick-only users
  // (drivers) only on tasks badged for THEIR role — a driver should upload
  // to "Setup Image · DRIVER", not to BD/PURCHASER/SALES PIC tasks
  // (owner 2026-07-09). Helpers/storekeepers work the same field tasks as
  // drivers, so they attach on DRIVER-badged rows too (owner 2026-07-13) —
  // no task is ever badged HELPER/STOREKEEPER.
  const tickOnly = canTick && !can("projects.write");
  const roleMatchesUser = roleLabelAdmitsRole(it.role_label, user?.role_name);
  // Gated row, no approval key, but the row is badged for THIS user's function
  // (the purchaser on her own Exchange List / Stock In / Stock Out): since
  // 2026-08-17 the backend lets the owner function toggle N/A — only
  // 'done' stays key-only. Their tap cycle therefore SKIPS 'done':
  // pending <-> na. Key holders keep the full pending -> done -> na cycle.
  const naOnly = permBlocked && canTick && roleMatchesUser;
  const canRowTick = canTick && (!permBlocked || naOnly);
  const canAttach = canTick && (!tickOnly || roleMatchesUser);
  // Owner 2026-09-03: "every user can delete/remove file or image from their own
  // task, both pc and mobile pms" — REPLACES the 2026-08-05 managers-only rule
  // (`canAttach && can("projects.manage")`), which had left crew and sales able
  // to upload a wrong photo they could not then take off. Delete now follows
  // ATTACH on both surfaces: canAttach is already scoped to the row the caller
  // may work on (tick-only roles to their own badge) and folds in the row-edit
  // gate, so a row the caller may not work on still refuses. An archived project
  // no longer locks it (docs/bugs/0893), exactly as on the desktop.
  const canRemoveFile = canAttach;

  const cycle = async () => {
    if (!canRowTick || busy) return;
    const next = naOnly
      ? (status === "na" ? "pending" : "na")
      : (NEXT_STATUS[status] ?? "done");
    setBusy(true);
    try {
      await api.post(`/api/projects/checklist/${it.id}/status`, { status: next });
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const setPill = async (v: string) => {
    if (v === (it.pill_value || "unpaid") || busy) return;
    setBusy(true);
    try {
      await api.patch(`/api/projects/checklist/${it.id}`, { pill_value: v });
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const upload = async (file: File, caption?: string) => {
    if (file.size > 10 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 10MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const capParam = caption && caption.trim() ? `&caption=${encodeURIComponent(caption.trim())}` : "";
      await api.putBinary(
        `/api/projects/checklist/${it.id}/attachments?ext=${encodeURIComponent(ext)}&name=${encodeURIComponent(file.name)}${capParam}`,
        buf,
        file.type || "application/octet-stream",
      );
      reload();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const review = async (action: "approve" | "reject") => {
    const body: Record<string, unknown> = { action };
    if (action === "reject") {
      const reason = await prompt({ title: `Reject "${it.title}"?`, placeholder: "Reason (required)", validate: (v) => (v.trim() ? null : "A reason is required.") });
      if (reason == null || !reason.trim()) return;
      body.reason = reason.trim();
    }
    setBusy(true);
    try {
      await api.post(`/api/projects/checklist/${it.id}/review`, body);
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const removeAttachment = async (attId: number, name: string | null | undefined) => {
    if (!(await confirm({ title: `Remove ${name || "this file"}?`, confirmLabel: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.del(`/api/projects/checklist/attachments/${attId}`);
      reload();
    } catch (e) {
      await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const fileChips = files.length > 0 && (
    <div style={{ display: "flex", flexDirection: "column", gap: 9, padding: "0 0 8px 24px" }}>
      {files.map((a, i) => (
        <div key={a.id} style={{ display: "flex", flexDirection: "column", gap: 4, maxWidth: 340 }}>
          <span style={{ display: "inline-flex", alignItems: "stretch", maxWidth: 210 }}>
            <button
              type="button"
              className="tinybtn"
              style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0, maxWidth: 190, ...(canRemoveFile ? { borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: "none" } : null) }}
              onClick={() => setViewIdx(i)}
              title={a.file_name ?? undefined}
            >
              {(a.mime_type || "").startsWith("image/") ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" /></svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><path d="M13.2 6.5 7 12.7a4.4 4.4 0 1 0 6.2 6.2l6.5-6.5a2.9 2.9 0 1 0-4.1-4.1l-6.5 6.5a1.5 1.5 0 1 0 2.1 2.1l6.1-6.2" /></svg>
              )}
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.file_name || "File"}</span>
            </button>
            {canRemoveFile && (
              <button
                type="button"
                className="tinybtn"
                disabled={busy}
                style={{ flex: "none", padding: "0 7px", borderTopLeftRadius: 0, borderBottomLeftRadius: 0, color: "#a13a34", display: "inline-flex", alignItems: "center" }}
                onClick={() => void removeAttachment(a.id, a.file_name)}
                title="Remove file"
                aria-label="Remove file"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            )}
          </span>
          {/^defect (list|item)/i.test((it.title || "").trim()) && <AttachRemark att={a} canEdit={canAttach} />}
          {/^defect (list|item)/i.test((it.title || "").trim()) && <DefectFileActions att={a} />}
        </div>
      ))}
    </div>
  );
  const fileViewer = viewIdx != null && files[viewIdx] ? (
    <MediaLightbox
      items={files.map((a): MediaItem => ({
        r2_key: a.r2_key,
        content_type: a.mime_type ?? mimeFromKey(a.r2_key),
        caption: a.file_name,
      }))}
      index={viewIdx}
      onChange={setViewIdx}
      onClose={() => setViewIdx(null)}
      baseUrl="/api/projects/attachments"
      badge={it.title}
    />
  ) : null;

  const isDefectList = (it.title || "").trim().toLowerCase().startsWith("defect list");
  const pendingCaptionRef = useRef<string | undefined>(undefined);
  const startAttach = async () => {
    if (isDefectList) {
      const remark = await prompt({
        title: "Remark for this photo",
        placeholder: "Describe the defect (required)",
        validate: (v) => (v.trim() ? null : "Please write a remark before uploading."),
      });
      if (remark == null || !remark.trim()) return;
      pendingCaptionRef.current = remark.trim();
    }
    fileRef.current?.click();
  };
  if (it.pill_kind) {
    const opts = paymentPillOptions(it.pill_kind);
    const cur = it.pill_value || "unpaid";
    return (
      <>
      <div className="docrow" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        <span style={{ width: 15, height: 15, flex: "none" }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "#11140f" }}>{it.title}</div>
          {it.role_label && c && roleLabelParts(it.role_label).map((part) => (
            <span key={part} className="rbadge" style={{ background: `${roleColor(part)}1f`, color: roleColor(part), marginTop: 4, marginRight: 4, display: "inline-flex" }}>{formatRoleLabel(part)}</span>
          ))}
        </div>
        {opts.map(([v, label]) => {
          const on = v === cur;
          return (
            <button
              key={v}
              className="tinybtn"
              disabled={!canTick || busy || on}
              style={{ background: on ? (v === "none" ? "#f4f6f3" : v === "unpaid" ? "#f6efd9" : "#e2f0e9") : "#fff", color: v === "none" ? "#767b6e" : v === "unpaid" ? "#6e4d12" : "#2f8a5b", fontWeight: on ? 800 : 700 }}
              onClick={() => setPill(v)}
            >
              {label}
            </button>
          );
        })}
        {canAttach && (
          <>
            <input ref={fileRef} type="file" multiple style={{ display: "none" }} onChange={async (e) => { const files = Array.from(e.target.files || []); for (const f of files) await upload(f); if (fileRef.current) fileRef.current.value = ""; }} />
            <button className="tinybtn" style={{ minWidth: 60, display: "inline-flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, lineHeight: 1, boxSizing: "border-box", border: "none", background: "transparent", color: "#767b6e", padding: "4px 6px" }} disabled={busy} onClick={() => fileRef.current?.click()} title={attachments.length ? `${attachments.length} file(s)` : "Attach"}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><path d="M13.2 6.5 7 12.7a4.4 4.4 0 1 0 6.2 6.2l6.5-6.5a2.9 2.9 0 1 0-4.1-4.1l-6.5 6.5a1.5 1.5 0 1 0 2.1 2.1l6.1-6.2" /></svg>
              <span style={{ fontSize: 9, fontWeight: 700 }}>{attachments.length ? `Attach (${attachments.length})` : "Attach"}</span>
            </button>
          </>
        )}
      </div>
      {fileChips}
      {fileViewer}
      </>
    );
  }

  const reviewStatus = (it.review_status ?? "").toLowerCase();
  const awaitingReview = reviewStatus === "pending_review" || reviewStatus === "amended";
  return (
    <div style={{ borderTop: "1px solid #eceee9" }}>
    <div className="docrow" style={{ flexWrap: "wrap", borderTop: "none", alignItems: "flex-start" }}>
      <span
        role={canRowTick ? "button" : undefined}
        onClick={cycle}
        title={naOnly ? "Toggle N/A" : permBlocked ? `Requires ${it.required_perm}` : canRowTick ? "Cycle status" : undefined}
        style={{ flex: "none", display: "flex", cursor: canRowTick ? "pointer" : "default", opacity: busy ? 0.6 : 1 }}
      >
        {done ? (
          <span style={{ width: 15, height: 15, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "#2f8a5b" }}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
          </span>
        ) : na ? (
          <span style={{ width: 15, height: 15, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", border: "2px solid #d6d9d2", fontSize: 8, fontWeight: 800, color: "#9aa093" }}>N</span>
        ) : (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9aa093" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /></svg>
        )}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: na ? "#9aa093" : "#11140f", textDecoration: na ? "line-through" : "none" }}>{it.title}</div>
        {it.role_label && c && roleLabelParts(it.role_label).map((part) => (
          <span key={part} className="rbadge" style={{ background: `${roleColor(part)}1f`, color: roleColor(part), marginTop: 4, marginRight: 4, display: "inline-flex" }}>{formatRoleLabel(part)}</span>
        ))}
      </div>
      {it.due_date && <span style={{ fontSize: 9.5, color: "#9aa093", whiteSpace: "nowrap" }}>{dm(it.due_date)}</span>}
      {canAttach && (
        <>
          <input ref={fileRef} type="file" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; const cap = pendingCaptionRef.current; pendingCaptionRef.current = undefined; if (f) void upload(f, cap); }} />
          <button className="tinybtn" style={{ minWidth: 60, display: "inline-flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, lineHeight: 1, boxSizing: "border-box", border: "none", background: "transparent", color: "#767b6e", padding: "4px 6px" }} disabled={busy} onClick={() => void startAttach()} title={isDefectList ? "Write a remark, then upload" : attachments.length ? `${attachments.length} file(s)` : "Attach"}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}><path d="M13.2 6.5 7 12.7a4.4 4.4 0 1 0 6.2 6.2l6.5-6.5a2.9 2.9 0 1 0-4.1-4.1l-6.5 6.5a1.5 1.5 0 1 0 2.1 2.1l6.1-6.2" /></svg>
            <span style={{ fontSize: 9, fontWeight: 700 }}>{attachments.length ? `Attach (${attachments.length})` : isDefectList ? "Add photo" : "Attach"}</span>
          </button>
        </>
      )}
      {/* Approve / Reject offered on an approval-gated task (required_perm) to
          a user HOLDING that permission until the task is approved/done (owner
          2026-07-21); non-gated tasks show them only while a submission awaits
          review. BUT only once a file is uploaded (owner 2026-07-29): there is
          nothing to approve before the document exists. */}
      {canTick && !done && files.length > 0 &&
        (it.required_perm ? holdsChecklistApproval(user?.permissions, it.required_perm) : awaitingReview) && (
        <>
          {reviewStatus !== "approved" && (
            <button className="tinybtn" style={{ background: "#e2f0e9", borderColor: "#bcdcd7", color: "#2f8a5b" }} disabled={busy} onClick={() => review("approve")}>Approve</button>
          )}
          {reviewStatus !== "rejected" && (
            <button className="tinybtn" style={{ background: "#f7e7e5", borderColor: "#e6c9c6", color: "#a13a34" }} disabled={busy} onClick={() => review("reject")}>Reject</button>
          )}
        </>
      )}
    </div>
    {fileChips}
    {(it.role_label ?? "").trim().toUpperCase().startsWith("SALES PIC") &&
      /^(setup image|defect list|event complete image)/i.test((it.title || "").trim()) &&
      <ItemRemark it={it} canEdit={canTick} />}
    {reviewStatus && reviewStatus !== "approved" && (
      <div style={{ padding: "0 0 6px 24px" }}>
        <span className="rbadge" style={{ background: reviewStatus === "rejected" ? "#f7e7e5" : "#f6efd9", color: reviewStatus === "rejected" ? "#a13a34" : "#6e4d12" }}>{humanize(reviewStatus).toUpperCase()}</span>
      </div>
    )}
    {fileViewer}
    </div>
  );
}

type CrewPerson = { name: string; phone?: string | null };
type LorryCrew = { plate: string; drivers: CrewPerson[]; helpers: CrewPerson[] };
type PhaseCrew = { lorryCrew: LorryCrew[]; outsourced: CrewPerson[]; drivers: CrewPerson[]; helpers: CrewPerson[]; lorries: string[] };
const parseCrewJson = (raw: string | null | undefined): PhaseCrew => {
  const out: PhaseCrew = { lorryCrew: [], outsourced: [], drivers: [], helpers: [], lorries: [] };
  if (!raw || raw === "{}") return out;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const people = (v: unknown): CrewPerson[] =>
      (Array.isArray(v) ? v : [])
        .filter((p): p is { name?: unknown; phone?: unknown } => !!p && typeof p === "object")
        .filter((p) => typeof p.name === "string" && p.name.trim() !== "")
        .map((p) => ({ name: String(p.name), phone: typeof p.phone === "string" && p.phone ? p.phone : null }));
    if (Array.isArray(j.lorry_crew) && j.lorry_crew.length) {
      out.lorryCrew = (j.lorry_crew as any[]).map((l) => ({
        plate: typeof l?.plate === "string" ? l.plate : "",
        drivers: people(l?.drivers),
        helpers: people(l?.helpers),
      }));
    }
    out.drivers = people(j.drivers);
    out.helpers = people(j.helpers);
    out.lorries = (Array.isArray(j.lorries) ? j.lorries : []).filter((l): l is string => typeof l === "string" && l.trim() !== "");
    const oc = j.outsourced as { enabled?: unknown; entries?: unknown } | undefined;
    if (oc?.enabled && Array.isArray(oc.entries)) {
      for (const e of oc.entries as Array<{ name?: unknown; phone?: unknown; plate?: unknown }>) {
        if (typeof e?.name === "string" && e.name.trim()) {
          const plate = typeof e.plate === "string" && e.plate.trim() ? ` · ${e.plate}` : "";
          out.outsourced.push({ name: `${e.name}${plate}`, phone: typeof e.phone === "string" && e.phone ? e.phone : null });
        }
      }
    }
    if (out.lorryCrew.length === 0 && (out.drivers.length || out.helpers.length || out.lorries.length)) {
      out.lorryCrew = out.lorries.length
        ? out.lorries.map((plate, i) => (i === 0 ? { plate, drivers: out.drivers, helpers: out.helpers } : { plate, drivers: [], helpers: [] }))
        : [{ plate: "", drivers: out.drivers, helpers: out.helpers }];
    }
  } catch {
    // Legacy plain-text crew — nothing structured to show.
  }
  return out;
};
const crewLabel = (p: CrewPerson): string => (p.phone ? `${p.name} (${formatPhone(p.phone)})` : p.name);
const crewIsEmpty = (c: PhaseCrew): boolean =>
  c.lorryCrew.length === 0 && c.outsourced.length === 0 && c.drivers.length === 0 && c.helpers.length === 0 && c.lorries.length === 0;
function CrewLine({ role, person }: { role: string; person: CrewPerson }) {
  return (
    <div style={{ display: "flex", gap: 7, fontSize: 10.5, lineHeight: 1.45, marginBottom: 3 }}>
      <span style={{ flex: "none", width: 44, color: "#9aa093", fontWeight: 600 }}>{role}</span>
      <span style={{ flex: 1, minWidth: 0, color: "#414539" }}>
        {person.name}
        {person.phone ? <span style={{ color: "#8a8f82" }}> · {formatPhone(person.phone)}</span> : null}
      </span>
    </div>
  );
}

const mimeFromKey = (key: string): string | null => {
  const m = /\.([a-z0-9]+)$/i.exec(key);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (["png", "jpg", "jpeg", "webp", "gif", "heic"].includes(ext)) return `image/${ext === "jpg" ? "jpeg" : ext}`;
  if (["mp4", "webm"].includes(ext)) return `video/${ext}`;
  if (ext === "mov") return "video/quicktime";
  if (ext === "pdf") return "application/pdf";
  return null;
};

const isoDatePart = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return m ? m[1] : "";
};
const isoTimePart = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : "";
};

function SetupDismantle({
  projectId, project, photos, drivers, lorries, canWrite, canPhoto, canScheduleView, canScheduleEdit, busy, setBusy, patchProject, notify, reloadPhotos, confirm,
}: {
  projectId: number;
  project: ProjectDetail["project"];
  photos: PhasePhoto[];
  drivers: FleetStaff[];
  lorries: Lorry[];
  canWrite: boolean;
  /** Owner 2026-07-21: crew (driver/helper/storekeeper) manage the phase
   *  photos (upload / replace / remove / view) without canWrite — the
   *  backend gates on being crewed on that phase. */
  canPhoto?: boolean;
  canScheduleView?: boolean;
  canScheduleEdit?: boolean;
  busy: boolean;
  setBusy: SetBusy;
  patchProject: (body: Record<string, unknown>) => Promise<boolean>;
  notify: NotifyFn;
  reloadPhotos: () => void;
  confirm: ConfirmFn;
  prompt: PromptFn;
}) {
  const setupPhoto = photos.find((ph) => ph.phase === "setup");
  const dismantlePhoto = photos.find((ph) => ph.phase === "dismantle");
  const scheduleShots = photos.filter((ph): ph is PhasePhoto & { r2_key: string } => ph.phase === "schedule" && !!ph.r2_key);
  const schedRef = useRef<HTMLInputElement | null>(null);
  const [schedView, setSchedView] = useState<{ items: MediaItem[]; idx: number } | null>(null);
  const startScheduleUpload = () => schedRef.current?.click();
  const uploadSchedule = async (file: File, caption?: string) => {
    if (file.size > 50 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 50MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const up = await api.putBinary<{ key: string; mime_type: string }>(
        `/api/projects/${projectId}/phase-photos/upload?phase=schedule&ext=${encodeURIComponent(ext)}`,
        buf,
        file.type || "application/octet-stream",
      );
      await api.post(`/api/projects/${projectId}/phase-photos`, { phase: "schedule", r2_key: up.key, content_type: up.mime_type, caption: caption ?? null });
      reloadPhotos();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (schedRef.current) schedRef.current.value = "";
    }
  };
  const removeSchedule = async (ph: PhasePhoto) => {
    if (!(await confirm({ title: "Remove this schedule screenshot?", confirmLabel: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.del(`/api/projects/phase-photos/${ph.id}`);
      reloadPhotos();
    } catch (e) {
      await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally { setBusy(false); }
  };

  // Service / Exchange photos (owner 2026-07-29): the mid-fair service/exchange
  // photos are now captured on MOBILE only — the desktop keeps a read-only
  // gallery. phase="service", same endpoints + owner/BD/logistic gate as the
  // schedule block. No required remark (matches the old desktop upload).
  const serviceShots = photos.filter((ph): ph is PhasePhoto & { r2_key: string } => ph.phase === "service" && !!ph.r2_key);
  const serviceRef = useRef<HTMLInputElement | null>(null);
  const [serviceView, setServiceView] = useState<{ items: MediaItem[]; idx: number } | null>(null);
  const uploadService = async (file: File) => {
    if (file.size > 50 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 50MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const up = await api.putBinary<{ key: string; mime_type: string }>(
        `/api/projects/${projectId}/phase-photos/upload?phase=service&ext=${encodeURIComponent(ext)}`,
        buf,
        file.type || "application/octet-stream",
      );
      await api.post(`/api/projects/${projectId}/phase-photos`, { phase: "service", r2_key: up.key, content_type: up.mime_type });
      reloadPhotos();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (serviceRef.current) serviceRef.current.value = "";
    }
  };
  const removeService = async (ph: PhasePhoto) => {
    if (!(await confirm({ title: "Remove this service photo?", confirmLabel: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.del(`/api/projects/phase-photos/${ph.id}`);
      reloadPhotos();
    } catch (e) {
      await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally { setBusy(false); }
  };

  const anyData =
    project.setup_start_at || project.dismantle_start_at ||
    project.setup_driver_name || project.dismantle_driver_name ||
    project.setup_lorry_plate || project.dismantle_lorry_plate || photos.length > 0 ||
    !crewIsEmpty(parseCrewJson(project.setup_crew)) || !crewIsEmpty(parseCrewJson(project.dismantle_crew));

  return (
    <details className="pacc">
      <summary>
        <span className="psec-t">Setup &amp; dismantle</span>
        <span className="rbadge" style={{ marginLeft: "auto", background: "#e2f0e9", color: "#2f8a5b" }}>LOGISTIC</span>
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
      </summary>
      <div className="pbody">
        {!anyData && !canWrite && <div style={{ fontSize: 12, color: "#9aa093", marginBottom: 12 }}>No setup or dismantle logistics assigned yet.</div>}

        {canScheduleView && (
        <div style={{ border: "1px dashed #d6d9d2", borderRadius: 10, padding: "9px 11px", marginBottom: 14 }}>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#767b6e", marginBottom: 6 }}>Schedule reference</div>
          {scheduleShots.length === 0 && <div style={{ fontSize: 12, color: "#9aa093", marginBottom: canScheduleEdit ? 8 : 0 }}>No schedule screenshot uploaded yet.</div>}
          {scheduleShots.length > 0 && (
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: canScheduleEdit ? 8 : 0 }}>
              {scheduleShots.map((ph, i) => (
                <div key={ph.id} style={{ position: "relative" }}>
                  <div
                    role="button"
                    onClick={() => setSchedView({
                      items: scheduleShots.map((s): MediaItem => ({ r2_key: s.r2_key, content_type: mimeFromKey(s.r2_key), caption: s.caption ?? "Schedule reference" })),
                      idx: i,
                    })}
                    style={{ borderRadius: 8, overflow: "hidden", border: "1px solid #e3e6e0", cursor: "pointer" }}
                  >
                    <R2Thumb r2Key={ph.r2_key} style={{ width: 84, height: 64 }} />
                  </div>
                  {canScheduleEdit && (
                    <button
                      aria-label="Remove schedule screenshot"
                      disabled={busy}
                      onClick={() => void removeSchedule(ph)}
                      style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", border: "1px solid #d6d9d2", background: "#fff", color: "#a13a34", fontSize: 12, lineHeight: 1, cursor: "pointer" }}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {scheduleShots.some((s) => s.caption) && (
            <div style={{ marginBottom: canScheduleEdit ? 8 : 0, display: "flex", flexDirection: "column", gap: 2 }}>
              {scheduleShots.filter((s) => s.caption).map((s) => (
                <div key={s.id} style={{ fontSize: 11.5, color: "#6b6f63", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  <b style={{ color: "#8c968a" }}>Remark:</b> {s.caption}
                </div>
              ))}
            </div>
          )}
          {canScheduleEdit && (
            <>
              <button className="tinybtn" style={{ width: "100%" }} disabled={busy} onClick={() => void startScheduleUpload()}>
                {scheduleShots.length ? "+ Add / replace screenshot" : "Upload handbook schedule screenshot"}
              </button>
              <input ref={schedRef} type="file" accept="image/*,application/pdf,.heic" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadSchedule(f); }} />
            </>
          )}
          {schedView && (
            <MediaLightbox
              items={schedView.items}
              index={schedView.idx}
              onChange={(i) => setSchedView((v) => (v ? { ...v, idx: i } : v))}
              onClose={() => setSchedView(null)}
              baseUrl="/api/projects/attachments"
              badge="Schedule"
            />
          )}
        </div>
        )}

        <div style={{ border: "1px dashed #d6d9d2", borderRadius: 10, padding: "9px 11px", marginBottom: 14 }}>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#767b6e", marginBottom: 6 }}>Service / Exchange photos</div>
          {serviceShots.length === 0 && <div style={{ fontSize: 12, color: "#9aa093", marginBottom: canScheduleEdit ? 8 : 0 }}>No service photo yet.</div>}
          {serviceShots.length > 0 && (
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: canScheduleEdit ? 8 : 0 }}>
              {serviceShots.map((ph, i) => (
                <div key={ph.id} style={{ position: "relative" }}>
                  <div
                    role="button"
                    onClick={() => setServiceView({
                      items: serviceShots.map((s): MediaItem => ({ r2_key: s.r2_key, content_type: mimeFromKey(s.r2_key), caption: s.caption ?? "Service photo" })),
                      idx: i,
                    })}
                    style={{ borderRadius: 8, overflow: "hidden", border: "1px solid #e3e6e0", cursor: "pointer" }}
                  >
                    <R2Thumb r2Key={ph.r2_key} style={{ width: 84, height: 64 }} />
                  </div>
                  {canScheduleEdit && (
                    <button
                      aria-label="Remove service photo"
                      disabled={busy}
                      onClick={() => void removeService(ph)}
                      style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", border: "1px solid #d6d9d2", background: "#fff", color: "#a13a34", fontSize: 12, lineHeight: 1, cursor: "pointer" }}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {canScheduleEdit && (
            <>
              <button className="tinybtn" style={{ width: "100%" }} disabled={busy} onClick={() => serviceRef.current?.click()}>
                Add service photo
              </button>
              <input ref={serviceRef} type="file" accept="image/*,video/*,application/pdf,.heic" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadService(f); }} />
            </>
          )}
          {serviceView && (
            <MediaLightbox
              items={serviceView.items}
              index={serviceView.idx}
              onChange={(i) => setServiceView((v) => (v ? { ...v, idx: i } : v))}
              onClose={() => setServiceView(null)}
              baseUrl="/api/projects/attachments"
              badge="Service"
            />
          )}
        </div>

        <PhaseBlock
          kind="Setup"
          projectId={projectId}
          project={project}
          photo={setupPhoto}
          drivers={drivers}
          lorries={lorries}
          canWrite={canWrite}
          canPhoto={canPhoto}
          busy={busy}
          setBusy={setBusy}
          patchProject={patchProject}
          notify={notify}
          reloadPhotos={reloadPhotos}
          confirm={confirm}
        />
        <div style={{ height: 1, background: "#e3e6e0", margin: "14px 0" }} />
        <PhaseBlock
          kind="Dismantle"
          projectId={projectId}
          project={project}
          photo={dismantlePhoto}
          drivers={drivers}
          lorries={lorries}
          canWrite={canWrite}
          canPhoto={canPhoto}
          busy={busy}
          setBusy={setBusy}
          patchProject={patchProject}
          notify={notify}
          reloadPhotos={reloadPhotos}
          confirm={confirm}
        />
      </div>
    </details>
  );
}

function staffLabel(o: FleetStaff): string {
  const name = o.name || `#${o.id}`;
  const ph = o.phone ?? o.company_phone ?? o.companyPhone ?? null;
  return ph ? `${name} (${ph})` : name;
}

function StaffSelect({
  label, value, currentName, options, disabled, onChange, withContact,
}: {
  label: string;
  value: number | null | undefined;
  currentName: string | null | undefined;
  options: FleetStaff[];
  disabled: boolean;
  onChange: (id: number | null) => void;
  withContact?: boolean;
}) {
  return (
    <label className="fld" style={{ marginBottom: 6 }}>
      <span className="fld-l">{label}</span>
      <select className="fld-i" value={value ?? ""} disabled={disabled} onChange={(e) => { const v = e.target.value; onChange(v ? parseInt(v, 10) : null); }}>
        <option value="">— unassigned —</option>
        {value != null && currentName && !options.some((o) => o.id === value) && (
          <option value={value}>{currentName}</option>
        )}
        {options.map((o) => <option key={o.id} value={o.id}>{withContact ? staffLabel(o) : (o.name || `#${o.id}`)}</option>)}
      </select>
    </label>
  );
}

function PhaseBlock({
  kind, projectId, project, photo, drivers, lorries, canWrite, canPhoto: canPhotoProp, busy, setBusy, patchProject, notify, reloadPhotos, confirm,
}: {
  kind: "Setup" | "Dismantle";
  projectId: number;
  project: ProjectDetail["project"];
  photo: PhasePhoto | undefined;
  drivers: FleetStaff[];
  lorries: Lorry[];
  canWrite: boolean;
  canPhoto?: boolean;
  busy: boolean;
  setBusy: SetBusy;
  patchProject: (body: Record<string, unknown>) => Promise<boolean>;
  notify: NotifyFn;
  reloadPhotos: () => void;
  confirm: ConfirmFn;
}) {
  const canPhoto = canWrite || !!canPhotoProp;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const accent = kind === "Setup" ? "#16695f" : "#a16a2e";
  const phase = kind.toLowerCase() as "setup" | "dismantle";
  const isSetup = kind === "Setup";
  const startAt = isSetup ? project.setup_start_at : project.dismantle_start_at;
  const driverId = isSetup ? project.setup_driver_user_id : project.dismantle_driver_user_id;
  const driverName = isSetup ? project.setup_driver_name : project.dismantle_driver_name;
  const lorryId = isSetup ? project.setup_lorry_id : project.dismantle_lorry_id;
  const lorryPlate = isSetup ? project.setup_lorry_plate : project.dismantle_lorry_plate;
  const startCol = isSetup ? "setup_start_at" : "dismantle_start_at";
  const driverCol = isSetup ? "setup_driver_user_id" : "dismantle_driver_user_id";
  const lorryCol = isSetup ? "setup_lorry_id" : "dismantle_lorry_id";

  const [date, setDate] = useState(isoDatePart(startAt));
  const [time, setTime] = useState(isoTimePart(startAt));
  const photoKey = photo?.r2_key ?? null;
  const [photoOpen, setPhotoOpen] = useState(false);
  const crew = parseCrewJson(isSetup ? project.setup_crew : project.dismantle_crew);
  const driverDisplay = driverName || crew.drivers.map(crewLabel).join(", ") || "—";
  const lorryDisplay = lorryPlate || crew.lorries.join(", ") || "—";

  const saveStart = async (d: string, t: string) => {
    if (!d) return;
    await patchProject({ [startCol]: `${d}T${t || "00:00"}:00` });
  };

  const uploadPhoto = async (file: File) => {
    if (file.size > 50 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 50MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const up = await api.putBinary<{ key: string; mime_type: string }>(
        `/api/projects/${projectId}/phase-photos/upload?phase=${phase}&ext=${encodeURIComponent(ext)}`,
        buf,
        file.type || "application/octet-stream",
      );
      await api.post(`/api/projects/${projectId}/phase-photos`, {
        phase,
        r2_key: up.key,
        content_type: up.mime_type,
      });
      void reloadPhotos();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <>
      <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: accent, margin: "0 0 10px" }}>
        {kind}
      </div>
      {canWrite ? (
        <>
          <div style={{ display: "flex", gap: 10, marginBottom: 10 }}>
            <label className="fld" style={{ flex: 1.4 }}>
              <span className="fld-l">{kind} date</span>
              <DateField fullWidth className="fld-i" value={date} disabled={busy} onChange={(iso) => { setDate(iso); void saveStart(iso, time); }}/>
            </label>
            <label className="fld" style={{ flex: 1 }}>
              <span className="fld-l">Start time</span>
              <input className="fld-i" type="time" value={time} disabled={busy} onChange={(e) => { setTime(e.target.value); void saveStart(date, e.target.value); }} />
            </label>
          </div>
          {crewIsEmpty(crew) && (
            <>
              <StaffSelect label={`${kind} driver & contact`} value={driverId} currentName={driverName} options={drivers} disabled={busy} onChange={(v) => { void patchProject({ [driverCol]: v }); }} withContact />
              <label className="fld" style={{ marginBottom: 6 }}>
                <span className="fld-l">Lorry / vehicle</span>
                <select className="fld-i" value={lorryId ?? ""} disabled={busy} onChange={(e) => { const v = e.target.value; void patchProject({ [lorryCol]: v ? parseInt(v, 10) : null }); }}>
                  <option value="">— unassigned —</option>
                  {lorryId != null && lorryPlate && !lorries.some((l) => l.id === lorryId) && (
                    <option value={lorryId}>{lorryPlate}</option>
                  )}
                  {lorries.map((l) => <option key={l.id} value={l.id}>{l.plate || `#${l.id}`}{l.is_internal === false ? " (outsource)" : ""}</option>)}
                </select>
              </label>
            </>
          )}
          {!crewIsEmpty(crew) && (
            <div style={{ margin: "0 0 10px" }}>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "#9aa093", marginBottom: 7 }}>Planned crew</div>
              {crew.lorryCrew.map((l, i) => (
                <div key={i} style={{ marginBottom: 9, paddingLeft: 9, borderLeft: "2px solid #cfd4c9" }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#2f3329", marginBottom: 4 }}>{l.plate || `Lorry ${i + 1}`}</div>
                  {l.drivers.map((p, j) => <CrewLine key={`d${j}`} role="Driver" person={p} />)}
                  {l.helpers.map((p, j) => <CrewLine key={`h${j}`} role="Helper" person={p} />)}
                </div>
              ))}
              {crew.outsourced.length > 0 && (
                <div style={{ paddingLeft: 9 }}>
                  {crew.outsourced.map((p, j) => <CrewLine key={`o${j}`} role="Outsrc." person={p} />)}
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="pgrid2" style={{ marginBottom: 6 }}>
          <div><div className="pkv-l">{kind} date</div><div className="pkv-v">{dOnly(startAt)}</div></div>
          <div><div className="pkv-l">Start time</div><div className="pkv-v">{tOnly(startAt)}</div></div>
          {crewIsEmpty(crew) && <div><div className="pkv-l">{kind} driver</div><div className="pkv-v">{driverDisplay}</div></div>}
          {crewIsEmpty(crew) && <div><div className="pkv-l">Lorry / vehicle</div><div className="pkv-v">{lorryDisplay}</div></div>}
          {!crewIsEmpty(crew) && (
            <div style={{ gridColumn: "1 / -1", marginTop: 2 }}>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "#9aa093", marginBottom: 7 }}>Planned crew</div>
              {crew.lorryCrew.map((l, i) => (
                <div key={i} style={{ marginBottom: 9, paddingLeft: 9, borderLeft: "2px solid #cfd4c9" }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#2f3329", marginBottom: 4 }}>{l.plate || `Lorry ${i + 1}`}</div>
                  {l.drivers.map((p, j) => <CrewLine key={`d${j}`} role="Driver" person={p} />)}
                  {l.helpers.map((p, j) => <CrewLine key={`h${j}`} role="Helper" person={p} />)}
                </div>
              ))}
              {crew.outsourced.length > 0 && (
                <div style={{ paddingLeft: 9 }}>
                  {crew.outsourced.map((p, j) => <CrewLine key={`o${j}`} role="Outsrc." person={p} />)}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div style={{ position: "relative" }}>
        <button
          type="button"
          disabled={busy || (!photoKey && !canPhoto)}
          onClick={() => { if (photoKey) setPhotoOpen(true); else if (canPhoto) fileRef.current?.click(); }}
          style={{ width: "100%", border: "1px solid #d6d9d2", borderRadius: 11, background: "#fff", display: "flex", alignItems: "center", gap: 10, marginTop: 0, overflow: "hidden", cursor: photoKey || canPhoto ? "pointer" : "default", fontFamily: "inherit", padding: 0, textAlign: "left" }}
        >
          {photoKey ? (
            <R2Thumb r2Key={photoKey} style={{ width: 64, height: 54, flex: "none" }} />
          ) : (
            <div className="ph" style={{ width: 64, height: 54, flex: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#9aa093" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 4h-5L7.5 6.5H4A2 2 0 0 0 2 8.5v9A2 2 0 0 0 4 19.5h16a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-3.5L14.5 4Z" /><circle cx="12" cy="13" r="3.2" /></svg>
            </div>
          )}
          <div style={{ padding: "7px 0", minWidth: 0 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "#11140f" }}>{kind} photo{photoKey ? " · tap to view" : canPhoto ? " · tap to upload" : ""}</div>
            <div style={{ fontSize: 9.5, color: "#9aa093", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{uploaderCredit(photo)}</div>
          </div>
        </button>
        {photoKey && canPhoto && (
          <button
            aria-label={`Remove ${kind.toLowerCase()} photo`}
            disabled={busy}
            onClick={async () => {
              if (!photo) return;
              if (!(await confirm({ title: `Remove the ${kind.toLowerCase()} photo?`, confirmLabel: "Remove", danger: true }))) return;
              setBusy(true);
              try {
                await api.del(`/api/projects/phase-photos/${photo.id}`);
                void reloadPhotos();
              } catch (e) {
                await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
              } finally {
                setBusy(false);
              }
            }}
            style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", border: "1px solid #d6d9d2", background: "#fff", color: "#a13a34", fontSize: 12, lineHeight: 1, cursor: "pointer" }}
          >
            ×
          </button>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/*,.pdf,.mp4,.mov,.webm" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPhoto(f); }} />
      {photoOpen && photoKey && (
        <MediaLightbox
          items={[{ r2_key: photoKey, content_type: mimeFromKey(photoKey), caption: photo?.caption ?? `${kind} photo` }]}
          index={0}
          onChange={() => {}}
          onClose={() => setPhotoOpen(false)}
          baseUrl="/api/projects/attachments"
          badge={kind}
        />
      )}
    </>
  );
}

type DocTile = {
  label: string;
  match: RegExp;
  salesPicOnly?: boolean;
  driverOnly?: boolean;
  remarkTile?: boolean;
  remarkWithFiles?: boolean;
  requirePhotoRemark?: boolean;
  fullWidth?: boolean;
  mediaH?: number;
  readOnly?: boolean;
};

const SALES_DOC_TILES: ReadonlyArray<DocTile> = [
  { label: "Weekend Activity", match: /^weekend/i, remarkTile: true, fullWidth: true, readOnly: true },
  { label: "Permit", match: /permit/i, readOnly: true },
  { label: "Decoration", match: /^deco/i, readOnly: true },
  { label: "Setup Image", match: /^setup image/i, salesPicOnly: true },
  { label: "Defect Item Setup", match: /^defect (list|item) setup/i, requirePhotoRemark: true },
  { label: "Defect Item Dismantle", match: /^defect (list|item) dismantle/i, requirePhotoRemark: true },
  { label: "Event Complete Image", match: /^event complete image/i, fullWidth: true, mediaH: 108 },
];

const isDefectTile = (t: { item?: ChecklistItem | null }): boolean =>
  /^defect (list|item)/i.test((t.item?.title ?? "").trim());

const DEFECT_REVIEW_TILES: ReadonlyArray<DocTile> = [
  { label: "Defect Item Setup", match: /^defect (list|item) setup/i, readOnly: true },
  { label: "Defect Item Dismantle", match: /^defect (list|item) dismantle/i, readOnly: true },
];

const CREW_DOC_TILES: ReadonlyArray<DocTile> = [
  { label: "Permit", match: /permit/i, readOnly: true },
  { label: "Decoration", match: /^deco/i, readOnly: true, remarkWithFiles: true },
  { label: "Defect Item Setup", match: /^defect (list|item) setup/i, requirePhotoRemark: true },
  { label: "Defect Item Dismantle", match: /^defect (list|item) dismantle/i, requirePhotoRemark: true },
];

async function autoSubmitReviewable(itemId: number, title: string | null | undefined): Promise<void> {
  if (!isReviewableTitle(title)) return;
  try {
    await api.post(`/api/projects/checklist/${itemId}/review`, { action: "submit" });
  } catch {
    /* silent-write-ok: the UPLOAD already succeeded and is on screen. This
       only delays the amber PENDING badge, and the approver can still submit
       via re-upload, so there is nothing for the uploader to act on. */
  }
}

function checklistReviewVisible(
  permissions: readonly string[] | null | undefined,
  item: ChecklistItem | undefined,
  hasFiles: boolean,
): boolean {
  if (!item || !hasFiles) return false;
  const reviewStatus = (item.review_status ?? "").toLowerCase();
  const canApprove = !item.required_perm || holdsChecklistApproval(permissions, item.required_perm);
  const awaitingReview = reviewStatus === "pending_review" || reviewStatus === "amended";
  // Owner 2026-07-31 (final): on a gated document the approver ALWAYS keeps
  // Approve / Reject once a file exists — including one already approved — so a
  // decision can be reviewed or reversed at any time. (Previously the buttons
  // vanished the moment it was approved, which read as "the feature is
  // missing": on prod all 248 3D Designs were approved, so no event showed
  // them.) The current decision still rides the tile as its APPROVED /
  // REJECTED / PENDING badge, and every click is logged to the comment
  // history, so reversals stay auditable. `status`/`awaitingReview` are no
  // longer part of this arm — the permission alone decides.
  if (item.required_perm) return canApprove;
  const reviewable = isReviewableTitle(item.title);
  return reviewable && awaitingReview && canApprove;
}

function ReviewButtons({
  item, busy, setBusy, prompt, notify, reload,
}: {
  item: ChecklistItem;
  busy: boolean;
  setBusy: SetBusy;
  prompt: PromptFn;
  notify: NotifyFn;
  reload: () => void;
}) {
  const review = async (action: "approve" | "reject") => {
    const body: Record<string, unknown> = { action };
    if (action === "reject") {
      const reason = await prompt({ title: `Reject "${item.title}"?`, placeholder: "Reason (required)", validate: (v) => (v.trim() ? null : "A reason is required.") });
      if (reason == null || !reason.trim()) return;
      body.reason = reason.trim();
    }
    setBusy(true);
    try {
      await api.post(`/api/projects/checklist/${item.id}/review`, body);
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const rs = (item.review_status ?? "").toLowerCase();
  return (
    <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
      {rs !== "approved" && (
        <button className="tinybtn" style={{ flex: 1, background: "#e2f0e9", borderColor: "#bcdcd7", color: "#2f8a5b" }} disabled={busy} onClick={(e) => { e.stopPropagation(); void review("approve"); }}>Approve</button>
      )}
      {rs !== "rejected" && (
        <button className="tinybtn" style={{ flex: 1, background: "#f7e7e5", borderColor: "#e6c9c6", color: "#a13a34" }} disabled={busy} onClick={(e) => { e.stopPropagation(); void review("reject"); }}>Reject</button>
      )}
    </div>
  );
}

function ReviewBadge({
  reviewStatus, item, hasFiles,
}: {
  reviewStatus: string | null | undefined;
  item?: ChecklistItem;
  hasFiles?: boolean;
}) {
  const rs = (reviewStatus ?? "").toLowerCase();
  if (!rs) {
    const reviewable = !!item && (!!item.required_perm || isReviewableTitle(item.title));
    const approvedByStatus = (item?.status ?? "").toLowerCase() === "done";
    if (!reviewable || !hasFiles || approvedByStatus) return null;
    return <span className="rbadge" style={{ background: "#f6efd9", color: "#6e4d12" }}>NOT APPROVED</span>;
  }
  return (
    <span className="rbadge" style={{
      background: rs === "approved" ? "#e2f0e9" : rs === "rejected" ? "#f7e7e5" : "#f6efd9",
      color: rs === "approved" ? "#2f8a5b" : rs === "rejected" ? "#a13a34" : "#6e4d12",
    }}>{humanize(rs).toUpperCase()}</span>
  );
}

function SalesDocsCard({
  checklist, attachments, canTick, busy, setBusy, notify, prompt, confirm, reload,
  tiles: tileDefs = SALES_DOC_TILES,
  title = "Setup & Dismantle documents",
  showRoleTags = false,
}: {
  checklist?: ChecklistItem[];
  attachments?: TaskAttachment[];
  canTick: boolean;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  prompt: PromptFn;
  confirm: ConfirmFn;
  reload: () => void;
  tiles?: ReadonlyArray<DocTile>;
  title?: string;
  showRoleTags?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pendingRef = useRef<{ itemId: number; title: string | null; caption?: string } | null>(null);
  const [view, setView] = useState<{ items: MediaItem[]; idx: number } | null>(null);
  const { user, can } = useAuth();
  const canDeleteFiles = canTick;

  const tiles = tileDefs.map((t) => {
    const item = (checklist ?? []).find(
      (it) =>
        t.match.test((it.title || "").trim()) &&
        (!t.salesPicOnly || (it.role_label ?? "").trim().toUpperCase() === "SALES PIC") &&
        (!t.driverOnly || (it.role_label ?? "").trim().toUpperCase() === "DRIVER")
    );
    const atts = item
      ? (attachments ?? []).filter((a) => !a.archived_at && a.item_id === item.id)
      : [];
    const files = atts.map((a): MediaItem => ({
      r2_key: a.r2_key,
      content_type: a.mime_type ?? mimeFromKey(a.r2_key),
      caption: a.file_name,
    }));
    return { ...t, item, atts, files };
  }).filter((t) => t.item);

  if (tiles.length === 0) return null;

  const doneCount = tiles.filter((t) =>
    t.remarkTile ? !!(t.item?.notes ?? "").trim()
    : t.remarkWithFiles ? (t.files.length > 0 || !!(t.item?.notes ?? "").trim())
    : t.files.length > 0
  ).length;

  const startUpload = async (t: (typeof tiles)[number]) => {
    if (!t.item || t.readOnly) return;
    let caption: string | undefined;
    if (t.requirePhotoRemark) {
      const remark = await prompt({
        title: "Remark for this photo",
        placeholder: "e.g. scratch on left armrest",
        validate: (v) => (v.trim() ? null : "Please write a remark before uploading."),
      });
      if (remark == null || !remark.trim()) return;
      caption = remark.trim();
    }
    pendingRef.current = { itemId: t.item.id, title: t.item.title, caption };
    fileRef.current?.click();
  };

  const upload = async (file: File) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) return;
    if (file.size > 10 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 10MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const capParam = pending.caption ? `&caption=${encodeURIComponent(pending.caption)}` : "";
      await api.putBinary(
        `/api/projects/checklist/${pending.itemId}/attachments?ext=${encodeURIComponent(ext)}&name=${encodeURIComponent(file.name)}${capParam}`,
        buf,
        file.type || "application/octet-stream",
      );
      await autoSubmitReviewable(pending.itemId, pending.title);
      reload();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const removeFile = async (t: (typeof tiles)[number], att: TaskAttachment) => {
    if (t.readOnly || !canDeleteFiles) return;
    if (!(await confirm({ title: `Remove ${att.file_name || "this file"}?`, confirmLabel: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.del(`/api/projects/checklist/attachments/${att.id}`);
      reload();
    } catch (e) {
      await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const editRemark = async (t: (typeof tiles)[number]) => {
    if (!t.item || !canTick) return;
    const val = await prompt({
      title: `Remark — ${t.label}`,
      placeholder: "Write the remark…",
      defaultValue: t.item.notes ?? "",
    });
    if (val == null) return;
    setBusy(true);
    try {
      await api.patch(`/api/projects/checklist/${t.item.id}`, { notes: val.trim() });
      reload();
    } catch (e) {
      await notify({ title: "Save failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const openTile = async (t: (typeof tiles)[number]) => {
    if (t.remarkWithFiles) {
      if (t.files.length > 0) { setView({ items: t.files, idx: t.files.length - 1 }); return; }
      const txt = (t.item?.notes ?? "").trim();
      await notify(txt
        ? { title: t.label, body: txt }
        : { title: t.label, body: "No remark or file here yet.", tone: "info" });
      return;
    }
    if (t.remarkTile) {
      if (t.readOnly) {
        const txt = (t.item?.notes ?? "").trim();
        await notify(txt
          ? { title: t.label, body: txt }
          : { title: t.label, body: "No remark has been written yet.", tone: "info" });
        return;
      }
      await editRemark(t);
      return;
    }
    if (t.files.length > 0) { setView({ items: t.files, idx: t.files.length - 1 }); return; }
    if (canTick && !t.readOnly) { await startUpload(t); return; }
    await notify({ title: `${t.label} not uploaded`, body: "Nothing has been uploaded here yet.", tone: "info" });
  };

  return (
    <details className="pacc" open>
      <summary>
        <span className="psec-t">{title}</span>
        <span style={{ marginLeft: "auto", fontSize: 10, fontWeight: 700, color: "#9aa093" }}>{doneCount}/{tiles.length}</span>
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
      </summary>
      <div className="pbody">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 }}>
          {tiles.map((t) => {
            const latest =
              [...t.files].reverse().find((f) => /^image\//.test(f.content_type ?? "")) ??
              t.files[t.files.length - 1];
            const hasContent = t.remarkTile ? !!(t.item?.notes ?? "").trim()
              : t.remarkWithFiles ? (t.files.length > 0 || !!(t.item?.notes ?? "").trim())
              : t.files.length > 0;
            const mediaH = t.mediaH ?? 80;
            const rItem = t.item!;
            const canReview = checklistReviewVisible(user?.permissions, rItem, t.files.length > 0);
            return (
              <div key={t.label} style={{ border: "1px solid #d6d9d2", borderRadius: 11, overflow: "hidden", background: "#fff", ...(t.fullWidth ? { gridColumn: "1 / -1" } : {}) }}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => { if (!busy) void openTile(t); }}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!busy) void openTile(t); } }}
                  style={{ cursor: "pointer" }}
                >
                  {t.remarkTile || t.remarkWithFiles ? (
                    <div style={{ height: mediaH, padding: "8px 10px", fontSize: 11, lineHeight: 1.45, color: (t.item?.notes ?? "").trim() ? "#414539" : "#9aa093", overflow: "hidden", background: "#faf9f5" }}>
                      {(t.item?.notes ?? "").trim() || (canTick && !t.readOnly && !t.remarkWithFiles ? "Tap to write the remark…" : "No remark yet.")}
                    </div>
                  ) : latest && /^image\//.test(latest.content_type ?? "") ? (
                    <R2Thumb r2Key={latest.r2_key} style={{ width: "100%", height: mediaH }} />
                  ) : (
                    <div className="ph" style={{ height: mediaH }} />
                  )}
                  <div style={{ padding: "7px 9px 4px" }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "#11140f" }}>{t.label}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                      <span className="rbadge" style={{ background: hasContent ? "#e2f0e9" : "#f0f1ed", color: hasContent ? "#2f8a5b" : "#9aa093" }}>
                        {t.remarkTile || (t.remarkWithFiles && t.files.length === 0)
                          ? (hasContent ? "DONE" : "NONE")
                          : (hasContent ? `${t.files.length} FILE${t.files.length === 1 ? "" : "S"}` : "NONE")}
                      </span>
                      {showRoleTags && (t.item?.role_label ?? "").trim() && roleLabelParts(t.item!.role_label!).map((part) => (
                        <span key={part} className="rbadge" style={{ background: `${roleColor(part)}1f`, color: roleColor(part), marginRight: 4 }}>
                          {formatRoleLabel(part)}
                        </span>
                      ))}
                      <ReviewBadge reviewStatus={rItem.review_status} item={rItem} hasFiles={t.files.length > 0} />
                    </div>
                  </div>
                </div>
                {t.remarkWithFiles && t.atts.length > 0 && (
                  <div style={{ padding: "0 9px 8px", display: "flex", flexDirection: "column", gap: 5 }}>
                    {t.atts.map((a, i) => (
                      <button
                        key={a.id}
                        type="button"
                        className="tinybtn"
                        style={{ minWidth: 0, display: "inline-flex", alignItems: "center", gap: 5 }}
                        onClick={() => setView({ items: t.files, idx: i })}
                        title={a.file_name ?? undefined}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.file_name || "File"}</span>
                      </button>
                    ))}
                  </div>
                )}
                {!t.remarkTile && !t.remarkWithFiles && (!t.readOnly || isDefectTile(t)) && t.atts.length > 0 && (
                  <div style={{ padding: "0 9px 6px", display: "flex", flexDirection: "column", gap: 5 }}>
                    {t.atts.map((a, i) => (
                      <div key={a.id}>
                        <span style={{ display: "inline-flex", alignItems: "stretch", width: "100%" }}>
                          <button
                            type="button"
                            className="tinybtn"
                            style={{ flex: 1, minWidth: 0, display: "inline-flex", alignItems: "center", gap: 5, ...(canDeleteFiles && !t.readOnly ? { borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: "none" } : {}) }}
                            onClick={() => setView({ items: t.files, idx: i })}
                            title={a.file_name ?? undefined}
                          >
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.file_name || "File"}</span>
                          </button>
                          {canDeleteFiles && !t.readOnly && (
                            <button
                              type="button"
                              className="tinybtn"
                              disabled={busy}
                              style={{ flex: "none", padding: "0 8px", borderTopLeftRadius: 0, borderBottomLeftRadius: 0, color: "#a13a34", display: "inline-flex", alignItems: "center" }}
                              onClick={() => void removeFile(t, a)}
                              title="Remove file"
                              aria-label="Remove file"
                            >
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                            </button>
                          )}
                        </span>
                        {isDefectTile(t) && <DefectFileActions att={a} />}
                      </div>
                    ))}
                  </div>
                )}
                {!t.remarkTile && canTick && !t.readOnly && (
                  <div style={{ padding: "0 9px 8px" }}>
                    <button className="tinybtn" style={{ width: "100%" }} disabled={busy} onClick={() => void startUpload(t)}>
                      {t.files.length ? "+ Add more" : "Upload"}
                    </button>
                  </div>
                )}
                {isDefectTile(t) && t.item && canTick && !t.readOnly && (
                  <div style={{ padding: "0 9px 8px" }}>
                    <button
                      className="tinybtn"
                      style={{ width: "100%", background: t.item.status === "na" ? "#f4f6f3" : "#fff", color: "#767b6e" }}
                      disabled={busy}
                      onClick={async () => {
                        const next = t.item!.status === "na" ? "pending" : "na";
                        setBusy(true);
                        try {
                          await api.post(`/api/projects/checklist/${t.item!.id}/status`, { status: next });
                          reload();
                        } catch (e) {
                          await notify({ title: "Failed to update", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {t.item.status === "na" ? "Marked N/A — tap to undo" : "N/A — no defect"}
                    </button>
                  </div>
                )}
                {canReview && (
                  <div style={{ padding: "0 9px 8px" }}>
                    <ReviewButtons item={rItem} busy={busy} setBusy={setBusy} prompt={prompt} notify={notify} reload={reload} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <input ref={fileRef} type="file" accept="image/*,.pdf,.mp4,.mov,.webm" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
        {view && (
          <MediaLightbox
            items={view.items}
            index={view.idx}
            onChange={(i) => setView((v) => (v ? { ...v, idx: i } : v))}
            onClose={() => setView(null)}
            baseUrl="/api/projects/attachments"
            badge="Document"
          />
        )}
      </div>
    </details>
  );
}

function FloorPlans({
  projectId, stockTransfers, attachments, checklist, checklistAttachments, canWrite, crewPlanView, hidePlanTiles, canStockEdit, confirm, busy, setBusy, notify, reload,
}: {
  projectId: number;
  stockTransfers?: StockTransfer[];
  attachments?: ProjectAttachment[];
  checklist?: ChecklistItem[];
  checklistAttachments?: TaskAttachment[];
  canWrite: boolean;
  crewPlanView?: boolean;
  hidePlanTiles?: boolean;
  canStockEdit?: boolean;
  confirm?: ConfirmFn;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  reload: () => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const transfers = stockTransfers ?? [];
  const { user, can } = useAuth();
  const prompt = usePrompt();
  // Owner 2026-08-24: "display floorplan i cant remove existing file using
  // mobile". These tiles were VIEW-only — tap opens the lightbox and that was
  // the whole interaction — while the tasklist rows that carry the file chips
  // (with their ×) are hidden for every mobile cohort. So on a phone there was
  // no way to remove, or replace, a plan already uploaded. Owner 2026-09-03:
  // every user may remove a file from their own task, so this is now the card's
  // own write gate alone — projects.manage no longer required.
  const canDeleteFiles = canWrite;
  const itemByPrefix = (prefix: RegExp): ChecklistItem | undefined =>
    (checklist ?? []).find((it) => prefix.test((it.title || "").trim()));
  const threeDItem = itemByPrefix(/^3d\s*(design|render)/i);
  const twoDItem = itemByPrefix(/^2d\s*design/i);
  const displayItem = itemByPrefix(/^display\s*floor\s*plan/i);
  const stockOutItem = itemByPrefix(/^stock\s*out\s*transfer/i);

  const plans = (attachments ?? []).filter((a) => (a.category || "").toLowerCase() === "floorplan");
  const taskPlanAtts = (prefix: RegExp): TaskAttachment[] => {
    const ids = new Set(
      (checklist ?? []).filter((it) => prefix.test((it.title || "").trim())).map((it) => it.id)
    );
    return (checklistAttachments ?? []).filter((a) => !a.archived_at && ids.has(a.item_id));
  };
  const asMedia = (a: TaskAttachment): MediaItem => ({
    r2_key: a.r2_key,
    content_type: a.mime_type ?? mimeFromKey(a.r2_key),
    caption: a.file_name,
  });
  const taskPlanFiles = (prefix: RegExp): MediaItem[] => taskPlanAtts(prefix).map(asMedia);
  const legacyItem = (a: ProjectAttachment | undefined): MediaItem[] => {
    const k = a ? pick(a.r2_key, a.r2Key) : undefined;
    return a && k
      ? [{ r2_key: k, content_type: pick(a.mime_type, a.mimeType) ?? mimeFromKey(k), caption: pick(a.file_name, a.fileName) }]
      : [];
  };
  const unfilledAtts = taskPlanAtts(/^blank\s*floor\s*plan/i);
  const filledAtts = taskPlanAtts(/^filled\s*floor\s*plan/i);
  const unfilledFiles = unfilledAtts.length ? unfilledAtts.map(asMedia) : legacyItem(plans[0]);
  const filledFiles = filledAtts.length ? filledAtts.map(asMedia) : legacyItem(plans[1]);
  const threeDAtts = taskPlanAtts(/^3d\s*(design|render)/i);
  const twoDAtts = taskPlanAtts(/^2d\s*design/i);
  const threeDFiles = threeDAtts.map(asMedia);
  const twoDFiles = twoDAtts.map(asMedia);
  const displayPlanAtts = taskPlanAtts(/^display\s*floor\s*plan/i);
  const displayPlanFiles = displayPlanAtts.map(asMedia);
  const taskIdByPrefix = (prefix: RegExp): number | null =>
    (checklist ?? []).find((it) => prefix.test((it.title || "").trim()))?.id ?? null;
  const filledPlanTaskId = taskIdByPrefix(/^filled\s*floor\s*plan/i);
  const stockOutUploadTaskId = taskIdByPrefix(/^stock\s*out\s*transfer/i);
  const stockRef = useRef<HTMLInputElement | null>(null);
  const uploadStockOut = async (file: File) => {
    if (stockOutUploadTaskId == null) return;
    if (file.size > 10 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 10MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      await api.putBinary(
        `/api/projects/checklist/${stockOutUploadTaskId}/attachments?ext=${encodeURIComponent(ext)}&name=${encodeURIComponent(file.name)}`,
        buf,
        file.type || "application/octet-stream",
      );
      await autoSubmitReviewable(stockOutUploadTaskId, stockOutItem?.title ?? "Stock Out Transfer Record");
      reload();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (stockRef.current) stockRef.current.value = "";
    }
  };
  const stockOutAtts = (() => {
    const ids = new Set(
      (checklist ?? []).filter((it) => /^stock\s*(out|in)\s*transfer/i.test((it.title || "").trim())).map((it) => it.id)
    );
    return (checklistAttachments ?? []).filter((a) => !a.archived_at && ids.has(a.item_id));
  })();
  const filledRef = useRef<HTMLInputElement | null>(null);
  const uploadFilledPlan = async (file: File) => {
    if (!filledPlanTaskId) {
      await notify({ title: "No Filled Floorplan task", body: "This event has no Filled Floorplan task to attach to.", tone: "error" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 10MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      await api.putBinary(
        `/api/projects/checklist/${filledPlanTaskId}/attachments?ext=${encodeURIComponent(ext)}&name=${encodeURIComponent(file.name)}`,
        buf,
        file.type || "application/octet-stream",
      );
      reload();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (filledRef.current) filledRef.current.value = "";
    }
  };
  const displayRef = useRef<HTMLInputElement | null>(null);
  const displayPlanTaskId = displayItem?.id ?? null;
  const uploadDisplayPlan = async (file: File) => {
    if (displayPlanTaskId == null) {
      await notify({ title: "No Display Floor Plan task", body: "This event has no Display Floor Plan task to attach to.", tone: "error" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      await notify({ title: "File too large", body: "Max 10MB.", tone: "error" });
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ext) {
      await notify({ title: "Missing extension", body: "The file needs an extension.", tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      await api.putBinary(
        `/api/projects/checklist/${displayPlanTaskId}/attachments?ext=${encodeURIComponent(ext)}&name=${encodeURIComponent(file.name)}`,
        buf,
        file.type || "application/octet-stream",
      );
      await autoSubmitReviewable(displayPlanTaskId, displayItem?.title ?? "Display Floor Plan");
      reload();
    } catch (e) {
      await notify({ title: "Upload failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      if (displayRef.current) displayRef.current.value = "";
    }
  };
  const [planView, setPlanView] = useState<{ items: MediaItem[]; idx: number } | null>(null);
  const [docView, setDocView] = useState<MediaItem | null>(null);
  const openPlan = async (files: MediaItem[], which: string) => {
    if (files.length === 0) {
      await notify({ title: `${which} plan not uploaded`, body: "No floor plan has been uploaded for this project yet.", tone: "info" });
      return;
    }
    setPlanView({ items: files, idx: files.length - 1 });
  };

  return (
    <details className="pacc">
      <summary>
        <span className="psec-t">Floor plans &amp; layout</span>
        {transfers.length > 0 && <span style={{ marginLeft: "auto", fontSize: 10, color: "#9aa093" }}>{transfers.length} transfer{transfers.length === 1 ? "" : "s"}</span>}
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
      </summary>
      <div className="pbody">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 }}>
          {([
            { key: "Display", label: "Display floor plan", files: displayPlanFiles, atts: displayPlanAtts, badge: "PLAN", bg: "#f3ece0", col: "#a16a2e", item: displayItem, full: true, mediaH: 140 },
            { key: "3D Design", label: "3D Design", files: threeDFiles, atts: threeDAtts, badge: "3D", bg: "#e9e6f4", col: "#5b4b8a", item: threeDItem, full: false, mediaH: 80 },
            { key: "2D Design", label: "2D Design", files: twoDFiles, atts: twoDAtts, badge: "2D", bg: "#e2ecf5", col: "#2f5c8a", item: twoDItem, full: false, mediaH: 80 },
            { key: "Unfilled", label: "Unfilled plan", files: unfilledFiles, atts: unfilledAtts, badge: "DRAFT", bg: "#f6efd9", col: "#6e4d12", item: undefined, full: false, mediaH: 80 },
            { key: "Filled", label: "Filled plan", files: filledFiles, atts: filledAtts, badge: "PLACED", bg: "#e2f0e9", col: "#2f8a5b", item: undefined, full: false, mediaH: 80 },
          ] as const).filter((t) => floorPlanTileVisible(t.key, { crewPlanView, hidePlanTiles })).map((t) => {
            const files = t.files;
            const latest =
              [...files].reverse().find((f) => /^image\//.test(f.content_type ?? "")) ??
              files[files.length - 1];
            const tileItem = t.item;
            const tileCanReview = checklistReviewVisible(user?.permissions, tileItem, files.length > 0);
            return (
              <div
                key={t.key}
                role="button"
                tabIndex={0}
                onClick={() => void openPlan(files, t.label)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void openPlan(files, t.label); } }}
                style={{ border: "1px solid #d6d9d2", borderRadius: 11, overflow: "hidden", cursor: "pointer", background: "#fff", ...(t.full ? { gridColumn: "1 / -1" } : {}) }}
              >
                {latest && /^image\//.test(latest.content_type ?? "")
                  ? <R2Thumb r2Key={latest.r2_key} style={{ width: "100%", height: t.mediaH }} />
                  : <div className="ph" style={{ height: t.mediaH }} />}
                <div style={{ padding: "7px 9px" }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#11140f" }}>{t.label}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                    <span className="rbadge" style={{ background: latest ? t.bg : "#f0f1ed", color: latest ? t.col : "#9aa093" }}>
                      {latest ? `${t.badge}${files.length > 1 ? ` · ${files.length}` : ""}` : "NONE"}
                    </span>
                    {tileItem && <ReviewBadge reviewStatus={tileItem.review_status} item={tileItem} hasFiles={files.length > 0} />}
                  </div>
                  {t.key === "Filled" && canWrite && filledPlanTaskId != null && (
                    <button
                      className="tinybtn"
                      style={{ marginTop: 6, width: "100%" }}
                      disabled={busy}
                      onClick={(e) => { e.stopPropagation(); filledRef.current?.click(); }}
                    >
                      {files.length ? "+ Add / replace" : "Upload"}
                    </button>
                  )}
                  {t.key === "Display" && canWrite && displayPlanTaskId != null && (
                    <button
                      className="tinybtn"
                      style={{ marginTop: 6, width: "100%" }}
                      disabled={busy}
                      onClick={(e) => { e.stopPropagation(); displayRef.current?.click(); }}
                    >
                      {files.length ? "+ Add / replace" : "Upload"}
                    </button>
                  )}
                  {canDeleteFiles && (
                    <PlanFileChips
                      files={t.atts}
                      busy={busy}
                      setBusy={setBusy}
                      confirm={confirm}
                      notify={notify}
                      reload={reload}
                    />
                  )}
                  {tileCanReview && tileItem && (
                    <ReviewButtons item={tileItem} busy={busy} setBusy={setBusy} prompt={prompt} notify={notify} reload={reload} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <input ref={filledRef} type="file" accept="image/*,.pdf" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFilledPlan(f); }} />
        <input ref={displayRef} type="file" accept="image/*,.pdf" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadDisplayPlan(f); }} />

        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#9aa093", margin: "10px 0 6px" }}>Stock transfer record</div>
        {stockOutAtts.length === 0 && <div style={{ fontSize: 12, color: "#9aa093", marginBottom: 8 }}>No stock transfer recorded yet.</div>}
        {stockOutAtts.length > 0 && (
          <div style={{ border: "1px solid #e3e6e0", borderRadius: 10, overflow: "hidden", marginBottom: 8 }}>
            {stockOutAtts.map((a, i) => (
              <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 11px", borderTop: i === 0 ? "none" : "1px solid #eceee9", flexWrap: "wrap" }}>
                <span
                  role="button"
                  onClick={() => setDocView({ r2_key: a.r2_key, content_type: a.mime_type ?? mimeFromKey(a.r2_key), caption: a.file_name ?? "Stock transfer record" })}
                  style={{ flex: "none", width: 54, height: 44, borderRadius: 7, overflow: "hidden", border: "1px solid #e3e6e0", cursor: "pointer", display: "block" }}
                >
                  {/^image\//.test(a.mime_type ?? mimeFromKey(a.r2_key) ?? "")
                    ? <R2Thumb r2Key={a.r2_key} style={{ width: 54, height: 44 }} />
                    : <span className="ph" style={{ display: "block", width: 54, height: 44 }} />}
                </span>
                <span className="rbadge" style={{ background: "#e2f0e9", color: "#2f8a5b" }}>OUT</span>
                <span style={{ flex: 1, minWidth: 80, fontSize: 11, color: "#414539" }}>
                  {[a.file_name || "Record", a.uploader_name || null, a.uploaded_at ? dm(a.uploaded_at) : null].filter(Boolean).join(" · ")}
                </span>
                <button
                  className="tinybtn"
                  onClick={() => setDocView({ r2_key: a.r2_key, content_type: a.mime_type ?? mimeFromKey(a.r2_key), caption: a.file_name ?? "Stock transfer record" })}
                >
                  View
                </button>
                {canStockEdit && (
                  <button
                    className="tinybtn"
                    disabled={busy}
                    aria-label={`Remove ${a.file_name || "record"}`}
                    style={{ color: "#a13a34" }}
                    onClick={async () => {
                      if (confirm && !(await confirm({ title: `Remove ${a.file_name || "this record"}?`, confirmLabel: "Remove", danger: true }))) return;
                      setBusy(true);
                      try {
                        await api.del(`/api/projects/checklist/attachments/${a.id}`);
                        reload();
                      } catch (e) {
                        await notify({ title: "Remove failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
                      } finally { setBusy(false); }
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {stockOutItem && (() => {
          const stockOutHasFiles = (checklistAttachments ?? []).some((a) => !a.archived_at && a.item_id === stockOutItem.id);
          if (!stockOutHasFiles && !stockOutItem.review_status) return null;
          return (
            <div style={{ marginBottom: 8 }}>
              <div style={{ marginBottom: 4 }}><ReviewBadge reviewStatus={stockOutItem.review_status} item={stockOutItem} hasFiles={stockOutHasFiles} /></div>
              {checklistReviewVisible(user?.permissions, stockOutItem, stockOutHasFiles) && (
                <ReviewButtons item={stockOutItem} busy={busy} setBusy={setBusy} prompt={prompt} notify={notify} reload={reload} />
              )}
            </div>
          );
        })()}
        {canStockEdit && stockOutUploadTaskId != null && (
          <>
            <button className="tinybtn" style={{ width: "100%", marginBottom: 8 }} disabled={busy} onClick={() => stockRef.current?.click()}>
              + Upload stock out transfer record
            </button>
            <input
              ref={stockRef}
              type="file"
              accept="image/*,.pdf"
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadStockOut(f); }}
            />
          </>
        )}
        {planView && (
          <MediaLightbox
            items={planView.items}
            index={planView.idx}
            onChange={(i) => setPlanView((pv) => (pv ? { ...pv, idx: i } : pv))}
            onClose={() => setPlanView(null)}
            baseUrl="/api/projects/attachments"
            badge="Floor plan"
          />
        )}
        {docView && (
          <MediaLightbox
            items={[docView]}
            index={0}
            onChange={() => {}}
            onClose={() => setDocView(null)}
            baseUrl="/api/projects/attachments"
            badge="Stock transfer"
          />
        )}
      </div>
    </details>
  );
}

// ── Finance snapshot ──
// Quick Total Sales — set project_finance.total_sales directly (mirror desktop
// saveQuickTotal, Projects.tsx:9937-9954). PATCH /:id/finance requires
// projects.write + finance visibility (denyFinance); the caller only mounts this
// inside the finance-gated snapshot for a writer. Saves on blur / Enter.
function QuickTotalSalesField({
  projectId, current, busy, setBusy, notify, reload,
}: {
  projectId: number;
  current: number | null;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  reload: () => void;
}) {
  const [val, setVal] = useState(current != null ? String(current) : "");
  useEffect(() => {
    setVal(current != null ? String(current) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const save = async () => {
    const trimmed = val.trim();
    if (trimmed === "") return;
    const n = rmFromText(trimmed);
    if (!Number.isFinite(n) || n < 0) {
      await notify({ title: "Invalid amount", body: "Enter a valid total sales amount.", tone: "error" });
      return;
    }
    if (current != null && Math.abs(n - current) < 0.005) return;
    setBusy(true);
    try {
      await api.patch(`/api/projects/${projectId}/finance`, { total_sales: n });
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <label style={{ background: "#f4f6f3", borderRadius: 10, padding: 11, display: "block" }}>
      <span className="pkv-l">Total sales (RM)</span>
      <input
        className="fld-i money"
        type="number"
        inputMode="decimal"
        value={val}
        placeholder="—"
        disabled={busy}
        onChange={(e) => setVal(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        style={{ marginTop: 4, width: "100%", boxSizing: "border-box" }}
      />
    </label>
  );
}

function QuickRentalField({
  projectId, lines, busy, setBusy, notify, reload,
}: {
  projectId: number;
  lines: FinanceLine[];
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  reload: () => void;
}) {
  const existing = lines.filter(
    (l) => (l.kind ?? "").toLowerCase() === "cost"
      && (l.category ?? "").trim() === "rental"
      && !pick(l.auto_source, l.autoSource),
  );
  const current = existing.reduce((s, l) => s + (l.amount || 0), 0);
  const [val, setVal] = useState(current ? String(current) : "");
  useEffect(() => {
    setVal(current ? String(current) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const save = async () => {
    const trimmed = val.trim();
    const n = trimmed === "" ? 0 : rmFromText(trimmed);
    if (isNaN(n) || n < 0) {
      await notify({ title: "Invalid amount", body: "Enter a valid rental amount.", tone: "error" });
      return;
    }
    if (Math.abs(n - current) < 0.005) return;
    setBusy(true);
    try {
      if (n <= 0) {
        for (const l of existing) await api.del(`/api/projects/finance/lines/${l.id}`);
      } else if (existing.length === 1) {
        await api.patch(`/api/projects/finance/lines/${existing[0].id}`, { amount: n });
      } else {
        for (const l of existing) await api.del(`/api/projects/finance/lines/${l.id}`);
        await api.post(`/api/projects/${projectId}/finance/lines`, {
          kind: "cost", category: "rental", amount: n, description: "Rental",
        });
      }
      reload();
    } catch (e) {
      await notify({ title: "Failed", body: e instanceof Error ? e.message : "Please try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <label style={{ background: "#f4f6f3", borderRadius: 10, padding: 11, display: "block" }}>
      <span className="pkv-l">Rental (RM)</span>
      <input
        className="fld-i money"
        type="number"
        inputMode="decimal"
        value={val}
        placeholder="—"
        disabled={busy}
        onChange={(e) => setVal(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        style={{ marginTop: 4, width: "100%", boxSizing: "border-box" }}
      />
    </label>
  );
}

function FinancialSnapshot({
  projectId, finance, lines, canWrite, busy, setBusy, notify, reload,
}: {
  projectId: number;
  finance: NonNullable<ProjectDetail["finance"]>;
  lines?: FinanceLine[];
  canWrite: boolean;
  busy: boolean;
  setBusy: SetBusy;
  notify: NotifyFn;
  reload: () => void;
}) {
  const [receipt, setReceipt] = useState<MediaItem | null>(null);
  const openReceipt = (line: FinanceLine) => {
    const key = pick(line.r2_key, line.r2Key);
    if (!key) return;
    setReceipt({ r2_key: key, content_type: mimeFromKey(key), caption: pick(line.file_name, line.fileName) ?? "Receipt" });
  };

  const allLines = lines ?? [];
  const costLines = allLines.filter((l) => (l.kind ?? "").toLowerCase() === "cost");
  const sales = finance.total_sales ?? 0;
  const cost =
    (finance.rental ?? 0) +
    (finance.contractor_cost ?? 0) +
    (finance.license_fee ?? 0) +
    (finance.misc_cost ?? 0) -
    (finance.deposit_refund ?? 0);
  const net = sales - cost;
  const marginPct = sales > 0 ? (net / sales) * 100 : null;
  const netColor = net >= 0 ? "#2f8a5b" : "#b23a3a";

  return (
    <details className="pacc fin-only" open>
      <summary>
        <span className="psec-t" style={{ color: "#8a4b12" }}>P&amp;L (finance)</span>
        <span style={{ fontSize: 11, fontWeight: 700, color: netColor, marginLeft: "auto" }}>Net {formatCurrency(net)}</span>
        <svg className="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
      </summary>
      <div className="pbody">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div style={{ background: "#f4f6f3", borderRadius: 10, padding: 11 }}>
            <div className="pkv-l">Total sales</div>
            <div className="money" style={{ fontSize: 16, fontWeight: 800, color: "#11140f", marginTop: 3 }}>{formatCurrency(sales)}</div>
          </div>
          <div style={{ background: "#f4f6f3", borderRadius: 10, padding: 11 }}>
            <div className="pkv-l">Total cost</div>
            <div className="money" style={{ fontSize: 16, fontWeight: 800, color: "#11140f", marginTop: 3 }}>{formatCurrency(cost)}</div>
          </div>
          <div style={{ background: "#f4f6f3", borderRadius: 10, padding: 11 }}>
            <div className="pkv-l">Net profit</div>
            <div className="money" style={{ fontSize: 16, fontWeight: 800, color: netColor, marginTop: 3 }}>{formatCurrency(net)}</div>
          </div>
          <div style={{ background: "#f4f6f3", borderRadius: 10, padding: 11 }}>
            <div className="pkv-l">Margin</div>
            <div className="money" style={{ fontSize: 16, fontWeight: 800, color: netColor, marginTop: 3 }}>{marginPct == null ? "—" : `${marginPct.toFixed(1)}%`}</div>
          </div>
        </div>
        {canWrite && (
          <>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#9aa093", margin: "12px 0 6px" }}>Quick edit</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <QuickTotalSalesField projectId={projectId} current={finance.total_sales ?? null} busy={busy} setBusy={setBusy} notify={notify} reload={reload} />
              <QuickRentalField projectId={projectId} lines={allLines} busy={busy} setBusy={setBusy} notify={notify} reload={reload} />
            </div>
          </>
        )}

        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "#9aa093", margin: "12px 0 6px" }}>Cost lines</div>
        {costLines.length === 0 ? (
          <div style={{ fontSize: 12, color: "#9aa093" }}>No cost lines yet.</div>
        ) : (
          <div style={{ border: "1px solid #eceee9", borderRadius: 10, overflow: "hidden" }}>
            {costLines.map((line, i) => {
              const auto = !!pick(line.auto_source, line.autoSource);
              const receiptKey = pick(line.r2_key, line.r2Key);
              return (
                <div key={line.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 12px", borderTop: i === 0 ? "none" : "1px solid #eceee9", flexWrap: "wrap" }}>
                  <span style={{ flex: 1, minWidth: 90, fontSize: 12, color: "#414539" }}>
                    {line.description || ledgerCategoryLabel(line.category)}
                    {auto && <span style={{ marginLeft: 5, fontSize: 9, color: "#9aa093" }}>auto</span>}
                  </span>
                  <span className="money" style={{ fontSize: 12, fontWeight: 700 }}>{formatCurrency(line.amount)}</span>
                  {receiptKey && <button className="tinybtn" disabled={busy} onClick={() => openReceipt(line)}>Receipt</button>}
                </div>
              );
            })}
            <div style={{ display: "flex", justifyContent: "space-between", padding: "9px 12px", borderTop: "1px solid #eceee9", fontSize: 12, fontWeight: 700, color: "#11140f", background: "#f4f6f3" }}>
              <span>Net profit{marginPct != null ? ` (${marginPct.toFixed(1)}%)` : ""}</span>
              <span className="money" style={{ color: netColor }}>{formatCurrency(net)}</span>
            </div>
          </div>
        )}
        {receipt && (
          <MediaLightbox
            items={[receipt]}
            index={0}
            onChange={() => {}}
            onClose={() => setReceipt(null)}
            baseUrl="/api/projects/attachments"
            badge="Receipt"
          />
        )}
      </div>
    </details>
  );
}

function R2Thumb({ r2Key, style }: { r2Key: string; style?: React.CSSProperties }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    api.fetchBlobUrl(`/api/projects/attachments/${r2Key}`)
      .then((u) => { if (live) { made = u; setUrl(u); } else URL.revokeObjectURL(u); })
      .catch(() => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [r2Key]);
  if (!url) return <div className="ph" style={style} />;
  return <img src={url} alt="" style={{ ...style, objectFit: "cover", display: "block" }} />;
}

function ListChip({ children }: { children: ReactNode }) {
  return (
    <span style={{ fontSize: 10, fontWeight: 700, color: "#5c6156", background: "#f0f1ed", border: "1px solid var(--line)", padding: "3px 8px", borderRadius: 7 }}>
      {children}
    </span>
  );
}

function StageBadge({ stage, lower }: { stage: string | null | undefined; lower?: boolean }) {
  const tint = STAGE_TINT[stageVariant(stage)];
  const label = stageLabel(stage);
  return (
    <span
      className="spill"
      style={{ flex: "none", background: tint.bg, color: tint.fg, border: "none", ...(lower ? { textTransform: "none" as const } : null) }}
    >
      {lower ? label.toLowerCase() : label}
    </span>
  );
}

function titleCaseName(name: string): string {
  return name
    .split(" ")
    .map((word) => {
      const letters = word.replace(/[^A-Za-z]/g, "");
      if (letters.length <= 3) return word;
      const lower = word.toLowerCase();
      const i = lower.search(/[a-z]/);
      return i === -1 ? word : lower.slice(0, i) + lower[i].toUpperCase() + lower.slice(i + 1);
    })
    .join(" ");
}

function SectionStageBadge({ row }: { row: ProjectListRow }) {
  const active = row.active_section_name?.trim() || null;
  if (!active) return <StageBadge stage={row.stage} />;
  const total = row.sections_total ?? 0;
  const done = row.sections_complete ?? 0;
  const tint = STAGE_TINT.open;
  return (
    <span
      className="spill"
      style={{ flex: "none", background: tint.bg, color: tint.fg, border: "none" }}
      title={total > 0 ? `Current stage · ${done}/${total} sections complete` : "Current stage"}
    >
      {active}
      {total > 0 ? <span style={{ opacity: 0.6 }}> {done}/{total}</span> : null}
    </span>
  );
}

function MiniProgress({ pct }: { pct: number }) {
  const c = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "none" }}>
      <span style={{ display: "block", width: 44, height: 5, borderRadius: 4, background: "var(--line)", overflow: "hidden" }}>
        <span style={{ display: "block", height: "100%", width: `${c}%`, background: c >= 100 ? "var(--green)" : "var(--brand)", borderRadius: 4 }} />
      </span>
      <span className="tnum" style={{ fontSize: 11, fontWeight: 700, color: "var(--brand-d)" }}>{c}%</span>
    </span>
  );
}

function humanize(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
