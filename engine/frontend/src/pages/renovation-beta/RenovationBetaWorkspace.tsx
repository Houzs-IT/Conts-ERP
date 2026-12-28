import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { BetaMotion, SPRING, STAGGER } from "./betaMotion";
import { useAuth } from "../../auth/AuthContext";
import { useQuery } from "../../hooks/useQuery";
import { simpleApi } from "../projects/renovation/simpleApi";
import { BetaClientPoTab } from "./BetaClientPoTab";
import { BetaDefectsTab } from "./BetaDefectsTab";
import { BetaDoTab, BetaGrTab } from "./BetaDocTabs";
import { BetaDrawingsTab } from "./BetaDrawingsTab";
import { BetaOverviewTab } from "./BetaOverviewTab";
import { BetaPoTab } from "./BetaPoTab";
import { BetaSiteTab } from "./BetaSiteTab";
import { BetaTimelineTab } from "./BetaTimelineTab";
import { BetaVoTab } from "./BetaVoTab";
import { BetaDialogs, type BetaDialog } from "./BetaForms";
import { DeleteProjectButton } from "./BetaDeleteProject";
import { ProjectStartDate } from "./BetaStartProject";
import { canSkipDesign, SkipDesignDialog } from "./BetaDesignPanel";
import { BetaWsHeader, BetaWsStepper, type PickableVariantLine } from "./BetaWsHeader";
import { designLayer, renovationCategoriesOf, renovationLayer, STAGE_RULE, type StageLayer } from "./betaStageLayers";
import { BetaSkin, useBetaPreload, WS, WsNotice, WsStyle } from "./BetaWsUi";
import type { BetaTabProps, BoardView } from "./betaShared";
import { betaApi } from "./renovationBetaApi";
import { projectView } from "./renovationBetaBoard";
import { boardApi, boardKey, forgetLastProject, invalidateBeta, projectBoardFromHome, rememberLastProject } from "./renovationBetaBoardApi";
import { mytDay, stepperItems, type DesignKind } from "./renovationBetaModel";
import { BETA } from "./renovationBetaTheme";
import { BETA_TABS, tabFromParam, type BetaTabKey } from "./renovationBetaTabs";
import { BetaLoading } from "./BetaLoading";
import { VariantPickDialog } from "./renovationBetaVariantsList";

function isNotFound(e: unknown): boolean {
  return typeof e === "object" && e !== null && "status" in e && (e as { status?: unknown }).status === 404;
}

export function RenovationBetaWorkspace(): ReactElement {
  useBetaPreload();
  return (
    <>
      <BetaSkin />
      <WorkspaceScreen />
    </>
  );
}

function WorkspaceScreen(): ReactElement {
  const id = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const tab = tabFromParam(params.get("tab"));
  const valid = Number.isInteger(id) && id > 0;
  const q = useQuery(["renovation-beta", "detail", id], () => simpleApi.detail(id), [id], { enabled: valid });
  const queryClient = useQueryClient();
  const bq = useQuery(boardKey(undefined, id), () => boardApi.board(undefined, id).catch((e: unknown) => { if (isNotFound(e)) forgetLastProject(); throw e; }), [id], {
    enabled: valid,
    initialData: () => projectBoardFromHome(queryClient, id)?.data,
    initialDataUpdatedAt: () => projectBoardFromHome(queryClient, id)?.at,
  });
  const ws = useQuery(["renovation-beta", "workspace", id], () => betaApi.workspace(id), [id], { enabled: valid });
  const rec = useQuery(["renovation-beta", "records", id], () => simpleApi.designRecords(id), [id], { enabled: valid });
  const { can } = useAuth();
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [dialog, setDialog] = useState<BetaDialog | null>(null);
  const [pickingVariant, setPickingVariant] = useState<PickableVariantLine | null>(null);
  const [skippingKind, setSkippingKind] = useState<DesignKind | null>(null);
  const d = q.data;
  const view = useMemo(() => (bq.data ? projectView(bq.data, id) : null), [bq.data, id]);
  const loaded = d != null && view != null;

  useEffect(() => {
    if (loaded) rememberLastProject(id);
  }, [loaded, id]);

  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = tabsRef.current;
    const on = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !on || nav.scrollWidth <= nav.clientWidth) return;
    const at = on.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft;
    nav.scrollLeft = Math.max(0, at - (nav.clientWidth - on.offsetWidth) / 2);
  }, [tab, loaded]);

  if (!valid) return <p role="alert" style={{ padding: "24px 0", fontSize: 14, color: WS.red }}>This project address is not valid.</p>;
  if (q.loading && !d) return <BetaLoading label="Loading project" size="page" />;
  if (!d) return <p role="alert" style={{ padding: "24px 0", fontSize: 14, color: WS.red }}>The project could not be loaded: {q.error ?? "not found"}</p>;
  if (bq.loading && !bq.data) return <BetaLoading label="Loading project" size="page" />;
  const raw = bq.data?.projects.find((x) => x.id === id);
  if (!view || !raw) return <p role="alert" style={{ padding: "24px 0", fontSize: 14, color: WS.red }}>The project could not be loaded: {bq.error ?? "not found"}</p>;
  const board: BoardView = { ...view, raw };

  const today = mytDay(new Date().toISOString());
  const { project: p } = d;
  const current = BETA_TABS.find((t) => t.key === tab) ?? BETA_TABS[0];
  const reloadAll = (): void => { void invalidateBeta(queryClient); };
  const openTab = (key: BetaTabKey): void => setParams((prev) => { const next = new URLSearchParams(prev); next.set("tab", key); return next; }, { replace: true });
  const onDone = (text: string): void => { setNotice({ tone: "ok", text }); reloadAll(); };
  const onError = (text: string): void => setNotice({ tone: "err", text });
  const props: BetaTabProps | null = ws.data && rec.data
    ? { projectId: id, detail: d, workspace: ws.data, records: rec.data, canWrite: can("projects.write"), today, openTab, onDone, onError, board, openDialog: setDialog }
    : null;
  const designSteps = designLayer(board.m, board.p);
  const items = stepperItems({
    steps: d.flow.steps, currentKey: d.flow.current, currentIndex: d.flow.currentIndex, soDate: (d.signedSo ?? d.so)?.so_date ?? null, soStatus: (d.signedSo ?? d.so)?.status ?? null, handoverOn: p.handed_over_at ?? p.planned_handover_date, tasks: d.tasks, today, sla: d.stepSla ?? null,
    design: { done: designSteps.filter((s) => s.state === "done").length, total: designSteps.length },
    designApproved: (d as { stageLayers?: { stages?: Array<{ key: string; complete: boolean }> } }).stageLayers?.stages?.find((s) => s.key === "design")?.complete ?? null,
  });
  const layers: Record<string, StageLayer> = Object.fromEntries(d.flow.steps.map((st) => [st.key, {
    rule: STAGE_RULE[st.key] ?? "",
    steps: st.key === "design" ? designSteps : st.key === "renovation" ? renovationLayer(renovationCategoriesOf(d)) : null,
  }]));
  const skippableKeys = new Set([...(canSkipDesign(board.m, board.p, "3") ? ["w3d"] : []), ...(canSkipDesign(board.m, board.p, "2") ? ["w2d"] : [])]);
  const hold = d.hold ? (d.hold.flag === "in_defect" ? "In defect" : "On hold") : null;
  const canDelete = can("projects.manage") && !d.so && !d.signedSo;

  return (
    <BetaMotion>
    <div className="bws" style={{ display: "flex", flexDirection: "column", gap: 20, width: "100%", minWidth: 0, paddingBottom: 40 }}>
      <WsStyle />
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={SPRING}>
        <BetaWsHeader d={d} p={board.p} people={board.m.everyone} canWrite={can("projects.write")} today={today} openDialog={setDialog}
          actions={<>
            <ProjectStartDate projectId={id} startedOn={p.works_started_on ?? null} canWrite={can("projects.write")} onDone={onDone} onError={onError} />
            {canDelete && <DeleteProjectButton project={{ id, code: p.code, name: p.name }} onError={onError} />}
          </>} />
      </motion.div>
      <BetaWsStepper items={items} hold={hold} layers={layers} onPickVariant={can("projects.write") ? setPickingVariant : undefined}
        skip={skippableKeys.size ? { stepKeys: skippableKeys, onSkip: (stepKey) => setSkippingKind(stepKey === "w3d" ? "3d" : "2d") } : undefined} />

      <nav ref={tabsRef} aria-label="Project sections" className="tabs">
        {BETA_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className="tab"
            aria-current={t.key === tab ? "page" : undefined}
            onClick={() => { setNotice(null); openTab(t.key); }}
          >
            {t.label}
            {t.key === tab && <motion.span layoutId="beta-tab-ink" className="tab-ink" transition={SPRING} aria-hidden="true" />}
          </button>
        ))}
      </nav>
      <label className="tab-pick">
        <span className="sr">Project section</span>
        <select value={tab} onChange={(e) => { setNotice(null); openTab(tabFromParam(e.target.value)); }}>
          {BETA_TABS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
        <ChevronDown size={18} aria-hidden="true" />
      </label>

      <div aria-live="polite">{notice && <WsNotice tone={notice.tone}>{notice.text}</WsNotice>}</div>
      {(q.error || bq.error) && !q.fetching && !bq.fetching && (
        <WsNotice tone="err">The latest changes could not be read just now; this page shows what it last read. {" "}
          <button type="button" onClick={reloadAll} style={{ border: 0, padding: 0, background: "transparent", font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}>Try again</button>
        </WsNotice>
      )}

      {ws.error || rec.error ? (
        <p role="alert" style={{ padding: "24px 0", fontSize: 14, color: WS.red }}>This section could not be loaded: {ws.error ?? rec.error}</p>
      ) : !props ? (
        <BetaLoading label={`Loading ${current.label.toLowerCase()}`} />
      ) : (
        <motion.div key={tab} variants={STAGGER} initial="hidden" animate="show" style={{ display: "flex", flexDirection: "column", gap: 20 }} aria-label={current.label} role="region">
          {tab === "overview" && <BetaOverviewTab {...props} />}
          {tab === "drawings" && <BetaDrawingsTab {...props} />}
          {tab === "site" && <BetaSiteTab {...props} />}
          {tab === "defects" && <BetaDefectsTab {...props} />}
          {tab === "timeline" && <BetaTimelineTab {...props} />}
          {tab === "vo" && <BetaVoTab {...props} />}
          {tab === "po" && <BetaPoTab {...props} />}
          {tab === "client-po" && <BetaClientPoTab {...props} />}
          {tab === "do" && <BetaDoTab {...props} />}
          {tab === "gr" && <BetaGrTab {...props} />}
        </motion.div>
      )}

      {pickingVariant && (
        <VariantPickDialog row={{ key: pickingVariant.id, p: board.p, line: pickingVariant }} onClose={() => setPickingVariant(null)}
          onSaved={() => { setPickingVariant(null); onDone(`Variants saved for ${pickingVariant.itemCode}.`); }} />
      )}
      {skippingKind && (
        <SkipDesignDialog projectId={id} kind={skippingKind} onClose={() => setSkippingKind(null)} onSkipped={(text) => { setSkippingKind(null); onDone(text); }} />
      )}
      <BetaDialogs
        dialog={dialog}
        env={{ m: board.m, who: "All", onClose: () => setDialog(null), onSaved: (text) => { setDialog(null); onDone(text); } }}
      />
    </div>
    </BetaMotion>
  );
}
