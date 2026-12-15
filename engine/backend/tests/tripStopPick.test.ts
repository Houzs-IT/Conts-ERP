/* Review of #1768 (15 Dec 2026): a DO or an ASSR leg can have two stops once a redelivery keeps the COMPLETED run's
 * stop. Everything that shows or acts on "the" stop takes the same one. Pure; no database, no real data. */
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { pickStop, pickStopPerKey, tripStatusRank } from "../src/scm/shared/trip-stop-pick";
import { preferredTripOfStops } from "../src/scm/lib/trip-stop-pick";

type S = { id: string; trip: string; status: string | null; at: string | null; doId?: string };
const pick = (xs: S[]) => pickStop(xs, (s) => s.status, (s) => s.at)?.id;

describe("pickStop", () => {
  test("a trip still on wins over a COMPLETED one, whatever the order or the dates", () => {
    const done: S = { id: "old", trip: "T1", status: "COMPLETED", at: "2026-12-14T09:00:00Z" };
    const now: S = { id: "new", trip: "T2", status: "PLANNED", at: "2026-12-10T09:00:00Z" };
    expect(pick([done, now])).toBe("new");
    expect(pick([now, done])).toBe("new");
    expect(pick([done, { ...now, status: "IN_PROGRESS" }])).toBe("new");
  });
  test("COMPLETED before CANCELLED or unknown; then the newest stop", () => {
    expect(pick([{ id: "c", trip: "T1", status: "CANCELLED", at: "2026-12-15" }, { id: "d", trip: "T2", status: "COMPLETED", at: "2026-12-01" }])).toBe("d");
    expect(pick([{ id: "a", trip: "T1", status: "PLANNED", at: "2026-12-01" }, { id: "b", trip: "T2", status: "planned", at: "2026-12-02" }])).toBe("b");
    expect(pick([{ id: "a", trip: "T1", status: null, at: null }])).toBe("a");
    expect(pick([])).toBeUndefined();
    expect(tripStatusRank("IN_PROGRESS")).toBe(0);
    expect(tripStatusRank("COMPLETED")).toBe(1);
    expect(tripStatusRank(undefined)).toBe(2);
  });
  test("pickStopPerKey: one stop per DO", () => {
    const m = pickStopPerKey<S>([
      { id: "old", trip: "T1", status: "COMPLETED", at: "2026-12-14", doId: "D1" },
      { id: "new", trip: "T2", status: "PLANNED", at: "2026-12-15", doId: "D1" },
      { id: "x", trip: "T3", status: "COMPLETED", at: "2026-12-14", doId: "D2" },
      { id: "none", trip: "T4", status: "PLANNED", at: "2026-12-14" },
    ], (s) => s.doId ?? null, (s) => s.status, (s) => s.at);
    expect([...m.entries()].map(([k, v]) => [k, v.id])).toEqual([["D1", "new"], ["D2", "x"]]);
  });
});

describe("preferredTripOfStops reads the trips' status", () => {
  const sbWith = (trips: Array<{ id: string; status: string }>, fail = false) => ({
    from: () => ({ select: () => ({ in: async () => (fail ? { data: null, error: { message: "zz" } } : { data: trips, error: null }) }) }),
  });
  test("the run still on, not the newest COMPLETED one", async () => {
    const stops = [{ trip_id: "T-OLD", created_at: "2026-12-15" }, { trip_id: "T-NEW", created_at: "2026-12-14" }];
    expect(await preferredTripOfStops(sbWith([{ id: "T-OLD", status: "COMPLETED" }, { id: "T-NEW", status: "PLANNED" }]), stops)).toBe("T-NEW");
    // The trips cannot be read: the newest stop, as before.
    expect(await preferredTripOfStops(sbWith([], true), stops)).toBe("T-OLD");
    expect(await preferredTripOfStops(sbWith([]), [])).toBeNull();
  });
});

describe("every place that takes one stop per DO / ASSR leg uses the pick", () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  test("board (DO and ASSR crew), crew sync, DO status, POD ownership, job progress", () => {
    const board = src("scm/routes/delivery-planning.ts");
    expect(board).toContain("select('dp_no, do_id, trip_id, stop_no, eta_offset_s, created_at')");
    expect(board.match(/pickStopPerKey\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(board).not.toContain("Last write wins = the most recent schedule");
    const crew = src("scm/lib/trip-crew-sync.ts");
    expect(crew.match(/preferredTripOfStops\(sb, /g)?.length).toBe(2);
    expect(crew).not.toMatch(/\.limit\(1\);\n\s*if \(error\) throw new Error\(error\.message\);\n\s*return \(\(data \?\? \[\]\) as Array<\{ trip_id/);
    expect(src("scm/routes/delivery-orders-mfg.ts")).toContain("startTripIfPlanned(sb, await preferredTripOfStops(");
    expect(src("scm/routes/delivery-pod-context.ts")).toContain("pickStopPerKey(");
    expect(src("scm/routes/delivery-job-progress.ts")).toContain("const legTrip = await preferredTripOfStops(");
  });
});
