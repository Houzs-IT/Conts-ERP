import { useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useQuery } from "../../../hooks/useQuery";
import { useAuth } from "../../../auth/AuthContext";
import { renovationApi } from "./renovationApi";
import { RenovationBoard } from "./RenovationBoard";
import { RenovationCalendar } from "./RenovationCalendar";
import { ProjectMonitor } from "./ProjectMonitor";
import { useScrollToRenovationSection } from "./renovationScrollToHash";

export function useProjectsMode(): "renovation" | "exhibition" | null {
  const q = useQuery(["renovation", "mode"], () => renovationApi.mode(), [], { staleTime: 5 * 60_000 });
  if (q.loading) return null;
  return q.data?.mode === "renovation" ? "renovation" : "exhibition";
}

export function ByProjectsMode({ renovation, exhibition }: { renovation: () => ReactNode; exhibition: () => ReactNode }) {
  const mode = useProjectsMode();
  if (mode === null) return <p className="py-10 text-center text-sm text-ink-secondary">Loading...</p>;
  return <>{mode === "renovation" ? renovation() : exhibition()}</>;
}

export function RenovationListView() {
  const { can } = useAuth();
  return <RenovationBoard canCreate={can("projects.write")} />;
}

export function RenovationMonitorView() {
  const { can } = useAuth();
  return <ProjectMonitor canWrite={can("projects.write")} />;
}

export function RenovationCalendarView() {
  const { can } = useAuth();
  return <RenovationCalendar canWrite={can("projects.write")} />;
}

export function RenovationProjectRoute({ id, fallback }: { id: number; fallback: () => ReactNode }) {
  const { can } = useAuth();
  const [kind, setKind] = useState<"checking" | "renovation" | "other">("checking");
  useEffect(() => {
    let live = true;
    setKind("checking");
    renovationApi.detail(id)
      .then(() => { if (live) setKind("renovation"); })
      .catch((e: unknown) => { if (live) setKind((e as { status?: number } | null)?.status === 404 ? "other" : "renovation"); });
    return () => { live = false; };
  }, [id]);
  useScrollToRenovationSection(kind === "renovation");
  if (kind === "checking") return <p className="py-10 text-center text-sm text-ink-secondary">Loading project...</p>;
  if (kind === "other") return <>{fallback()}</>;
  return <Navigate to={`/renovation/projects/${id}${window.location.hash}`} replace />;
}
