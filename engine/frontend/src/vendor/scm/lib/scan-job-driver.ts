import { useEffect, useRef } from "react";
import { authedFetch } from "./authed-fetch";

export type ScanBase = "/scan-so" | "/scan-gr" | "/scan-pi";
type DrivableJob = { id: string; status: string; updatedAt: string | null };

export const SCAN_JOB_STALE_MS = 3 * 60 * 1000;
const MAX_DRIVING = 3;

export function isStalledScanJob(j: DrivableJob, now = Date.now()): boolean {
  if (j.status !== "queued" && j.status !== "running") return false;
  const t = j.updatedAt ? Date.parse(j.updatedAt) : NaN;
  return Number.isFinite(t) && now - t > SCAN_JOB_STALE_MS;
}

export function shouldDrive(j: DrivableJob, now = Date.now()): boolean {
  return j.status === "queued" || (j.status === "running" && isStalledScanJob(j, now));
}

const driving = new Set<string>();

export function driveScanJobs(base: ScanBase, jobs: DrivableJob[], onSettled: () => void): void {
  for (const j of jobs) {
    if (driving.size >= MAX_DRIVING) return;
    if (driving.has(j.id) || !shouldDrive(j)) continue;
    driving.add(j.id);
    authedFetch(`${base}/jobs/${encodeURIComponent(j.id)}/work`, { method: "POST" })
      .catch(() => { /* the job's own row carries the outcome; the next poll shows it */ })
      .finally(() => {
        driving.delete(j.id);
        onSettled();
      });
  }
}

export function useScanJobDriver(base: ScanBase, jobs: DrivableJob[], onSettled: () => void): void {
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const key = jobs.map((j) => `${j.id}:${j.status}:${j.updatedAt ?? ""}`).join("|");
  useEffect(() => {
    driveScanJobs(base, jobs, () => settled.current());
    // `key` stands for `jobs`: re-run only when a job's state actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, key]);
}

export async function retryScanJob(base: ScanBase, id: string): Promise<void> {
  await authedFetch(`${base}/jobs/${encodeURIComponent(id)}/retry`, { method: "POST" });
}
